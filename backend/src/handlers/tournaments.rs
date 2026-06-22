use actix_web::{web, HttpResponse, Responder, Error};
use sqlx::{SqlitePool, Row};

use crate::auth::UserClaims;
use crate::models::{Tournament, Match, EspnScoreboard};

pub async fn list_tournaments(db: web::Data<SqlitePool>) -> Result<impl Responder, Error> {
    let rows = sqlx::query(
        "SELECT id, name, code, type AS tournament_type, status, created_at FROM tournaments"
    )
    .fetch_all(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let tournaments: Vec<Tournament> = rows
        .into_iter()
        .map(|r| Tournament {
            id: r.get("id"),
            name: r.get("name"),
            code: r.get("code"),
            tournament_type: r.get("tournament_type"),
            status: r.get("status"),
            created_at: r.get("created_at"),
        })
        .collect();

    Ok(HttpResponse::Ok().json(tournaments))
}

pub async fn join_tournament(
    db: web::Data<SqlitePool>,
    user: UserClaims,
    path: web::Path<String>,
) -> Result<impl Responder, Error> {
    let tournament_code = path.into_inner();

    // Verify tournament exists
    let tournament_opt = sqlx::query(
        "SELECT id FROM tournaments WHERE code = ?"
    )
    .bind(&tournament_code)
    .fetch_optional(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let tournament = match tournament_opt {
        Some(t) => t,
        None => return Ok(HttpResponse::NotFound().json(serde_json::json!({
            "error": "Tournament not found"
        }))),
    };

    let tournament_id: String = tournament.get("id");

    // Check if already joined
    let joined_row = sqlx::query(
        "SELECT COUNT(*) FROM tournament_participants WHERE tournament_id = ? AND user_id = ?"
    )
    .bind(&tournament_id)
    .bind(&user.sub)
    .fetch_one(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let joined_count: i64 = joined_row.get(0);
    if joined_count > 0 {
        return Ok(HttpResponse::Ok().json(serde_json::json!({
            "message": "User already joined this tournament"
        })));
    }

    // Join
    sqlx::query(
        "INSERT INTO tournament_participants (tournament_id, user_id) VALUES (?, ?)"
    )
    .bind(&tournament_id)
    .bind(&user.sub)
    .execute(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "message": format!("Successfully joined tournament {}", tournament_code)
    })))
}

pub async fn get_tournament_matches(
    db: web::Data<SqlitePool>,
    path: web::Path<String>,
) -> Result<impl Responder, Error> {
    let tournament_code = path.into_inner();

    let rows = sqlx::query(
        "SELECT 
            m.id, m.tournament_id, m.round_id, r.code as round_code, 
            m.group_name, m.home_team, m.away_team, m.kickoff_time, 
            m.done, m.home_score, m.away_score, m.winner_code
         FROM matches m
         JOIN rounds r ON m.round_id = r.id
         JOIN tournaments t ON m.tournament_id = t.id
         WHERE t.code = ?
         ORDER BY m.id ASC"
    )
    .bind(&tournament_code)
    .fetch_all(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let matches: Vec<Match> = rows
        .into_iter()
        .map(|r| Match {
            id: r.get::<i32, _>("id"),
            tournament_id: r.get("tournament_id"),
            round_id: r.get("round_id"),
            round_code: r.get("round_code"),
            group_name: r.get("group_name"),
            home_team: r.get("home_team"),
            away_team: r.get("away_team"),
            kickoff_time: r.get("kickoff_time"),
            done: r.get::<i32, _>("done"),
            home_score: r.get::<Option<i32>, _>("home_score"),
            away_score: r.get::<Option<i32>, _>("away_score"),
            winner_code: r.get("winner_code"),
        })
        .collect();

    Ok(HttpResponse::Ok().json(matches))
}



pub async fn sync_matches(
    db: web::Data<SqlitePool>,
    config: web::Data<crate::config::Config>,
    _user: UserClaims,
    path: web::Path<String>,
) -> Result<impl Responder, Error> {

    let tournament_code = path.into_inner();
    
    // Find matching tournament in config
    let t_conf = config.tournaments.iter().find(|t| t.code == tournament_code);
    let Some(t_conf) = t_conf else {
        return Ok(HttpResponse::BadRequest().json(serde_json::json!({
            "error": format!("Tournament {} not found in configuration", tournament_code)
        })));
    };

    // Fetch tournament UUID
    let tournament_row = sqlx::query("SELECT id FROM tournaments WHERE code = ?")
        .bind(&tournament_code)
        .fetch_optional(db.get_ref())
        .await
        .map_err(actix_web::error::ErrorInternalServerError)?;

    let tournament_id: String = match tournament_row {
        Some(row) => row.get("id"),
        None => return Ok(HttpResponse::InternalServerError().json(serde_json::json!({
            "error": format!("Tournament {} not initialized", tournament_code)
        }))),
    };

    let url = format!("{}{}/scoreboard?dates={}", config.espn_api_url, t_conf.id, t_conf.dates);
    let client = reqwest::Client::new();
    let res = client.get(&url).send().await.map_err(|e| {
        actix_web::error::ErrorBadGateway(format!("Failed to request ESPN API: {}", e))
    })?;

    let scoreboard = res.json::<EspnScoreboard>().await.map_err(|e| {
        actix_web::error::ErrorInternalServerError(format!("Failed to parse ESPN JSON response: {}", e))
    })?;

    let events = scoreboard.events.unwrap_or_default();
    let mut updated_count = 0;

    // Load active matches from DB to match them
    let db_matches = sqlx::query(
        "SELECT id, home_team, away_team, done, home_score, away_score, winner_code FROM matches WHERE tournament_id = ?"
    )
    .bind(&tournament_id)
    .fetch_all(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    for ev in events {
        let Some(comp) = ev.competitions.first() else { continue; };
        if !comp.status.status_type.completed || comp.status.status_type.state != "post" {
            continue;
        }

        let comps = &comp.competitors;
        let Some(home_comp) = comps.iter().find(|c| c.home_away == "home") else { continue; };
        let Some(away_comp) = comps.iter().find(|c| c.home_away == "away") else { continue; };

        let Some(ref home_abbr) = home_comp.team.abbreviation else { continue; };
        let Some(ref away_abbr) = away_comp.team.abbreviation else { continue; };

        let home_score: i32 = home_comp.score.parse().unwrap_or(-1);
        let away_score: i32 = away_comp.score.parse().unwrap_or(-1);
        if home_score < 0 || away_score < 0 {
            continue;
        }

        // Try to find matching match in our database
        let matched_match = db_matches.iter().find(|m| {
            let db_home: String = m.get("home_team");
            let db_away: String = m.get("away_team");
            (db_home == *home_abbr && db_away == *away_abbr) ||
            (db_home == *away_abbr && db_away == *home_abbr)
        });

        if let Some(m) = matched_match {
            let db_home: String = m.get("home_team");
            let db_away: String = m.get("away_team");
            let db_done: i32 = m.get("done");
            let db_hs: Option<i32> = m.get("home_score");
            let db_as: Option<i32> = m.get("away_score");
            let db_winner: Option<String> = m.get("winner_code");
            let db_match_id: i32 = m.get("id");

            // Determine if swap is needed (if team order is inverted in ESPN compared to our seed)
            let swap = db_home != *home_abbr;
            let (target_hs, target_as) = if swap { (away_score, home_score) } else { (home_score, away_score) };

            // Determine winner code for KO stage if there is a draw
            let winner_code = if target_hs > target_as {
                Some(db_home.clone())
            } else if target_as > target_hs {
                Some(db_away.clone())
            } else {
                if home_comp.winner == Some(true) {
                    Some(home_comp.team.abbreviation.clone().unwrap_or_default())
                } else if away_comp.winner == Some(true) {
                    Some(away_comp.team.abbreviation.clone().unwrap_or_default())
                } else {
                    None
                }
            };

            // If match state has changed or scores don't match, update in DB
            if db_done == 0 || db_hs != Some(target_hs) || db_as != Some(target_as) || db_winner != winner_code {
                sqlx::query(
                    "UPDATE matches SET done = 1, home_score = ?, away_score = ?, winner_code = ? WHERE id = ?"
                )
                .bind(target_hs)
                .bind(target_as)
                .bind(&winner_code)
                .bind(db_match_id)
                .execute(db.get_ref())
                .await
                .map_err(actix_web::error::ErrorInternalServerError)?;
                
                updated_count += 1;
            }
        }
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "message": "ESPN Sync completed",
        "updated_matches_count": updated_count
    })))
}

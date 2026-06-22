use actix_web::{web, HttpResponse, Responder, Error};
use sqlx::{SqlitePool, Row};
use std::collections::HashMap;
use chrono::{Utc, DateTime};

use crate::auth::UserClaims;
use crate::models::{LeaderboardEntry, UserPredictionsDetailResponse, DetailedUserPrediction};
use crate::scoring::calculate_points;

pub async fn get_leaderboard(
    db: web::Data<SqlitePool>,
    path: web::Path<String>,
) -> Result<impl Responder, Error> {
    let tournament_code = path.into_inner();

    // 1. Fetch tournament UUID
    let tournament_row = sqlx::query(
        "SELECT id FROM tournaments WHERE code = ?"
    )
    .bind(&tournament_code)
    .fetch_optional(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let tournament = match tournament_row {
        Some(t) => t,
        None => return Ok(HttpResponse::NotFound().json(serde_json::json!({
            "error": "Tournament not found"
        }))),
    };

    let tournament_id: String = tournament.get("id");

    // 2. Fetch all participants
    let participants = sqlx::query(
        "SELECT tp.user_id, u.username 
         FROM tournament_participants tp
         JOIN users u ON tp.user_id = u.id
         WHERE tp.tournament_id = ?"
    )
    .bind(&tournament_id)
    .fetch_all(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    // Create a map to collect entries
    let mut entries_map: HashMap<String, LeaderboardEntry> = HashMap::new();
    for p in &participants {
        let u_id: String = p.get("user_id");
        let u_name: String = p.get("username");
        entries_map.insert(u_id.clone(), LeaderboardEntry {
            rank: 0,
            user_id: u_id,
            username: u_name,
            sealed_rounds: Vec::new(),
            round_points: HashMap::new(),
            total_points: 0,
        });
    }

    // 3. Fetch sealed rounds list for all participants in this tournament
    let sealed_list = sqlx::query(
        "SELECT sr.user_id, r.code as round_code
         FROM sealed_rounds sr
         JOIN rounds r ON sr.round_id = r.id
         WHERE r.tournament_id = ?"
    )
    .bind(&tournament_id)
    .fetch_all(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    for row in sealed_list {
        let u_id: String = row.get("user_id");
        let round_code: String = row.get("round_code");
        if let Some(entry) = entries_map.get_mut(&u_id) {
            entry.sealed_rounds.push(round_code);
        }
    }

    // 4. Load all predictions for matches that are completed and in rounds sealed by the user
    let predictions_list = sqlx::query(
        "SELECT 
            p.user_id, r.code as round_code,
            p.home_score as pred_home, p.away_score as pred_away,
            m.home_score as act_home, m.away_score as act_away
         FROM predictions p
         JOIN matches m ON p.match_id = m.id
         JOIN rounds r ON m.round_id = r.id
         JOIN sealed_rounds sr ON sr.user_id = p.user_id AND sr.round_id = m.round_id
         WHERE m.tournament_id = ? AND m.done = 1"
    )
    .bind(&tournament_id)
    .fetch_all(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    // Calculate score points
    for row in predictions_list {
        let u_id: String = row.get("user_id");
        if let Some(entry) = entries_map.get_mut(&u_id) {
            let pred_home: i32 = row.get("pred_home");
            let pred_away: i32 = row.get("pred_away");
            let act_home: i32 = row.get::<Option<i32>, _>("act_home").unwrap_or(0);
            let act_away: i32 = row.get::<Option<i32>, _>("act_away").unwrap_or(0);
            let round_code: String = row.get("round_code");

            let points = calculate_points(pred_home, pred_away, act_home, act_away);
            
            // Add to round points
            let current_round_points = entry.round_points.entry(round_code).or_insert(0);
            *current_round_points += points;

            // Add to total
            entry.total_points += points;
        }
    }

    // Convert to Vec
    let mut entries: Vec<LeaderboardEntry> = entries_map.into_values().collect();

    // Sort: total_points DESC, sealed_rounds COUNT DESC, username ASC
    entries.sort_by(|a, b| {
        b.total_points.cmp(&a.total_points)
            .then_with(|| b.sealed_rounds.len().cmp(&a.sealed_rounds.len()))
            .then_with(|| a.username.cmp(&b.username))
    });

    // Assign ranks
    for (idx, entry) in entries.iter_mut().enumerate() {
        entry.rank = (idx + 1) as i32;
    }

    Ok(HttpResponse::Ok().json(entries))
}

pub async fn get_user_predictions_detail(
    db: web::Data<SqlitePool>,
    user: UserClaims,
    path: web::Path<(String, String)>,
) -> Result<impl Responder, Error> {
    let (tournament_code, target_user_id) = path.into_inner();

    // 1. Fetch tournament UUID
    let tournament_row = sqlx::query(
        "SELECT id FROM tournaments WHERE code = ?"
    )
    .bind(&tournament_code)
    .fetch_optional(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let tournament = match tournament_row {
        Some(t) => t,
        None => return Ok(HttpResponse::NotFound().json(serde_json::json!({
            "error": "Tournament not found"
        }))),
    };

    let tournament_id: String = tournament.get("id");

    // 2. Fetch target username
    let target_row = sqlx::query(
        "SELECT username FROM users WHERE id = ?"
    )
    .bind(&target_user_id)
    .fetch_optional(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let target_username: String = match target_row {
        Some(u) => u.get("username"),
        None => return Ok(HttpResponse::NotFound().json(serde_json::json!({
            "error": "Target user not found"
        }))),
    };

    // 3. Fetch target user predictions
    let preds_rows = sqlx::query(
        "SELECT p.match_id, p.home_score, p.away_score, p.advance_team, m.kickoff_time, m.round_id
         FROM predictions p
         JOIN matches m ON p.match_id = m.id
         WHERE p.user_id = ? AND m.tournament_id = ?"
    )
    .bind(&target_user_id)
    .bind(&tournament_id)
    .fetch_all(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    // 4. Fetch sealed rounds of target user
    let target_sealed_rows = sqlx::query(
        "SELECT round_id FROM sealed_rounds WHERE user_id = ?"
    )
    .bind(&target_user_id)
    .fetch_all(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let target_sealed_rounds: Vec<String> = target_sealed_rows
        .into_iter()
        .map(|r| r.get("round_id"))
        .collect();

    // 5. Fetch sealed rounds of requesting user (for validation)
    let requesting_sealed_rows = sqlx::query(
        "SELECT round_id FROM sealed_rounds WHERE user_id = ?"
    )
    .bind(&user.sub)
    .fetch_all(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let requesting_sealed_rounds: Vec<String> = requesting_sealed_rows
        .into_iter()
        .map(|r| r.get("round_id"))
        .collect();

    let now = Utc::now();
    let mut detailed_predictions = Vec::new();

    for p in preds_rows {
        let kickoff_time: String = p.get("kickoff_time");
        let round_id: String = p.get("round_id");
        let match_id: i32 = p.get("match_id");
        let home_score: i32 = p.get("home_score");
        let away_score: i32 = p.get("away_score");
        let advance_team: Option<String> = p.get("advance_team");

        // Kickoff Lock check
        let kickoff = match DateTime::parse_from_rfc3339(&kickoff_time) {
            Ok(dt) => dt.with_timezone(&Utc),
            Err(_) => return Ok(HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Error formatting match kickoff timestamp"
            }))),
        };

        let is_locked = now >= (kickoff - chrono::Duration::minutes(10));
        
        // Sealing checks
        let is_sealed_by_target = target_sealed_rounds.contains(&round_id);
        let is_sealed_by_requesting = requesting_sealed_rounds.contains(&round_id);
        let round_sealed_by_both = is_sealed_by_target && is_sealed_by_requesting;

        // An inspection is allowed IF:
        // - the match is locked by kickoff time (kickoff - 10 minutes <= now)
        // - OR both users have sealed this round (prevents cheating while editing)
        // - OR the requesting user is the target user themselves (self query)
        let show_score = is_locked || round_sealed_by_both || (user.sub == target_user_id);

        detailed_predictions.push(DetailedUserPrediction {
            match_id,
            home_score: if show_score { Some(home_score) } else { None },
            away_score: if show_score { Some(away_score) } else { None },
            advance_team: if show_score { advance_team } else { None },
            locked: is_locked || is_sealed_by_target,
        });
    }

    Ok(HttpResponse::Ok().json(UserPredictionsDetailResponse {
        user_id: target_user_id,
        username: target_username,
        predictions: detailed_predictions,
    }))
}

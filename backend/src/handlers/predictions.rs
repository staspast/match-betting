use actix_web::{web, HttpResponse, Responder, Error};
use sqlx::{SqlitePool, Row};
use uuid::Uuid;
use chrono::{Utc, DateTime};

use crate::auth::UserClaims;
use crate::models::{
    MatchPredictionInput, SealRoundInput, TournamentPredictionsResponse
};

pub async fn get_my_predictions(
    db: web::Data<SqlitePool>,
    user: UserClaims,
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

    // 2. Fetch user predictions for this tournament
    let preds_rows = sqlx::query(
        "SELECT p.match_id, p.home_score, p.away_score, p.advance_team 
         FROM predictions p
         JOIN matches m ON p.match_id = m.id
         WHERE p.user_id = ? AND m.tournament_id = ?"
    )
    .bind(&user.sub)
    .bind(&tournament_id)
    .fetch_all(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let predictions: Vec<MatchPredictionInput> = preds_rows
        .into_iter()
        .map(|r| MatchPredictionInput {
            match_id: r.get::<i32, _>("match_id"),
            home_score: r.get::<i32, _>("home_score"),
            away_score: r.get::<i32, _>("away_score"),
            advance_team: r.get("advance_team"),
        })
        .collect();

    // 3. Fetch sealed rounds for this user
    let sealed_rows = sqlx::query(
        "SELECT r.code 
         FROM sealed_rounds sr
         JOIN rounds r ON sr.round_id = r.id
         WHERE sr.user_id = ? AND r.tournament_id = ?"
    )
    .bind(&user.sub)
    .bind(&tournament_id)
    .fetch_all(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let sealed_rounds: Vec<String> = sealed_rows
        .into_iter()
        .map(|r| r.get("code"))
        .collect();

    Ok(HttpResponse::Ok().json(TournamentPredictionsResponse {
        predictions,
        sealed_rounds,
    }))
}

pub async fn save_predictions(
    db: web::Data<SqlitePool>,
    user: UserClaims,
    path: web::Path<String>,
    body: web::Json<Vec<MatchPredictionInput>>,
) -> Result<impl Responder, Error> {
    let tournament_code = path.into_inner();

    // Verify tournament exists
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
    let now = Utc::now();

    for pred in body.iter() {
        // Retrieve match kickoff and round sealed status
        let match_row = sqlx::query(
            "SELECT m.kickoff_time, m.round_id, r.code as round_code
             FROM matches m
             JOIN rounds r ON m.round_id = r.id
             WHERE m.id = ? AND m.tournament_id = ?"
        )
        .bind(pred.match_id)
        .bind(&tournament_id)
        .fetch_optional(db.get_ref())
        .await
        .map_err(actix_web::error::ErrorInternalServerError)?;

        let m = match match_row {
            Some(match_data) => match_data,
            None => return Ok(HttpResponse::BadRequest().json(serde_json::json!({
                "error": format!("Match {} not found in tournament {}", pred.match_id, tournament_code)
            }))),
        };

        let kickoff_time: String = m.get("kickoff_time");
        let round_id: String = m.get("round_id");
        let round_code: String = m.get("round_code");

        // 1. Kickoff Lock Check (10 minutes before kickoff)
        let kickoff = match DateTime::parse_from_rfc3339(&kickoff_time) {
            Ok(dt) => dt.with_timezone(&Utc),
            Err(_) => return Ok(HttpResponse::InternalServerError().json(serde_json::json!({
                "error": format!("Invalid match kickoff date formatting for match {}", pred.match_id)
            }))),
        };

        let lock_time = kickoff - chrono::Duration::minutes(10);
        if now >= lock_time {
            return Ok(HttpResponse::BadRequest().json(serde_json::json!({
                "error": format!("Match {} prediction is locked (kickoff is within 10 minutes)", pred.match_id)
            })));
        }

        // 2. Round Sealing Check
        let sealed_row = sqlx::query(
            "SELECT COUNT(*) FROM sealed_rounds WHERE user_id = ? AND round_id = ?"
        )
        .bind(&user.sub)
        .bind(&round_id)
        .fetch_one(db.get_ref())
        .await
        .map_err(actix_web::error::ErrorInternalServerError)?;

        let round_sealed: i64 = sealed_row.get(0);
        if round_sealed > 0 {
            return Ok(HttpResponse::BadRequest().json(serde_json::json!({
                "error": format!("Cannot update match {} since round {} is already sealed", pred.match_id, round_code)
            })));
        }

        // 3. Save / Upsert prediction
        let pred_uuid = Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO predictions (id, user_id, match_id, home_score, away_score, advance_team)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id, match_id) 
             DO UPDATE SET home_score = excluded.home_score, away_score = excluded.away_score, advance_team = excluded.advance_team, updated_at = datetime('now', 'utc')"
        )
        .bind(pred_uuid)
        .bind(&user.sub)
        .bind(pred.match_id)
        .bind(pred.home_score)
        .bind(pred.away_score)
        .bind(&pred.advance_team)
        .execute(db.get_ref())
        .await
        .map_err(actix_web::error::ErrorInternalServerError)?;
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "message": "Predictions updated successfully"
    })))
}

pub async fn seal_round(
    db: web::Data<SqlitePool>,
    user: UserClaims,
    path: web::Path<String>,
    body: web::Json<SealRoundInput>,
) -> Result<impl Responder, Error> {
    let tournament_code = path.into_inner();

    // Verify tournament exists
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

    // Load active round details
    let round_row = sqlx::query(
        "SELECT id, code, sequence_number FROM rounds WHERE code = ? AND tournament_id = ?"
    )
    .bind(&body.round_code)
    .bind(&tournament_id)
    .fetch_optional(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let target_round = match round_row {
        Some(r) => r,
        None => return Ok(HttpResponse::NotFound().json(serde_json::json!({
            "error": "Target round not found in this tournament"
        }))),
    };

    let target_round_id: String = target_round.get("id");
    let target_seq_number: i32 = target_round.get("sequence_number");

    // Check if already sealed
    let sealed_row = sqlx::query(
        "SELECT COUNT(*) FROM sealed_rounds WHERE user_id = ? AND round_id = ?"
    )
    .bind(&user.sub)
    .bind(&target_round_id)
    .fetch_one(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let already_sealed: i64 = sealed_row.get(0);
    if already_sealed > 0 {
        return Ok(HttpResponse::BadRequest().json(serde_json::json!({
            "error": "Round is already sealed"
        })));
    }

    // 1. Validate Sealing Sequence Order
    // Must seal preceding rounds (by sequence_number) first
    let preceding_row = sqlx::query(
        "SELECT COUNT(*) FROM rounds r
         LEFT JOIN sealed_rounds sr ON r.id = sr.round_id AND sr.user_id = ?
         WHERE r.tournament_id = ? AND r.sequence_number < ? AND sr.round_id IS NULL"
    )
    .bind(&user.sub)
    .bind(&tournament_id)
    .bind(target_seq_number)
    .fetch_one(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let unsealed_preceding_count: i64 = preceding_row.get(0);
    if unsealed_preceding_count > 0 {
        return Ok(HttpResponse::BadRequest().json(serde_json::json!({
            "error": "Cannot seal this round yet. Preceding rounds must be sealed first."
        })));
    }

    // 2. Verify all matches in this round are predicted
    let total_matches_row = sqlx::query(
        "SELECT COUNT(*) FROM matches WHERE round_id = ?"
    )
    .bind(&target_round_id)
    .fetch_one(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let total_matches: i64 = total_matches_row.get(0);

    let predicted_matches_row = sqlx::query(
        "SELECT COUNT(*) FROM predictions p
         JOIN matches m ON p.match_id = m.id
         WHERE p.user_id = ? AND m.round_id = ?"
    )
    .bind(&user.sub)
    .bind(&target_round_id)
    .fetch_one(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let predicted_matches: i64 = predicted_matches_row.get(0);

    if predicted_matches < total_matches {
        let missing = total_matches - predicted_matches;
        return Ok(HttpResponse::BadRequest().json(serde_json::json!({
            "error": format!("Cannot seal. There are {} matches in this round without predictions.", missing)
        })));
    }

    // 3. Seal the round
    sqlx::query(
        "INSERT INTO sealed_rounds (user_id, round_id) VALUES (?, ?)"
    )
    .bind(&user.sub)
    .bind(&target_round_id)
    .execute(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "message": format!("Round {} sealed successfully", body.round_code),
        "sealed_at": Utc::now().to_rfc3339()
    })))
}

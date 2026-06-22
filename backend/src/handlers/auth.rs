use actix_web::{web, HttpResponse, Responder, Error};
use sqlx::{SqlitePool, Row};
use uuid::Uuid;

use crate::auth::{hash_password, verify_password, generate_token, UserClaims};
use crate::config::Config;
use crate::models::{RegisterRequest, LoginRequest, LoginResponse, UserProfile};

pub async fn register(
    db: web::Data<SqlitePool>,
    body: web::Json<RegisterRequest>,
) -> Result<impl Responder, Error> {
    if body.username.trim().is_empty() || body.password.trim().is_empty() {
        return Ok(HttpResponse::BadRequest().json(serde_json::json!({
            "error": "Username and password cannot be empty"
        })));
    }

    // Check if user already exists
    let existing_row = sqlx::query(
        "SELECT COUNT(*) FROM users WHERE username = ? OR email = ?"
    )
    .bind(&body.username)
    .bind(&body.email)
    .fetch_one(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let existing_count: i64 = existing_row.get(0);
    if existing_count > 0 {
        return Ok(HttpResponse::Conflict().json(serde_json::json!({
            "error": "Username or email already exists"
        })));
    }

    let password_hash = hash_password(&body.password)
        .map_err(actix_web::error::ErrorInternalServerError)?;

    let user_id = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO users (id, username, email, password_hash, role) VALUES (?, ?, ?, ?, 'user')"
    )
    .bind(&user_id)
    .bind(&body.username)
    .bind(&body.email)
    .bind(&password_hash)
    .execute(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    Ok(HttpResponse::Created().json(serde_json::json!({
        "message": "User registered successfully",
        "user_id": user_id
    })))
}

pub async fn login(
    db: web::Data<SqlitePool>,
    config: web::Data<Config>,
    body: web::Json<LoginRequest>,
) -> Result<impl Responder, Error> {
    let user_opt = sqlx::query(
        "SELECT id, username, password_hash, role FROM users WHERE username = ?"
    )
    .bind(&body.username)
    .fetch_optional(db.get_ref())
    .await
    .map_err(actix_web::error::ErrorInternalServerError)?;

    let user_row = match user_opt {
        Some(u) => u,
        None => return Ok(HttpResponse::Unauthorized().json(serde_json::json!({
            "error": "Invalid username or password"
        }))),
    };

    let user_id: String = user_row.get("id");
    let username: String = user_row.get("username");
    let password_hash: String = user_row.get("password_hash");
    let role: String = user_row.get("role");

    if !verify_password(&body.password, &password_hash) {
        return Ok(HttpResponse::Unauthorized().json(serde_json::json!({
            "error": "Invalid username or password"
        })));
    }

    let token = generate_token(&user_id, &username, &role, &config)
        .map_err(actix_web::error::ErrorInternalServerError)?;

    // Build HttpOnly Cookie
    let cookie = actix_web::cookie::Cookie::build("token", token.clone())
        .path("/")
        .http_only(true)
        .secure(false) // Set to true in production with HTTPS
        .same_site(actix_web::cookie::SameSite::Lax)
        .max_age(actix_web::cookie::time::Duration::hours(config.jwt_expiration_hours))
        .finish();

    let response = LoginResponse {
        token,
        user: UserProfile {
            id: user_id,
            username,
            role,
        },
    };

    Ok(HttpResponse::Ok()
        .cookie(cookie)
        .json(response))
}

pub async fn logout() -> Result<impl Responder, Error> {
    let cookie = actix_web::cookie::Cookie::build("token", "")
        .path("/")
        .http_only(true)
        .max_age(actix_web::cookie::time::Duration::ZERO)
        .finish();

    Ok(HttpResponse::Ok()
        .cookie(cookie)
        .json(serde_json::json!({ "message": "Successfully logged out" })))
}

pub async fn get_me(user: UserClaims) -> Result<impl Responder, Error> {
    Ok(HttpResponse::Ok().json(UserProfile {
        id: user.sub,
        username: user.username,
        role: user.role,
    }))
}

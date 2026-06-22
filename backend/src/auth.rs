use actix_web::{dev::Payload, FromRequest, HttpRequest, ResponseError};
use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use chrono::{Duration, Utc};
use futures_util::future::{ready, Ready};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};

use crate::config::Config;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct UserClaims {
    pub sub: String,      // User ID (UUID)
    pub username: String, // Username
    pub role: String,     // Role: 'user' or 'admin'
    pub exp: i64,
}

#[derive(Debug, serde::Serialize)]
pub enum AuthError {
    MissingToken,
    InvalidToken,
}

impl std::fmt::Display for AuthError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AuthError::MissingToken => write!(f, "Token is missing"),
            AuthError::InvalidToken => write!(f, "Token is invalid or expired"),
        }
    }
}

impl ResponseError for AuthError {
    fn status_code(&self) -> actix_web::http::StatusCode {
        actix_web::http::StatusCode::UNAUTHORIZED
    }

    fn error_response(&self) -> actix_web::HttpResponse {
        actix_web::HttpResponse::Unauthorized().json(serde_json::json!({
            "error": self.to_string()
        }))
    }
}

// Request Extractor so endpoints can just declare `user: UserClaims`
impl FromRequest for UserClaims {
    type Error = actix_web::Error;
    type Future = Ready<Result<Self, Self::Error>>;

    fn from_request(req: &HttpRequest, _payload: &mut Payload) -> Self::Future {
        let config = match req.app_data::<actix_web::web::Data<Config>>() {
            Some(c) => c,
            None => {
                return ready(Err(actix_web::error::ErrorInternalServerError(
                    "Server configurations not loaded",
                )))
            }
        };

        // 1. Try to extract from Authorization header
        let mut token_str = req
            .headers()
            .get("Authorization")
            .and_then(|h| h.to_str().ok())
            .and_then(|h| {
                if h.starts_with("Bearer ") {
                    Some(h[7..].to_string())
                } else {
                    None
                }
            });

        // 2. Try to extract from Cookie if header is missing
        if token_str.is_none() {
            token_str = req.cookie("token").map(|c| c.value().to_string());
        }

        let token = match token_str {
            Some(t) => t,
            None => return ready(Err(AuthError::MissingToken.into())),
        };

        let validation = Validation::default();
        let decoded = decode::<UserClaims>(
            &token,
            &DecodingKey::from_secret(config.jwt_secret.as_bytes()),
            &validation,
        );

        match decoded {
            Ok(token_data) => ready(Ok(token_data.claims)),
            Err(_) => ready(Err(AuthError::InvalidToken.into())),
        }
    }
}

// Password hashing helpers
pub fn hash_password(password: &str) -> Result<String, argon2::password_hash::Error> {
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = Argon2::default();
    let password_hash = argon2.hash_password(password.as_bytes(), &salt)?.to_string();
    Ok(password_hash)
}

pub fn verify_password(password: &str, password_hash: &str) -> bool {
    let parsed_hash = match PasswordHash::new(password_hash) {
        Ok(h) => h,
        Err(_) => return false,
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed_hash)
        .is_ok()
}

// JWT Generation
pub fn generate_token(
    user_id: &str,
    username: &str,
    role: &str,
    config: &Config,
) -> Result<String, jsonwebtoken::errors::Error> {
    let expiration = Utc::now()
        .checked_add_signed(Duration::hours(config.jwt_expiration_hours))
        .expect("valid timestamp")
        .timestamp();

    let claims = UserClaims {
        sub: user_id.to_string(),
        username: username.to_string(),
        role: role.to_string(),
        exp: expiration,
    };

    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(config.jwt_secret.as_bytes()),
    )
}

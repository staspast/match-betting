use std::env;
use serde::Deserialize;

#[derive(Clone, Deserialize)]
pub struct EspnConfig {
    pub api_url: String,
}

#[derive(Clone, Deserialize)]
pub struct TournamentConfig {
    pub code: String,
    pub id: String,
    pub dates: String,
}

#[derive(Clone, Deserialize)]
pub struct TomlConfig {
    pub espn: EspnConfig,
    pub tournaments: Vec<TournamentConfig>,
}

#[derive(Clone)]
pub struct Config {
    pub database_url: String,
    pub jwt_secret: String,
    pub jwt_expiration_hours: i64,
    pub host: String,
    pub port: u16,
    pub espn_api_url: String,
    pub tournaments: Vec<TournamentConfig>,
}

impl Config {
    pub fn from_env() -> Self {
        dotenvy::dotenv().ok();

        let database_url = env::var("DATABASE_URL")
            .unwrap_or_else(|_| "sqlite://predictor.db".to_string());
        
        let jwt_secret = env::var("JWT_SECRET")
            .unwrap_or_else(|_| "super_secret_unbreakable_key_2026_predictor".to_string());

        let jwt_expiration_hours = env::var("JWT_EXPIRATION_HOURS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(168); // 7 days default

        let host = env::var("HOST").unwrap_or_else(|_| "127.0.0.1".to_string());
        let port = env::var("PORT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(8080);

        let toml_content = std::fs::read_to_string("config.toml")
            .or_else(|_| std::fs::read_to_string("backend/config.toml"))
            .unwrap_or_else(|e| {
                panic!("Failed to read config.toml or backend/config.toml: {}", e);
            });
        
        let toml_config: TomlConfig = toml::from_str(&toml_content)
            .expect("Failed to parse config.toml");

        Self {
            database_url,
            jwt_secret,
            jwt_expiration_hours,
            host,
            port,
            espn_api_url: toml_config.espn.api_url,
            tournaments: toml_config.tournaments,
        }
    }
}

use actix_cors::Cors;
use actix_web::{web, App, HttpServer};
use std::io;

mod auth;
mod config;
mod db;
mod handlers;
mod models;
mod scoring;
mod seed;

use config::Config;

#[actix_web::main]
async fn main() -> io::Result<()> {
    // Initialize logging
    std::env::set_var("RUST_LOG", "actix_web=info,info");
    env_logger::init();

    // 1. Load Configurations
    let config = Config::from_env();
    let host = config.host.clone();
    let port = config.port;

    // 2. Initialize Database & Run Migrations
    println!("Connecting to database and running migrations: {}", config.database_url);
    let pool = match db::init_db(&config.database_url).await {
        Ok(p) => p,
        Err(e) => {
            eprintln!("Failed to initialize database: {}", e);
            std::process::exit(1);
        }
    };

    // 3. Seed Database
    println!("Seeding database with default tournaments...");
    if let Err(e) = seed::seed_database(&pool, &config).await {
        eprintln!("Failed to seed database: {}", e);
        std::process::exit(1);
    }

    println!("Starting REST API server at http://{}:{}", host, port);

    // 4. Start HTTP Server
    HttpServer::new(move || {
        let cors = Cors::default()
            .allow_any_origin() // Replace with specific frontend URL in production
            .allowed_methods(vec!["GET", "POST", "PUT", "OPTIONS"])
            .allowed_headers(vec![
                actix_web::http::header::AUTHORIZATION,
                actix_web::http::header::CONTENT_TYPE,
                actix_web::http::header::ACCEPT,
            ])
            .supports_credentials()
            .max_age(3600);

        App::new()
            .wrap(cors)
            .app_data(web::Data::new(pool.clone()))
            .app_data(web::Data::new(config.clone()))
            // Auth endpoints
            .service(
                web::scope("/api/auth")
                    .route("/register", web::post().to(handlers::auth::register))
                    .route("/login", web::post().to(handlers::auth::login))
                    .route("/logout", web::post().to(handlers::auth::logout)),
            )
            .route("/api/users/me", web::get().to(handlers::auth::get_me))
            // Tournaments endpoints
            .route(
                "/api/tournaments",
                web::get().to(handlers::tournaments::list_tournaments),
            )
            .route(
                "/api/tournaments/{tournament_code}/join",
                web::post().to(handlers::tournaments::join_tournament),
            )
            .route(
                "/api/tournaments/{tournament_code}/matches",
                web::get().to(handlers::tournaments::get_tournament_matches),
            )
            .route(
                "/api/tournaments/{tournament_code}/matches/sync",
                web::post().to(handlers::tournaments::sync_matches),
            )
            // Predictions endpoints
            .route(
                "/api/tournaments/{tournament_code}/predictions/me",
                web::get().to(handlers::predictions::get_my_predictions),
            )
            .route(
                "/api/tournaments/{tournament_code}/predictions",
                web::put().to(handlers::predictions::save_predictions),
            )
            .route(
                "/api/tournaments/{tournament_code}/predictions/seal",
                web::post().to(handlers::predictions::seal_round),
            )
            // Leaderboard endpoints
            .route(
                "/api/tournaments/{tournament_code}/leaderboard",
                web::get().to(handlers::leaderboard::get_leaderboard),
            )
            .route(
                "/api/tournaments/{tournament_code}/leaderboard/user/{user_id}",
                web::get().to(handlers::leaderboard::get_user_predictions_detail),
            )
    })
    .bind((host, port))?
    .run()
    .await
}

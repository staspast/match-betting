use serde::{Deserialize, Serialize};

// Database Entity mappings
#[derive(Debug, Serialize, Deserialize)]
pub struct Tournament {
    pub id: String,
    pub name: String,
    pub code: String,
    pub tournament_type: String, // 'bracket' or 'league' (renamed db field type to avoid Rust keyword)
    pub status: String,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Round {
    pub id: String,
    pub tournament_id: String,
    pub code: String,
    pub name: String,
    pub sequence_number: i32,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Match {
    pub id: i32,
    pub tournament_id: String,
    pub round_id: String,
    pub round_code: String, // Joined from rounds
    pub group_name: Option<String>,
    pub home_team: String,
    pub away_team: String,
    pub kickoff_time: String,
    pub done: i32, // 0 or 1 in SQLite
    pub home_score: Option<i32>,
    pub away_score: Option<i32>,
    pub winner_code: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Prediction {
    pub id: String,
    pub user_id: String,
    pub match_id: i32,
    pub home_score: i32,
    pub away_score: i32,
    pub advance_team: Option<String>,
    pub updated_at: String,
}

// API Request/Response Payloads
#[derive(Debug, Deserialize)]
pub struct RegisterRequest {
    pub username: String,
    pub email: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct LoginResponse {
    pub token: String,
    pub user: UserProfile,
}

#[derive(Debug, Serialize)]
pub struct UserProfile {
    pub id: String,
    pub username: String,
    pub role: String,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct MatchPredictionInput {
    pub match_id: i32,
    pub home_score: i32,
    pub away_score: i32,
    pub advance_team: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SealRoundInput {
    pub round_code: String,
}

#[derive(Debug, Serialize)]
pub struct TournamentPredictionsResponse {
    pub predictions: Vec<MatchPredictionInput>,
    pub sealed_rounds: Vec<String>, // List of round_codes
}

#[derive(Debug, Serialize, Clone)]
pub struct LeaderboardEntry {
    pub rank: i32,
    pub user_id: String,
    pub username: String,
    pub sealed_rounds: Vec<String>,
    pub round_points: std::collections::HashMap<String, i32>,
    pub total_points: i32,
}

#[derive(Debug, Serialize)]
pub struct DetailedUserPrediction {
    pub match_id: i32,
    pub home_score: Option<i32>, // Masked as null if not locked/sealed
    pub away_score: Option<i32>,
    pub advance_team: Option<String>,
    pub locked: bool,
}

#[derive(Debug, Serialize)]
pub struct UserPredictionsDetailResponse {
    pub user_id: String,
    pub username: String,
    pub predictions: Vec<DetailedUserPrediction>,
}

// Shared ESPN API response models
#[derive(serde::Deserialize, Clone)]
pub struct EspnStatusType {
    pub completed: bool,
    pub state: String,
}
#[derive(serde::Deserialize, Clone)]
pub struct EspnStatus {
    #[serde(rename = "type")]
    pub status_type: EspnStatusType,
}
#[derive(serde::Deserialize, Clone)]
pub struct EspnTeam {
    pub abbreviation: Option<String>,
    #[serde(rename = "displayName")]
    pub display_name: Option<String>,
}
#[derive(serde::Deserialize, Clone)]
pub struct EspnCompetitor {
    #[serde(rename = "homeAway")]
    pub home_away: String,
    pub score: String,
    pub team: EspnTeam,
    pub winner: Option<bool>,
}
#[derive(serde::Deserialize, Clone)]
pub struct EspnCompetition {
    pub status: EspnStatus,
    pub competitors: Vec<EspnCompetitor>,
}
#[derive(serde::Deserialize, Clone)]
pub struct EspnEvent {
    pub competitions: Vec<EspnCompetition>,
    pub date: String,
}
#[derive(serde::Deserialize, Clone)]
pub struct EspnCalendarEntry {
    pub label: String,
    pub value: String,
    #[serde(rename = "startDate")]
    pub start_date: String,
    #[serde(rename = "endDate")]
    pub end_date: String,
}
#[derive(serde::Deserialize, Clone)]
pub struct EspnCalendar {
    pub entries: Option<Vec<EspnCalendarEntry>>,
}
#[derive(serde::Deserialize, Clone)]
pub struct EspnLeague {
    pub id: String,
    pub name: String,
    pub slug: String,
    pub calendar: Option<Vec<EspnCalendar>>,
}
#[derive(serde::Deserialize, Clone)]
pub struct EspnScoreboard {
    pub leagues: Option<Vec<EspnLeague>>,
    pub events: Option<Vec<EspnEvent>>,
}


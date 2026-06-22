use sqlx::{SqlitePool, Row};
use chrono::{Utc, DateTime, Datelike};
use uuid::Uuid;
use crate::models::{EspnScoreboard, EspnCalendarEntry};

struct ParsedMatch {
    kickoff_time: String,
    home_team: String,
    away_team: String,
    group_name: Option<String>,
    done: i32,
    home_score: Option<i32>,
    away_score: Option<i32>,
    winner_code: Option<String>,
    round_code: String,
}

fn get_team_group(team: &str) -> Option<String> {
    match team {
        "MEX" | "RSA" | "KOR" | "CZE" => Some("A".to_string()),
        "CAN" | "BIH" | "QAT" | "SUI" => Some("B".to_string()),
        "BRA" | "MAR" | "HAI" | "SCO" => Some("C".to_string()),
        "USA" | "PAR" | "AUS" | "TUR" => Some("D".to_string()),
        "GER" | "CUW" | "CIV" | "ECU" => Some("E".to_string()),
        "NED" | "JPN" | "SWE" | "TUN" => Some("F".to_string()),
        "BEL" | "EGY" | "IRN" | "NZL" => Some("G".to_string()),
        "ESP" | "CPV" | "KSA" | "URU" => Some("H".to_string()),
        "FRA" | "SEN" | "IRQ" | "NOR" => Some("I".to_string()),
        "ARG" | "ALG" | "AUT" | "JOR" => Some("J".to_string()),
        "POR" | "COD" | "UZB" | "COL" => Some("K".to_string()),
        "ENG" | "CRO" | "GHA" | "PAN" => Some("L".to_string()),
        _ => None
    }
}


fn resolve_round_code_dynamic(kickoff: DateTime<Utc>, calendar_entries: &[EspnCalendarEntry]) -> String {
    for entry in calendar_entries {
        let Some(start_dt) = DateTime::parse_from_rfc3339(&entry.start_date).ok().map(|dt| dt.with_timezone(&Utc)) else { continue; };
        let Some(end_dt) = DateTime::parse_from_rfc3339(&entry.end_date).ok().map(|dt| dt.with_timezone(&Utc)) else { continue; };
        
        if kickoff >= start_dt && kickoff <= end_dt {
            let label_lower = entry.label.to_lowercase();
            if label_lower.contains("group") {
                let total_duration = end_dt.signed_duration_since(start_dt);
                let duration_since_start = kickoff.signed_duration_since(start_dt);
                let fraction = duration_since_start.num_seconds() as f64 / total_duration.num_seconds() as f64;
                if fraction < 1.0 / 3.0 {
                    return "G1".to_string();
                } else if fraction < 2.0 / 3.0 {
                    return "G2".to_string();
                } else {
                    return "G3".to_string();
                }
            } else if label_lower.contains("32") {
                return "KO1".to_string();
            } else if label_lower.contains("16") {
                return "KO2".to_string();
            } else if label_lower.contains("quarter") {
                return "KO3".to_string();
            } else if label_lower.contains("semi") {
                return "KO4".to_string();
            } else if label_lower.contains("3rd") || label_lower.contains("third") || label_lower.contains("final") {
                return "KO5".to_string();
            }
        }
    }
    // Fallback based on hardcoded dates
    let month = kickoff.month();
    let day = kickoff.day();
    if month == 6 {
        if day < 18 { "G1".to_string() }
        else if day < 24 { "G2".to_string() }
        else if day < 28 { "G3".to_string() }
        else { "KO1".to_string() }
    } else {
        if day < 4 { "KO1".to_string() }
        else if day < 8 { "KO2".to_string() }
        else if day < 13 { "KO3".to_string() }
        else if day < 17 { "KO4".to_string() }
        else { "KO5".to_string() }
    }
}

fn translate_round_name(code: &str) -> &'static str {
    match code {
        "G1" => "1-й тур групи",
        "G2" => "2-й тур групи",
        "G3" => "3-й тур групи",
        "KO1" => "1/16 фіналу",
        "KO2" => "1/8 фіналу",
        "KO3" => "1/4 фіналу",
        "KO4" => "Півфінали",
        "KO5" => "Фінал і 3-є місце",
        _ => "Невідомий раунд",
    }
}

fn clean_team_code(abbr: Option<String>, name: Option<String>, default: &str) -> String {
    let raw = abbr.or(name).unwrap_or_else(|| default.to_string());
    let val = raw.trim().to_uppercase();

    // Check for Winner of match placeholders: e.g. "WINNER OF MATCH 73" -> "W73"
    if val.contains("WINNER MATCH") || val.contains("WINNER OF MATCH") || (val.starts_with('W') && val.len() <= 4) {
        let num_chars: String = val.chars().filter(|c| c.is_ascii_digit()).collect();
        if let Ok(n) = num_chars.parse::<i32>() {
            return format!("W{}", n);
        }
    }

    // Check for Loser of match placeholders: e.g. "LOSER OF MATCH 101" -> "L101"
    if val.contains("LOSER MATCH") || val.contains("LOSER OF MATCH") || (val.starts_with('L') && val.len() <= 4) {
        let num_chars: String = val.chars().filter(|c| c.is_ascii_digit()).collect();
        if let Ok(n) = num_chars.parse::<i32>() {
            return format!("L{}", n);
        }
    }

    // Check for Group placements: e.g. "1ST GROUP A" or "WINNER GROUP A" -> "1A"
    if val.contains("1ST GROUP") || val.contains("WINNER GROUP") || val.contains("1ST PLACE GROUP") {
        if let Some(c) = val.chars().last() {
            if c.is_ascii_alphabetic() {
                return format!("1{}", c);
            }
        }
    }
    if val.contains("2ND GROUP") || val.contains("RUNNER-UP GROUP") || val.contains("2ND PLACE GROUP") {
        if let Some(c) = val.chars().last() {
            if c.is_ascii_alphabetic() {
                return format!("2{}", c);
            }
        }
    }
    if val.contains("3RD GROUP") || val.contains("3RD PLACE GROUP") {
        if let Some(c) = val.chars().last() {
            if c.is_ascii_alphabetic() {
                return format!("3rd_1{}", c);
            }
        }
    }

    // Fallback abbreviations: e.g. "WINNER A" -> "1A"
    if val.starts_with("WINNER ") && val.len() == 8 {
        let g = &val[7..];
        return format!("1{}", g);
    }
    if val.starts_with("RUNNER ") && val.len() == 8 {
        let g = &val[7..];
        return format!("2{}", g);
    }

    if val.len() == 3 {
        return val;
    }

    val.chars().take(10).collect()
}

pub async fn seed_database(pool: &SqlitePool, config: &crate::config::Config) -> Result<(), sqlx::Error> {
    for t_conf in &config.tournaments {
        // Check if tournament already exists
        let row = sqlx::query("SELECT COUNT(*) FROM tournaments WHERE code = ?")
            .bind(&t_conf.code)
            .fetch_one(pool)
            .await?;
        let exists: i64 = row.get(0);

        if exists > 0 {
            println!("Tournament {} already exists in database, skipping seed.", t_conf.code);
            continue;
        }

        let url = format!("{}{}/scoreboard?dates={}", config.espn_api_url, t_conf.id, t_conf.dates);
        println!("Seeding tournament {} from ESPN API: {}", t_conf.code, url);

        let scoreboard = match fetch_espn_scores(&url).await {
            Ok(s) => s,
            Err(e) => {
                eprintln!("CRITICAL ERROR: Failed to fetch tournament {} matches from ESPN: {}. Seeding aborted.", t_conf.code, e);
                return Err(sqlx::Error::Protocol(format!("ESPN Fetch error: {}", e).into()));
            }
        };

        let league_name = scoreboard.leagues.as_ref()
            .and_then(|l| l.first())
            .map(|l| l.name.clone())
            .unwrap_or_else(|| format!("Tournament {}", t_conf.code));

        let tournament_id = Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO tournaments (id, name, code, type, status) VALUES (?, ?, ?, 'bracket', 'active')")
            .bind(&tournament_id)
            .bind(&league_name)
            .bind(&t_conf.code)
            .execute(pool)
            .await?;

        // Seed default rounds structure
        let rounds = vec![
            ("G1", translate_round_name("G1"), 1),
            ("G2", translate_round_name("G2"), 2),
            ("G3", translate_round_name("G3"), 3),
            ("KO1", translate_round_name("KO1"), 4),
            ("KO2", translate_round_name("KO2"), 5),
            ("KO3", translate_round_name("KO3"), 6),
            ("KO4", translate_round_name("KO4"), 7),
            ("KO5", translate_round_name("KO5"), 8),
        ];

        for (code, name, seq) in rounds {
            let round_id = Uuid::new_v4().to_string();
            sqlx::query("INSERT INTO rounds (id, tournament_id, code, name, sequence_number) VALUES (?, ?, ?, ?, ?)")
                .bind(&round_id)
                .bind(&tournament_id)
                .bind(code)
                .bind(name)
                .bind(seq)
                .execute(pool)
                .await?;
        }

        // Fetch round UUID mappings
        let db_rounds = sqlx::query("SELECT id, code FROM rounds WHERE tournament_id = ?")
            .bind(&tournament_id)
            .fetch_all(pool)
            .await?;

        let get_round_uuid = |code: &str| -> String {
            db_rounds.iter()
                .find(|r| r.get::<String, _>("code") == code)
                .map(|r| r.get::<String, _>("id"))
                .unwrap_or_default()
        };

        let calendar_entries: Vec<EspnCalendarEntry> = scoreboard.leagues.as_ref()
            .and_then(|l| l.first())
            .and_then(|l| l.calendar.as_ref())
            .and_then(|c| c.first())
            .and_then(|c| c.entries.clone())
            .unwrap_or_default();

        let events = scoreboard.events.unwrap_or_default();
        let mut parsed_matches = Vec::new();

        for ev in events {
            let Some(comp) = ev.competitions.first() else { continue; };
            let comps = &comp.competitors;
            let Some(home_comp) = comps.iter().find(|c| c.home_away == "home") else { continue; };
            let Some(away_comp) = comps.iter().find(|c| c.home_away == "away") else { continue; };

            let home_team = clean_team_code(
                home_comp.team.abbreviation.clone(),
                home_comp.team.display_name.clone(),
                "TBD"
            );
            let away_team = clean_team_code(
                away_comp.team.abbreviation.clone(),
                away_comp.team.display_name.clone(),
                "TBD"
            );

            // Parse date
            let kickoff = match DateTime::parse_from_rfc3339(&ev.date) {
                Ok(dt) => dt.with_timezone(&Utc),
                Err(_) => {
                    eprintln!("Warning: Failed to parse kickoff time {} for event, skipping match.", ev.date);
                    continue;
                }
            };

            let round_code = resolve_round_code_dynamic(kickoff, &calendar_entries);
            let group_name = if round_code.starts_with('G') {
                get_team_group(&home_team).or_else(|| get_team_group(&away_team))
            } else {
                None
            };

            let done = comp.status.status_type.completed && comp.status.status_type.state == "post";
            let (home_score, away_score, winner_code) = if done {
                let hs: i32 = home_comp.score.parse().unwrap_or(0);
                let as_score: i32 = away_comp.score.parse().unwrap_or(0);
                
                let winner = if hs > as_score {
                    Some(home_team.clone())
                } else if as_score > hs {
                    Some(away_team.clone())
                } else {
                    if home_comp.winner == Some(true) {
                        Some(home_comp.team.abbreviation.clone().unwrap_or_default())
                    } else if away_comp.winner == Some(true) {
                        Some(away_comp.team.abbreviation.clone().unwrap_or_default())
                    } else {
                        None
                    }
                };
                (Some(hs), Some(as_score), winner)
            } else {
                (None, None, None)
            };

            parsed_matches.push(ParsedMatch {
                kickoff_time: ev.date.clone(),
                home_team,
                away_team,
                group_name,
                done: if done { 1 } else { 0 },
                home_score,
                away_score,
                winner_code,
                round_code,
            });
        }

        // Sort chronologically to assign sequential IDs
        parsed_matches.sort_by(|a, b| {
            a.kickoff_time.cmp(&b.kickoff_time)
                .then_with(|| a.home_team.cmp(&b.home_team))
        });

        // Insert into database
        for (idx, m) in parsed_matches.iter().enumerate() {
            let match_id = (idx + 1) as i32;
            let round_id = get_round_uuid(&m.round_code);

            sqlx::query(
                "INSERT INTO matches (id, tournament_id, round_id, group_name, home_team, away_team, kickoff_time, done, home_score, away_score, winner_code) 
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            )
            .bind(match_id)
            .bind(&tournament_id)
            .bind(&round_id)
            .bind(&m.group_name)
            .bind(&m.home_team)
            .bind(&m.away_team)
            .bind(&m.kickoff_time)
            .bind(m.done)
            .bind(m.home_score)
            .bind(m.away_score)
            .bind(&m.winner_code)
            .execute(pool)
            .await?;
        }

        println!("Tournament {} seeded dynamically with {} matches!", t_conf.code, parsed_matches.len());
    }

    Ok(())
}

async fn fetch_espn_scores(url: &str) -> Result<EspnScoreboard, reqwest::Error> {
    let client = reqwest::Client::new();
    client.get(url).send().await?.json::<EspnScoreboard>().await
}

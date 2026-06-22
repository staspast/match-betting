# Specification & Realization Plan: Rust Generic Backend Migration
## Generic Tournament Predictor

This document outlines the design specification and step-by-step realization plan to migrate the prediction project to a centralized REST API backend written in Rust using `actix-web`. The database schema is fully generic to support multiple concurrent tournaments (e.g., FIFA World Cup 2026, Premier League, Serie A, Champions League).

---

## 1. Executive Summary & Architecture Overview

### Current State
* **Frontend**: Static single-page application (`index.html` + `i18n.js`) hosted on GitHub Pages.
* **Storage**: Browser `localStorage` holds the user's active predictions and sealed rounds.
* **Collaboration**: No central database. Users generate base64-encoded coupon strings (`FIFA26C|...`) representing their predictions. These codes are manually shared (via text/PDF) and copy-pasted into a local leaderboard text input, which parses them and builds a leaderboard on the fly in the browser.
* **Results Sync**: Direct client-side calls to the ESPN scoreboards API.

### Target State
* **Backend**: An asynchronous REST API built in Rust using **Actix-web** and **SQLx**.
* **Database**: **SQLite** (default recommended for easy deployment and lightweight hobby scale) or **PostgreSQL** (production option).
* **Multi-Tournament Architecture**: The database handles multiple tournaments, each with its own teams, rounds/stages, matches, predictions, and leaderboard.
* **Authentication**: Proper user registration and login with secure password hashing (**Argon2id**) and stateless session authentication via **JWTs** stored in HTTP-only, secure, SameSite cookies.
* **Results Sync**: Triggered on the backend (cron job or Admin-initiated) for each active tournament.
* **Gameplay Integrity**: Predictions for a match are locked 10 minutes prior to kickoff. Sealed predictions of other users are hidden until after kickoff to prevent plagiarism.

### Architecture Topology
```mermaid
graph TD
    User([User Browser]) -->|HTTPS / API Requests| Nginx[Nginx Reverse Proxy]
    Nginx -->|Proxy Pass /api| Actix[Actix-web Rust App]
    Nginx -->|Static Files| Static[Frontend Static SPA]
    Actix -->|JWT Verification & Auth| Auth[Argon2id / Token Service]
    Actix -->|Async SQL Queries| DB[(SQLite / PostgreSQL)]
    Actix -->|Fetch Scores| ESPN[ESPN / External APIs]
```

---

## 2. Generic Database Schema Design

We will use a relational database model. Below are the table definitions (using PostgreSQL syntax, compatible with SQLite with minor data type adaptations like `INTEGER` for primary keys and `TEXT` for timestamps/UUIDs).

```mermaid
erDiagram
    USERS {
        uuid id PK
        string username
        string email
        string password_hash
        string role
    }
    TOURNAMENTS {
        uuid id PK
        string name
        string code UK
        string type
        string status
    }
    TOURNAMENT_PARTICIPANTS {
        uuid tournament_id PK, FK
        uuid user_id PK, FK
    }
    ROUNDS {
        uuid id PK
        uuid tournament_id FK
        string code
        string name
        integer sequence_number
    }
    MATCHES {
        serial id PK
        uuid tournament_id FK
        uuid round_id FK
        string group_name
        string home_team
        string away_team
        timestamp kickoff_time
        boolean done
        integer home_score
        integer away_score
        string winner_code
    }
    PREDICTIONS {
        uuid id PK
        uuid user_id FK
        integer match_id FK
        integer home_score
        integer away_score
        string advance_team
    }
    SEALED_ROUNDS {
        uuid user_id PK, FK
        uuid round_id PK, FK
        timestamp sealed_at
    }

    USERS ||--o{ TOURNAMENT_PARTICIPANTS : participates
    TOURNAMENTS ||--o{ TOURNAMENT_PARTICIPANTS : has
    TOURNAMENTS ||--o{ ROUNDS : contains
    TOURNAMENTS ||--o{ MATCHES : has
    ROUNDS ||--o{ MATCHES : groups
    USERS ||--o{ PREDICTIONS : makes
    MATCHES ||--o{ PREDICTIONS : receives
    USERS ||--o{ SEALED_ROUNDS : seals
    ROUNDS ||--o{ SEALED_ROUNDS : sealed
```

### 2.1 Users Table (`users`)
Stores user accounts, credentials, and roles.
```sql
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username VARCHAR(50) UNIQUE NOT NULL,
    email VARCHAR(100) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) DEFAULT 'user' NOT NULL, -- 'user', 'admin'
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE INDEX idx_users_username ON users(username);
```

### 2.2 Tournaments Table (`tournaments`)
Stores different tournaments (e.g., FIFA World Cup 2026, Premier League, Champions League).
```sql
CREATE TABLE tournaments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) UNIQUE NOT NULL, -- e.g., 'FIFA World Cup 2026'
    code VARCHAR(20) UNIQUE NOT NULL,  -- e.g., 'wc2026', 'pl2026' (used in URL paths)
    type VARCHAR(20) DEFAULT 'league' NOT NULL, -- 'bracket' (tournament tree), 'league' (round-robin)
    status VARCHAR(20) DEFAULT 'active' NOT NULL, -- 'active', 'completed', 'hidden'
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE INDEX idx_tournaments_code ON tournaments(code);
```

### 2.3 Tournament Participants Table (`tournament_participants`)
Tracks which users are participating in which tournament predictions.
```sql
CREATE TABLE tournament_participants (
    tournament_id UUID NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    PRIMARY KEY (tournament_id, user_id)
);
```

### 2.4 Rounds Table (`rounds`)
Defines the prediction rounds (e.g. `G1`, `G2`, `G3` for World Cup, or `W1` to `W38` for leagues).
```sql
CREATE TABLE rounds (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tournament_id UUID NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    code VARCHAR(20) NOT NULL, -- e.g., 'G1', 'KO1', 'W1'
    name VARCHAR(100) NOT NULL, -- e.g., '1-й тур групи', 'Matchday 1'
    sequence_number INTEGER NOT NULL, -- Determines order for round-by-round locks (1, 2, 3...)
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT unique_tournament_round_code UNIQUE (tournament_id, code)
);

CREATE INDEX idx_rounds_tournament_id ON rounds(tournament_id);
```

### 2.5 Matches Table (`matches`)
Stores matches belonging to a specific tournament and round.
```sql
CREATE TABLE matches (
    id SERIAL PRIMARY KEY,
    tournament_id UUID NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    round_id UUID NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    group_name VARCHAR(10), -- 'A' to 'L' (NULL for knockout matches or round-robin leagues)
    home_team VARCHAR(50) NOT NULL, -- e.g., 'MEX' or 'Arsenal'
    away_team VARCHAR(50) NOT NULL, -- e.g., 'RSA' or 'Chelsea'
    kickoff_time TIMESTAMP WITH TIME ZONE NOT NULL,
    done BOOLEAN DEFAULT FALSE NOT NULL,
    home_score INTEGER, -- Actual home score
    away_score INTEGER, -- Actual away score
    winner_code VARCHAR(50), -- Actual team code that advanced (resolves draws for bracket tournament shootouts)
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE INDEX idx_matches_tournament_id ON matches(tournament_id);
CREATE INDEX idx_matches_round_id ON matches(round_id);
```

### 2.6 Predictions Table (`predictions`)
Stores match predictions for each user.
```sql
CREATE TABLE predictions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    home_score INTEGER NOT NULL,
    away_score INTEGER NOT NULL,
    advance_team VARCHAR(50), -- Selected team to advance (required for bracket matches if home_score == away_score)
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT unique_user_match_prediction UNIQUE (user_id, match_id)
);

CREATE INDEX idx_predictions_user_id ON predictions(user_id);
CREATE INDEX idx_predictions_match_id ON predictions(match_id);
```

### 2.7 Sealed Rounds Table (`sealed_rounds`)
Tracks which rounds have been finalized (locked) by which users.
```sql
CREATE TABLE sealed_rounds (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    round_id UUID NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    sealed_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    PRIMARY KEY (user_id, round_id)
);

CREATE INDEX idx_sealed_rounds_user_id ON sealed_rounds(user_id);
```

---

## 3. REST API Specification

All request/response payloads use JSON format. If authenticated via cookie-based JWTs, client requests transmit the JWT token inside an `Authorization` header (`Bearer <token>`) or as a secure HttpOnly cookie `token`.

### 3.1 Authentication Endpoints

#### `POST /api/auth/register`
Creates a new user account.
* **Request Body**:
  ```json
  {
    "username": "john_doe",
    "email": "john@example.com",
    "password": "StrongPassword123"
  }
  ```
* **Success Response (`201 Created`)**:
  ```json
  {
    "message": "User registered successfully",
    "user_id": "e845c43d-db2e-4b47-b86a-7027bc995c02"
  }
  ```

#### `POST /api/auth/login`
Authenticates a user and sets the JWT cookie or returns a token.
* **Request Body**:
  ```json
  {
    "username": "john_doe",
    "password": "StrongPassword123"
  }
  ```
* **Success Response (`200 OK`)**:
  ```json
  {
    "token": "eyJhbGciOi...",
    "user": {
      "id": "e845c43d-db2e-4b47-b86a-7027bc995c02",
      "username": "john_doe",
      "role": "user"
    }
  }
  ```

#### `POST /api/auth/logout`
Clears the session cookie on the user client.
* **Success Response (`200 OK`)**:
  ```json
  { "message": "Successfully logged out" }
  ```

#### `GET /api/users/me` (Authenticated)
Retrieves the logged-in user profile details.
* **Success Response (`200 OK`)**:
  ```json
  {
    "id": "e845c43d-db2e-4b47-b86a-7027bc995c02",
    "username": "john_doe",
    "email": "john@example.com",
    "role": "user"
  }
  ```

---

### 3.2 Tournaments & Matches Endpoints

#### `GET /api/tournaments`
Lists all tournaments available for predictions.
* **Success Response (`200 OK`)**:
  ```json
  [
    {
      "id": "703d1544-774f-4ee7-9f79-c5c8ff75949a",
      "name": "FIFA World Cup 2026",
      "code": "wc2026",
      "type": "bracket",
      "status": "active"
    },
    {
      "id": "18402db3-43ef-4eef-b0a7-a9a35e80fa9e",
      "name": "Premier League 2026/2027",
      "code": "pl2026",
      "type": "league",
      "status": "active"
    }
  ]
  ```

#### `POST /api/tournaments/{tournament_code}/join` (Authenticated)
Registers the logged-in user to participate in the specified tournament.
* **Success Response (`200 OK`)**:
  ```json
  { "message": "Successfully joined tournament pl2026" }
  ```

#### `GET /api/tournaments/{tournament_code}/matches`
Lists all matches of a specific tournament, including kickoff dates, associated rounds, and scores.
* **Success Response (`200 OK`)**:
  ```json
  [
    {
      "id": 1,
      "round_code": "G1",
      "group_name": "A",
      "home_team": "MEX",
      "away_team": "RSA",
      "kickoff_time": "2026-06-11T16:00:00Z",
      "done": true,
      "home_score": 2,
      "away_score": 0,
      "winner_code": null
    },
    ...
  ]
  ```

#### `POST /api/tournaments/{tournament_code}/matches/sync` (Admin Only)
Triggers background synchronization of match results for a tournament from an external API (e.g. ESPN Scoreboards, Football-Data.org).
* **Success Response (`200 OK`)**:
  ```json
  {
    "message": "Sync completed for pl2026",
    "updated_matches_count": 10
  }
  ```

#### `PUT /api/matches/{id}` (Admin Only)
Manually updates the final score and winner status of a specific match.
* **Request Body**:
  ```json
  {
    "home_score": 1,
    "away_score": 1,
    "winner_code": "MEX",
    "done": true
  }
  ```
* **Success Response (`200 OK`)**:
  ```json
  { "message": "Match updated successfully" }
  ```

---

### 3.3 Predictions Endpoints

#### `GET /api/tournaments/{tournament_code}/predictions/me` (Authenticated)
Retrieves the logged-in user's predictions and sealed round IDs for the specified tournament.
* **Success Response (`200 OK`)**:
  ```json
  {
    "predictions": [
      {
        "match_id": 1,
        "home_score": 2,
        "away_score": 1,
        "advance_team": null
      }
    ],
    "sealed_rounds": ["G1"]
  }
  ```

#### `PUT /api/tournaments/{tournament_code}/predictions` (Authenticated)
Saves/updates draft predictions for multiple matches in a tournament.
* **Request Validation**:
  * For each prediction, verifies that the match belongs to the tournament.
  * Verifies that the match's kickoff time is at least 10 minutes in the future.
  * Verifies that the match's round is not yet sealed.
* **Request Body**:
  ```json
  [
    {
      "match_id": 21,
      "home_score": 2,
      "away_score": 0,
      "advance_team": null
    },
    {
      "match_id": 73,
      "home_score": 1,
      "away_score": 1,
      "advance_team": "MEX"
    }
  ]
  ```
* **Success Response (`200 OK`)**:
  ```json
  { "message": "Predictions updated successfully" }
  ```

#### `POST /api/tournaments/{tournament_code}/predictions/seal` (Authenticated)
Seals the user's predictions for a specific round of a tournament.
* **Request Validation**:
  * Verifies all predictions belonging to the target round (e.g. `round_code` = "G1") are filled by the user.
  * Verifies the round has not already been sealed.
  * Verifies sequence progression (user cannot seal round index `N` unless round index `N-1` is already sealed).
* **Request Body**:
  ```json
  {
    "round_code": "G1"
  }
  ```
* **Success Response (`200 OK`)**:
  ```json
  {
    "message": "Round G1 sealed successfully",
    "sealed_at": "2026-06-18T17:34:54Z"
  }
  ```

---

### 3.4 Leaderboard Endpoints

#### `GET /api/tournaments/{tournament_code}/leaderboard`
Returns the global leaderboard ranking for a tournament.
* **Success Response (`200 OK`)**:
  ```json
  [
    {
      "rank": 1,
      "user_id": "e845c43d-db2e-4b47-b86a-7027bc995c02",
      "username": "john_doe",
      "sealed_rounds": ["G1", "G2"],
      "round_points": {
        "G1": 15,
        "G2": 18
      },
      "total_points": 33
    },
    ...
  ]
  ```

#### `GET /api/tournaments/{tournament_code}/leaderboard/user/{user_id}` (Authenticated)
Retrieves the predictions of another user for details view.
* **Anti-Cheat Validation**:
  * Only returns scores for matches that are locked (kickoff time <= 10 minutes from now) OR are part of a round that has been sealed by BOTH the target user and the requesting user.
  * Otherwise, score fields are masked as `null` or hidden to prevent copying.
* **Success Response (`200 OK`)**:
  ```json
  {
    "user_id": "e845c43d-db2e-4b47-b86a-7027bc995c02",
    "username": "john_doe",
    "predictions": [
      {
        "match_id": 1,
        "home_score": 2,
        "away_score": 0,
        "advance_team": null,
        "locked": true
      },
      {
        "match_id": 21,
        "home_score": null, -- Masked due to anti-cheat rules
        "away_score": null,
        "advance_team": null,
        "locked": false
      }
    ]
  }
  ```

---

## 4. Backend Core Logic & Validation Rules

### 4.1 Points Calculation Engine
To calculate the points a user has won for a sealed match prediction:
* **Inputs**: User's predicted home/away scores (`ph`, `pa`) and actual home/away scores (`ah`, `aa`).
* **Algorithm**:
  * **Exact score (3 points)**: `ph == ah && pa == aa`
  * **Goal difference (2 points)**: `(ph - pa) == (ah - aa)` (Includes draws of different values, e.g., predicted 1:1, actual 2:2).
  * **Outcome (1 point)**: `sign(ph - pa) == sign(ah - aa)` (Correct winner/draw, but incorrect difference and score).
  * **Miss (0 points)**: Outcome was predicted incorrectly.

```rust
fn calculate_points(ph: i32, pa: i32, ah: i32, aa: i32) -> i32 {
    if ph == ah && pa == aa {
        return 3;
    }
    let p_diff = ph - pa;
    let a_diff = ah - aa;
    if p_diff == a_diff {
        return 2;
    }
    let p_outcome = p_diff.signum();
    let a_outcome = a_diff.signum();
    if p_outcome == a_outcome {
        return 1;
    }
    0
}
```

### 4.2 Playoff / Bracket Progression Logic
* **Tournament Type Verification**: If `tournaments.type == 'bracket'`, a knockout logic parser recursively simulates group standings and bracket advances based on user prediction choices (matching group ranks or previous match codes e.g. `W73`).
* **Generic Match Scoring**: Scoring predictions remains identical: the backend compares the user score prediction with the actual match ID score regardless of which teams are playing, meaning the scoring engine is universally applicable to leagues (like EPL) and cup tournaments (like Champions League).
* **Advancement on Draw**: For bracket matches, if the predicted score is a draw (`ph == pa`), the user must select an `advance_team`. The backend ensures that the selected team matches one of the two teams playing in that match in the user's simulated bracket.

### 4.3 Lock Verification Middleware
All user prediction updates (`PUT /api/tournaments/{tournament_code}/predictions`) must pass kickoff verification:
```rust
async fn is_match_locked(match_id: i32, db_pool: &Pool<Sqlite>) -> Result<bool, sqlx::Error> {
    let kickoff: DateTime<Utc> = sqlx::query_scalar!(
        "SELECT kickoff_time FROM matches WHERE id = ?",
        match_id
    )
    .fetch_one(db_pool)
    .await?;

    let lock_time = kickoff - Duration::minutes(10);
    Ok(Utc::now() >= lock_time)
}
```

---

## 5. Frontend Integration & UI Refactoring Plan

The user interface should remain a fast-loading SPA but support multi-tournament selection.

### 5.1 Tournament Selector
Add a dropdown or dashboard panel where users can see a list of active tournaments fetched from `/api/tournaments`. Selecting a tournament switches the active context:
* Re-fetches the tournament matches from `/api/tournaments/{tournament_code}/matches`.
* Re-fetches user predictions from `/api/tournaments/{tournament_code}/predictions/me`.
* Re-renders the leaderboard using `/api/tournaments/{tournament_code}/leaderboard`.

### 5.2 Registration & Auth Modal UI
A new auth screen/modal will be introduced:
1. **Interactive Form**: Clean layout with tab switches between Login and Register.
2. **Session handling**: On login success, the client receives the JWT token, stores it, and sets the interface to logged-in state. The user's registered name is automatically bound to the `playerName` field.

### 5.3 Replacing Local Storage Synchronizers
We will replace code in `index.html`:
* **Saving draft predictions**: Instead of calling `localStorage.setItem('fifa2026predictor', ...)`, the client will perform an asynchronous `PUT /api/tournaments/{tournament_code}/predictions` request with debounced score updates.
* **Sealing**: The `sealRound(roundId)` function will trigger `POST /api/tournaments/{tournament_code}/predictions/seal`, locking the round on the database and triggering UI refresh.
* **Leaderboard rendering**: `renderLeaderboardTable` will call `GET /api/tournaments/{tournament_code}/leaderboard` and parse the JSON response.

### 5.4 i18n Expansion
Add keys to `i18n.js` for tournament choices and authentication labels.
```javascript
const TRANSLATIONS = {
  uk: {
    select_tournament: "Оберіть турнір",
    auth_login: "Увійти",
    auth_register: "Реєстрація",
    auth_username: "Ім'я користувача",
    auth_password: "Пароль",
    auth_email: "Електронна пошта",
    auth_error: "Невірний логін або пароль",
    auth_success: "Вітаємо в системі!",
    // ...
  },
  // English and Polish equivalents
}
```

---

## 6. Implementation & Realization Phases

The migration will be carried out in 7 structured steps.

### Phase 1: Initialize Rust Project & Setup Database
1. Run `cargo new backend` in the project root.
2. Define dependencies in `Cargo.toml`.
3. Create SQL migrations folder under `migrations/` containing tables for: `users`, `tournaments`, `tournament_participants`, `rounds`, `matches`, `predictions`, `sealed_rounds`.
4. Build a database seed script that populates the initial metadata:
   * Insert tournament row for `wc2026` (type = `bracket`) and `pl2026` (type = `league`).
   * Seed the corresponding round configurations and matches (the 104 matches for World Cup 2026, and league schedule for Premier League).

### Phase 2: User Security & Auth Handler
1. Implement the password hasher utility using `argon2`.
2. Configure JWT generation and validation helper.
3. Implement `POST /api/auth/register` and `POST /api/auth/login` handlers.
4. Create an `AuthMiddleware` in Actix-web to authenticate private routes.

### Phase 3: Tournament & Match Services
1. Implement tournament selection routes (`GET /api/tournaments`, `POST /api/tournaments/{tournament_code}/join`).
2. Implement match listing endpoints (`GET /api/tournaments/{tournament_code}/matches`).
3. Build the backend sync pipeline (e.g. ESPN scraper for World Cup, or Football-Data.org API client for Premier League / Serie A / Champions League matches).

### Phase 4: Prediction Submission Engine
1. Implement prediction update routes (`PUT /api/tournaments/{tournament_code}/predictions`).
2. Implement validation constraints (checking kickoff dates and sealed status).
3. Handle penalty shootouts / advancement logic validation for bracket stages.

### Phase 5: Sealing & Leaderboard Calculations
1. Implement `POST /api/tournaments/{tournament_code}/predictions/seal` with sequence validation rules.
2. Implement the point scoring engine on the server.
3. Implement the `GET /api/tournaments/{tournament_code}/leaderboard` route by pre-calculating the sealed round scores for all users.
4. Secure the detail lookup `GET /api/tournaments/{tournament_code}/leaderboard/user/{user_id}` with masking logic.

### Phase 6: Frontend Refactoring & API Hookup
1. Develop the Login/Register modal inside `index.html`.
2. Introduce a "Tournament Selector" component.
3. Replace local-storage operations with HTTP client fetches using the selected tournament code context.
4. Adapt i18n definitions with authentication and tournament labels.

### Phase 7: Verification, Testing & Production Containerization
1. Write integration tests in Rust for points calculation, lock timings, and seal sequences.
2. Create a `Dockerfile` for the Rust backend application.
3. Build a `docker-compose.yml` that wraps the Actix-web service, static web server (Nginx), and database services.

---

## 7. Configuration & Environment Variables

Configure application settings via a `.env` file:
```ini
# Server Setup
HOST=0.0.0.0
PORT=8080
RUST_LOG=info

# Database Setup
DATABASE_URL=sqlite://data/predictor.db

# Security Token Setup
JWT_SECRET=super_secret_unbreakable_key_2026_predictor
JWT_EXPIRATION_HOURS=168

# API Keys for score sync
FOOTBALL_DATA_ORG_API_KEY=your_key_here
```

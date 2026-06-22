# Workspace Customizations & Developer Guide: Match Betting Predictor

Welcome to the **Match Betting Predictor** project. This guide details the code structure, architectural patterns, and development guidelines for this repository. If you are an AI agent or developer extending this codebase, please adhere to these patterns to ensure consistency.

---

## 1. Architectural Design Patterns

This codebase is built using a decoupled client-server architecture, utilizing **Rust (Actix-web)** on the backend and **vanilla HTML5/CSS3/ES6 Modules (ESM)** on the frontend.

### 1.1 Backend: Rust REST API (Actix-web + SQLx + SQLite)
The backend service operates under a stateless REST model using the following design guidelines:
- **Clean Route Delegation**: Routes are registered in [main.rs](file:///home/stas/Projects/match-betting/backend/src/main.rs) and mapped to specific modules under `handlers/`.
- **Database Connection Sharing**: SQLite database connection pools (`SqlitePool`) are initialized on startup and injected using Actix-web shared state (`web::Data<SqlitePool>`). Handlers extract this reference directly in arguments.
- **Stateless JWT Authentication**: Handlers requiring authentication accept a `UserClaims` extractor. The extractor decodes the `Authorization: Bearer <JWT>` header. Sessions are stateless; tokens are not checked against tables on every call unless active status verification is required.
- **Transactional Migrations**: Database schema changes are strictly defined as SQL files under `migrations/` and run automatically on application startup.

### 1.2 Frontend: Native ES6 Modules (ESM) & Decoupled Styling
To keep the footprint minimal and maintain 0 external dependencies, we use the browser's native modular features:
- **Zero Build Tools**: No Webpack, Rollup, npm run builds, or Tailwind compilers. Everything loads natively. The main entrypoint is imported in `index.html` via `<script type="module" src="js/app.js"></script>`.
- **Centralized State Store ([state.js](file:///home/stas/Projects/match-betting/js/state.js))**: Global application states (the loaded matches list, current prediction drafts, active navigation round cursors, and logged-in user profiles) are kept inside a single imported `state` object.
- **Unified Client Fetch Interceptors ([api.js](file:///home/stas/Projects/match-betting/js/api.js))**: All API calls use `apiFetch`. It attaches JWT tokens automatically and dispatches a global custom `"unauthorized"` window event on `401 Unauthorized` responses, signaling pages to route to the login screen.
- **Modular Stylesheets**: Styles are organized into small sheets under `styles/` (design tokens in `variables.css`, grid structures in `layout.css`, buttons/standings cards in `components.css`, and overlays in `modal.css`). A master stylesheet [main.css](file:///home/stas/Projects/match-betting/styles/main.css) loads them via CSS `@import` rules.
- **Render-Only UI Components**: Rendering handlers under `js/ui/` do not persist variables in local scope. They read from the central state store, generate markup, update DOM nodes, and attach actions back to the `_app` orchestrator.

---

## 2. Project Directory Organization

```text
match-betting/
├── docker-compose.yml          # Local developer stack (SQLite database visualizer)
│
├── index.html                  # Main HTML viewport scaffolding
│
├── styles/                     # Modular CSS styling
│   ├── main.css                # Master sheet orchestrator
│   ├── variables.css           # Core themes and variables
│   ├── layout.css              # Main wrapper grids and viewport settings
│   ├── components.css          # Flags, scoreboard cards, progress bar
│   ├── modal.css               # User registration and popup dialogs
│   └── bracket.css             # Playoff grid elements
│
├── js/                         # Vanilla ES6 Modules
│   ├── app.js                  # App lifecycle bootstrap & event listeners
│   ├── config.js               # Tournament rules metadata
│   ├── api.js                  # JWT token-carrying fetch client
│   ├── state.js                # Core reactive state object
│   ├── i18n.js                 # Multi-language translators (UA/EN/PL)
│   ├── scoring.js              # Predictions grading & tie-breaker calculations
│   └── ui/                     # Isolated layout modules
│       ├── auth.js             # Form submittals and toolbar session shifts
│       ├── matches.js          # Standings and group scoreboard widgets
│       ├── brackets.js         # Playoff grid node bindings
│       ├── leaderboard.js      # Player inspectors and comparison modals
│       └── summary.js          # Projected group picks summary outputs
│
└── backend/                    # Rust REST API backend
    ├── src/                    # Source modules
    │   ├── main.rs             # Server bootstrap & router setup
    │   ├── auth.rs             # JWT encoding, decoding, & extractors
    │   ├── db.rs               # Pool initialization & connection helpers
    │   ├── models.rs           # DB and API models
    │   ├── scoring.rs          # Server-side prediction points calculator
    │   ├── seed.rs             # FIFA 2026 ESPN scoreboard scraper/seeder
    │   └── handlers/           # REST Route handlers
    ├── migrations/             # SQL schema migrations
    └── Cargo.toml              # Rust dependency manager configuration
```

---

## 3. General Development Rules

1. **State Consistency**: Do not store local duplicates of `matches`, `scores`, or `currentUser` in individual JS files. Always query or update the central `state` object exported from `js/state.js` to avoid rendering desynchronizations.
2. **API Interaction**: Never invoke `fetch` directly for internal API endpoints. Always use `apiFetch` from `js/api.js` to ensure authentication tokens are correctly handled.
3. **Keep HTML Vanilla and Clean**: Do not embed inline styling tags or raw `<script>` contents inside `index.html`. Structural views must remain in layout pages, styles in `styles/`, and behavior inside modules.
4. **Scoring Integrity**: Match IDs `1-104` map directly to FIFA World Cup 2026 matches. Predictions calculation and knockout trees walk depend on this sequence. Do not alter or break this mapping.

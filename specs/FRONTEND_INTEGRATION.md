# Specification: Frontend API Integration
## FIFA World Cup 2026 Predictor

This document outlines the changes required in the frontend application ([index.html](file:///home/stas/Projects/match-betting/index.html) and [i18n.js](file:///home/stas/Projects/match-betting/i18n.js)) to integrate with the new Rust REST API backend. 

---

## 1. UI Layout & DOM Modifications

### 1.1 Toolbar Redesign
We will replace the manual save/reset inputs in the `<header>` toolbar with authentication controls.

**Before (Line 654-664)**:
```html
<div class="toolbar">
  <div class="lang-switch" role="group" aria-label="Language">
    <button type="button" class="lang-btn active" data-lang="uk" onclick="setLang('uk')">UA</button>
    <button type="button" class="lang-btn" data-lang="en" onclick="setLang('en')">EN</button>
    <button type="button" class="lang-btn" data-lang="pl" onclick="setLang('pl')">PL</button>
  </div>
  <input type="text" id="playerName" placeholder="Твоє ім'я..." maxlength="40">
  <button class="gold" id="btn-coupon" onclick="exportPDF()" data-i18n="btn_coupon">📄 Купон</button>
  <button onclick="saveData()">💾</button>
  <button onclick="resetAll()">🔄</button>
</div>
```

**After**:
```html
<div class="toolbar">
  <div class="lang-switch" role="group" aria-label="Language">
    <button type="button" class="lang-btn active" data-lang="uk" onclick="setLang('uk')">UA</button>
    <button type="button" class="lang-btn" data-lang="en" onclick="setLang('en')">EN</button>
    <button type="button" class="lang-btn" data-lang="pl" onclick="setLang('pl')">PL</button>
  </div>
  
  <!-- Authenticated User Block -->
  <div id="user-info-block" style="display: none; align-items: center; gap: .5rem;">
    <span id="user-display-name" style="font-weight: 600; color: var(--gold);"></span>
    <button type="button" class="sm" onclick="logoutUser()" data-i18n="btn_logout">Вийти</button>
  </div>

  <!-- Guest Authentication Trigger -->
  <button type="button" class="primary sm" id="btn-login-trigger" onclick="openAuthModal()" data-i18n="btn_login">Увійти</button>

  <button class="gold" id="btn-coupon" onclick="exportPDF()" data-i18n="btn_coupon">📄 Купон</button>
</div>
```

### 1.2 Auth Modal Dialog (`#auth-modal`)
Append a modern, overlay-based authentication modal to the end of the `<body>`:
```html
<div id="auth-modal" class="modal-overlay">
  <div class="modal-content auth-card">
    <button class="close-btn" onclick="closeAuthModal()">×</button>
    <div class="auth-tabs">
      <button class="auth-tab-btn active" id="tab-login" onclick="switchAuthTab('login')" data-i18n="auth_tab_login">Вхід</button>
      <button class="auth-tab-btn" id="tab-register" onclick="switchAuthTab('register')" data-i18n="auth_tab_register">Реєстрація</button>
    </div>
    
    <!-- Login Form -->
    <form id="form-login" onsubmit="handleLoginSubmit(event)">
      <div class="form-group">
        <label for="login-username" data-i18n="label_username">Ім'я користувача</label>
        <input type="text" id="login-username" required autocomplete="username">
      </div>
      <div class="form-group">
        <label for="login-password" data-i18n="label_password">Пароль</label>
        <input type="password" id="login-password" required autocomplete="current-password">
      </div>
      <div class="error-msg" id="login-error"></div>
      <button type="submit" class="primary gold block" data-i18n="btn_submit_login">Увійти</button>
    </form>

    <!-- Register Form -->
    <form id="form-register" onsubmit="handleRegisterSubmit(event)" style="display: none;">
      <div class="form-group">
        <label for="reg-username" data-i18n="label_username">Ім'я користувача</label>
        <input type="text" id="reg-username" required autocomplete="username">
      </div>
      <div class="form-group">
        <label for="reg-email" data-i18n="label_email">Електронна пошта</label>
        <input type="email" id="reg-email" required autocomplete="email">
      </div>
      <div class="form-group">
        <label for="reg-password" data-i18n="label_password">Пароль</label>
        <input type="password" id="reg-password" required autocomplete="new-password">
      </div>
      <div class="error-msg" id="reg-error"></div>
      <div class="success-msg" id="reg-success"></div>
      <button type="submit" class="primary gold block" data-i18n="btn_submit_register">Зареєструватися</button>
    </form>
  </div>
</div>
```

### 1.3 Leaderboard Tab Refactoring
Remove manual textarea imports and PDF uploads. Replace them with a simple backend-refresh hook.

**Before (Line 755-774)**:
```html
<div id="panel-leaderboard" class="panel">
  <!-- Manual imports inputs and textareas (Remove this block entirely) -->
  <div class="ticket-panel">...</div>
  <!-- Keep table wrapper -->
  <div id="leaderboard-table-wrap"></div>
</div>
```

**After**:
```html
<div id="panel-leaderboard" class="panel">
  <div class="ticket-panel sync-bar" style="margin-bottom: 1rem;">
    <span data-i18n="lb_api_hint"> Standings are synchronized in real-time from the predictions database. </span>
    <button class="primary" onclick="loadLeaderboard()" data-i18n="btn_refresh">🔄 Оновити таблицю</button>
  </div>
  <div id="leaderboard-table-wrap"></div>
</div>
```

---

## 2. CSS Styling Additions

Add these visual declarations to the `<style>` block to style the Auth Modal:
```css
/* Auth Modal Overlay */
.modal-overlay {
  display: none;
  position: fixed;
  top: 0; left: 0; width: 100%; height: 100%;
  background: rgba(0, 0, 0, 0.75);
  backdrop-filter: blur(5px);
  z-index: 2000;
  align-items: center;
  justify-content: center;
}
.modal-overlay.open { display: flex; }

.auth-card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 2rem;
  width: 100%;
  max-width: 400px;
  position: relative;
  box-shadow: 0 10px 30px rgba(0,0,0,0.5);
}

.auth-tabs {
  display: flex;
  margin-bottom: 1.5rem;
  border-bottom: 1px solid var(--border);
}
.auth-tab-btn {
  flex: 1;
  background: none;
  border: none;
  padding: .75rem;
  color: var(--muted);
  font-weight: 600;
  cursor: pointer;
  border-bottom: 2px solid transparent;
}
.auth-tab-btn.active {
  color: var(--gold);
  border-bottom-color: var(--gold);
}

.form-group {
  margin-bottom: 1rem;
  text-align: left;
}
.form-group label {
  display: block;
  font-size: .8rem;
  color: var(--muted);
  margin-bottom: .3rem;
}
.form-group input {
  width: 100%;
  padding: .6rem;
  background: rgba(255,255,255,0.05);
  border: 1px solid var(--border);
  border-radius: 6px;
  color: #fff;
}
.form-group input:focus {
  outline: none;
  border-color: var(--accent);
}

.error-msg { color: #ff8a8a; font-size: .8rem; margin: .5rem 0; text-align: left; }
.success-msg { color: var(--accent); font-size: .8rem; margin: .5rem 0; text-align: left; }
button.block { width: 100%; margin-top: .5rem; }
```

---

## 3. Global State & API Interface Refactoring

### 3.1 Global State Adjustments
Make `MATCHES` a mutable array and remove local-storage initializations:
```javascript
// Before
const MATCHES = [ ... ]; // 104 hardcoded matches

// After
let MATCHES = []; // Loaded dynamically from server
let scores = {}; // Loaded from server predictions
let sealedRounds = {}; // Loaded from server sealed list
let currentUser = null; // Stores { id, username, role }
const API_BASE = "http://127.0.0.1:8080/api";
```

### 3.2 Fetch Helper (`apiFetch`)
Implement a wrapper handling JWT authentication:
```javascript
async function apiFetch(path, options = {}) {
  const token = localStorage.getItem("auth_token");
  const headers = {
    "Content-Type": "application/json",
    ...options.headers
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (res.status === 401) {
    // Session expired or invalid
    localStorage.removeItem("auth_token");
    currentUser = null;
    updateAuthUI();
    openAuthModal();
    throw new Error("Session expired. Please log in again.");
  }
  return res;
}
```

---

## 4. Logical Event Adjustments

### 4.1 Login, Register, & Logout Logic
```javascript
function openAuthModal() {
  document.getElementById("auth-modal").classList.add("open");
  switchAuthTab("login");
}
function closeAuthModal() {
  document.getElementById("auth-modal").classList.remove("open");
}
function switchAuthTab(tab) {
  const isLogin = tab === "login";
  document.getElementById("tab-login").classList.toggle("active", isLogin);
  document.getElementById("tab-register").classList.toggle("active", !isLogin);
  document.getElementById("form-login").style.display = isLogin ? "block" : "none";
  document.getElementById("form-register").style.display = isLogin ? "none" : "block";
  document.getElementById("login-error").textContent = "";
  document.getElementById("reg-error").textContent = "";
  document.getElementById("reg-success").textContent = "";
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  const username = document.getElementById("login-username").value;
  const password = document.getElementById("login-password").value;
  const errEl = document.getElementById("login-error");

  try {
    const res = await apiFetch("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password })
    });
    if (!res.ok) {
      const errData = await res.json();
      throw new Error(errData.error || "Login failed");
    }
    const data = await res.json();
    localStorage.setItem("auth_token", data.token);
    currentUser = data.user;
    
    closeAuthModal();
    updateAuthUI();
    await initializeDashboard();
  } catch (err) {
    errEl.textContent = err.message;
  }
}

async function handleRegisterSubmit(e) {
  e.preventDefault();
  const username = document.getElementById("reg-username").value;
  const email = document.getElementById("reg-email").value;
  const password = document.getElementById("reg-password").value;
  const errEl = document.getElementById("reg-error");
  const succEl = document.getElementById("reg-success");

  try {
    const res = await apiFetch("/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, email, password })
    });
    if (!res.ok) {
      const errData = await res.json();
      throw new Error(errData.error || "Registration failed");
    }
    succEl.textContent = "Registration successful! You can now log in.";
    errEl.textContent = "";
    setTimeout(() => switchAuthTab("login"), 1500);
  } catch (err) {
    errEl.textContent = err.message;
    succEl.textContent = "";
  }
}

function logoutUser() {
  localStorage.removeItem("auth_token");
  currentUser = null;
  MATCHES = [];
  scores = {};
  sealedRounds = {};
  updateAuthUI();
  renderAll();
  openAuthModal();
}

function updateAuthUI() {
  const isAuth = currentUser !== null;
  document.getElementById("user-info-block").style.display = isAuth ? "flex" : "none";
  document.getElementById("btn-login-trigger").style.display = isAuth ? "none" : "block";
  if (isAuth) {
    document.getElementById("user-display-name").textContent = currentUser.username;
  }
}
```

### 4.2 Initial Setup & Data Loading
Replace the DOM entrypoint initialization with a session check:
```javascript
// Replace the bottom script block initialization
async function initializeDashboard() {
  try {
    // 1. Load Match Schedule
    const matchesRes = await apiFetch("/tournaments/wc2026/matches");
    MATCHES = await matchesRes.json();
    
    // Inject md parameters into matches mapped from dates
    MATCHES.forEach(m => {
      m.md = MATCH_MD[m.id];
    });

    // 2. Load User Predictions
    const predRes = await apiFetch("/tournaments/wc2026/predictions/me");
    const predData = await predRes.json();
    
    // Reset local predictions
    scores = {};
    sealedRounds = {};
    
    // Populate draft scores
    predData.predictions.forEach(p => {
      scores[p.match_id] = {
        h: String(p.home_score),
        a: String(p.away_score),
        adv: p.advance_team
      };
    });

    // Populate sealed status
    predData.sealed_rounds.forEach(code => {
      sealedRounds[code] = {
        sealedAt: new Date().toISOString(), // Mock timestamp for layout
        scores: {} // Match scores are read dynamically from predictions
      };
    });

    initScores();
    renderAll();
  } catch (e) {
    console.error("Dashboard initialization failed:", e);
  }
}

// Startup check
document.addEventListener("DOMContentLoaded", async () => {
  const token = localStorage.getItem("auth_token");
  if (token) {
    try {
      const res = await apiFetch("/users/me");
      currentUser = await res.json();
      updateAuthUI();
      await initializeDashboard();
    } catch {
      logoutUser();
    }
  } else {
    openAuthModal();
  }
});
```

### 4.3 Debounced Predictions Saving
Replace local storage `saveData()` with a debounced PUT API pipeline.
```javascript
let saveTimeout = null;

function saveData(silent) {
  // If not authenticated, do not trigger API writes
  if (!currentUser) return;
  
  if (saveTimeout) clearTimeout(saveTimeout);
  
  // Debounce API calls by 800ms to avoid overwhelming the server
  saveTimeout = setTimeout(async () => {
    const payload = [];
    Object.entries(scores).forEach(([matchId, s]) => {
      if (s.h !== "" && s.a !== "") {
        payload.push({
          match_id: parseInt(matchId),
          home_score: parseInt(s.h),
          away_score: parseInt(s.a),
          advance_team: s.adv || null
        });
      }
    });

    try {
      await apiFetch("/tournaments/wc2026/predictions", {
        method: "PUT",
        body: JSON.stringify(payload)
      });
      if (!silent) console.log("Predictions saved to server successfully.");
    } catch (e) {
      console.error("Failed to save predictions to server:", e);
    }
  }, 800);
}
```

### 4.4 Sealing a Round
```javascript
async function sealRound(roundId) {
  const missing = countMissingInRound(roundId);
  if (missing) { alert(t('alert_fill_missing', { n: missing })); return; }
  if (isRoundSealed(roundId)) return;

  try {
    const res = await apiFetch("/tournaments/wc2026/predictions/seal", {
      method: "POST",
      body: JSON.stringify({ round_code: roundId })
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "Failed to seal round");
    }
    
    // Refresh predictions and sealed state from server
    await initializeDashboard();
    alert(t('alert_seal_ok', { round: roundLabel(roundId), pts: calcRoundPoints(roundId).points }));
  } catch (e) {
    alert("Error sealing round: " + e.message);
  }
}
```

### 4.5 Leaderboard Refactoring
Hook the leaderboard directly to the server:
```javascript
async function loadLeaderboard() {
  const wrap = document.getElementById('leaderboard-table-wrap');
  wrap.innerHTML = `<p style="color:var(--muted);font-size:.85rem">Loading leaderboard...</p>`;
  
  try {
    const res = await apiFetch("/tournaments/wc2026/leaderboard");
    const entries = await res.json();
    
    window._lbEntries = entries;
    renderLeaderboardTable(entries);
  } catch (e) {
    wrap.innerHTML = `<p style="color:#ff8a8a;font-size:.85rem">Failed to load leaderboard: ${e.message}</p>`;
  }
}

// Adjust renderLeaderboardTable to consume database entries natively
function renderLeaderboardTable(entries) {
  const wrap = document.getElementById('leaderboard-table-wrap');
  if (!entries.length) {
    wrap.innerHTML = `<p style="color:var(--muted);font-size:.85rem">${t('lb_empty')}</p>`;
    return;
  }
  
  // Sort rounds list for columns headers
  const cols = ROUND_ORDER.filter(rid => entries.some(e => e.sealed_rounds.includes(rid)));
  
  let html = `<div class="leaderboard-wrap"><table class="leaderboard-table"><tr><th>#</th><th>${t('lb_col_player')}</th>`;
  cols.forEach(rid => { html += `<th>${roundLabel(rid).replace(/ /g, '<br>')}</th>`; });
  html += `<th>${t('lb_col_rounds')}</th><th class="total-col">${t('lb_col_total')}</th><th class="detail-col">👁</th></tr>`;
  
  entries.forEach((e, i) => {
    const isMe = currentUser && e.user_id === currentUser.id;
    const cls = isMe ? 'class="leader"' : '';
    html += `<tr ${cls}><td>${e.rank}</td><td class="name">${e.username}</td>`;
    
    cols.forEach(rid => {
      const pts = e.round_points[rid];
      const sealed = e.sealed_rounds.includes(rid);
      html += `<td>${sealed ? (pts !== undefined ? pts : 0) : '—'}</td>`;
    });
    
    html += `<td>${e.sealed_rounds.length}</td><td class="total-col">${e.total_points}</td>`;
    html += `<td><button class="name-btn" onclick="viewDetailedUserPredictions('${e.user_id}', '${e.username}')">👁</button></td></tr>`;
  });
  html += `</table></div>`;
  wrap.innerHTML = html;
}

// Detailed Inspect Overlay Fetcher
async function viewDetailedUserPredictions(userId, username) {
  try {
    const res = await apiFetch(`/tournaments/wc2026/leaderboard/user/${userId}`);
    const details = await res.json();
    
    // Construct dummy snapshot block to render layout preview
    const snap = {};
    details.predictions.forEach(p => {
      // If home_score is null, it means it is masked (anti-cheat)
      snap[p.match_id] = {
        h: p.home_score !== null ? String(p.home_score) : '?',
        a: p.away_score !== null ? String(p.away_score) : '?',
        adv: p.advance_team
      };
    });

    const modal = ensureLeaderboardModal();
    document.getElementById('lb-detail-title').textContent = t('lb_detail_title', { name: username, total: details.total_points || 0 });
    
    const body = document.getElementById('lb-detail-body');
    // Map list of rounds and build details view utilizing the mock snapshot
    body.innerHTML = ROUND_ORDER.map(rid => {
      return buildLeaderboardRoundHtml(snap, rid);
    }).join('');
    
    modal.classList.add('open');
  } catch (e) {
    alert("Error loading player details: " + e.message);
  }
}
```

---

## 5. Added i18n Translation Keys

Append these key-value entries to `i18n.js` dictionaries:
```javascript
const TRANSLATIONS = {
  uk: {
    btn_login: "Увійти",
    btn_logout: "Вийти",
    auth_tab_login: "Вхід",
    auth_tab_register: "Реєстрація",
    label_username: "Ім'я користувача",
    label_password: "Пароль",
    label_email: "Електронна пошта",
    btn_submit_login: "Увійти",
    btn_submit_register: "Зареєструватися",
    lb_api_hint: "Результати лідерборду оновлюються автоматично з бази даних."
  },
  en: {
    btn_login: "Log In",
    btn_logout: "Log Out",
    auth_tab_login: "Log In",
    auth_tab_register: "Register",
    label_username: "Username",
    label_password: "Password",
    label_email: "Email Address",
    btn_submit_login: "Log In",
    btn_submit_register: "Register",
    lb_api_hint: "Leaderboard standings are synchronized in real-time from the database."
  },
  pl: {
    btn_login: "Zaloguj się",
    btn_logout: "Wyloguj się",
    auth_tab_login: "Logowanie",
    auth_tab_register: "Rejestracja",
    label_username: "Nazwa użytkownika",
    label_password: "Hasło",
    label_email: "Adres e-mail",
    btn_submit_login: "Zaloguj się",
    btn_submit_register: "Zarejestruj się",
    lb_api_hint: "Tabela wyników jest synchronizowana w czasie rzeczywistym z bazą danych."
  }
};
```

---

## 6. Frontend Modularization & Refactoring Plan

To improve maintainability, performance, and readability, the monolithic [index.html](file:///home/stas/Projects/match-betting/index.html) file will be split into modular components. 
We will leverage **native HTML5, CSS3, and ES6 Modules (ESM)**. This approach requires **zero build tools, bundlers, or packages**, keeping project dependencies to absolute zero.

### 6.1 Target Directory Layout
```text
match-betting/
│
├── index.html                  # Core HTML structure (layout and page anchors)
│
├── styles/                     # Modular CSS styling
│   ├── main.css                # Style orchestrator (imports other stylesheets)
│   ├── variables.css           # Design tokens, color schemes, and themes
│   ├── layout.css              # Main wrapper grid, tabs, and layout blocks
│   ├── components.css          # Match cards, prediction input fields, flags
│   ├── modal.css               # Overlay, detailed inspect grids, auth forms
│   └── bracket.css             # Playoff tree connections, SVG bracket lines
│
└── js/                         # Native ES6 JavaScript Modules
    ├── app.js                  # Main entrypoint, tab switching, startup bootstrapper
    ├── config.js               # WC2026 bracket structures, round indices, and configs
    ├── api.js                  # API fetch client wrapper with token attachments
    ├── state.js                # Shared client-side reactive state (matches, scores, user)
    ├── i18n.js                 # Localization dictionaries and translator engine
    ├── scoring.js              # Point-reward math and knockout bracket simulation
    │
    └── ui/                     # UI Subcomponents Renderers
        ├── auth.js             # Controls login modal overlays, tab switching, submits
        ├── matches.js          # Renders group matches scoreboard cards, edits, validations
        ├── brackets.js         # Renders the knockout tree bracket grids
        ├── leaderboard.js      # Renders standings tables and player details inspectors
        └── summary.js          # Renders final user prediction highlights and statistics
```

### 6.2 Stylesheet Decoupling
1. **Remove Inline Styles**: All rules inside the `<style>` block in [index.html](file:///home/stas/Projects/match-betting/index.html) (lines 11–640) will be extracted to files in the `styles/` folder.
2. **Import Setup**: Link the orchestrator stylesheet inside `<head>` in [index.html](file:///home/stas/Projects/match-betting/index.html):
   ```html
   <link rel="stylesheet" href="styles/main.css">
   ```
3. **Orchestrator stylesheet (`styles/main.css`)**:
   ```css
   @import "variables.css";
   @import "layout.css";
   @import "components.css";
   @import "modal.css";
   @import "bracket.css";
   ```

### 6.3 Native ES6 Module Architecture
To use native ES6 modules, the entrypoint script is loaded in [index.html](file:///home/stas/Projects/match-betting/index.html) with `type="module"`:
```html
<script type="module" src="js/app.js"></script>
```
This enables the browser to handle `import` and `export` statements natively.

#### Key ESM Component Contracts:

1. **State Store (`js/state.js`)**:
   Holds dynamic variables. Exported as mutable refs or get/set bindings.
   ```javascript
   export const state = {
     currentUser: null,
     matches: [],
     scores: {},
     sealedRounds: {}
   };
   ```

2. **API Wrapper (`js/api.js`)**:
   ```javascript
   import { state } from './state.js';
   const API_BASE = "http://127.0.0.1:8080/api";
   
   export async function apiFetch(path, options = {}) {
     const token = localStorage.getItem("auth_token");
     const headers = { "Content-Type": "application/json", ...options.headers };
     if (token) headers["Authorization"] = `Bearer ${token}`;

     const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
     if (res.status === 401) {
       localStorage.removeItem("auth_token");
       state.currentUser = null;
       // Dispatch custom event to app.js to show login screen
       window.dispatchEvent(new CustomEvent("unauthorized"));
       throw new Error("Session expired.");
     }
     return res;
   }
   ```

3. **Orchestrator (`js/app.js`)**:
   Listens to startup hooks and custom events, coordinates page rendering.
   ```javascript
   import { apiFetch } from './api.js';
   import { state } from './state.js';
   import { renderAll } from './ui/matches.js';
   import { initI18n } from './i18n.js';

   document.addEventListener("DOMContentLoaded", async () => {
     initI18n();
     window.addEventListener("unauthorized", () => showLoginOverlay());
     // Verify session, retrieve schedule, and render UI...
   });
   ```


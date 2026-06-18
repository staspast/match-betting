/**
 * FIFA 2026 Predictor — Google Sheets backend
 *
 * VERSION: 6  (збільшуй при кожному redeploy після змін у цьому файлі)
 *
 * Changelog:
 *   v6 — G1 пропущено: заглушка в submissions для всіх; leaderboard merge усіх купонів
 *   v5 — PIN прибирається з купона при збереженні / у leaderboard (v4 купон на клієнті)
 *   v4 — фікс validateNamePin_: передавали body замість body.name/body.pin
 *   v3 — login / register окремо; leaderboard без secret; duplicate round;
 *        submittedRounds у відповіді login; initSheets_ без UI у Web App
 *   v2 — фікс getUi() у doPost (initSheets_ без alert)
 *   v1 — перший sync backend (submit, leaderboard, approve)
 *
 * Setup: see apps-script/SYNC_SETUP.md
 * Deploy: Deploy → New deployment → Web app
 *   Execute as: Me | Who has access: Anyone
 *
 * SECRET (Script properties) — only for optional admin ping, not in client.
 *
 * Перевірка версії після deploy:
 *   .../exec?action=version  →  {"ok":true,"version":6}
 */

const BACKEND_VERSION = 6;

const SKIPPED_ROUNDS = ['G1'];

const ROUND_LABELS = {
  G1: '1-й тур групи (пропущено)',
  G2: '2-й тур групи',
  G3: '3-й тур групи',
  KO1: '1/16 фіналу',
  KO2: '1/8 фіналу',
  KO3: '1/4 фіналу',
  KO4: 'Півфінали',
  KO5: 'Фінал і 3-є місце'
};

const SHEETS = {
  PLAYERS: 'players',
  SUBMISSIONS: 'submissions',
  LOG: 'log'
};

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('FIFA26')
    .addItem('Init / repair sheets', 'initSheets')
    .addItem('Approve selected player row(s)', 'menuApprovePlayers')
    .addItem('Reject selected player row(s)', 'menuRejectPlayers')
    .addItem('Backfill skipped rounds (G1) for all players', 'menuBackfillSkippedRounds')
    .addToUi();
}

function initSheets_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheet(ss, SHEETS.PLAYERS, ['name', 'pin_hash', 'status', 'created_at', 'approved_at', 'notes']);
  ensureSheet(ss, SHEETS.SUBMISSIONS, ['submitted_at', 'name', 'round_id', 'round_label', 'coupon', 'status']);
  ensureSheet(ss, SHEETS.LOG, ['logged_at', 'event', 'name', 'details']);
}

function initSheets() {
  initSheets_();
  SpreadsheetApp.getUi().alert('Sheets ready · backend v' + BACKEND_VERSION);
}

function ensureSheet(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.appendRow(headers);
  } else {
    const first = sh.getRange(1, 1, 1, headers.length).getValues()[0];
    if (first[0] !== headers[0]) {
      sh.insertRowsBefore(1, 1);
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    }
  }
}

function getSecret_() {
  return PropertiesService.getScriptProperties().getProperty('SECRET') || '';
}

function checkSecret_(secret) {
  const expected = getSecret_();
  if (!expected) throw new Error('Server: set SECRET in Script properties');
  if (secret !== expected) throw new Error('Unauthorized');
}

function hashPin_(name, pin) {
  const blob = Utilities.newBlob(String(name).trim().toLowerCase() + '|' + String(pin));
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, blob.getBytes());
  return Utilities.base64Encode(digest);
}

function stripPinFromCoupon_(coupon) {
  if (!coupon || !String(coupon).startsWith('FIFA26C|')) return coupon;
  try {
    const b64 = String(coupon).slice(8);
    const json = Utilities.newBlob(Utilities.base64Decode(b64)).getDataAsString('UTF-8');
    const data = JSON.parse(json);
    delete data.pin;
    const encoded = Utilities.base64Encode(Utilities.newBlob(JSON.stringify(data)).getBytes());
    return 'FIFA26C|' + encoded;
  } catch (e) {
    return coupon;
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function log_(event, name, details) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.LOG);
  if (!sh) return;
  sh.appendRow([new Date().toISOString(), event, name || '', details || '']);
}

function doGet(e) {
  try {
    const p = e && e.parameter ? e.parameter : {};
    if (p.action === 'version') {
      return json_({ ok: true, version: BACKEND_VERSION });
    }
    if (p.action === 'leaderboard') {
      return json_({ ok: true, version: BACKEND_VERSION, players: getLeaderboard_() });
    }
    if (p.action === 'ping') {
      checkSecret_(p.secret || '');
      return json_({ ok: true, version: BACKEND_VERSION, ts: new Date().toISOString() });
    }
    return json_({ ok: false, error: 'Unknown action', version: BACKEND_VERSION });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err), version: BACKEND_VERSION });
  }
}

function parsePostBody_(e) {
  if (e && e.postData && e.postData.contents) {
    return JSON.parse(e.postData.contents);
  }
  if (e && e.parameter && e.parameter.payload) {
    return JSON.parse(e.parameter.payload);
  }
  throw new Error('Empty POST body');
}

function doPost(e) {
  try {
    const body = parsePostBody_(e);
    if (body.action === 'login') return json_(Object.assign({ version: BACKEND_VERSION }, handleLogin_(body)));
    if (body.action === 'register') return json_(Object.assign({ version: BACKEND_VERSION }, handleRegister_(body)));
    if (body.action === 'submit') return json_(Object.assign({ version: BACKEND_VERSION }, handleSubmit_(body)));
    return json_({ ok: false, error: 'Unknown action', version: BACKEND_VERSION });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err), version: BACKEND_VERSION });
  }
}

function validateNamePin_(name, pin) {
  const n = String(name || '').trim();
  const p = String(pin || '');
  if (!n || n.length > 40) throw new Error('Invalid name');
  if (!p || p.length < 4 || p.length > 12) throw new Error('PIN must be 4–12 characters');
  return { name: n, pin: p };
}

function handleLogin_(body) {
  const { name, pin } = validateNamePin_(body.name, body.pin);
  initSheets_();
  const pinHash = hashPin_(name, pin);
  const player = findPlayer_(name);

  if (!player) {
    throw new Error('Account not found');
  }
  if (player.pin_hash !== pinHash) {
    log_('PIN_FAIL', name, 'login');
    throw new Error('Wrong PIN for this name');
  }
  if (player.status === 'rejected') {
    throw new Error('Player rejected by organizer');
  }

  return {
    ok: true,
    status: player.status,
    submittedRounds: getSubmittedRoundIds_(name)
  };
}

function handleRegister_(body) {
  const { name, pin } = validateNamePin_(body.name, body.pin);
  initSheets_();
  const pinHash = hashPin_(name, pin);
  const player = findPlayer_(name);

  if (player) {
    throw new Error('Name already taken — log in instead');
  }

  insertPlayer_(name, pinHash, 'pending');
  ensureSkippedSubmissions_(name, 'pending');
  log_('REGISTER', name, 'register');
  return { ok: true, status: 'pending', submittedRounds: [] };
}

function getSubmittedRoundIds_(name) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.SUBMISSIONS);
  if (!sh || sh.getLastRow() < 2) return [];
  const key = String(name).trim().toLowerCase();
  const out = [];
  const seen = {};
  sh.getRange(2, 1, sh.getLastRow(), 6).getValues().forEach(row => {
    if (String(row[1]).trim().toLowerCase() !== key) return;
    if (row[5] === 'rejected') return;
    const rid = String(row[2]).trim();
    if (rid && !seen[rid]) { seen[rid] = true; out.push(rid); }
  });
  return out;
}

function handleSubmit_(body) {
  const { name, pin } = validateNamePin_(body.name, body.pin);
  const coupon = stripPinFromCoupon_(String(body.coupon || '').trim());
  const roundId = String(body.roundId || '').trim();
  const roundLabel = String(body.roundLabel || roundId).trim();

  if (!coupon.startsWith('FIFA26C|')) throw new Error('Invalid coupon');
  if (!roundId) throw new Error('Missing round');

  initSheets_();
  const pinHash = hashPin_(name, pin);
  const player = findPlayer_(name);

  if (!player) {
    insertPlayer_(name, pinHash, 'pending');
    ensureSkippedSubmissions_(name, 'pending');
    if (hasSubmission_(name, roundId)) {
      log_('DUPLICATE_ROUND', name, roundId);
      throw new Error('Round already submitted');
    }
    insertSubmission_(name, roundId, roundLabel, coupon, 'pending');
    log_('REGISTER_PENDING', name, roundId);
    return { ok: true, pendingApproval: true, message: 'Awaiting organizer approval' };
  }

  if (player.pin_hash !== pinHash) {
    log_('PIN_FAIL', name, roundId);
    throw new Error('Wrong PIN for this name');
  }

  if (player.status === 'rejected') {
    throw new Error('Player rejected by organizer');
  }

  ensureSkippedSubmissions_(name, player.status);

  if (hasSubmission_(name, roundId)) {
    log_('DUPLICATE_ROUND', name, roundId);
    throw new Error('Round already submitted');
  }

  const subStatus = player.status === 'approved' ? 'accepted' : 'pending';
  insertSubmission_(name, roundId, roundLabel, coupon, subStatus);
  log_('SUBMIT', name, roundId + ' → ' + subStatus);

  return {
    ok: true,
    pendingApproval: player.status !== 'approved',
    message: player.status === 'approved' ? 'Synced' : 'Player not approved yet — submission queued'
  };
}

function hasSubmission_(name, roundId) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.SUBMISSIONS);
  if (!sh || sh.getLastRow() < 2) return false;
  const key = String(name).trim().toLowerCase();
  const rid = String(roundId).trim();
  const data = sh.getRange(2, 1, sh.getLastRow(), 6).getValues();
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][1]).trim().toLowerCase() !== key) continue;
    if (String(data[i][2]).trim() !== rid) continue;
    const status = data[i][5];
    if (status === 'rejected') continue;
    return true;
  }
  return false;
}

function findPlayer_(name) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.PLAYERS);
  if (!sh || sh.getLastRow() < 2) return null;
  const data = sh.getRange(2, 1, sh.getLastRow(), 6).getValues();
  const key = name.trim().toLowerCase();
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][0]).trim().toLowerCase() === key) {
      return {
        row: i + 2,
        name: data[i][0],
        pin_hash: data[i][1],
        status: data[i][2],
        created_at: data[i][3],
        approved_at: data[i][4],
        notes: data[i][5]
      };
    }
  }
  return null;
}

function insertPlayer_(name, pinHash, status) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.PLAYERS);
  sh.appendRow([name, pinHash, status, new Date().toISOString(), '', '']);
}

function insertSubmission_(name, roundId, roundLabel, coupon, status) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.SUBMISSIONS);
  sh.appendRow([new Date().toISOString(), name, roundId, roundLabel, coupon, status]);
}

function getLeaderboard_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const pSh = ss.getSheetByName(SHEETS.PLAYERS);
  const sSh = ss.getSheetByName(SHEETS.SUBMISSIONS);
  if (!pSh || !sSh || sSh.getLastRow() < 2) return [];

  const approved = {};
  if (pSh.getLastRow() >= 2) {
    pSh.getRange(2, 1, pSh.getLastRow(), 3).getValues().forEach(row => {
      const n = String(row[0]).trim();
      if (n && row[2] === 'approved') approved[n.toLowerCase()] = n;
    });
  }

  const rowsByPlayer = {};
  sSh.getRange(2, 1, sSh.getLastRow(), 6).getValues().forEach(row => {
    const name = String(row[1]).trim();
    const coupon = row[4];
    const status = row[5];
    if (!name || !coupon) return;
    const key = name.toLowerCase();
    if (!approved[key]) return;
    if (status === 'rejected') return;
    if (!rowsByPlayer[key]) rowsByPlayer[key] = { name: approved[key], rows: [] };
    rowsByPlayer[key].rows.push(row);
  });

  return Object.keys(rowsByPlayer).map(key => {
    const merged = mergeCouponsForPlayer_(rowsByPlayer[key].name, rowsByPlayer[key].rows);
    return {
      name: rowsByPlayer[key].name,
      coupon: merged.coupon,
      roundId: merged.lastRound,
      roundLabel: ROUND_LABELS[merged.lastRound] || merged.lastRound,
      submittedAt: merged.updatedAt
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'uk'));
}

function buildSkippedRoundSnapshot_(roundId) {
  return {
    skipped: true,
    scores: {},
    sealedAt: '2026-06-01T00:00:00.000Z',
    pointsAtSeal: 0,
    totalAtSeal: 0
  };
}

function buildSkippedCoupon_(name, throughRoundId) {
  const sealedRounds = {};
  SKIPPED_ROUNDS.forEach(rid => {
    if (ROUND_ORDER.indexOf(rid) <= ROUND_ORDER.indexOf(throughRoundId)) {
      sealedRounds[rid] = buildSkippedRoundSnapshot_(rid);
    }
  });
  const payload = {
    v: 4,
    name: name,
    sealedRounds: sealedRounds,
    lastRound: throughRoundId,
    updatedAt: new Date().toISOString(),
    skippedByOrganizer: true
  };
  return encodeCouponPayload_(payload);
}

function encodeCouponPayload_(payload) {
  const encoded = Utilities.base64Encode(Utilities.newBlob(JSON.stringify(payload)).getBytes());
  return 'FIFA26C|' + encoded;
}

function parseCouponPayload_(coupon) {
  const raw = stripPinFromCoupon_(String(coupon || '').trim());
  if (!raw.startsWith('FIFA26C|')) return null;
  try {
    const json = Utilities.newBlob(Utilities.base64Decode(raw.slice(8))).getDataAsString('UTF-8');
    return JSON.parse(json);
  } catch (e) {
    return null;
  }
}

const ROUND_ORDER = ['G1', 'G2', 'G3', 'KO1', 'KO2', 'KO3', 'KO4', 'KO5'];

function mergeCouponsForPlayer_(name, rows) {
  const merged = { v: 4, name: name, sealedRounds: {}, lastRound: '', updatedAt: '' };
  rows.sort((a, b) => new Date(a[0]) - new Date(b[0]));
  rows.forEach(row => {
    const data = parseCouponPayload_(row[4]);
    if (!data || !data.sealedRounds) return;
    Object.keys(data.sealedRounds).forEach(rid => {
      merged.sealedRounds[rid] = data.sealedRounds[rid];
    });
    if (data.name) merged.name = data.name;
    if (data.lastRound) merged.lastRound = data.lastRound;
    merged.updatedAt = row[0] instanceof Date ? row[0].toISOString() : String(row[0]);
  });
  SKIPPED_ROUNDS.forEach(rid => {
    merged.sealedRounds[rid] = buildSkippedRoundSnapshot_(rid);
    if (!merged.lastRound || ROUND_ORDER.indexOf(rid) > ROUND_ORDER.indexOf(merged.lastRound)) {
      merged.lastRound = rid;
    }
  });
  if (!merged.updatedAt) merged.updatedAt = new Date().toISOString();
  return { coupon: encodeCouponPayload_(merged), lastRound: merged.lastRound, updatedAt: merged.updatedAt };
}

function ensureSkippedSubmissions_(name, playerStatus) {
  SKIPPED_ROUNDS.forEach(rid => {
    if (hasSubmission_(name, rid)) return;
    const coupon = buildSkippedCoupon_(name, rid);
    const label = ROUND_LABELS[rid] || rid;
    const status = playerStatus === 'approved' ? 'accepted' : 'pending';
    insertSubmission_(name, rid, label, coupon, status);
    log_('SKIP_STUB', name, rid);
  });
}

function menuBackfillSkippedRounds() {
  initSheets_();
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.PLAYERS);
  if (!sh || sh.getLastRow() < 2) {
    SpreadsheetApp.getUi().alert('No players yet');
    return;
  }
  let added = 0;
  sh.getRange(2, 1, sh.getLastRow(), 3).getValues().forEach(row => {
    const name = String(row[0]).trim();
    if (!name) return;
    const status = row[2] || 'pending';
    SKIPPED_ROUNDS.forEach(rid => {
      if (hasSubmission_(name, rid)) return;
      const coupon = buildSkippedCoupon_(name, rid);
      const label = ROUND_LABELS[rid] || rid;
      const subStatus = status === 'approved' ? 'accepted' : 'pending';
      insertSubmission_(name, rid, label, coupon, subStatus);
      log_('SKIP_STUB', name, rid);
      added++;
    });
  });
  SpreadsheetApp.getUi().alert('Skipped-round backfill done · new stubs: ' + added);
}

function menuApprovePlayers() {
  setSelectedPlayerStatus_('approved');
}

function menuRejectPlayers() {
  setSelectedPlayerStatus_('rejected');
}

function setSelectedPlayerStatus_(status) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.PLAYERS);
  const range = sh.getActiveRange();
  if (!range || range.getSheet().getName() !== SHEETS.PLAYERS) {
    SpreadsheetApp.getUi().alert('Select row(s) on the "players" sheet');
    return;
  }
  const now = new Date().toISOString();
  for (let r = range.getRow(); r <= range.getLastRow(); r++) {
    if (r < 2) continue;
    sh.getRange(r, 3).setValue(status);
    if (status === 'approved') sh.getRange(r, 5).setValue(now);
    const name = sh.getRange(r, 1).getValue();
    log_(status.toUpperCase(), name, 'manual');
    if (status === 'approved') {
      acceptPendingSubmissions_(name);
      ensureSkippedSubmissions_(name, 'approved');
    }
  }
}

function acceptPendingSubmissions_(name) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.SUBMISSIONS);
  if (!sh || sh.getLastRow() < 2) return;
  const key = String(name).trim().toLowerCase();
  const data = sh.getRange(2, 1, sh.getLastRow(), 6).getValues();
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][1]).trim().toLowerCase() === key && data[i][5] === 'pending') {
      sh.getRange(i + 2, 6).setValue('accepted');
    }
  }
}

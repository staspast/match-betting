/**
 * FIFA 2026 Predictor — Google Sheets backend
 *
 * VERSION: 5  (збільшуй при кожному redeploy після змін у цьому файлі)
 *
 * Changelog:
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
 *   .../exec?action=version  →  {"ok":true,"version":5}
 */

const BACKEND_VERSION = 5;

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
      if (n && row[2] === 'approved') approved[n.toLowerCase()] = true;
    });
  }

  const latest = {};
  sSh.getRange(2, 1, sSh.getLastRow(), 6).getValues().forEach(row => {
    const submittedAt = row[0];
    const name = String(row[1]).trim();
    const roundId = row[2];
    const roundLabel = row[3];
    const coupon = row[4];
    const status = row[5];
    if (!name || !coupon) return;
    if (!approved[name.toLowerCase()]) return;
    if (status === 'rejected') return;

    const key = name.toLowerCase();
    const prev = latest[key];
    if (!prev || new Date(submittedAt) > new Date(prev.submittedAt)) {
      latest[key] = {
        name,
        coupon: stripPinFromCoupon_(coupon),
        roundId,
        roundLabel,
        submittedAt: submittedAt instanceof Date ? submittedAt.toISOString() : String(submittedAt)
      };
    }
  });

  return Object.values(latest).sort((a, b) => a.name.localeCompare(b.name, 'uk'));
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
    if (status === 'approved') acceptPendingSubmissions_(name);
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

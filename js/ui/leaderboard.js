import { state } from '../state.js';
import { ROUND_ORDER, ROUNDS, MATCH_MD } from '../config.js';
import { t, roundLabel } from '../i18n.js';
import { apiFetch } from '../api.js';
import { teamLabel, flagHtml, kickoffLabel, isMatchPredictionClosed } from './matches.js';
import {
  calcRoundPoints,
  calcTotalPoints,
  getKoRoundId,
  getKoTeamsForMatch,
  buildR32Teams,
  getThirdMapping,
  getScore,
  isRoundSealed,
  scorePrediction
} from '../scoring.js';

// Cache to hold loaded player predictions for match popup overlays
window._lbDetailsCache = window._lbDetailsCache || {};

export async function loadLeaderboard() {
  const wrap = document.getElementById('leaderboard-table-wrap');
  if (!wrap) return;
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

export function renderLeaderboardTable(entries) {
  const wrap = document.getElementById('leaderboard-table-wrap');
  if (!wrap) return;
  if (!entries.length) {
    wrap.innerHTML = `<p style="color:var(--muted);font-size:.85rem">${t('lb_empty')}</p>`;
    return;
  }
  
  // Sort rounds list for columns headers based on rounds sealed by anyone
  const cols = ROUND_ORDER.filter(rid => entries.some(e => e.sealed_rounds.includes(rid)));
  
  let html = `<div class="leaderboard-wrap"><table class="leaderboard-table"><tr><th>#</th><th>${t('lb_col_player')}</th>`;
  cols.forEach(rid => {
    html += `<th>${roundLabel(rid).replace(/ /g, '<br>')}</th>`;
  });
  html += `<th>${t('lb_col_rounds')}</th><th class="total-col">${t('lb_col_total')}</th><th class="detail-col">👁</th></tr>`;
  
  entries.forEach((e, i) => {
    const isMe = state.currentUser && e.user_id === state.currentUser.id;
    const cls = isMe ? 'class="leader"' : '';
    html += `<tr ${cls}><td>${e.rank}</td><td class="name">${e.username}</td>`;
    
    cols.forEach(rid => {
      const pts = e.round_points[rid];
      const sealed = e.sealed_rounds.includes(rid);
      html += `<td>${sealed ? (pts !== undefined ? pts : 0) : '—'}</td>`;
    });
    
    html += `<td>${e.sealed_rounds.length}/8</td><td class="total-col">${e.total_points}</td>`;
    html += `<td><button class="name-btn" onclick="window._app.viewDetailedUserPredictions('${e.user_id}', '${e.username}')">👁</button></td></tr>`;
  });
  html += `</table></div>`;
  wrap.innerHTML = html;
}

export async function viewDetailedUserPredictions(userId, username) {
  try {
    const res = await apiFetch(`/tournaments/wc2026/leaderboard/user/${userId}`);
    const details = await res.json();
    
    // Cache user predictions for single match popup queries
    window._lbDetailsCache[userId] = details.predictions;

    // Construct snapshot block to render layout preview
    const snap = {};
    details.predictions.forEach(p => {
      snap[p.match_id] = {
        h: p.home_score !== null ? String(p.home_score) : '?',
        a: p.away_score !== null ? String(p.away_score) : '?',
        adv: p.advance_team
      };
    });

    const modal = ensureLeaderboardModal();
    const titleEl = document.getElementById('lb-detail-title');
    if (titleEl) {
      titleEl.textContent = t('lb_detail_title', { name: username, total: details.total_points || 0 });
    }
    
    const body = document.getElementById('lb-detail-body');
    if (body) {
      body.innerHTML = ROUND_ORDER.map(rid => {
        return buildLeaderboardRoundHtml(snap, rid);
      }).join('');
    }
    
    modal.classList.add('open');
  } catch (e) {
    alert("Error loading player details: " + e.message);
  }
}

export function buildLeaderboardRoundHtml(snap, roundId) {
  const r = ROUNDS[roundId];
  const lines = [];
  
  if (r.type === 'group') {
    state.matches.filter(m => m.md === r.md).forEach(m => {
      const pred = snap[m.id];
      if (!pred || pred.h === '') return;
      const act = m.done && m.hs != null ? { h: m.hs, a: m.as } : null;
      const pts = act && pred.h !== '?' ? scorePrediction(pred.h, pred.a, act.h, act.a) : null;
      lines.push({ n: m.id, label: `${teamLabel(m.h)} — ${teamLabel(m.a)}`, when: kickoffLabel(m.id, m.d), pred, act, pts });
    });
  } else {
    const r32 = buildR32Teams();
    for (let id = r.from; id <= r.to; id++) {
      const pred = snap[id];
      if (!pred || pred.h === '') continue;
      const teams = getKoTeamsForMatch(id, r32);
      const label = teams.h && teams.a ? `${teamLabel(teams.h)} — ${teamLabel(teams.a)}` : 'M' + id;
      const act = state.koActual[id] || null;
      const pts = act && pred.h !== '?' ? scorePrediction(pred.h, pred.a, act.h, act.a) : null;
      lines.push({ n: id, label, when: kickoffLabel(id, ''), pred, act, pts });
    }
  }

  if (!lines.length) return '';
  
  // Calculate round score points
  let roundPts = 0;
  lines.forEach(ln => {
    if (ln.pts !== null) roundPts += ln.pts;
  });

  const rows = lines.map(ln => {
    const predStr = ln.pred.h + ':' + ln.pred.a + (ln.pred.adv && ln.pred.h === ln.pred.a && ln.pred.h !== '?' ? ' → ' + teamLabel(ln.pred.adv) : '');
    const resStr = ln.act ? `${ln.act.h}:${ln.act.a}` : '—';
    const ptsStr = ln.pts !== null ? `+${ln.pts}` : '—';
    const ptsCls = ln.pts !== null ? `pts-${ln.pts}` : '';
    return `<tr><td class="when">${ln.when || '—'}</td><td>${ln.label}</td><td>${predStr}</td><td>${resStr}</td><td class="${ptsCls}">${ptsStr}</td></tr>`;
  }).join('');

  let extra = '';
  if (roundId === 'KO1') {
    const { adv } = getThirdMapping();
    extra = `<p style="font-size:.72rem;color:var(--muted);margin:.35rem 0">${t('lb_third_short')} ${adv.map(x => `${x.g}: ${teamLabel(x.team)}`).join(' · ')}</p>`;
  }

  return `<div class="lb-detail-round"><h4>${t('lb_round_pts', { round: roundLabel(roundId), pts: roundPts })}</h4>${extra}
    <div class="lb-detail-table-wrap"><table class="lb-detail-table"><tr><th>${t('lb_col_time')}</th><th>${t('lb_col_match')}</th><th>${t('lb_col_pred')}</th><th>${t('lb_col_res')}</th><th>${t('lb_col_pts')}</th></tr>${rows}</table></div></div>`;
}

export function ensureLeaderboardModal() {
  let modal = document.getElementById('lb-detail-modal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'lb-detail-modal';
  modal.innerHTML = `<div class="lb-detail-box">
    <div class="lb-detail-head">
      <h3 id="lb-detail-title">Прогнози</h3>
      <button type="button" class="lb-detail-close" onclick="window._app.closeLeaderboardDetails()">✕ Закрити</button>
    </div>
    <div id="lb-detail-body"></div>
  </div>`;
  modal.addEventListener('click', e => { if (e.target === modal) closeLeaderboardDetails(); });
  document.body.appendChild(modal);
  return modal;
}

export function closeLeaderboardDetails() {
  const m = document.getElementById('lb-detail-modal');
  if (m) m.classList.remove('open');
}

export function getSelfPrediction(matchId) {
  const rid = matchId <= 72 ? 'G' + MATCH_MD[matchId] : getKoRoundId(matchId);
  const sealed = rid && state.sealedRounds[rid]?.scores?.[matchId];
  const isPredFilled = (sc) => sc && sc.h !== '' && sc.h != null && sc.a !== '' && sc.a != null;
  if (sealed && isPredFilled(sealed)) return sealed;
  
  // Check lock status
  const closed = isMatchPredictionClosed(matchId);
  if (closed) {
    const sc = state.scores[matchId];
    if (isPredFilled(sc)) return sc;
  }
  return null;
}

export function collectMatchPredictions(matchId) {
  const rows = [];
  const selfName = state.currentUser ? state.currentUser.username : t('self_name');
  const selfPred = getSelfPrediction(matchId);
  if (selfPred) rows.push({ name: selfName, pred: selfPred, self: true });

  const seen = new Set([selfName]);
  
  // Try to read from window._lbDetailsCache
  if (window._lbDetailsCache) {
    Object.entries(window._lbDetailsCache).forEach(([userId, predictions]) => {
      const entry = (window._lbEntries || []).find(e => e.user_id === userId);
      const username = entry ? entry.username : userId;
      if (seen.has(username)) return;
      
      const p = predictions.find(x => x.match_id === matchId);
      if (p && p.home_score !== null && p.away_score !== null) {
        seen.add(username);
        rows.push({
          name: username,
          pred: { h: String(p.home_score), a: String(p.away_score), adv: p.advance_team },
          self: false
        });
      }
    });
  }

  return rows;
}

export function ensureMatchPredModal() {
  let modal = document.getElementById('match-pred-modal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'match-pred-modal';
  modal.innerHTML = `<div class="lb-detail-box" style="max-width:480px">
    <div class="lb-detail-head">
      <h3 id="match-pred-title">Ставки на матч</h3>
      <button type="button" class="lb-detail-close" onclick="window._app.closeMatchPredictions()">✕</button>
    </div>
    <p id="match-pred-when" style="font-size:.78rem;color:var(--muted);margin:-.25rem 0 .6rem"></p>
    <div id="match-pred-body"></div>
  </div>`;
  modal.style.cssText = 'display:none;position:fixed;inset:0;z-index:100002;background:rgba(0,0,0,.88);padding:.75rem;overflow:auto';
  modal.classList.add('match-pred-modal');
  modal.addEventListener('click', e => { if (e.target === modal) closeMatchPredictions(); });
  document.body.appendChild(modal);
  return modal;
}

export function showMatchPredictions(matchId) {
  if (!isMatchPredictionClosed(matchId)) return;
  const modal = ensureMatchPredModal();
  const act = matchId <= 72 ? (state.matches.find(m => m.id === matchId)?.done ? { h: state.matches.find(m => m.id === matchId).hs, a: state.matches.find(m => m.id === matchId).as } : null) : state.koActual[matchId];
  
  const titleEl = document.getElementById('match-pred-title');
  if (titleEl) {
    const actScore = act ? ` · ${act.h}:${act.a}` : '';
    let matchTitle = 'Матч ' + matchId;
    if (matchId <= 72) {
      const m = state.matches.find(x => x.id === matchId);
      if (m) matchTitle = `${teamLabel(m.h)} — ${teamLabel(m.a)}`;
    } else {
      const r32 = buildR32Teams();
      const teams = getKoTeamsForMatch(matchId, r32);
      if (teams.h && teams.a) matchTitle = `${teamLabel(teams.h)} — ${teamLabel(teams.a)}`;
    }
    titleEl.textContent = matchTitle + actScore;
  }
  
  const whenEl = document.getElementById('match-pred-when');
  if (whenEl) {
    whenEl.textContent = kickoffLabel(matchId, '');
  }
  
  const rows = collectMatchPredictions(matchId);
  const body = document.getElementById('match-pred-body');
  if (body) {
    if (!rows.length) {
      body.innerHTML = `<p style="color:var(--muted);font-size:.85rem">${t('match_bets_empty')}</p>`;
    } else {
      body.innerHTML = `<div class="lb-detail-table-wrap"><table class="lb-detail-table"><tr><th>${t('lb_col_player')}</th><th>${t('lb_col_pred')}</th><th>${t('lb_col_pts')}</th></tr>${
        rows.map(r => {
          const predStr = r.pred.h + ':' + r.pred.a + (r.pred.adv && +r.pred.h === +r.pred.a ? ' → ' + teamLabel(r.pred.adv) : '');
          const pts = act ? scorePrediction(+r.pred.h, +r.pred.a, act.h, act.a) : null;
          const ptsStr = pts != null ? `+${pts}` : '—';
          const ptsCls = pts != null ? `pts-${pts}` : '';
          return `<tr><td>${r.self ? '<strong>' + r.name + '</strong>' : r.name}</td><td>${predStr}</td><td class="${ptsCls}">${ptsStr}</td></tr>`;
        }).join('')
      }</table></div>`;
    }
  }
  modal.style.display = 'block';
}

export function closeMatchPredictions() {
  const m = document.getElementById('match-pred-modal');
  if (m) m.style.display = 'none';
}

// Bind to window for onclick handlers
window.viewDetailedUserPredictions = viewDetailedUserPredictions;
window.closeLeaderboardDetails = closeLeaderboardDetails;
window.closeMatchPredictions = closeMatchPredictions;

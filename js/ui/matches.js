import { state } from '../state.js';
import { TEAMS, GROUP_COLORS, GROUPS, ROUNDS, ROUND_ORDER, FLAG_CDN, MATCH_MD, KICKOFF_DAY, KICKOFF_WAW, PRED_LOCK_MINUTES, UK_MONTHS } from '../config.js';
import { t, roundLabel, getLang } from '../i18n.js';
import {
  getStandings,
  getGroupStats,
  getScore,
  isRoundSealed,
  getCurrentOpenRound,
  scorePrediction,
  calcRoundPoints,
  getRoundMatchIds
} from '../scoring.js';

export function flagSrc(iso) {
  return `${FLAG_CDN}/${iso}.svg`;
}

export function flagHtml(code, size = 'md') {
  const tm = TEAMS[code];
  if (!tm?.iso) return '';
  const px = size === 'lg' ? 40 : size === 'sm' ? 22 : 28;
  const h = Math.round(px * 0.75);
  const src = flagSrc(tm.iso);
  return `<img class="flag flag-${size}" src="${src}" alt="${teamLabel(code)}" width="${px}" height="${h}" loading="lazy" data-iso="${tm.iso}" data-size="${size}">`;
}

export function teamLabel(code) {
  if (!TEAMS[code]) return code;
  const tr = typeof window.teamName === 'function' ? window.teamName(code) : null;
  return tr || TEAMS[code].n;
}

export function teamWithFlag(code) {
  return TEAMS[code] ? `${flagHtml(code)} ${teamLabel(code)}` : code;
}

export function tShort(code) {
  if (!TEAMS[code]) return '?';
  return `${flagHtml(code)}<span class="team-name">${teamLabel(code)}</span>`;
}

export function tCell(code, away) {
  const cls = away ? 'team-cell away' : 'team-cell';
  return `<div class="${cls}">${tShort(code)}</div>`;
}

export function getMatchKickoffMs(id) {
  const day = KICKOFF_DAY[id], time = KICKOFF_WAW[id];
  if (!day || !time) return null;
  const parts = day.trim().split(/\s+/);
  const dom = +parts[0], month = UK_MONTHS[parts[1]];
  if (!dom || month == null) return null;
  const [hh, mm] = time.split(':').map(Number);
  // June-July 2026: Poland CEST (UTC+2)
  return Date.UTC(2026, month, dom, hh - 2, mm, 0);
}

export function isKickoffLockActive(id) {
  const kickoff = getMatchKickoffMs(id);
  if (kickoff == null) return false;
  return Date.now() >= kickoff - PRED_LOCK_MINUTES * 60 * 1000;
}

export function kickoffLabel(id, fallbackDate) {
  const ms = getMatchKickoffMs(id);
  if (ms == null) return fallbackDate || '';
  const loc = getLang() === 'uk' ? 'uk-UA' : getLang() === 'pl' ? 'pl-PL' : 'en-GB';
  const d = new Date(ms);
  const dateStr = d.toLocaleDateString(loc, { day: 'numeric', month: 'long' });
  const timeStr = d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
  return `${dateStr} · ${timeStr} (${t('tz_warsaw')})`;
}

export function isMatchPredictionClosed(id) {
  if (id <= 72) {
    const m = state.matches.find(x => x.id === id);
    if (!m) return false;
    if (m.done) return true;
    if (isKickoffLockActive(id)) return true;
    if (isRoundSealed('G' + m.md)) return true;
    return false;
  }
  if (state.koActual[id]) return true;
  if (isKickoffLockActive(id)) return true;
  const rid = getKoRoundId_local(id);
  if (rid && isRoundSealed(rid)) return true;
  return false;
}

function getKoRoundId_local(matchId) {
  for (const [rid, r] of Object.entries(ROUNDS)) {
    if (r.type === 'ko' && matchId >= r.from && matchId <= r.to) return rid;
  }
  return null;
}

export function getSealedPred(id) {
  const rid = id <= 72 ? 'G' + MATCH_MD[id] : getKoRoundId_local(id);
  if (!rid || !isRoundSealed(rid)) return null;
  const p = state.sealedRounds[rid].scores?.[id];
  return p && p.h !== '' && p.a !== '' ? p : null;
}

export function getActual_local(m) {
  if (m.done && m.hs != null && m.as != null) return { h: m.hs, a: m.as };
  return null;
}

export function scoreCompareHtml(id, m) {
  const pred = getSealedPred(id);
  const act = id <= 72 ? getActual_local(m) : state.koActual[id];
  if (!pred) return '';
  if (!act) {
    const adv = pred.adv ? ` · → ${tShort(pred.adv)}` : '';
    return `<div class="score-compare"><span class="pred" style="text-decoration:none;opacity:1;color:var(--accent)">${pred.h}:${pred.a}</span><span style="font-size:.65rem;color:var(--muted)">${t('pred_word')}${adv}</span></div>`;
  }
  const pts = scorePrediction(pred.h, pred.a, act.h, act.a);
  const cls = pts === 3 || pts === 2 ? 'good' : pts === 1 ? 'ok' : 'miss';
  const adv = pred.adv && +pred.h === +pred.a ? ` <span style="font-size:.65rem;color:var(--muted)">(→ ${tShort(pred.adv)})</span>` : '';
  return `<div class="score-compare">
    <span class="pred">${pred.h}:${pred.a}</span>
    <span class="arrow">→</span>
    <span class="act ${cls}">${act.h}:${act.a}</span>
    <span class="pts-badge pts-${pts}">+${pts}</span>${adv}
  </div>`;
}

export function ptsBadgeForMatch(m) {
  const rid = 'G' + m.md;
  if (!isRoundSealed(rid)) return '';
  const pred = state.sealedRounds[rid].scores?.[m.id];
  const act = getActual_local(m);
  if (!pred || !act) return '';
  const pts = scorePrediction(pred.h, pred.a, act.h, act.a);
  return `<span class="pts-badge pts-${pts}">+${pts}</span>`;
}

export function canEditGroupMatch(m) {
  const rid = 'G' + m.md;
  if (m.done) return false;
  if (isKickoffLockActive(m.id)) return false;
  if (isRoundSealed(rid)) return false;
  return rid === getCurrentOpenRound();
}

export function renderGroups() {
  const md = ROUNDS[state.activeGroupRound].md;
  const container = document.getElementById('groups-container');
  if (!container) return;
  container.innerHTML = '';
  
  'ABCDEFGHIJKL'.split('').forEach(g => {
    const groupMatches = state.matches.filter(m => m.g === g && m.md === md);
    if (!groupMatches.length) return;
    const st = getStandings(g);
    const stats = getGroupStats(g);
    const card = document.createElement('div');
    card.className = 'group-card';
    card.innerHTML = `<div class="group-head" style="border-left:4px solid ${GROUP_COLORS[g]}"><span>${t('group_label')} <span class="letter">${g}</span></span><span class="round-label">${roundLabel(state.activeGroupRound)}</span></div>`;
    const table = document.createElement('table');
    table.className = 'standings';
    table.innerHTML = `<tr><th>#</th><th>${t('standings_team')}</th><th>${t('standings_played')}</th><th>${t('standings_pts')}</th><th>${t('standings_gf')}</th><th>${t('standings_ga')}</th><th>${t('standings_gd')}</th></tr>`;
    
    st.forEach((tc, i) => {
      const s = stats[tc];
      const cls = i === 0 ? 'qualify-1' : i === 1 ? 'qualify-2' : i === 2 ? 'qualify-3' : 'eliminated';
      table.innerHTML += `<tr class="${cls}"><td>${i+1}</td><td class="team-cell">${tShort(tc)}</td><td>${s.played}</td><td>${s.pts}</td><td>${s.gf}</td><td>${s.ga}</td><td>${s.gd>0?'+':''}${s.gd}</td></tr>`;
    });
    card.appendChild(table);
    
    const list = document.createElement('div');
    list.className = 'matches-list';
    groupMatches.forEach(m => {
      const disp = getScore(m.id);
      const pred = getSealedPred(m.id);
      const act = getActual_local(m);
      const showCompare = pred && act;
      const locked = disp.actual || disp.locked || !canEditGroupMatch(m);
      const clickable = isMatchPredictionClosed(m.id);
      const row = document.createElement('div');
      row.className = 'match-row' + (m.done ? ' done' : '') + (disp.locked ? ' locked-pred' : '') + (clickable ? ' match-clickable' : '');
      
      if (clickable) {
        row.title = t('match_bets_title');
        row.addEventListener('click', () => {
          if (window._app && typeof window._app.showMatchPredictions === 'function') {
            window._app.showMatchPredictions(m.id);
          }
        });
      }
      
      const scoreCell = showCompare
        ? scoreCompareHtml(m.id, m)
        : `<div class="score-inputs">
          <input type="number" min="0" max="20" value="${disp.h}" ${locked?'disabled':''} data-mid="${m.id}" data-side="h">
          <span class="sep">:</span>
          <input type="number" min="0" max="20" value="${disp.a}" ${locked?'disabled':''} data-mid="${m.id}" data-side="a">
          ${ptsBadgeForMatch(m)}
        </div>`;
        
      row.innerHTML = `
        ${tCell(m.h, false)}
        ${scoreCell}
        ${tCell(m.a, true)}
        <div class="match-date">${kickoffLabel(m.id, m.d)}${isKickoffLockActive(m.id) && !m.done ? t('tag_locked_time') : ''}${act ? ' · ' + t('tag_result') : (pred || locked) ? ' · ' + t('tag_pred_lock') : ' · ' + t('tag_pred')}</div>`;
      list.appendChild(row);
    });
    card.appendChild(list);
    container.appendChild(card);
  });
  
  container.querySelectorAll('input[data-mid]').forEach(inp => {
    inp.addEventListener('input', e => {
      const id = +e.target.dataset.mid;
      const m = state.matches.find(x => x.id === id);
      if (!canEditGroupMatch(m)) return;
      const side = e.target.dataset.side;
      if (!state.scores[id]) state.scores[id] = { h: '', a: '' };
      state.scores[id][side] = e.target.value;
      
      if (window._app && typeof window._app.savePredictionsDebounced === 'function') {
        window._app.savePredictionsDebounced();
      }
      if (window._app && typeof window._app.onScoreInput === 'function') {
        window._app.onScoreInput();
      }
    });
  });
}

export function renderRoundTabs() {
  const gTabs = document.getElementById('group-round-tabs');
  if (gTabs) {
    gTabs.innerHTML = '';
    ['G1','G2','G3'].forEach(rid => {
      const btn = document.createElement('button');
      btn.className = 'round-tab' + (state.activeGroupRound === rid ? ' active' : '') + (isRoundSealed(rid) ? ' sealed' : '');
      btn.textContent = roundLabel(rid);
      btn.onclick = () => { state.activeGroupRound = rid; if (window._app) window._app.renderAll(); };
      gTabs.appendChild(btn);
    });
  }

  const koTabs = document.getElementById('ko-round-tabs');
  if (koTabs) {
    koTabs.innerHTML = '';
    ['KO1','KO2','KO3','KO4','KO5'].forEach(rid => {
      const btn = document.createElement('button');
      btn.className = 'round-tab' + (state.activeKoRound === rid ? ' active' : '') + (isRoundSealed(rid) ? ' sealed' : '');
      btn.textContent = roundLabel(rid);
      btn.onclick = () => { state.activeKoRound = rid; if (window._app) window._app.renderAll(); };
      koTabs.appendChild(btn);
    });
  }
}

export function countMissingInRound(roundId) {
  const r = ROUNDS[roundId];
  if (r.type === 'group') {
    return state.matches.filter(m => m.md === r.md && !m.done && canEditGroupMatch(m))
      .filter(m => {
        const sc = state.scores[m.id];
        return !sc || sc.h === '' || sc.a === '' || isNaN(+sc.h) || isNaN(+sc.a);
      }).length;
  }
  let miss = 0;
  for (let id = r.from; id <= r.to; id++) {
    if (id <= 72) continue; // safety check
    
    // check if KO match can be edited
    const rid = getKoRoundId_local(id);
    const active = getCurrentOpenRound();
    const canEdit = rid && !isRoundSealed(rid) && !state.koActual[id] && !isKickoffLockActive(id) && rid === active;
    if (!canEdit) continue;
    
    const sc = state.scores[id];
    const filled = sc && sc.h !== '' && sc.a !== '' && !isNaN(+sc.h) && !isNaN(+sc.a);
    if (!filled) miss++;
    else if (+sc.h === +sc.a && !sc.adv) miss++;
  }
  return miss;
}

export function renderSealBars() {
  const open = getCurrentOpenRound();
  const gBar = document.getElementById('group-seal-bar');
  const gBarBottom = document.getElementById('group-seal-bar-bottom');
  const kBar = document.getElementById('ko-seal-bar');
  const kBarBottom = document.getElementById('ko-seal-bar-bottom');

  function sealHtml(roundId, withButton) {
    const missing = countMissingInRound(roundId);
    const sealed = isRoundSealed(roundId);
    const pts = sealed ? calcRoundPoints(roundId).points : 0;
    if (sealed) {
      return `<span class="hint">${t('seal_locked', { round: roundLabel(roundId), pts })}</span>`;
    }
    const hint = `<span class="hint">${t('seal_active', { round: roundLabel(roundId) })}${missing ? t('seal_missing', { n: missing }) : t('seal_ready')}</span>`;
    if (!withButton) return hint;
    return `${hint}<button type="button" class="gold seal-action-btn" onclick="window._app.sealRound('${roundId}')" ${missing ? 'disabled style="opacity:.5"' : ''}>${t('seal_btn')}</button>`;
  }

  function fillBars(topEl, bottomEl, roundId, kind) {
    if (!topEl || !bottomEl) return;
    const isGroup = kind === 'G';
    const active = open && open.startsWith(isGroup ? 'G' : 'KO');
    if (!active || !roundId || !roundId.startsWith(isGroup ? 'G' : 'KO')) {
      const rid = isGroup ? state.activeGroupRound : state.activeKoRound;
      const msg = isGroup
        ? (isRoundSealed(state.activeGroupRound) ? t('seal_round_closed', { round: roundLabel(state.activeGroupRound) }) : t('seal_group_done'))
        : (isRoundSealed(state.activeKoRound) ? t('seal_round_closed', { round: roundLabel(state.activeKoRound) }) : t('seal_ko_pick'));
      topEl.innerHTML = `<span class="hint">${msg}</span>`;
      bottomEl.innerHTML = '';
      bottomEl.style.display = 'none';
      return;
    }
    topEl.innerHTML = sealHtml(roundId, false);
    if (isRoundSealed(roundId)) {
      bottomEl.innerHTML = '';
      bottomEl.style.display = 'none';
    } else {
      bottomEl.style.display = '';
      bottomEl.innerHTML = sealHtml(roundId, true);
    }
  }

  if (open && open.startsWith('G')) fillBars(gBar, gBarBottom, open, 'G');
  else fillBars(gBar, gBarBottom, null, 'G');

  if (open && open.startsWith('KO')) fillBars(kBar, kBarBottom, open, 'KO');
  else fillBars(kBar, kBarBottom, null, 'KO');
}

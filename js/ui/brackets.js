import { state } from '../state.js';
import { R32, KO_TREE, ROUNDS } from '../config.js';
import { t, roundLabel } from '../i18n.js';
import {
  flagHtml,
  teamLabel,
  tShort,
  kickoffLabel,
  isMatchPredictionClosed,
  isKickoffLockActive,
  scoreCompareHtml,
  getSealedPred
} from './matches.js';
import {
  buildR32Teams,
  getThirdMapping,
  allGroupDone,
  isRoundSealed,
  getKoWinnerFromScore,
  getKoTeamsForMatch,
  getKoTeam,
  getScore,
  getCurrentOpenRound
} from '../scoring.js';

export function ptsBadgeKo(id) {
  const rid = getKoRoundId_local(id);
  if (!rid || !isRoundSealed(rid)) return '';
  const pred = state.sealedRounds[rid].scores?.[id];
  const act = state.koActual[id];
  if (!pred || !act) return '';
  const pts = scorePrediction_local(pred.h, pred.a, act.h, act.a);
  return ` <span class="pts-badge pts-${pts}">+${pts}</span>`;
}

function scorePrediction_local(ph, pa, ah, aa) {
  ph = +ph; pa = +pa; ah = +ah; aa = +aa;
  if (ph === ah && pa === aa) return 3;
  const pd = ph - pa, ad = ah - aa;
  if (pd === ad) return 2;
  const po = pd > 0 ? 'W' : pd < 0 ? 'L' : 'D';
  const ao = ad > 0 ? 'W' : ad < 0 ? 'L' : 'D';
  return po === ao ? 1 : 0;
}

function getKoRoundId_local(matchId) {
  for (const [rid, r] of Object.entries(ROUNDS)) {
    if (r.type === 'ko' && matchId >= r.from && matchId <= r.to) return rid;
  }
  return null;
}

export function canEditKoMatch(id) {
  const rid = getKoRoundId_local(id);
  if (!rid || isRoundSealed(rid)) return false;
  if (state.koActual[id]) return false;
  if (isKickoffLockActive(id)) return false;
  const open = getCurrentOpenRound();
  return rid === open;
}

export function clearDownstream(id) {
  const deps = {
    73:[89],74:[90],75:[89],76:[91],77:[90],78:[91],79:[92],80:[92],
    81:[93],82:[93],83:[94],84:[94],85:[95],86:[95],87:[96],88:[96],
    89:[97],90:[97],91:[99],92:[99],93:[98],94:[98],95:[100],96:[100],
    97:[101],98:[101],99:[102],100:[102],101:[103,104],102:[103,104],103:[],104:[]
  };
  const toClear = new Set();
  function walk(i) {
    (deps[i]||[]).forEach(j => { toClear.add(j); walk(j); });
  }
  walk(id);
  toClear.forEach(i => { delete state.scores[i]; state.scores[i] = { h:'', a:'' }; });
}

export function makeKoMatch(id, label, home, away) {
  const div = document.createElement('div');
  const clickable = isMatchPredictionClosed(id);
  div.className = 'ko-match' + (clickable ? ' match-clickable' : '');
  
  if (clickable) {
    div.title = t('match_bets_title');
    div.addEventListener('click', e => {
      if (e.target.closest('input, select, button')) return;
      if (window._app && typeof window._app.showMatchPredictions === 'function') {
        window._app.showMatchPredictions(id);
      }
    });
  }
  
  const disp = getScore(id);
  const locked = disp.actual || disp.locked || !canEditKoMatch(id);
  const editable = canEditKoMatch(id) && home && away;
  const pred = getSealedPred(id);
  const act = state.koActual[id] || null;
  const showCompare = pred && act;

  const mid = document.createElement('div');
  mid.className = 'mid';
  mid.innerHTML = `${label}${locked ? ' 🔒' : ''}${!showCompare ? ptsBadgeKo(id) : ''}`;
  div.appendChild(mid);
  
  const whenLine = kickoffLabel(id, '');
  if (whenLine) {
    const w = document.createElement('div');
    w.className = 'ko-when';
    w.style.cssText = 'font-size:.65rem;color:var(--muted);text-align:center;margin:-.2rem 0 .35rem';
    w.textContent = whenLine;
    div.appendChild(w);
  }

  if (!home || !away) {
    const tbd = document.createElement('div');
    tbd.className = 'team-cell tbd';
    tbd.style.cssText = 'font-style:italic;color:var(--muted)';
    tbd.textContent = t('ko_waiting');
    div.appendChild(tbd);
    return div;
  }

  const homeEl = document.createElement('div');
  homeEl.className = 'team-cell';
  homeEl.style.marginBottom = '.35rem';
  homeEl.innerHTML = tShort(home);
  div.appendChild(homeEl);

  if (showCompare) {
    const cmp = document.createElement('div');
    cmp.style.cssText = 'text-align:center;margin:.3rem 0';
    cmp.innerHTML = scoreCompareHtml(id);
    div.appendChild(cmp);
  } else {
    const row = document.createElement('div');
    row.className = 'score-inputs';
    row.style.cssText = 'justify-content:center;margin:.3rem 0';
    row.innerHTML = `
      <input type="number" min="0" max="20" value="${disp.h}" ${locked?'disabled':''} data-koid="${id}" data-side="h">
      <span class="sep">:</span>
      <input type="number" min="0" max="20" value="${disp.a}" ${locked?'disabled':''} data-koid="${id}" data-side="a">`;
    div.appendChild(row);
    row.querySelectorAll('input').forEach(inp => {
      inp.addEventListener('input', e => {
        if (!canEditKoMatch(id)) return;
        if (!state.scores[id]) state.scores[id] = { h: '', a: '' };
        state.scores[id][e.target.dataset.side] = e.target.value;
        clearDownstream(id);
        
        if (window._app && typeof window._app.savePredictionsDebounced === 'function') {
          window._app.savePredictionsDebounced();
        }
        if (window._app && typeof window._app.onScoreInput === 'function') {
          window._app.onScoreInput();
        }
      });
    });
  }

  const awayEl = document.createElement('div');
  awayEl.className = 'team-cell away';
  awayEl.style.textAlign = 'right';
  awayEl.innerHTML = tShort(away);
  div.appendChild(awayEl);

  const sc = getScore(id);
  if (editable && sc.h !== '' && sc.a !== '' && +sc.h === +sc.a) {
    const pen = document.createElement('div');
    pen.style.cssText = 'font-size:.72rem;text-align:center;margin-top:.3rem;color:var(--muted)';
    pen.appendChild(document.createTextNode(t('ko_penalty_pick') + ' '));
    [home, away].forEach(tc => {
      const b = document.createElement('button');
      b.innerHTML = flagHtml(tc, 'sm');
      b.title = teamLabel(tc);
      b.style.cssText = 'margin:0 .2rem;padding:.2rem .4rem;font-size:.75rem;cursor:pointer;border-radius:6px';
      if (sc.adv === tc) { b.style.borderColor = 'var(--accent)'; b.style.boxShadow = '0 0 8px var(--glow)'; }
      b.onclick = () => {
        state.scores[id].adv = tc;
        clearDownstream(id);
        if (window._app && typeof window._app.savePredictionsDebounced === 'function') {
          window._app.savePredictionsDebounced();
        }
        if (window._app && typeof window._app.onScoreInput === 'function') {
          window._app.onScoreInput();
        }
      };
      pen.appendChild(b);
    });
    div.appendChild(pen);
  }

  return div;
}

export function renderKnockout() {
  const container = document.getElementById('knockout-container');
  if (!container) return;
  
  const r32teams = buildR32Teams();
  const { adv } = getThirdMapping();
  const info = document.getElementById('third-info');
  const groupsReady = ['G1','G2','G3'].every(isRoundSealed);
  
  if (info) {
    if (groupsReady && allGroupDone()) {
      info.innerHTML = `<strong>${t('third_best')}</strong><div style="display:flex;flex-wrap:wrap;gap:.5rem 1rem;margin-top:.5rem">${adv.map(x => `<span class="team-inline">${flagHtml(x.team)}<span>${x.g}: ${teamLabel(x.team)}</span></span>`).join('')}</div>`;
    } else if (groupsReady) {
      info.innerHTML = t('third_sealed');
    } else {
      const sealed = ['G1','G2','G3'].filter(isRoundSealed).length;
      info.innerHTML = t('third_progress', { n: sealed });
    }
  }

  container.innerHTML = '';
  const kr = ROUNDS[state.activeKoRound];

  if (kr.from === 73) {
    const sec = document.createElement('div');
    sec.className = 'knockout-section';
    sec.innerHTML = `<h2>${roundLabel(state.activeKoRound)}</h2>`;
    const grid = document.createElement('div');
    grid.className = 'ko-grid';
    R32.forEach(m => grid.appendChild(makeKoMatch(m.id, m.l, r32teams[m.id]?.h, r32teams[m.id]?.a)));
    sec.appendChild(grid);
    container.appendChild(sec);
  } else {
    const sec = document.createElement('div');
    sec.className = 'knockout-section';
    sec.innerHTML = `<h2>${roundLabel(state.activeKoRound)}</h2>`;
    const grid = document.createElement('div');
    grid.className = 'ko-grid';
    for (let id = kr.from; id <= kr.to; id++) {
      let label = 'M' + id, home = null, away = null;
      if (id >= 73 && id <= 88) {
        const m = R32.find(x => x.id === id);
        label = m.l;
        home = r32teams[id]?.h; away = r32teams[id]?.a;
      } else {
        for (const rt of KO_TREE) {
          const m = rt.matches.find(x => x.id === id);
          if (m) { label = m.l; home = getKoTeam(m.h, r32teams); away = getKoTeam(m.a, r32teams); break; }
        }
      }
      grid.appendChild(makeKoMatch(id, label, home, away));
    }
    sec.appendChild(grid);
    container.appendChild(sec);
  }

  const champ = getKoWinnerFromScore(104, getKoTeamsForMatch(104, r32teams).h, getKoTeamsForMatch(104, r32teams).a);
  const champEl = document.getElementById('champion-name');
  if (champEl) {
    if (champ) champEl.innerHTML = `${flagHtml(champ, 'lg')}<span>${teamLabel(champ)}</span>`;
    else champEl.textContent = '—';
  }
}

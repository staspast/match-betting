import { state } from './state.js';
import { apiFetch } from './api.js';
import { t, roundLabel, getLang, setLang, getHowtoHtml } from './i18n.js';
import { ROUNDS, ROUND_ORDER, MATCH_MD } from './config.js';
import {
  calcRoundPoints,
  calcTotalPoints,
  isRoundSealed,
  getCurrentOpenRound,
  buildR32Teams,
  getThirdMapping,
  getKoWinnerFromScore,
  getKoTeamsForMatch
} from './scoring.js';
import { updateAuthUI, openAuthModal } from './ui/auth.js';
import { renderRoundTabs, renderSealBars, renderGroups, countMissingInRound } from './ui/matches.js';
import { renderKnockout } from './ui/brackets.js';
import { renderSummary } from './ui/summary.js';
import { loadLeaderboard, showMatchPredictions, viewDetailedUserPredictions } from './ui/leaderboard.js';

let saveTimeout = null;

export function savePredictionsDebounced() {
  if (!state.currentUser) return;
  if (saveTimeout) clearTimeout(saveTimeout);
  
  saveTimeout = setTimeout(async () => {
    const payload = [];
    Object.entries(state.scores).forEach(([matchId, s]) => {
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
      console.log("Predictions saved to server successfully.");
    } catch (e) {
      console.error("Failed to save predictions to server:", e);
    }
  }, 800);
}

export function onScoreInput() {
  updateProgress();
  renderScoreboard();
  renderSealBars();
  renderGroups();
  renderKnockout();
}

export function updateProgress() {
  let filled = state.matches.filter(m => m.done).length;
  ROUND_ORDER.forEach(rid => {
    if (!isRoundSealed(rid)) return;
    const r = ROUNDS[rid];
    if (r.type === 'group') {
      filled += state.matches.filter(m => m.md === r.md && !m.done).length;
    } else {
      filled += (r.to - r.from + 1);
    }
  });
  
  const open = getCurrentOpenRound();
  if (open) {
    const r = ROUNDS[open];
    if (r.type === 'group') {
      filled += state.matches.filter(m => m.md === r.md && !m.done).filter(m => {
        const s = state.scores[m.id];
        return s && s.h !== '' && s.a !== '';
      }).length;
    } else {
      for (let id = r.from; id <= r.to; id++) {
        if (id <= 72) continue;
        const s = state.scores[id];
        if (s && s.h !== '' && s.a !== '' && (+s.h !== +s.a || s.adv)) filled++;
      }
    }
  }
  
  const pct = Math.round(filled / 104 * 100);
  const status = open ? t('progress_active', { round: roundLabel(open) }) : t('progress_done');
  const txtEl = document.getElementById('progress-text');
  const fillEl = document.getElementById('progress-fill');
  if (txtEl) txtEl.textContent = t('progress', { filled, status });
  if (fillEl) fillEl.style.width = pct + '%';
}

export function renderScoreboard() {
  const { total, byRound } = calcTotalPoints();
  const totEl = document.getElementById('total-points');
  const brkEl = document.getElementById('points-breakdown');
  if (totEl) totEl.textContent = total;
  
  if (brkEl) {
    const parts = ROUND_ORDER.filter(r => isRoundSealed(r)).map(rid => {
      const live = calcRoundPoints(rid).points;
      const atSeal = state.sealedRounds[rid].pointsAtSeal ?? live;
      return `${roundLabel(rid)}: ${live} ${t('points_short')}${live !== atSeal ? ` (${t('breakdown_was', { n: atSeal })})` : ''}`;
    });
    brkEl.innerHTML = parts.length
      ? parts.join(' · ') + ` · <strong>${t('breakdown_total')}: ${total}</strong>`
      : t('breakdown_empty');
  }
}

export async function sealRound(roundId) {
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
    
    const pts = calcRoundPoints(roundId).points;
    alert(t('alert_seal_ok', {
      round: roundLabel(roundId),
      pts: pts,
      total: calcTotalPoints().total,
      next: ''
    }));
    
    printRoundCoupon(roundId);
    
    const next = getCurrentOpenRound();
    if (next?.startsWith('G')) state.activeGroupRound = next;
    if (next?.startsWith('KO')) {
      state.activeKoRound = next;
      const tabEl = document.querySelector('[data-tab=knockout]');
      if (tabEl) tabEl.click();
    }
  } catch (e) {
    alert("Error sealing round: " + e.message);
  }
}

export function buildCumulativeTicketString() {
  const sealed = ROUND_ORDER.filter(isRoundSealed);
  if (!sealed.length) return '';
  const payload = {
    v: 3,
    name: state.currentUser ? state.currentUser.username : t('placeholder_player_locked'),
    sealedRounds: state.sealedRounds,
    lastRound: sealed[sealed.length - 1],
    updatedAt: new Date().toISOString()
  };
  return 'FIFA26C|' + btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
}

export function buildRoundSectionHtml(roundId) {
  const r = ROUNDS[roundId];
  const snap = state.sealedRounds[roundId];
  const sealedAt = snap?.sealedAt ? new Date(snap.sealedAt).toLocaleDateString('uk-UA') : '—';
  const roundPts = calcRoundPoints(roundId).points;
  
  const lines = [];
  if (r.type === 'group') {
    state.matches.filter(m => m.md === r.md).forEach(m => {
      const pred = state.sealedRounds[roundId]?.scores?.[m.id];
      if (!pred || pred.h === '') return;
      const act = m.done && m.hs != null ? { h: m.hs, a: m.as } : null;
      const pts = act ? scorePrediction(pred.h, pred.a, act.h, act.a) : null;
      lines.push({ n: m.id, label: `${teamLabel(m.h)} — ${teamLabel(m.a)}`, when: kickoffLabel(m.id, m.d), pred, act, pts });
    });
  } else {
    const r32 = buildR32Teams();
    for (let id = r.from; id <= r.to; id++) {
      const pred = state.sealedRounds[roundId]?.scores?.[id];
      if (!pred || pred.h === '') continue;
      const teams = getKoTeamsForMatch(id, r32);
      const label = teams.h && teams.a ? `${teamLabel(teams.h)} — ${teamLabel(teams.a)}` : 'M' + id;
      const act = state.koActual[id] || null;
      const pts = act ? scorePrediction(pred.h, pred.a, act.h, act.a) : null;
      lines.push({ n: id, label, when: kickoffLabel(id, ''), pred, act, pts });
    }
  }

  const rows = lines.map((ln, i) => {
    const predStr = ln.pred.h + ':' + ln.pred.a + (ln.pred.adv && +ln.pred.h === +ln.pred.a ? ' → ' + teamLabel(ln.pred.adv) : '');
    const resStr = ln.act ? `${ln.act.h}:${ln.act.a}` : '—';
    const ptsStr = ln.pts != null ? `+${ln.pts}` : '—';
    return `<tr><td class="n">${i + 1}</td><td class="match">${ln.label}<div class="when">${ln.when || ''}</div></td><td class="pred">${predStr}</td><td class="res">${resStr}</td><td class="pts">${ptsStr}</td></tr>`;
  }).join('');
  
  let extra = '';
  if (roundId === 'KO1') {
    const { adv } = getThirdMapping();
    extra = `<div class="extra"><strong>8×3-є місце:</strong> ${adv.map(x => `${x.g}: ${teamLabel(x.team)}`).join(' · ')}</div>`;
  }
  return `<div class="round-block">
    <div class="round-title">── ${r.name} · ${sealedAt} · ${roundPts} оч. ──</div>
    ${extra}
    <table><tr><th>#</th><th>Матч</th><th>Прогноз</th><th>Результат</th><th>Очки</th></tr>${rows}</table>
  </div>`;
}

export function buildCouponDocument(roundId) {
  const name = state.currentUser ? state.currentUser.username : t('placeholder_player_locked');
  const sealedList = ROUND_ORDER.filter(isRoundSealed);
  const latest = roundId || sealedList[sealedList.length - 1];
  const r = ROUNDS[latest];
  const dateStr = new Date().toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const code = buildCumulativeTicketString();
  const { total, byRound } = calcTotalPoints();
  const sections = sealedList.map(rid => buildRoundSectionHtml(rid)).join('');
  const totalsLine = sealedList.map(rid => `${ROUNDS[rid].name}: ${byRound[rid] || 0}`).join(' · ');

  return `<!DOCTYPE html><html lang="uk"><head><meta charset="UTF-8"><title>Купон — ${name}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Courier New', Consolas, monospace; font-size: 10px; color: #111; background: #fff; padding: 10px; max-width: 80mm; margin: 0 auto; }
  .slip { border: 2px dashed #333; padding: 10px 8px; }
  .head { text-align: center; border-bottom: 1px solid #333; padding-bottom: 8px; margin-bottom: 8px; }
  .head h1 { font-size: 12px; letter-spacing: 1px; }
  .head h2 { font-size: 10px; font-weight: normal; margin-top: 3px; }
  .meta { margin-bottom: 8px; line-height: 1.5; font-size: 10px; }
  .meta strong { display: inline-block; min-width: 58px; }
  .round-block { margin: 10px 0; page-break-inside: avoid; }
  .round-title { font-weight: bold; text-align: center; margin: 6px 0; font-size: 9px; }
  table { width: 100%; border-collapse: collapse; font-size: 9px; }
  th { border-bottom: 1px solid #333; text-align: left; padding: 2px; font-size: 8px; }
  td { padding: 2px; border-bottom: 1px dotted #ccc; vertical-align: top; }
  .n { width: 12px; color: #666; }
  .pred, .res { text-align: center; white-space: nowrap; }
  .pts { text-align: center; font-weight: bold; }
  .extra { font-size: 8px; margin: 4px 0; padding: 4px; border: 1px solid #ccc; }
  .totals { border-top: 2px solid #333; padding-top: 6px; margin-top: 8px; line-height: 1.5; font-size: 10px; }
  .foot { margin-top: 8px; padding-top: 6px; border-top: 1px dashed #999; font-size: 7px; color: #333; line-height: 1.3; }
  .coupon-code { font-family: 'Courier New', monospace; font-size: 5.5px; line-height: 1.15; white-space: pre-wrap; word-break: break-all; margin: 4px 0 0; padding: 0; border: none; background: transparent; color: #222; }
  .when { font-size: 7px; color: #666; margin-top: 1px; }
  .legend { font-size: 7px; color: #666; margin-top: 4px; }
  @page { size: 80mm auto; margin: 4mm; }
  @media print { html, body { width: 80mm; padding: 0; } .slip { border: none; } }
</style></head><body>
<div class="slip">
  <div class="head">
    <h1>⚽ FIFA WORLD CUP 2026</h1>
    <h2>НАКОПИЧУВАЛЬНИЙ КУПОН ПРОГНОЗУ</h2>
  </div>
  <div class="meta">
    <div><strong>Гравець:</strong> ${name}</div>
    <div><strong>Тури:</strong> ${sealedList.map(rid => ROUNDS[rid].name).join(' → ')}</div>
    <div><strong>Оновлено:</strong> ${dateStr}</div>
    <div><strong>Новий тур:</strong> ${r.name}</div>
  </div>
  ${sections}
  <div class="totals">
    <div>${totalsLine}</div>
    <div><strong>ВСЬОГО ОЧОК: ${total}</strong></div>
  </div>
  <div class="legend">3=точний · 2=різниця · 1=результат · 0=промах · —=ще не зіграно</div>
  <div class="foot"><strong>КОД ДЛЯ ІМПОРТУ / ЛІДЕРІВ</strong> — завантаж цей PDF у додаток:<pre class="coupon-code">${code}</pre></div>
</div>
</body></html>`;
}

export function printCumulativeCoupon() {
  if (!ROUND_ORDER.some(isRoundSealed)) { alert(t('alert_copy_first')); return; }
  const sealed = ROUND_ORDER.filter(isRoundSealed);
  printRoundCoupon(sealed[sealed.length - 1]);
}

export function isMobilePrint() {
  return window.matchMedia('(max-width: 768px)').matches
    || /iPhone|iPad|iPod|Android|Mobi|Mobile/i.test(navigator.userAgent);
}

export function ensurePrintModal() {
  let modal = document.getElementById('coupon-print-modal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'coupon-print-modal';
  modal.innerHTML = `<div class="print-modal-actions">
    <button type="button" id="print-modal-do">🖨️ Друк / Зберегти PDF</button>
    <button type="button" id="print-modal-close">✕</button>
  </div>
  <iframe id="print-modal-frame" title="Купон для друку"></iframe>`;
  document.body.appendChild(modal);
  document.getElementById('print-modal-close').onclick = () => modal.classList.remove('open');
  return modal;
}

export function printHtmlInFrame(frame, html, autoPrint) {
  const win = frame.contentWindow;
  const doc = win.document;
  doc.open();
  doc.write(html);
  doc.close();
  const doPrint = () => {
    win.focus();
    win.print();
  };
  if (autoPrint) setTimeout(doPrint, 350);
  return doPrint;
}

export function openPrintDocument(html, autoPrint) {
  if (isMobilePrint()) {
    const modal = ensurePrintModal();
    const frame = document.getElementById('print-modal-frame');
    const doPrint = printHtmlInFrame(frame, html, false);
    document.getElementById('print-modal-do').onclick = doPrint;
    modal.classList.add('open');
    return;
  }
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none';
  document.body.appendChild(iframe);
  printHtmlInFrame(iframe, html, !!autoPrint);
  setTimeout(() => iframe.remove(), 2000);
}

export function printRoundCoupon(roundId) {
  if (!isRoundSealed(roundId)) return;
  openPrintDocument(buildCouponDocument(roundId), true);
}

export function exportPDF() {
  if (!ROUND_ORDER.some(isRoundSealed)) {
    alert(t('alert_pdf_first'));
    return;
  }
  printCumulativeCoupon();
}

export async function fetchResults(manual) {
  const el = document.getElementById('sync-status');
  if (el) {
    el.textContent = t('sync_loading');
    el.style.color = 'var(--accent)';
  }
  try {
    const res = await apiFetch('/tournaments/wc2026/matches/sync', { method: 'POST' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const updated = data.updated_matches_count || 0;
    
    await initializeDashboard();
    
    const loc = getLang() === 'uk' ? 'uk-UA' : getLang() === 'pl' ? 'pl-PL' : 'en-GB';
    const now = new Date().toLocaleString(loc);
    if (el) {
      el.textContent = t('sync_ok', { time: now, n: updated });
      el.style.color = 'var(--accent)';
    }
    if (manual && updated === 0) {
      alert(t('sync_no_new'));
    }
  } catch (e) {
    if (el) {
      el.textContent = t('sync_fail');
      el.style.color = '#ff8a8a';
    }
    if (manual) {
      alert(t('alert_sync_error', { msg: e.message }));
    }
  }
}

export function applyStaticI18n() {
  document.title = t('page_title');
  const sub = document.getElementById('brand-sub');
  if (sub) sub.innerHTML = t('sub_brand');
  document.querySelectorAll('[data-i18n]').forEach(el => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-html]').forEach(el => {
    el.innerHTML = t(el.dataset.i18n-html);
  });
  document.documentElement.style.setProperty('--match-click-hint', `"${t('tag_click_bets')}"`);
  document.documentElement.style.setProperty('--ko-click-hint', `"${t('tag_click_bets')}"`);
  document.querySelectorAll('.lang-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.lang === getLang());
  });
}

export function renderHowTo() {
  const el = document.getElementById('howto-content');
  if (!el) return;
  el.innerHTML = `<h3>${t('howto_title')}</h3>${getHowtoHtml()}`;
}

export function onLangChange() {
  applyStaticI18n();
  renderAll();
}

export function renderAll() {
  applyStaticI18n();
  renderRoundTabs();
  renderSealBars();
  renderScoreboard();
  renderGroups();
  renderKnockout();
  renderSummary();
  renderHowTo();
  updateProgress();
  loadLeaderboard(); // STANDINGS ARE SYNCHRONIZED DIRECTLY FROM THE DB IN REAL-TIME
}

export async function initializeDashboard() {
  try {
    // 1. Load Match Schedule
    const matchesRes = await apiFetch("/tournaments/wc2026/matches");
    state.matches = await matchesRes.json();
    
    state.matches.forEach(m => {
      m.md = MATCH_MD[m.id];
      m.g = m.group_name;
      m.h = m.home_team;
      m.a = m.away_team;
      m.d = m.kickoff_time;
      m.hs = m.home_score;
      m.as = m.away_score;
    });

    // 2. Load User Predictions
    const predRes = await apiFetch("/tournaments/wc2026/predictions/me");
    const predData = await predRes.json();
    
    state.scores = {};
    state.sealedRounds = {};
    state.koActual = {};
    
    // Populate draft scores
    predData.predictions.forEach(p => {
      state.scores[p.match_id] = {
        h: String(p.home_score),
        a: String(p.away_score),
        adv: p.advance_team
      };
    });

    // Populate sealed status
    predData.sealed_rounds.forEach(code => {
      state.sealedRounds[code] = {
        sealedAt: new Date().toISOString(),
        scores: {}
      };
      
      const r = ROUNDS[code];
      if (r.type === 'group') {
        state.matches.filter(m => m.md === r.md).forEach(m => {
          const pred = state.scores[m.id];
          if (pred) {
            state.sealedRounds[code].scores[m.id] = pred;
          }
        });
      } else {
        for (let id = r.from; id <= r.to; id++) {
          const pred = state.scores[id];
          if (pred) {
            state.sealedRounds[code].scores[id] = pred;
          }
        }
      }
    });

    // Populate actual KO scores
    state.matches.forEach(m => {
      if (m.id > 72 && m.done && m.hs != null && m.as != null) {
        state.koActual[m.id] = { h: m.hs, a: m.as, adv: m.winner_code };
      }
    });

    // Initialize missing scores structures
    state.matches.forEach(m => {
      if (!m.done && !state.scores[m.id]) {
        state.scores[m.id] = { h: '', a: '' };
      }
    });
    for (let id = 73; id <= 104; id++) {
      if (!state.koActual[id] && !state.scores[id]) {
        state.scores[id] = { h: '', a: '' };
      }
    }

    renderAll();
  } catch (e) {
    console.error("Dashboard initialization failed:", e);
  }
}

// Set up startup events
document.addEventListener("DOMContentLoaded", async () => {
  window.addEventListener("unauthorized", () => {
    updateAuthUI();
    openAuthModal();
  });
  
  // Set active tabs bindings
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      const panel = document.getElementById('panel-' + tab.dataset.tab);
      if (panel) panel.classList.add('active');
    });
  });

  // Init compact chrome wrapper scroll bindings
  (function initCompactChrome() {
    const header = document.querySelector('header.hero');
    const scoreboard = document.getElementById('scoreboard');
    let ticking = false;
    const apply = () => {
      const compact = window.scrollY > 72;
      header?.classList.toggle('header-compact', compact);
      scoreboard?.classList.toggle('scoreboard-compact', compact);
    };
    window.addEventListener('scroll', () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => { apply(); ticking = false; });
    }, { passive: true });
    apply();
  })();

  // Image flags fallback
  document.addEventListener('error', e => {
    const img = e.target;
    if (!img?.classList?.contains('flag') || img.dataset.fallback) return;
    img.dataset.fallback = '1';
    const span = document.createElement('span');
    span.className = 'flag-fallback flag-' + (img.dataset.size || 'md');
    span.textContent = (img.dataset.iso || '').split('-').pop().slice(0, 3).toUpperCase();
    span.title = img.alt || '';
    img.replaceWith(span);
  }, true);

  // Periodic refresh loop
  setInterval(() => {
    if (document.hidden) return;
    renderGroups();
    renderKnockout();
    renderSealBars();
    loadLeaderboard();
  }, 60000);

  // Session verification
  const token = localStorage.getItem("auth_token");
  if (token) {
    try {
      const res = await apiFetch("/users/me");
      state.currentUser = await res.json();
      updateAuthUI();
      await initializeDashboard();
      
      const el = document.getElementById('sync-status');
      if (el) el.textContent = t('sync_initial');
      await fetchResults(false);
    } catch {
      logoutUser();
    }
  } else {
    updateAuthUI();
    openAuthModal();
  }
});

// App references mapping for global triggers
window._app = {
  onLangChange,
  savePredictionsDebounced,
  onScoreInput,
  sealRound,
  renderAll,
  viewDetailedUserPredictions,
  closeLeaderboardDetails,
  showMatchPredictions,
  closeMatchPredictions,
  initializeDashboard
};

// Bind to window for direct HTML handlers
window.exportPDF = exportPDF;
window.fetchResults = fetchResults;

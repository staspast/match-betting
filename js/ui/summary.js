import { state } from '../state.js';
import { ROUND_ORDER } from '../config.js';
import { t, roundLabel, getLang } from '../i18n.js';
import { flagHtml, teamLabel, tShort } from './matches.js';
import {
  getStandings,
  getThirdMapping,
  buildR32Teams,
  getKoWinnerFromScore,
  getKoTeamsForMatch,
  calcTotalPoints,
  isRoundSealed
} from '../scoring.js';

function dateLocale() {
  const l = getLang();
  return l === 'uk' ? 'uk-UA' : l === 'pl' ? 'pl-PL' : 'en-GB';
}

export function renderSummary() {
  const el = document.getElementById('summary-content');
  if (!el) return;
  
  const name = (state.currentUser && state.currentUser.username) || t('placeholder_player_locked');
  const date = new Date().toLocaleDateString(dateLocale(), { day:'numeric', month:'long', year:'numeric', hour:'2-digit', minute:'2-digit' });
  let html = `<h3>${t('summary_title', { name })}</h3><p style="color:var(--muted);margin-bottom:1rem">${t('summary_date', { date })}</p>`;

  html += `<h3>${t('summary_groups')}</h3><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:.5rem">`;
  'ABCDEFGHIJKL'.split('').forEach(g => {
    const st = getStandings(g);
    html += `<div><strong>${t('group_label')} ${g}:</strong><br>1. <span class="team-inline">${tShort(st[0])}</span><br>2. <span class="team-inline">${tShort(st[1])}</span></div>`;
  });
  html += '</div>';

  const { adv } = getThirdMapping();
  html += `<h3 style="margin-top:1rem">${t('summary_thirds')}</h3><div style="display:flex;flex-wrap:wrap;gap:.4rem 1rem">${adv.map(x => `<span class="team-inline">${flagHtml(x.team,'sm')} ${x.g}: ${teamLabel(x.team)}</span>`).join('')}</div>`;

  const r32 = buildR32Teams();
  const champ = getKoWinnerFromScore(104, getKoTeamsForMatch(104, r32).h, getKoTeamsForMatch(104, r32).a);
  if (champ) {
    html += `<h3 style="margin-top:1rem">${t('summary_champ')}</h3><p style="font-size:1.3rem;color:var(--gold);display:flex;align-items:center;gap:.5rem">${flagHtml(champ,'lg')} ${teamLabel(champ)}</p>`;
  }
  const ko5teams = getKoTeamsForMatch(103, r32);
  const third = getKoWinnerFromScore(103, ko5teams.h, ko5teams.a);
  if (third) {
    html += `<p style="display:flex;align-items:center;gap:.4rem">${t('summary_third_place')} ${flagHtml(third)} ${teamLabel(third)}</p>`;
  }

  const { total, byRound } = calcTotalPoints();
  if (total > 0) {
    html += `<h3 style="margin-top:1rem">${t('summary_pts')}</h3><p>${ROUND_ORDER.filter(r=>isRoundSealed(r)).map(r=>`${roundLabel(r)}: ${byRound[r]||0}`).join(' · ')}</p><p><strong>${t('summary_total', { total })}</strong></p>`;
    html += `<p style="font-size:.78rem;color:var(--muted)">${t('pts_legend')}</p>`;
  }

  el.innerHTML = html;
}

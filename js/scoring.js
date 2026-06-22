import { state } from './state.js';
import { TEAMS, GROUPS, R32, KO_TREE, THIRD_SLOTS, ANNEX, ROUNDS, ROUND_ORDER, MATCH_MD } from './config.js';
import { teamName, teamName as getTeamName } from './i18n.js';

// Re-map teamLabel to use translated/original name
function teamLabel(code) {
  if (!TEAMS[code]) return code;
  const tr = teamName(code);
  return tr || TEAMS[code].n;
}

export function scorePrediction(ph, pa, ah, aa) {
  ph = +ph; pa = +pa; ah = +ah; aa = +aa;
  if (ph === ah && pa === aa) return 3;
  const pd = ph - pa, ad = ah - aa;
  if (pd === ad) return 2;
  const po = pd > 0 ? 'W' : pd < 0 ? 'L' : 'D';
  const ao = ad > 0 ? 'W' : ad < 0 ? 'L' : 'D';
  return po === ao ? 1 : 0;
}

export function getRoundMatchIds(roundId) {
  const r = ROUNDS[roundId];
  if (r.type === 'group') return state.matches.filter(m => m.md === r.md).map(m => m.id);
  const ids = [];
  for (let i = r.from; i <= r.to; i++) ids.push(i);
  return ids;
}

export function isRoundSealed(roundId) {
  return !!state.sealedRounds[roundId];
}

export function getCurrentOpenRound() {
  return ROUND_ORDER.find(r => !isRoundSealed(r)) || null;
}

export function getScore(id) {
  const m = id <= 72 ? state.matches.find(x => x.id === id) : null;
  if (m && m.done) return { h: m.hs, a: m.as, actual: true };
  if (id > 72 && state.koActual[id]) return { ...state.koActual[id], actual: true };

  const rid = id <= 72 ? 'G' + MATCH_MD[id] : getKoRoundId(id);
  if (rid && isRoundSealed(rid)) {
    const p = state.sealedRounds[rid].scores?.[id];
    if (p) return { ...p, locked: true };
  }
  return state.scores[id] || { h: '', a: '' };
}

export function getKoRoundId(matchId) {
  for (const [rid, r] of Object.entries(ROUNDS)) {
    if (r.type === 'ko' && matchId >= r.from && matchId <= r.to) return rid;
  }
  return null;
}

export function getKoWinnerFromScore(id, home, away) {
  const sc = getScore(id);
  if (sc.h === '' || sc.a === '' || sc.h == null || sc.a == null) return null;
  const h = +sc.h, a = +sc.a;
  if (isNaN(h) || isNaN(a)) return null;
  if (h > a) return home;
  if (a > h) return away;
  return sc.adv || null;
}

function sealedScore(scores, id) {
  if (!scores) return null;
  return scores[id] ?? scores[String(id)] ?? null;
}

export function calcRoundPoints(roundId) {
  const s = state.sealedRounds[roundId];
  if (!s) return { points: 0, details: [] };
  let points = 0;
  const details = [];
  const r = ROUNDS[roundId];

  if (r.type === 'group') {
    getRoundMatchIds(roundId).forEach(id => {
      const m = state.matches.find(x => x.id === id);
      const pred = sealedScore(s.scores, id);
      const act = m && m.done && m.hs != null && m.as != null ? { h: m.hs, a: m.as } : null;
      if (!pred || pred.h === '' || pred.a === '' || !act) return;
      const pts = scorePrediction(pred.h, pred.a, act.h, act.a);
      points += pts;
      details.push({ id, label: `${teamLabel(m.h)} ${pred.h}:${pred.a} ${teamLabel(m.a)}`, actual: `${act.h}:${act.a}`, pts });
    });
  } else {
    for (let id = r.from; id <= r.to; id++) {
      const pred = sealedScore(s.scores, id);
      const act = state.koActual[id];
      if (!pred || pred.h === '' || pred.a === '' || !act) continue;
      const teams = getKoTeamsForMatch(id, buildR32Teams());
      const pts = scorePrediction(pred.h, pred.a, act.h, act.a);
      points += pts;
      const lbl = teams.h && teams.a ? `${teamLabel(teams.h)} ${pred.h}:${pred.a} ${teamLabel(teams.a)}` : `M${id} ${pred.h}:${pred.a}`;
      details.push({ id, label: lbl, actual: `${act.h}:${act.a}`, pts });
    }
  }
  return { points, details };
}

export function calcTotalPoints() {
  let total = 0;
  const byRound = {};
  ROUND_ORDER.forEach(rid => {
    if (!isRoundSealed(rid)) return;
    const { points } = calcRoundPoints(rid);
    byRound[rid] = points;
    total += points;
  });
  return { total, byRound };
}

export function withSealedSnapshot(snap, fn) {
  const prev = state.sealedRounds;
  state.sealedRounds = snap;
  try { return fn(); }
  finally { state.sealedRounds = prev; }
}

export function calcTotalPointsFromSnap(snap) {
  return RepublicCalc(() => calcTotalPoints(), snap);
}

function RepublicCalc(fn, snap) {
  const prev = state.sealedRounds;
  state.sealedRounds = snap;
  try { return fn(); }
  finally { state.sealedRounds = prev; }
}

export function getMatchScoreForStandings(m) {
  if (m.done) return { h: m.hs, a: m.as };
  const rid = 'G' + m.md;
  if (isRoundSealed(rid)) {
    const pred = state.sealedRounds[rid].scores?.[m.id];
    if (pred && pred.h !== '' && pred.a !== '') return { h: +pred.h, a: +pred.a };
  }
  const sc = state.scores[m.id];
  if (sc && sc.h !== '' && sc.a !== '') return { h: +sc.h, a: +sc.a };
  return null;
}

export function getGroupStats(g) {
  const teams = GROUPS[g];
  const stats = {};
  teams.forEach(tc => stats[tc] = { pts:0,gf:0,ga:0,gd:0,played:0,h2h:{} });

  state.matches.filter(m => m.g === g).forEach(m => {
    const sc = getMatchScoreForStandings(m);
    if (!sc) return;
    const h = sc.h, a = sc.a;
    stats[m.h].played++; stats[m.a].played++;
    stats[m.h].gf += h; stats[m.h].ga += a;
    stats[m.a].gf += a; stats[m.a].ga += h;
    if (h > a) { stats[m.h].pts += 3; stats[m.h].h2h[m.a] = (stats[m.h].h2h[m.a]||0)+3; }
    else if (a > h) { stats[m.a].pts += 3; stats[m.a].h2h[m.h] = (stats[m.a].h2h[m.h]||0)+3; }
    else { stats[m.h].pts++; stats[m.a].pts++; stats[m.h].h2h[m.a]=(stats[m.h].h2h[m.a]||0)+1; stats[m.a].h2h[m.h]=(stats[m.a].h2h[m.h]||0)+1; }
  });
  Object.values(stats).forEach(s => s.gd = s.gf - s.ga);
  return stats;
}

export function compareTeams(a, b, stats, groupTeams) {
  if (stats[a].pts !== stats[b].pts) return stats[b].pts - stats[a].pts;
  const tied = groupTeams.filter(tc => stats[tc].pts === stats[a].pts);
  if (tied.length === 2) {
    const ha = stats[a].h2h[b] || 0, hb = stats[b].h2h[a] || 0;
    if (ha !== hb) return hb - ha;
  }
  if (stats[a].gd !== stats[b].gd) return stats[b].gd - stats[a].gd;
  if (stats[a].gf !== stats[b].gf) return stats[b].gf - stats[a].gf;
  return (TEAMS[a]?.r || 99) - (TEAMS[b]?.r || 99);
}

export function getStandings(g) {
  const stats = getGroupStats(g);
  return [...GROUPS[g]].sort((a,b) => compareTeams(a,b,stats,GROUPS[g]));
}

export function allGroupDone() {
  return state.matches.filter(m => !m.done).every(m => {
    const rid = 'G' + m.md;
    if (isRoundSealed(rid)) {
      const p = state.sealedRounds[rid].scores?.[m.id];
      return p && p.h !== '' && p.a !== '';
    }
    const s = state.scores[m.id];
    return s && s.h !== '' && s.a !== '';
  });
}

export function getAdvancingThirds() {
  const thirds = [];
  'ABCDEFGHIJKL'.split('').forEach(g => {
    const st = getStandings(g);
    thirds.push({ g, team: st[2], stats: getGroupStats(g)[st[2]] });
  });
  thirds.sort((a,b) => {
    if (a.stats.pts !== b.stats.pts) return b.stats.pts - a.stats.pts;
    if (a.stats.gd !== b.stats.gd) return b.stats.gd - a.stats.gd;
    if (a.stats.gf !== b.stats.gf) return b.stats.gf - a.stats.gf;
    return (TEAMS[a.team]?.r||99) - (TEAMS[b.team]?.r||99);
  });
  return thirds.slice(0,8);
}

export function getThirdMapping() {
  const adv = getAdvancingThirds();
  const key = adv.map(x => x.g).sort().join('');
  const slots = ANNEX[key];
  const map = {};
  if (slots) {
    THIRD_SLOTS.forEach((slot, i) => {
      const grp = slots[i];
      const entry = adv.find(x => x.g === grp);
      if (entry) map[slot] = entry.team;
    });
  }
  return { map, adv, key };
}

export function resolveSlot(slot, standings, thirdMap) {
  if (slot.t === 'pos') {
    const st = standings[slot.g];
    return st ? st[slot.p - 1] : null;
  }
  if (slot.t === '3rd') return thirdMap[slot.s] || null;
  return null;
}

export function getKoTeam(ref, r32teams) {
  if (!ref) return null;
  if (ref.startsWith('W') || ref.startsWith('L')) {
    const id = +ref.slice(1);
    const teams = getKoTeamsForMatch(id, r32teams);
    const w = getKoWinnerFromScore(id, teams?.h, teams?.a);
    if (ref.startsWith('L') && w && teams?.h && teams?.a) {
      return w === teams.h ? teams.a : teams.h;
    }
    return w || null;
  }
  return null;
}

export function getKoTeamsForMatch(id, r32teams) {
  if (id >= 73 && id <= 88) return r32teams[id] || { h: null, a: null };
  const m = findKoMatch(id);
  if (!m) return { h: null, a: null };
  return { h: getKoTeam(m.h, r32teams), a: getKoTeam(m.a, r32teams) };
}

export function findKoMatch(id) {
  if (id >= 73 && id <= 88) return R32.find(m => m.id === id);
  for (const round of KO_TREE) {
    const m = round.matches.find(x => x.id === id);
    if (m) return m;
  }
  return null;
}

export function buildR32Teams() {
  const standings = {};
  'ABCDEFGHIJKL'.split('').forEach(g => standings[g] = getStandings(g));
  const { map } = getThirdMapping();
  const teams = {};
  R32.forEach(m => {
    teams[m.id] = {
      h: resolveSlot(m.h, standings, map),
      a: resolveSlot(m.a, standings, map)
    };
  });
  return teams;
}

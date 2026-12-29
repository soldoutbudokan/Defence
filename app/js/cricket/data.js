// What the cricket game needs around the engine: the modes, the sides and their lineups, grounds and conditions.
//
// The numbers all come from app/data/cricket/, which tools/cricket-data.mjs cuts from the BeatingAnything
// repository. Nothing here is fitted. Where the published model has no answer (a bowling plan for an eleven the
// user has changed), the rules below are the pipeline's own, ported from models/ipl/team.py and models/intl/team.py.

import { prepare, NC } from './engine.js';

export const MODES = [
  { id: 'ipl', fmt: 't20', comp: 'IPL', name: 'IPL', long: 'Indian Premier League', blurb: 'Twenty overs a side, with the Impact Player.' },
  { id: 't20i', fmt: 't20', comp: 'T20I', name: 'T20I', long: 'T20 International', blurb: 'National sides over twenty overs.' },
  { id: 'league', fmt: 't20', comp: 'LEAGUE', name: 'Other T20', long: 'Other T20', blurb: 'Any two sides at the level of another league.' },
  { id: 'odi', fmt: 'odi', comp: null, name: 'ODI', long: 'One-Day International', blurb: 'Fifty overs a side.' },
  { id: 'test', fmt: 'test', comp: null, name: 'Test', long: 'Test match', blurb: 'Two innings each, five days, the draw in play.' },
];
export const modeOf = (id) => MODES.find((m) => m.id === id) || MODES[0];

export const FORMAT = {
  t20: { name: 'T20', overs: 20, cap: 4, phases: ['Powerplay', 'Middle', 'Death'], phaseShort: ['P', 'M', 'D'], phaseOvers: [6, 9, 5], phaseCap: [3, 4, 3], planKeys: ['pp', 'mid', 'death'], minBowlers: 5 },
  odi: { name: 'ODI', overs: 50, cap: 10, phases: ['Overs 1-10', 'Overs 11-40', 'Overs 41-50'], phaseShort: ['P', 'M', 'D'], phaseOvers: [10, 30, 10], phaseCap: [5, 10, 5], planKeys: ['pp', 'mid', 'death'], minBowlers: 5 },
  test: { name: 'Test', overs: 0, cap: 0, phases: ['New ball', 'Middle', 'Old ball'], phaseShort: ['N', 'M', 'O'], phaseOvers: null, phaseCap: null, planKeys: ['nb', 'mid', 'old'], minBowlers: 4 },
};

const PITCH = {
  normal: ['Normal', 'No adjustment: the ground as the model knows it.'],
  flat: ['Flat', 'A road: more runs, fewer wickets.'],
  slow_low: ['Slow and low', 'Holds up: harder to score, and spin does more.'],
  seaming: ['Seaming', 'Movement for the quicks.'],
  green: ['Green', 'Grass on it: the seamers come into the game.'],
  turning: ['Turning', 'Dry and gripping: the spinners come into the game.'],
  tough: ['Tough', 'Hard work for batters against everyone.'],
};
const DEW = {
  normal: ['Usual', 'No adjustment.'],
  heavy: ['Heavy dew', 'A wet ball in the second innings: chasing is easier.'],
  none: ['No dew', 'Nothing to help the chase.'],
};

// ---------------------------------------------------------------- loading
const cache = {};
/** everything one format needs: { fmt, game, raw, P }. The browser fetches it once; tests hand the files to `assemble`. */
export function loadFormat(fmt) {
  if (!cache[fmt]) {
    const at = (f) => new URL(`../../data/cricket/${f}`, import.meta.url);
    const get = (f) => fetch(at(f)).then((r) => { if (!r.ok) throw new Error(`could not load ${f} (${r.status})`); return r.json(); });
    cache[fmt] = Promise.all([get(`${fmt}.game.json`), get(`${fmt}.params.json`)]).then(([game, raw]) => assemble(fmt, game, raw));
    cache[fmt].catch(() => { delete cache[fmt]; });
  }
  return cache[fmt];
}
/** Puts a format together. The parameter object is used as published; a league level the game file rebuilds from the
    model's published league figures is added beside the published ones, under its own key, and marked as rebuilt. */
export function assemble(fmt, game, raw) {
  let use = raw;
  if (fmt === 't20') {
    const env = { ...raw.env }, envPhase = { ...(raw.env_phase || {}) }, rebuilt = {};
    for (const c of game.comps || []) for (const e of c.envs || []) {
      if (!e.add || env[e.key]) continue;
      const base = raw.env[e.base];
      env[e.key] = base.map((x, i) => x + e.add[i]);
      if (raw.env_phase && raw.env_phase[e.base]) envPhase[e.key] = raw.env_phase[e.base];
      rebuilt[e.key] = { base: e.base, add: e.add };
    }
    use = { ...raw, env, env_phase: envPhase, env_rebuilt: rebuilt };
  }
  const teams = {};
  for (const t of game.teams) teams[t.name] = t;
  return { fmt, game, raw: use, P: prepare(use), teams, players: game.players };
}

// ---------------------------------------------------------------- names
export function playerName(D, id) { const p = D.players[id]; return p ? p.n : String(id); }
/** "JJ Bumrah" -> "Bumrah"; "Shubman Gill" -> "Gill"; "Mohammed Siraj" -> "Siraj" */
export function surname(D, id) {
  const n = playerName(D, id), parts = n.split(' ');
  if (parts.length < 2) return n;
  const tail = parts.slice(1).join(' ');
  return /^[A-Z]{1,4}$/.test(parts[0]) || parts.length === 2 ? tail : parts.slice(-1)[0];
}
/** short names for men who will be named together: the surname, or the whole name where two of them share one */
export function shortNames(D, ids) {
  const uniq = [...new Set(ids)], seen = new Map(), out = new Map();
  for (const id of uniq) { const s = surname(D, id); seen.set(s, (seen.get(s) || 0) + 1); }
  for (const id of uniq) { const s = surname(D, id); out.set(id, seen.get(s) > 1 ? playerName(D, id) : s); }
  return out;
}
export function isSpin(D, id) {
  const w = D.raw.bowlers[id];
  if (w) return !!w.spin;
  const p = D.players[id];
  return !!(p && p.bg === 'spin');
}
const BOWL_KIND = { RF: 'Right-arm fast', RFM: 'Right-arm fast-medium', RMF: 'Right-arm medium-fast', RM: 'Right-arm medium', LF: 'Left-arm fast', LFM: 'Left-arm fast-medium', LMF: 'Left-arm medium-fast', LM: 'Left-arm medium',
  OB: 'Off spin', LB: 'Leg spin', LBG: 'Leg spin', SLA: 'Slow left-arm', SLW: 'Left-arm wrist spin' };
export function bowlKind(D, id) {
  const p = D.players[id] || {};
  if (p.bt && BOWL_KIND[p.bt]) return BOWL_KIND[p.bt];
  const w = D.raw.bowlers[id];
  if (w) return w.spin ? 'Spin' : 'Pace';
  return p.bg === 'spin' ? 'Spin' : (p.bg === 'pace' ? 'Pace' : '');
}
export const ratedBat = (D, id) => !!D.raw.batters[id];
export const ratedBowl = (D, id) => !!D.raw.bowlers[id];

// ---------------------------------------------------------------- sides
export function compOf(D, mode) { return (D.game.comps || []).find((c) => c.mode === mode) || null; }
/** the sides a mode offers, best first where the model ranks them */
export function teamsFor(D, mode) {
  const c = compOf(D, mode);
  const list = c ? c.teams.map((n) => D.teams[n]).filter(Boolean) : D.game.teams.slice();
  return list;
}
/** is this mode playable with the data at hand? '' if so, else why not */
export function modeGap(D, mode) {
  const m = modeOf(mode);
  if (m.fmt !== 't20') return '';
  const c = compOf(D, mode);
  return c && c.teams.length >= 2 ? '' : 'The published model has no sides for this mode yet.';
}

const REGION_TEXT = { asia: 'in Asia', sena: 'in SENA countries', other: 'elsewhere' };
export function regionOf(D, country) { return country && D.game.regionOf ? (D.game.regionOf[country] || 'other') : null; }
/** the lineups a side has on file: [{ key, label, basis }] */
export function lineupChoices(D, team) {
  return Object.keys(team.lineups).map((key) => ({ key, label: key === 'default' ? (team.lineups[key].label || 'Latest eleven') : `Latest ${REGION_TEXT[key] || key}`, basis: team.lineups[key].basis || '' }));
}
/** the lineup a side would bring to this ground: its latest in that part of the world when there is one */
export function lineupKeyFor(D, team, country) {
  const reg = regionOf(D, country);
  return reg && team.lineups[reg] ? reg : 'default';
}
/** a working copy of a lineup: { order: [11 ids], impact: id | null, plan, schedule, key, edited } */
export function lineupOf(D, team, key = 'default') {
  const L = team.lineups[key] || team.lineups.default;
  return { key: team.lineups[key] ? key : 'default', order: L.order.slice(0, 11), impact: L.impact || null, plan: L.plan.map((x) => ({ ...x })), schedule: L.schedule ? L.schedule.slice() : null, edited: false };
}

const SLOT_ROLE = ['open', 'open', 'top', 'top', 'middle', 'middle', 'middle', 'lower', 'nine', 'tail', 'eleven'];
/** roles for the men the model has no rating for, as the workbook gives them: by the player's own record, else by his place */
export function rolesFor(D, order) {
  const roles = {};
  order.forEach((id, k) => {
    const p = D.players[id] || {}, spin = p.bg === 'spin';
    roles[id] = { bat: p.rb || SLOT_ROLE[Math.min(k, 10)], bowl: p.rw || ((spin ? 'spin_' : 'pace_') + (k < 5 ? 'part' : k < 7 ? 'reg' : 'front')), hand: p.h || 'R' };
  });
  return roles;
}
/** a lineup as the engine takes it */
export function sideSpec(D, team, lineup) {
  const side = { name: team.name, order: lineup.order.slice(0, 11), plan: lineup.plan.map((x) => ({ ...x })) };
  if (D.fmt === 't20') {
    if (lineup.schedule && lineup.schedule.length === 20 && !lineup.edited) side.schedule = lineup.schedule.slice();
    if (lineup.impact) side.extra = [lineup.impact];
  } else side.roles = rolesFor(D, side.order);
  return side;
}

// ---------------------------------------------------------------- bowling plans (the pipeline's rules)
/** Whole overs per phase from usual overs a match: models/ipl/team.py and models/intl/team.py `integer_plan`.
    q: [[id, [pp, mid, death]]] in the order the pipeline would hold them. */
export function integerPlan(q, { total, cap, targets, phCaps }) {
  const n = q.length, usual = q.map(([, v]) => v[0] + v[1] + v[2]);
  const share = q.map(([, v], i) => v.map((x) => x / Math.max(usual[i], 1e-9)));
  const want = usual.map((u) => Math.min(u, cap)), t = new Array(n).fill(0);
  let left = total;
  const byWant = want.map((w, i) => [w, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map((x) => x[1]);   // a stable sort, most work first
  for (const k of byWant) { t[k] = Math.min(roundHalfEven(want[k]), left); left -= t[k]; }
  while (left > 0) {            // a shortfall goes to whoever has the largest usual workload below the cap
    let k = -1, best = -Infinity;
    for (let i = 0; i < n; i++) if (t[i] < cap && want[i] - t[i] > best) { best = want[i] - t[i]; k = i; }
    if (k < 0) break;
    t[k]++; left--;
  }
  const alloc = q.map(() => [0, 0, 0]), sum = (a) => a[0] + a[1] + a[2];
  for (const ph of [2, 0, 1]) {
    for (let it = 0; it < targets[ph]; it++) {
      let free = alloc.map((a, i) => sum(a) < t[i] && a[ph] < phCaps[ph]);
      if (!free.some(Boolean)) {
        free = alloc.map((a) => sum(a) < cap && a[ph] < phCaps[ph]);
        if (!free.some(Boolean)) break;
      }
      let k = -1, best = -Infinity;
      for (let i = 0; i < n; i++) {
        if (!free[i]) continue;
        const sc = share[i][ph] * t[i] - alloc[i][ph] + 0.001 * t[i];
        if (sc > best) { best = sc; k = i; }
      }
      alloc[k][ph]++;
    }
  }
  return q.map(([id], i) => ({ id, pp: alloc[i][0], mid: alloc[i][1], death: alloc[i][2] })).filter((x) => x.pp + x.mid + x.death > 0);
}
function roundHalfEven(x) { const f = Math.floor(x), d = x - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1); }   // numpy's rounding

const TEST_PHASE = [0.341, 0.458, 0.201], MEN = 8, LEAST = { odi: 0.3, test: 0.01 };
/** the men of an ODI or Test plan, who bowls most first: models/intl/workload.py `attack` */
function attack(q, fmt) {
  const load = (v) => (fmt === 'odi' ? v[0] + v[1] + v[2] : TEST_PHASE[0] * v[0] + TEST_PHASE[1] * v[1] + TEST_PHASE[2] * v[2]);
  return q.filter(([, v]) => load(v) >= LEAST[fmt]).sort((a, b) => load(b[1]) - load(a[1]) || (a[0] < b[0] ? -1 : 1)).slice(0, MEN);
}
/** shares of each ball phase that sum to 100: models/intl/team.py `share_plan` */
function sharePlan(q) {
  const men = q.filter(([, v]) => Math.max(v[0], v[1], v[2]) >= 0.01), tot = [0, 1, 2].map((p) => Math.max(men.reduce((s, [, v]) => s + v[p], 0), 1e-9));
  const r1 = (x) => Math.round(x * 10) / 10;
  return men.map(([id, v]) => ({ id, nb: r1(100 * v[0] / tot[0]), mid: r1(100 * v[1] / tot[1]), old: r1(100 * v[2] / tot[2]) }));
}

/** what each man of an eleven usually bowls, from his side's record: [[id, [3]]] */
export function usualOvers(D, team, ids) {
  const sq = {};
  for (const s of team.squad) sq[s.id] = s;
  return ids.map((id) => [id, (sq[id] && sq[id].use) || [0, 0, 0]]);
}
/** A bowling plan for an eleven (and the Impact Player), built the way the pipeline builds one. If the eleven has too
    few men who bowl, the gaps are filled from the bottom of the order with part-timers; `filled` names them. */
export function autoPlan(D, team, order, impact) {
  const fmt = D.fmt, F = FORMAT[fmt], ids = impact ? order.concat([impact]) : order.slice();
  let q = usualOvers(D, team, ids).filter(([, v]) => v[0] + v[1] + v[2] > 0);
  const filled = [];
  const tot = (v) => v[0] + v[1] + v[2];
  if (fmt === 't20') q = q.filter(([, v]) => tot(v) > 0.2).sort((a, b) => tot(b[1]) - tot(a[1])).slice(0, 7);
  else q = attack(q, fmt);
  // too few bowlers to get through an innings: the lowest in the order who are not in the plan turn their arm over
  const have = new Set(q.map(([id]) => id));
  for (let k = ids.length - 1; k >= 0 && q.length < F.minBowlers; k--) {
    if (have.has(ids[k])) continue;
    q.push([ids[k], fmt === 'test' ? [0.03, 0.06, 0.06] : fmt === 'odi' ? [0.2, 2.4, 0.4] : [0.3, 1.2, 0.5]]);
    filled.push(ids[k]); have.add(ids[k]);
  }
  let plan;
  if (fmt === 'test') plan = sharePlan(q);
  else plan = integerPlan(q, { total: F.overs, cap: F.cap, targets: F.phaseOvers, phCaps: F.phaseCap });
  return { plan, filled };
}
/** does a plan cover the innings? '' if so, else what is wrong with it */
export function planGap(D, plan) {
  const F = FORMAT[D.fmt];
  if (D.fmt === 'test') return plan.length >= 2 ? '' : 'A Test attack needs at least two bowlers.';
  const tot = plan.reduce((s, x) => s + x.pp + x.mid + x.death, 0);
  if (tot < F.overs) return `The plan covers ${tot} of ${F.overs} overs.`;
  return '';
}

// ---------------------------------------------------------------- grounds and conditions
/** the grounds of a format, the two sides' own first: [{ id, name, city, country, n, home }] */
export function groundsFor(D, teamA, teamB) {
  const homes = [teamA && teamA.home, teamB && teamB.home].filter(Boolean);
  const names = [teamA && teamA.name, teamB && teamB.name].filter(Boolean);
  const list = D.game.venues.map((v) => ({ ...v, home: homes.indexOf(v.id) >= 0 || (v.country && names.indexOf(v.country) >= 0) }));
  list.sort((a, b) => (b.home - a.home) || (b.n - a.n) || (a.name < b.name ? -1 : 1));
  return list;
}
export function venueOf(D, id) { return D.game.venues.find((v) => v.id === id) || null; }
/** host countries a match can be put in without naming a ground (ODIs and Tests) */
export function hostsFor(D) { return (D.game.countries || []).map((c) => c.name); }
/** the country a ground setting puts the match in: { venue } | { country } | {} for a neutral ground */
export function hostCountry(D, ground) {
  if (!ground) return null;
  if (ground.venue) { const v = venueOf(D, ground.venue); return v ? v.country || null : null; }
  return ground.country && ground.country !== '_default' ? ground.country : null;
}
/** which side is at home there (ODIs and Tests: the model has home terms for them) */
export function homeSide(D, ground, nameA, nameB) {
  if (D.fmt === 't20') return null;
  const host = hostCountry(D, ground);
  return host === nameA ? 'A' : (host === nameB ? 'B' : null);
}
export function conditionChoices(D) {
  const c = D.raw.conditions || {}, out = {};
  if (c.pitch) out.pitch = Object.keys(c.pitch).map((k) => ({ key: k, label: (PITCH[k] || [k])[0], note: (PITCH[k] || ['', ''])[1] }));
  if (c.dew) out.dew = Object.keys(c.dew).map((k) => ({ key: k, label: (DEW[k] || [k])[0], note: (DEW[k] || ['', ''])[1] }));
  return out;
}
/** the season levels a T20 mode can be played at: [{ key, label, approx }] and the default */
export function envChoices(D, mode) {
  const c = compOf(D, mode);
  if (!c) return { list: [], dflt: null };
  return { list: c.envs.map((e) => ({ key: e.key, label: e.label, approx: !!e.add, note: e.note || '' })), dflt: c.env };
}
export function envLabel(D, key) {
  for (const c of D.game.comps || []) for (const e of c.envs || []) if (e.key === key) return e.label;
  return String(key || '').replace('|', ' ');
}
/** the overs a Test can be given: the weather of the host (drawn, hidden), or a fixed number */
export const TEST_TIME = [
  { key: 'weather', label: 'As the weather has it', note: 'Drawn from the overs Tests in that country have had. You find out when it rains.' },
  { key: '450', label: 'All five days', note: '450 overs.', overs: 450 },
  { key: '360', label: 'A day lost', note: '360 overs.', overs: 360 },
  { key: '270', label: 'Two days lost', note: '270 overs.', overs: 270 },
];

export { NC };

// What the cricket game needs around the engine: the modes, the sides and their lineups, grounds and conditions.
//
// The numbers all come from app/data/cricket/, which tools/cricket-data.mjs cuts from the BeatingAnything
// repository. Nothing here is fitted. Where the published export has no answer (the usual bowling of an eleven the
// user has changed, the roles of men the model has no rating for, a Test attack at another ground), the rules below
// are the pipeline's own, ported from models/ipl/captain.py, models/intl/team.py, workload.py and schedule.py.

import { prepare, NC } from './engine.js';

export const MODES = [
  { id: 'ipl', fmt: 't20', comp: 'IPL', name: 'IPL', long: 'Indian Premier League', card: 'Indian Premier League', blurb: 'Twenty overs a side, with the Impact Player.' },
  { id: 't20i', fmt: 't20', comp: 'T20I', name: 'T20I', long: 'T20 International', card: 'T20 International', blurb: 'National sides over twenty overs.' },
  { id: 'league', fmt: 't20', comp: 'LEAGUE', name: 'Other T20', long: 'Other T20', card: 'Other leagues', blurb: 'Any two sides at the level of another league.' },
  { id: 'odi', fmt: 'odi', comp: null, name: 'ODI', long: 'One-Day International', card: 'One-Day International', blurb: 'Fifty overs a side.' },
  { id: 'test', fmt: 'test', comp: null, name: 'Test', long: 'Test match', card: 'Five-day cricket', blurb: 'Declarations, the follow-on, and the draw in play.' },
];
export const modeOf = (id) => MODES.find((m) => m.id === id) || MODES[0];

export const FORMAT = {
  t20: { name: 'T20', overs: 20, cap: 4, phases: ['Powerplay', 'Middle', 'Death'], phaseShort: ['P', 'M', 'D'], phaseOvers: [6, 9, 5], planKeys: ['pp', 'mid', 'death'], minBowlers: 5 },
  odi: { name: 'ODI', overs: 50, cap: 10, phases: ['Overs 1-10', 'Overs 11-40', 'Overs 41-50'], phaseShort: ['P', 'M', 'D'], phaseOvers: [10, 30, 10], planKeys: ['pp', 'mid', 'death'], minBowlers: 5 },
  test: { name: 'Test', overs: 0, cap: 0, phases: ['New ball', 'Middle', 'Old ball'], phaseShort: ['N', 'M', 'O'], phaseOvers: null, planKeys: ['nb', 'mid', 'old'], minBowlers: 4 },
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
    const env = { ...raw.env }, more = { env_phase: { ...(raw.env_phase || {}) }, env_phase_inn: { ...(raw.env_phase_inn || {}) }, env_spin: { ...(raw.env_spin || {}) } }, rebuilt = {};
    for (const c of game.comps || []) for (const e of c.envs || []) {
      if (!e.add || env[e.key]) continue;
      const base = raw.env[e.base];
      env[e.key] = base.map((x, i) => x + e.add[i]);
      for (const k of Object.keys(more)) if (more[k][e.base]) more[k][e.key] = more[k][e.base];      // by phase and for spin: as the level it starts from
      rebuilt[e.key] = { base: e.base, add: e.add };
    }
    use = { ...raw, env, ...more, env_rebuilt: rebuilt };
  }
  const teams = {};
  for (const t of game.teams) teams[t.name] = t;
  return { fmt, game, raw: use, P: prepare(use), teams, players: game.players };
}

// ---------------------------------------------------------------- names
export function playerName(D, id) { const p = D.players[id]; return p ? p.n : String(id); }
/** Family names too widely shared to name a man by ("Sharma 26" does not say which), or never used on their own. */
const SHARED = new Set(['Khan', 'Singh', 'Sharma', 'Ali', 'Islam', 'Kumar', 'Ahmed', 'Ahmad', 'Hasan', 'Hassan', 'Hossain', 'Hussain', 'Rahman', 'Shah', 'Yadav', 'Patel',
  'Das', 'Deep', 'Sundar', 'Haque', 'Raza', 'Chowdhury', 'Malik', 'Rana']);
/** first words that are a title or a shared given name: the man goes by what follows */
const LEAD = new Set(['Mohammad', 'Mohammed', 'Muhammad', 'Mohd', 'Md', 'Abdul', 'Abu', 'Sheikh', 'Shaikh', 'Syed', 'Mir']);
/** men the rule gets wrong: the name they go by */
const KNOWN_AS = {
  'RG Sharma': 'Rohit', 'SA Yadav': 'Suryakumar', 'AR Patel': 'Axar', 'RK Singh': 'Rinku', 'JM Sharma': 'Jitesh', 'B Kumar': 'Bhuvneshwar', 'HH Pandya': 'Hardik', 'KH Pandya': 'Krunal',
  'SS Iyer': 'Shreyas', 'VR Iyer': 'Venkatesh', 'I Sharma': 'Ishant', 'MM Sharma': 'Mohit', 'HV Patel': 'Harshal', 'KK Ahmed': 'Khaleel', 'UT Yadav': 'Umesh', 'J Yadav': 'Jayant',
  'P Simran Singh': 'Prabhsimran', 'Tilak Varma': 'Tilak', 'Akash Deep': 'Akash Deep', 'PWH de Silva': 'Hasaranga', 'M Prasidh Krishna': 'Prasidh', 'B Sai Sudharsan': 'Sudharsan',
  'Babar Azam': 'Babar', 'Shaheen Shah Afridi': 'Shaheen', 'Fakhar Zaman': 'Fakhar', 'Saim Ayub': 'Saim', 'Imad Wasim': 'Imad',
};
/** The one short name a man goes by, from the name the data has for him. The data writes a man by initials and family name
    ("JJ Bumrah") unless he is known by his given name ("Kuldeep Yadav"), and the short name follows that:
    "JJ Bumrah" -> "Bumrah"; "Shubman Gill" -> "Gill"; "Mohammed Siraj" -> "Siraj"; "Kuldeep Yadav" -> "Kuldeep";
    "RG Sharma" stays whole, since the family name alone would not say who. */
export function surname(D, id) {
  const n = playerName(D, id), parts = n.split(' ');
  if (KNOWN_AS[n]) return KNOWN_AS[n];
  if (parts.length < 2) return n;
  const last = parts[parts.length - 1], shared = SHARED.has(last);
  const short = /^[A-Z]{1,6}$/.test(parts[0]) ? (!shared ? parts.slice(1).join(' ') : parts.length > 2 ? parts.slice(1, -1).join(' ') : n)
    : LEAD.has(parts[0]) ? (shared ? n : last) : shared || LEAD.has(last) ? parts[0] : last;
  // "Hassan Khan": what is left would itself be a shared name
  return SHARED.has(short) || LEAD.has(short) ? n : short;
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
const LINEUP_LABEL = { default: 'Latest eleven', usual: 'Usual eleven' };
/** the lineups a side has on file: [{ key, label, basis }] */
export function lineupChoices(D, team) {
  const label = (key) => (key.startsWith('usual_') ? `Usual ${REGION_TEXT[key.slice(6)] || key.slice(6)}` : key.startsWith('default_') ? `Latest, rebalanced ${REGION_TEXT[key.slice(8)] || key.slice(8)}` : `Latest ${REGION_TEXT[key] || key}`);
  return Object.keys(team.lineups).map((key) => ({ key, label: team.lineups[key].label || LINEUP_LABEL[key] || label(key), basis: team.lineups[key].basis || '' }));
}
/** The eleven the model expects of a side on the day (models/intl/team.py `expected_lineup`): its last one if it has
    played within the format's fresh days, else its usual one. In Tests either takes the balance of spin and pace the
    side picks in the part of the world the match is in, where that differs. country: the host, where there is one. */
export function lineupKeyFor(D, team, country, now = Date.now()) {
  const fresh = D.game.freshDays, L = team.lineups;
  if (fresh == null || !team.last) return team.first && L[team.first] ? team.first : 'default';
  const just = (now - Date.parse(`${team.last}T00:00:00Z`)) / 864e5 <= fresh, reg = country ? regionOf(D, country) : '';
  if (just) return reg && L[`default_${reg}`] ? `default_${reg}` : 'default';
  return reg && L[`usual_${reg}`] ? `usual_${reg}` : L.usual ? 'usual' : 'default';
}
/** a working copy of a lineup: { order: [11 ids], impact: id | null, plan, key, edited } */
export function lineupOf(D, team, key = 'default') {
  const L = team.lineups[key] || team.lineups.default;
  return { key: team.lineups[key] ? key : 'default', order: L.order.slice(0, 11), impact: L.impact || null, plan: L.plan.map((x) => ({ ...x })), edited: false };
}

const SLOT_ROLE = ['open', 'open', 'top', 'top', 'middle', 'middle', 'middle', 'lower', 'nine', 'tail', 'eleven'];
const REAL_SUBS = ['pace_R', 'pace_L', 'OB', 'LB', 'SLA', 'SLW'];
/** does he bowl spin? From the player export, else not known (pace) */
const spins = (D, id) => { const p = D.players[id]; return !!(p && p.bg === 'spin'); };
/** Roles for the men of an eleven the model has no rating for, as the pipeline gives them (models/intl/schedule.py,
    fill_roles): by where each bats, with the hand and the kind of bowling known of him, and what his own age and his
    records in other cricket are worth where the export has them. ODIs and Tests; a T20 has one prior for all. */
export function rolesFor(D, order) {
  const roles = {}, raw = D.raw, own = D.game.own || {};
  order.forEach((id, k) => {
    if (raw.batters[id] && raw.bowlers[id]) return;
    const p = D.players[id] || {}, r = { bat: SLOT_ROLE[Math.min(k, 10)], bowl: (spins(D, id) ? 'spin_' : 'pace_') + (k + 1 <= 5 ? 'part' : k + 1 <= 7 ? 'reg' : 'front') };
    if (p.h === 'L' || p.h === 'R') r.hand = p.h;
    if (raw.sub_unrated && REAL_SUBS.indexOf(p.st) >= 0) r.sub = p.st;
    if (own[id]) r.own = own[id];
    roles[id] = r;
  });
  return roles;
}
/** a lineup as the engine takes it. ground: { country, home } for a Test, whose attack bowls as sides bowl there */
export function sideSpec(D, team, lineup, ground) {
  let plan = lineup.plan.map((x) => ({ ...x }));
  if (D.fmt === 'test' && ground && !lineup.planEdited) plan = groundPlan(D, plan, ground.country, ground.home);
  const side = { name: team.name, order: lineup.order.slice(0, 11), plan };
  if (D.fmt === 't20') { if (lineup.impact) side.extra = [lineup.impact]; }
  else side.roles = rolesFor(D, side.order);
  return side;
}

// ---------------------------------------------------------------- what a side usually bowls (the pipeline's rules)
const MEN = 8, LEAST = { t20: 0.2, odi: 0.3, test: 0.01 }, TEST_PHASE = [0.341, 0.458, 0.201], ODI_PHASE = [10, 30, 10];
const r1 = (x) => Math.round(x * 10) / 10, r3 = (x) => Math.round(x * 1000) / 1000;
const total = (v) => v[0] + v[1] + v[2];
/** The men of a plan, who bowls most first, eight at most: models/ipl/captain.py and models/intl/workload.py `attack`.
    q: [[id, [3]]], a man's usual overs by phase (T20s, ODIs) or his share of the side's overs in each (Tests). */
export function attackOf(fmt, q) {
  const load = (v) => (fmt === 'test' ? TEST_PHASE[0] * v[0] + TEST_PHASE[1] * v[1] + TEST_PHASE[2] * v[2] : total(v));
  const men = q.map((x, i) => ({ x, i, load: load(x[1]) })).filter((m) => (fmt === 't20' ? m.load > LEAST.t20 : m.load >= LEAST[fmt]));
  men.sort((a, b) => b.load - a.load || (fmt === 't20' ? a.i - b.i : (a.x[0] < b.x[0] ? -1 : 1)));
  return men.slice(0, MEN).map((m) => m.x);
}
/** The plan the model's captain goes by. T20s: the men's usual overs. ODIs: the same as shares that fill each phase
    (ten, thirty and ten overs), to a tenth of an over. Tests: per cent of each ball phase. models/intl/team.py. */
export function planOf(fmt, q) {
  const men = attackOf(fmt, q), keys = FORMAT[fmt].planKeys, row = (id, v) => ({ id, [keys[0]]: v[0], [keys[1]]: v[1], [keys[2]]: v[2] });
  if (fmt === 't20') return men.map(([id, v]) => row(id, v.map(r3)));
  const tot = [0, 1, 2].map((p) => Math.max(men.reduce((s, [, v]) => s + v[p], 0), 1e-9));
  if (fmt === 'odi') return men.map(([id, v]) => [id, v.map((x, p) => x / tot[p] * ODI_PHASE[p])]).filter(([, v]) => total(v) >= 0.05).map(([id, v]) => row(id, v.map(r1)));
  return men.filter(([, v]) => Math.max(v[0], v[1], v[2]) >= 0.01).map(([id, v]) => row(id, v.map((x, p) => r1(100 * x / tot[p]))));
}
/** Tests: a plan moved to a ground. Sides bowl more spin in Asia and less elsewhere, at home and away, so a spinner's
    share of each phase is multiplied by the factor of that part of the world and the phases are made to add up again
    (models/intl/plans.py and schedule.py, plan_on_ground). No country: the plan as it stands. */
export function groundPlan(D, plan, country, home) {
  const F = D.game.spinFactors, f = F && country ? (F[regionOf(D, country)] || {})[home ? 'home' : 'away'] : null;
  if (!f || f.every((x) => x === 1) || !plan.some((x) => spinsIn(D, x.id))) return plan.map((x) => ({ ...x }));
  const keys = FORMAT.test.planKeys, q = plan.map((x) => { const sp = spinsIn(D, x.id), o = { id: x.id }; keys.forEach((k, i) => { o[k] = (+x[k] || 0) * (sp ? f[i] : 1); }); return o; });
  keys.forEach((k) => { const t = q.reduce((s, x) => s + x[k], 0); q.forEach((x) => { x[k] = t > 0 ? Math.round(1000 * x[k] / t) / 10 : 0; }); });
  return q;
}
/** whether he bowls spin, for a plan: from the player export, else from the role an unrated man would have */
function spinsIn(D, id) { const p = D.players[id]; return p && p.bg ? p.bg === 'spin' : isSpin(D, id); }

/** what each man of an eleven usually bowls, from his side's record: [[id, [3]]] */
export function usualOvers(D, team, ids) {
  const sq = {};
  for (const s of team.squad) sq[s.id] = s;
  return ids.map((id) => [id, (sq[id] && sq[id].use) || [0, 0, 0]]);
}
const FILL = { t20: [0.3, 1.2, 0.5], odi: [0.2, 2.4, 0.4], test: [0.03, 0.06, 0.06] };
/** The usual bowling of an eleven (and the Impact Player), built the way the pipeline builds it. If the eleven has too
    few men who bowl, the gaps are filled from the bottom of the order with part-timers; `filled` names them. */
export function autoPlan(D, team, order, impact) {
  const fmt = D.fmt, F = FORMAT[fmt], ids = impact ? order.concat([impact]) : order.slice();
  const q = attackOf(fmt, usualOvers(D, team, ids)), filled = [];
  // too few bowlers to get through an innings: the lowest in the order who are not in the plan turn their arm over
  const have = new Set(q.map(([id]) => id));
  for (let k = ids.length - 1; k >= 0 && q.length < F.minBowlers; k--) {
    if (have.has(ids[k])) continue;
    q.push([ids[k], FILL[fmt]]);
    filled.push(ids[k]); have.add(ids[k]);
  }
  return { plan: planOf(fmt, q), filled };
}
/** does a plan give the model's captain enough to go on? '' if so, else what is wrong with it */
export function planGap(D, plan) {
  const F = FORMAT[D.fmt], keys = F.planKeys, men = plan.filter((x) => keys.some((k) => x[k] > 0));
  if (men.length < F.minBowlers) return `An attack needs at least ${F.minBowlers} bowlers (it has ${men.length}).`;
  for (let i = 0; i < 3; i++) if (men.filter((x) => x[keys[i]] > 0).length < 2) return `${F.phases[i]}: at least two bowlers need a share.`;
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
/** Which side is at home there. ODIs and Tests: the side of the host country. T20s: a league side at its own ground
    (the fit has no home side in internationals or at shared grounds). */
export function homeSide(D, ground, teamA, teamB) {
  if (D.fmt === 't20') {
    const v = ground && ground.venue;
    if (!v || (teamA.home === v && teamB.home === v)) return null;
    return teamA.home === v ? 'A' : (teamB.home === v ? 'B' : null);
  }
  const host = hostCountry(D, ground);
  return host === teamA.name ? 'A' : (host === teamB.name ? 'B' : null);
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
  // a season still to be played has no level of its own: the model gives it the last season's (the published rows are the same)
  const raw = D.raw || {}, rows = (k) => JSON.stringify([(raw.env || {})[k], (raw.env_phase || {})[k], (raw.env_spin || {})[k]]);
  const carried = (key) => {
    const q = /^(.+)\|(\d{4})$/.exec(key), prev = q ? `${q[1]}|${Number(q[2]) - 1}` : null;
    return prev && (raw.env || {})[key] && (raw.env || {})[prev] && rows(key) === rows(prev) ? envLabel(D, prev) : null;
  };
  return { list: c.envs.map((e) => ({ key: e.key, label: e.label, approx: !!e.add, note: e.note || '', carried: e.add ? null : carried(e.key) })), dflt: c.env };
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

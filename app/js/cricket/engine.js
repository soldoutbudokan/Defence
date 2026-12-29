// The cricket game's match engine: the BeatingAnything ball-by-ball models, one delivery at a time.
//
// BeatingAnything publishes two Monte Carlo simulators (docs/models/ipl/sim.js for T20, docs/models/cricket/sim.js
// for ODIs and Tests). They play whole matches in bulk and cannot be stopped mid-innings, so this file plays the same
// models as a state machine that a person can captain: it stops for a decision, takes one, and bowls the next ball.
//
// The arithmetic is theirs, not ours. A delivery has eleven outcomes; each gets a log-odds that is the sum of the
// published tables that apply (the state of the match, the batter, the bowler, the ground, the season, the pitch on
// the day, and the swings the model draws for a match, an innings, a passage of play and every man in it); the
// softmax of those is the chance of each outcome. Who bowls an over and who walks in at a wicket are models too
// (captain.js). With both sides left to the model's own captaincy and the same seed, a match here is the same match,
// ball for ball, as the published simulator plays (tests/unit/cricket-engine.test.mjs holds that check).
//
// A person's decisions keep the dice in step. Wherever the model would have drawn a random number to decide (the
// bowler of an over, the next man in, a declaration, the follow-on), the same number is used up when a person decides
// instead, so a captain who chooses what the model's draw would have chosen plays the model's match.
//
// No DOM here: the file runs in the page, in a worker and under node.

import { captainOf, captainScore, enough, nextOf, nextScore, evening, TURN, T20_MOST } from './captain.js';

export const NC = 11;
export const CLASSES = ['wide', 'noball', 'byes', 'wicket', 'runout', 'r0', 'r1', 'r2', 'r3', 'r4', 'r6'];
export const WIDE = 0, NOBALL = 1, BYES = 2, WICKET = 3, RUNOUT = 4, R0 = 5;
export const BAT_RUNS = [0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 6];
const PHASE_T20 = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2];
const MAX_SPELL = 25;
const ZERO = new Array(NC).fill(0);
export const PLAN_KEYS = { t20: ['pp', 'mid', 'death'], odi: ['pp', 'mid', 'death'], test: ['nb', 'mid', 'old'] };
/** the swings a parameter file may carry, in the order they are explained */
export const SWINGS = ['match', 'side', 'inn', 'late', 'stage', 'late_stage', 'short', 'bat', 'bowl', 'spell', 'bat_doubt', 'bowl_doubt'];

// ---------------------------------------------------------------- random numbers (sfc32, as the published simulators)
export function makeRng(seed) {
  let a = 0x9e3779b9, b = 0x243f6a88, c = 0xb7e15162, d = (seed >>> 0) ^ 0xdeadbeef;
  function next() {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  }
  for (let i = 0; i < 15; i++) next();
  next.save = () => [a, b, c, d];
  next.load = (s) => { a = s[0]; b = s[1]; c = s[2]; d = s[3]; };
  /** the number the next call will give, without using it up */
  next.peek = () => { const s = [a, b, c, d], x = next(); a = s[0]; b = s[1]; c = s[2]; d = s[3]; return x; };
  return next;
}
export function gauss(rng) {
  let u = 0;
  while (u === 0) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}
/** One draw of a swing into out[at .. at + 10]: the sum of its vectors, each times a standard normal of its own. With
    `more` the draw is added to what is there. A swing without vectors draws nothing. */
function swing(rng, s, out, at, more) {
  if (!more) for (let c = 0; c < NC; c++) out[at + c] = 0;
  for (let k = 0; k < s.n; k++) { const g = gauss(rng); for (let c = 0; c < NC; c++) out[at + c] += g * s.v[k * NC + c]; }
}

// ---------------------------------------------------------------- parameters
/** bucket of x in a list of interior edges: 0 .. edges.length */
export function bk(edges, x) { let k = 0; for (let i = 0; i < edges.length; i++) if (x >= edges[i]) k = i + 1; return k; }
/** bucket of x in a list of lower edges that starts at the lowest value */
export function bl(edges, x) { let k = 0; for (let i = 1; i < edges.length; i++) if (x >= edges[i]) k = i; return k; }

/** what a captain goes by when he declares, by innings (sim_params.flow.declare) */
export const DECLARE = {
  1: ['one', 'score', 'score400', 'score550', 'wickets', 'overs', 'left', 'nineties', 'hundred', 'fell'],
  2: ['one', 'lead', 'lead0', 'wickets', 'overs', 'left', 'nineties', 'hundred', 'fell'],
  3: ['one', 'lead', 'lead200', 'wickets', 'left', 'asked', 'easy', 'nineties', 'hundred', 'fell'],
};
function declareOf(raw) {
  if (!raw) return null;
  const out = {};
  for (const k of [1, 2, 3]) {
    const w = raw[k], names = DECLARE[k];
    if (Object.keys(w).length !== names.length || names.some((n) => typeof w[n] !== 'number')) throw new Error('sim_params.flow.declare: innings ' + k + ' needs ' + names.join(', '));
    out[k] = names.map((n) => w[n]);
  }
  return out;
}

export function prepare(raw) {
  const fmt = raw.fmt === 'odi' || raw.fmt === 'test' ? raw.fmt : 't20';
  if (raw.toss2) throw new Error('These model parameters use a term the game engine does not implement: toss2');
  const P = { raw, fmt, isT20: fmt === 't20', isODI: fmt === 'odi', isTest: fmt === 'test' };
  const f64 = (a) => (a ? Float64Array.from(a) : null);
  P.base = f64(raw.base); P.bf = f64(raw.bf);
  P.bfEdges = raw.bf_edges; P.earlyBf = raw.early_bf;
  P.ex = {}; P.exMean = {};
  for (const k of ['wide_runs', 'nb_bat', 'bye_runs', 'runout_runs']) {
    const d = raw.extras[k], cp = [];
    let s = 0, acc = 0, m = 0;
    d.p.forEach((x) => { s += x; });
    d.p.forEach((x) => { acc += x / s; cp.push(acc); });
    d.p.forEach((x, i) => { m += d.v[i] * x / s; });
    P.ex[k] = { v: d.v, cp }; P.exMean[k] = m;
  }
  P.qRo = raw.extras.runout_striker;
  P.lost = raw.extras.lost ? [raw.extras.lost.wide, raw.extras.lost.noball] : null;     // [stumped, run out] off a wide, off a no-ball
  P.strike = raw.extras.strike || null;                                                 // the chance that the new man faces the next ball
  // optional tables, eleven log-odds a row: the deliveries after a wicket, who bats with whom in the lower order, the
  // ball of the over, a batter's own score, a bowler's first over, and how spin goes by the stage of an innings
  for (const k of ['since', 'pair', 'farm', 'had', 'mark', 'fresh', 'spin_ov']) P[k] = f64(raw[k]);
  P.nSince = P.since ? raw.since_edges.length : 0;
  P.captain = captainOf(raw.captain, fmt); P.next = nextOf(raw.next, fmt);
  P.sw = null;
  if (raw.swings) {
    P.sw = {};
    for (const k of Object.keys(raw.swings)) {
      if (SWINGS.indexOf(k) < 0 || (P.isT20 && /late|stage/.test(k))) throw new Error('unknown swing in sim_params: ' + k);
      P.sw[k] = { n: raw.swings[k].length, v: Float64Array.from([].concat(...raw.swings[k])) };
    }
    for (const k of ['match', 'side', 'inn', 'bat', 'bowl']) if (!P.sw[k]) P.sw[k] = { n: 0, v: new Float64Array(0) };
    for (const [k, n] of [['stage', 'stage_overs'], ['short', 'short_overs'], ['spell', 'spell_gap']]) {
      if (P.sw[k] && !(raw[n] > 0)) throw new Error('sim_params: the swing "' + k + '" needs ' + n);
    }
    if (!P.sw.bat_doubt !== !P.sw.bowl_doubt) throw new Error('sim_params: bat_doubt and bowl_doubt come together');
  }
  if (P.isT20) {
    P.nWk = raw.base_shape ? raw.base_shape[2] : 8;
    P.chase = f64(raw.chase); P.chaseW = f64(raw.chase_w); P.chaseHi = f64(raw.chase_hi); P.rrrEdges = raw.rrr_edges;
    const ms = raw.match_shock || { sd: 0, dir: ZERO };
    P.shockSd = ms.sd; P.shockDir = ms.dir; P.shockInnSd = ms.innings_sd || 0;
    P.maxOvers = 20; P.cap = 4; P.nInn = 2; P.bounds = [6, 15];
    P.freeHit = f64(raw.free_hit); P.lastBall = f64(raw.last_ball);
  } else {
    P.nInn = raw.n_inn; P.nOvb = raw.n_ovb; P.maxOvers = raw.max_overs; P.cap = raw.max_bowler_overs;
    P.ipw = f64(raw.ipw); P.nBf = raw.bf_edges.length; P.overEdges = raw.over_edges; P.bounds = [10, 40];
    const sh = raw.shock || {};
    P.dirR = sh.dir_r || ZERO; P.dirW = sh.dir_w || ZERO;
    P.Lm = sh.L_match || [[0, 0], [0, 0]]; P.Li = sh.L_inn || [[0, 0], [0, 0]];
    const Ls = sh.L_side;
    P.Ls = Ls && (Ls[0][0] || Ls[1][0] || Ls[1][1]) ? Ls : null;
    // the first innings by what the winner of the toss chose; Tests: the end and start of a day, the third innings' lead by the time left
    for (const k of ['toss', 'stumps', 'setup']) P[k] = f64(raw[k]);
    if (P.isTest) {
      for (const k of ['mo', 'mo_spin', 'pos12', 'lead3', 'need4', 'rr4', 'spell', 'tail']) P[k] = f64(raw[k]);
      P.flow = raw.flow; P.declare = declareOf(raw.flow.declare);
      P.haz = { pace: raw.flow.spell_hazard.pace, spin: raw.flow.spell_hazard.spin };
      P.meanSpell = {};
      for (const t of ['pace', 'spin']) {       // expected spell length under the hazard curve
        let s = 0, surv = 1; const h = P.haz[t];
        for (let k = 0; k < 60; k++) { s += surv; surv *= 1 - h[Math.min(k, h.length - 1)]; }
        P.meanSpell[t] = s;
      }
    } else {
      P.chase = f64(raw.chase); P.chaseW = f64(raw.chase_w); P.nRrr = raw.n_rrr; P.rrrEdges = raw.rrr_edges;
      P.freeHit = f64(raw.free_hit); P.lastBall = f64(raw.last_ball);
    }
  }
  return P;
}

function draw(d, u) {
  for (let i = 0; i < d.cp.length; i++) if (u < d.cp[i]) return d.v[i];
  return d.v[d.v.length - 1];
}
function add(a, b, s = 1) { if (b) for (let c = 0; c < NC; c++) a[c] += s * b[c]; }

export function phaseOf(P, o, maxOvers) {
  if (P.isT20) return maxOvers === 20 ? PHASE_T20[o] : 2;
  if (!P.isTest) return o < 10 ? 0 : (o < 40 ? 1 : 2);
  const age = o % 80;
  return age < 20 ? 0 : (age < 55 ? 1 : 2);
}

// ---------------------------------------------------------------- players
const ROLE_ROW = { open: 0, top: 1, middle: 2, lower: 3, nine: 4, tail: 5, eleven: 6 }, OLDER = { nine: 'lower', eleven: 'tail' };
/** inside a prior, swap the average newcomer's age and records for the man's own when they are known (team.roles[id].own) */
function ownTerms(P, v, team, id, side, role) {
  const o = team.roles && team.roles[id] && team.roles[id].own, m = P.raw.newcomer && P.raw.newcomer[side];
  if (!o || !o[side] || !m || !m[role]) return;
  add(v, o[side]); add(v, m[role], -1);
}
/** a man's batting terms; a prior stands in when the model has no rating for him */
export function batterOf(P, id, team) {
  const b = P.raw.batters[id];
  if (b) return b;
  if (P.isT20) return P.raw.batter_priors.middle;
  const role = (team.roles && team.roles[id] && team.roles[id].bat) || 'middle';
  const pri = P.raw.batter_priors, v = (pri[role] || pri[OLDER[role]] || pri.middle).slice();
  ownTerms(P, v, team, id, 'bat', role);
  add(v, (P.raw.team_prior[team.name] || P.raw.team_prior.other || {}).bat);
  return { b: v, pp: ZERO, de: ZERO, sp: ZERO, ea: ZERO, aw: ZERO, hand: (team.roles && team.roles[id] && team.roles[id].hand) || 'R', tl: ROLE_ROW[role] >= 3 ? 1 : 0, ro: ROLE_ROW[role] || 0 };
}
export function bowlerOf(P, id, team) {
  const w = P.raw.bowlers[id];
  if (w) return w;
  if (P.isT20) return P.raw.bowler_priors.pace_reg;
  const role = (team.roles && team.roles[id] && team.roles[id].bowl) || 'pace_part';
  const v = (P.raw.bowler_priors[role] || P.raw.bowler_priors.pace_part).slice();
  ownTerms(P, v, team, id, 'bowl', role);
  add(v, (P.raw.team_prior[team.name] || P.raw.team_prior.other || {}).bowl);
  const spin = role.indexOf('spin') === 0 ? 1 : 0;
  let sub = spin ? 'spin_U' : 'pace_U';
  const su = P.raw.sub_unrated, rs = team.roles && team.roles[id] && team.roles[id].sub;
  if (rs && P.raw.sub[rs]) sub = rs;
  else if (su && su[spin ? 'spin' : 'pace'] && P.raw.sub[su[spin ? 'spin' : 'pace']]) sub = su[spin ? 'spin' : 'pace'];
  return { b: v, pp: ZERO, de: ZERO, lh: ZERO, aw: ZERO, sub, spin };
}

// ---------------------------------------------------------------- bowling plans (parameter files without a captain)
/** The limited-overs captain of the older published simulators: whole overs per phase, handed out one over at a time.
    Each over goes to the man with the most planned overs left in that phase who did not bowl the last one, is under
    his quota, and whose choice leaves the rest bowlable. `used`, `phUsed` and `last` are the innings so far, so the
    same rule carries on from any point. Returns an index into the plan. */
export function planPick(q, quota, used, phUsed, last, o, nOvers, ph) {
  const nb = q.length, R2 = nOvers - o - 1;
  let best = -1, bestS = -1e9;
  for (let j = 0; j < nb; j++) {
    if (j === last || used[j] >= quota[j]) continue;
    let tot = 0, ok = true;
    for (let k = 0; k < nb && ok; k++) {
      const rem = quota[k] - used[k] - (k === j ? 1 : 0);
      tot += rem;
      if (rem > (k === j ? Math.floor(R2 / 2) : Math.floor((R2 + 1) / 2))) ok = false;
    }
    if (!ok || tot < R2) continue;
    const s = (q[j][ph] - phUsed[j][ph]) * 10 + (quota[j] - used[j]) * 0.1 - j * 1e-4;
    if (s > bestS) { best = j; bestS = s; }
  }
  if (best < 0) {
    let bu = 1e9;
    for (let j = 0; j < nb; j++) if (j !== last && used[j] < bu) { bu = used[j]; best = j; }
    if (best < 0) best = 0;
  }
  return best;
}
/** every man's quota of overs for the innings, from the plan (topped up, biggest plans first, if it is short) */
export function planQuota(q, nOvers, cap, tries) {
  const nb = q.length, quota = q.map((x) => Math.min(cap, Math.round(x[0] + x[1] + x[2])));
  const sum = (a) => a.reduce((s, x) => s + x, 0);
  if (sum(quota) < nOvers) {
    const order = q.map((x, i) => [-(x[0] + x[1] + x[2]), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[1]);
    let it = 0;
    while (sum(quota) < nOvers && it < tries) { const j = order[it % nb]; if (quota[j] < cap) quota[j]++; it++; }
  }
  return quota;
}
/** the whole innings in one go: a list of plan indices, one an over */
export function planSchedule(q, nOvers, cap, bounds, tries) {
  const nb = q.length, quota = planQuota(q, nOvers, cap, tries);
  const used = new Array(nb).fill(0), phUsed = q.map(() => [0, 0, 0]), out = [];
  let last = -1;
  for (let o = 0; o < nOvers; o++) {
    const ph = nOvers === 1 ? 2 : (o < bounds[0] ? 0 : (o < bounds[1] ? 1 : 2));
    const j = planPick(q, quota, used, phUsed, last, o, nOvers, ph);
    out.push(j); used[j]++; phUsed[j][ph]++; last = j;
  }
  return out;
}

function conditionsT20(P, conditions) {
  if (!conditions) return null;
  const out = {}, tbl = P.raw.conditions || {};
  for (const k of ['all', 'pace', 'spin', 'i1', 'i2']) out[k] = new Array(NC).fill(0);
  for (const g of Object.keys(conditions)) {
    const t = (tbl[g] || {})[conditions[g]];
    if (!t) throw new Error('unknown condition ' + g + '=' + conditions[g]);
    for (const k of Object.keys(t)) if (out[k]) for (let c = 0; c < NC; c++) out[k][c] += t[k][c];
  }
  return out;
}
function conditionsIntl(P, conditions) {
  const out = { all: new Array(NC).fill(0), pace: new Array(NC).fill(0), spin: new Array(NC).fill(0), inn: [] };
  for (let k = 0; k < 4; k++) out.inn.push(new Array(NC).fill(0));
  const tbl = P.raw.conditions || {};
  for (const g of Object.keys(conditions || {})) {
    const t = (tbl[g] || {})[conditions[g]];
    if (!t) continue;
    add(out.all, t.all); add(out.pace, t.pace); add(out.spin, t.spin);
    for (let k = 0; k < 4; k++) add(out.inn[k], t['i' + (k + 1)]);
  }
  return out;
}

/** 1 when only the batting side is in its own kind of conditions (Asia for Asian sides, elsewhere for the others), -1
    when only the bowling side is, else 0; 0 when the country is not known */
export function ownEdge(own, bat, bowl, country) {
  if (!country || country === '_default') return 0;
  const asia = (t) => own.asia.indexOf(t) >= 0, at = asia(country);
  return (asia(bat) === at ? 1 : 0) - (asia(bowl) === at ? 1 : 0);
}

/** What the choice of the next man goes by for the men of an order. How a man bats is his own. A usual place, the time
    that goes with it and how loose it is belong to the place in the order, so a man who is moved takes those of his
    new place. bt: the men's ratings, whose `next` is [hitting, holding, usual place, usual time, how far his places
    lie apart]; what is not known of a man is what an average side's man there has. */
function comers(P, bt, coming) {
  if (coming && coming.length !== bt.length) throw new Error('coming: ' + coming.length + ' places for ' + bt.length + ' men');
  const u = P.next.usual, own = bt.map((b, i) => b.next || [u[i][3], u[i][4], u[i][0], u[i][1], u[i][2]]);
  const spot = coming ? coming.map((x, i) => x.map((v, k) => (v === null ? u[i][k] : v))) : own.map((q) => q.slice(2)).sort((a, b) => a[0] - b[0]);
  const col = (x, k) => x.map((q) => q[k]);
  return { place: col(spot, 0), came: col(spot, 1), loose: col(spot, 2), hit: col(own, 0), hold: col(own, 1), left: bt.map((b) => b.hand === 'L') };
}

/** One side as the engine sees it. Its men are numbered: the batting order first, then anyone who only bowls. */
function buildSide(P, key, team) {
  const order = team.order.slice(0, 11), ids = order.slice(), keys = PLAN_KEYS[P.fmt];
  const sched = !P.isTest && team.schedule && team.schedule.length === P.maxOvers ? team.schedule : null;
  const led = !!P.captain && !sched;                 // the model's captain picks the bowler, over by over
  // the bowlers the model may hand the ball to, in the order the published simulators list them
  const planIds = [], q = [];
  for (const x of (P.isT20 && led && team.attack) || team.plan || []) {
    const u = x.usual || [x[keys[0]], x[keys[1]], x[keys[2]]];
    let k = planIds.indexOf(x.id);
    if (k < 0) { planIds.push(x.id); q.push([0, 0, 0]); k = q.length - 1; }
    for (let p = 0; p < 3; p++) q[k][p] += Math.max(0, +u[p] || 0);
  }
  if (P.isT20 && led) {                              // a T20 captain's attack: the men who bowl at all, eight at most
    for (let k = planIds.length - 1; k >= 0; k--) if (!(q[k][0] + q[k][1] + q[k][2] > 0)) { planIds.splice(k, 1); q.splice(k, 1); }
    if (planIds.length > T20_MOST) { planIds.length = T20_MOST; q.length = T20_MOST; }
  }
  for (const id of planIds) if (ids.indexOf(id) < 0) ids.push(id);
  if (P.isT20 && sched) for (const id of sched) if (ids.indexOf(id) < 0) ids.push(id);
  for (const id of team.extra || []) if (ids.indexOf(id) < 0) ids.push(id);
  const bat = ids.map((id) => batterOf(P, id, team)), bowl = ids.map((id) => bowlerOf(P, id, team));
  const S = {
    key, name: team.name, ids, n: ids.length, nb: order.length, bat, bowl,
    left: bat.map((b) => (b.hand === 'L' ? 1 : 0)), spin: bowl.map((w) => (w.spin ? 1 : 0)), tl: bat.map((b) => (b.tl ? 1 : 0)),
    // a batter's place among the recognised men, the eight, nine, ten and eleven (who bats with whom in the lower order)
    grp: bat.map((b) => (P.isT20 ? Math.max((b.ro || 0) - 2, 0) : (b.ro === undefined ? (b.tl ? 3 : 0) : Math.max(b.ro - 2, 0)))),
    turn: bowl.map((w) => TURN[w.sub] || 0),
    order0: order.map((id) => ids.indexOf(id)),
    plan: { men: planIds.map((id) => ids.indexOf(id)), q },
    led, sched: null, quota: null, w: null, att: null, come: null,
  };
  const nw = planIds.length;
  if (led) {
    // what each man usually bowls: his share of every phase, and what that makes of a whole innings (Tests: of all overs)
    const all = [0, 1, 2].map((p) => Math.max(q.reduce((s, x) => s + x[p], 0), 1e-9));
    const share = all.map((t, p) => q.map((x) => x[p] / t));
    S.att = {
      share, turn: S.plan.men.map((m) => S.turn[m]), spin: S.plan.men.map((m) => S.spin[m]),
      usual: q.map((x, k) => (P.isT20 ? share[0][k] * 6 + share[1][k] * 9 + share[2][k] * 5
        : (P.isTest ? (share[0][k] + share[1][k] + share[2][k]) / 3 : 10 * share[0][k] + 30 * share[1][k] + 10 * share[2][k]))),
    };
  }
  if (P.isTest) {
    // the older spell model: the chance of being handed the ball is the share of the phase's overs over the usual length of a spell
    S.w = [0, 1, 2].map((ph) => q.map((x, k) => x[ph] / P.meanSpell[S.spin[S.plan.men[k]] ? 'spin' : 'pace']));
  } else if (!led && nw) {
    const n = P.maxOvers, tries = P.isT20 ? 200 : 2000;
    S.quota = planQuota(q, n, P.cap, tries);
    if (sched) S.sched = sched.map((id) => (ids.indexOf(id) < 0 ? S.plan.men[0] : ids.indexOf(id)));
    else S.sched = planSchedule(q, n, P.cap, P.bounds, tries).map((j) => S.plan.men[j]);
  }
  if (P.next && !team.kept) S.come = comers(P, order.map((id, i) => bat[i]), P.isT20 ? team.coming : null);
  return S;
}

const AUTO = { bowl: 'auto', bat: 'auto', declare: 'auto', followOn: 'auto' };
const other = (k) => (k === 'A' ? 'B' : 'A');
const zeros = (n) => new Array(n).fill(0);

// scratch buffers: one delivery at a time, nothing kept between calls
const LG = new Float64Array(NC), PR = new Float64Array(NC), WGT = new Float64Array(32);
const FACT = { sh: 0, sh0: 0, sh2: 0, tot: 0, used: 0, gap: 0, L: 0, wk: 0, conc: 0, lw: 0, lc: 0, spin: 0, turn: 0, o: 0, inn: 0, rr: 0, wt: 0, fell: 0, clock: 0, lefts: 0 };

/** the chances a list of scores makes (softmax); -Infinity stands for "may not be chosen" */
function shares(u) {
  let top = -Infinity, tot = 0;
  for (const v of u) if (v > top) top = v;
  if (top === -Infinity) return u.map(() => 0);
  const e = u.map((v) => (v === -Infinity ? 0 : Math.exp(v - top)));
  for (const v of e) tot += v;
  return e.map((v) => v / tot);
}

// ---------------------------------------------------------------- the match
export class Match {
  /**
   * setup = { A, B: {name, order: [11 ids], plan: [{id, pp, mid, death} | {id, nb, mid, old}] (the overs each man
   *             usually bowls in each phase; any positive numbers), schedule?, roles?, extra?, kept?, coming?},
   *           first: 'A' | 'B', toss: 'bat' | 'bowl' | null (what the winner of the toss chose),
   *           seed, venue, home: 'A' | 'B' | null, conditions: {pitch, dew} | null, night?,
   *           env (T20: the league and season), country (ODIs and Tests: the host, if no ground is named),
   *           overs (Tests: the overs the weather leaves, fixed), availQ (Tests: equally likely values to draw it from),
   *           control: {A, B: {bowl, bat, declare, followOn: 'auto' | 'manual'}} }
   */
  constructor(P, setup) {
    this.P = P; this.setup = setup;
    this.sides = { A: buildSide(P, 'A', setup.A), B: buildSide(P, 'B', setup.B) };
    this.first = setup.first === 'B' ? 'B' : 'A'; this.second = other(this.first);
    this.ctl = { A: { ...AUTO, ...((setup.control || {}).A || {}) }, B: { ...AUTO, ...((setup.control || {}).B || {}) } };
    this.rng = makeRng(setup.seed || 1);
    this.C = this.context();
    this.stat = { A: [], B: [] };          // static log-odds by (innings, batter, bowler, phase), worked out when first wanted
    this.innings = []; this.cur = null; this.k = 0;
    this.agg = { A: 0, B: 0 }; this.digs = { A: 0, B: 0 };
    this.balls = 0; this.avail = 0;        // Tests: legal balls of the match so far, and the overs the weather leaves
    this.fo = false; this.foChoice = null; this.foAsk = null;
    this.result = null; this.done = false; this.need = null; this.started = false;
    this.log = false; this.events = [];
    this.sh = null;                        // the older hidden day: one shock for the match and one for each innings
    this.sw = null;                        // the match's swings: { match: [11], side: {A, B: [11]} }
    this.doubt = null;                     // Tests: what the fit does not know of each man, by the side that bats: { A, B: {bat, bowl} }
    this.chose = -1;                       // 1: the side batting first chose to, 0: it was put in, -1: not known
    this.picked = null;                    // how the bowler of the current over was chosen
  }

  context() {
    const P = this.P, raw = P.raw, s = this.setup;
    let V = (s.venue && raw.venues[s.venue]) || raw.venue_neutral;
    if (P.isT20) {
      const ek = s.env || raw.default_env;
      if (!raw.env[ek]) throw new Error('no environment for ' + ek);
      const spin = (raw.env_spin || {})[ek] || null, V0 = V;      // what the season does to spin goes with the ground's own
      if (spin) V = { ...V, spin: V.spin.map((x, c) => x + spin[c]) };
      return { V, V0, envSpin: spin, envKey: ek, env: raw.env[ek], envPh: (raw.env_phase_inn || {})[ek] || (raw.env_phase || {})[ek] || null, cond: conditionsT20(P, s.conditions),
        home: s.home === 'A' || s.home === 'B' ? s.home : null };
    }
    const country = s.country || V.country || null;
    const C = { V, country, env: raw.env[country] || raw.env._default, cond: conditionsIntl(P, s.conditions), home: s.home || null, night: !!s.night };
    if (P.isTest) {
      C.availQ = s.availQ && s.availQ.length ? s.availQ.map(Number) : (raw.avail_q ? (raw.avail_q[country] || raw.avail_q._pooled) : null);
    }
    return C;
  }

  /** the chance that a captain who wins the toss here bats first (Tests with a toss table; else null) */
  tossBat() {
    const P = this.P;
    if (!P.toss) return null;
    const t = P.raw.toss_bat, c = this.C.country;
    return t[c] != null ? t[c] : t._default;
  }

  /** the draws a match begins with, in the order the published simulators make them */
  start() {
    const P = this.P, rng = this.rng, W = P.sw;
    if (this.started) return this;
    this.started = true;
    if (P.isT20) {
      const m = P.shockSd > 0 ? gauss(rng) * P.shockSd : 0;
      const sh = { m, i: [m, m], on: P.shockSd > 0 || P.shockInnSd > 0, onM: P.shockSd > 0 };
      if (P.shockInnSd > 0) { sh.i[0] = m + gauss(rng) * P.shockInnSd; sh.i[1] = m + gauss(rng) * P.shockInnSd; }
      this.sh = sh;
      if (W) {      // what the match has in common, and what either side has when it bats: the side batting first, then the other
        const sw = { match: zeros(NC), side: { A: zeros(NC), B: zeros(NC) } };
        swing(rng, W.match, sw.match, 0); swing(rng, W.side, sw.side[this.first], 0); swing(rng, W.side, sw.side[this.second], 0);
        this.sw = sw;
      }
    } else {
      const said = this.setup.toss ? (this.setup.toss === 'bat' ? 1 : 0) : -1;
      this.chose = P.toss && said < 0 ? (rng() < this.tossBat() ? 1 : 0) : said;      // before the toss: what captains do here
      const g1 = gauss(rng), g2 = gauss(rng);
      const sh = { zr: P.Lm[0][0] * g1, zw: P.Lm[1][0] * g1 + P.Lm[1][1] * g2, zs: null };
      if (P.Ls) {
        const t1 = gauss(rng), t2 = gauss(rng), t3 = gauss(rng), t4 = gauss(rng), L = P.Ls;
        sh.zs = { A: [L[0][0] * t1, L[1][0] * t1 + L[1][1] * t2], B: [L[0][0] * t3, L[1][0] * t3 + L[1][1] * t4] };
      }
      this.sh = sh;
      if (W) {
        this.sw = this.drawMatchSwings(rng);
        this.doubt = this.drawDoubts(rng);
      }
      if (P.isTest) {
        const q = this.C.availQ;
        this.avail = this.setup.overs != null ? +this.setup.overs : q[Math.min(q.length - 1, Math.floor(rng() * q.length))];
        if (this.avail < 1) this.avail = 1;
      }
    }
    this.settle();
    return this;
  }
  /** ODIs and Tests: the swing of the match, then of either side's batting in it */
  drawMatchSwings(rng) {
    const W = this.P.sw, sw = { match: zeros(NC), side: { A: zeros(NC), B: zeros(NC) } };
    swing(rng, W.match, sw.match, 0); swing(rng, W.side, sw.side.A, 0); swing(rng, W.side, sw.side.B, 0);
    return sw;
  }
  /** Tests: what the fit does not know of each man, the same in both his innings. By the side that bats: its eleven,
      then the bowlers of the attack it faces. */
  drawDoubts(rng) {
    const W = this.P.sw;
    if (!W.bat_doubt) return null;
    const out = {};
    for (const bs of ['A', 'B']) {
      const S = this.sides[bs], F = this.sides[other(bs)], d = { bat: zeros(S.n * NC), bowl: zeros(F.n * NC) };
      for (let h = 0; h < S.order0.length; h++) swing(rng, W.bat_doubt, d.bat, S.order0[h] * NC);
      for (const m of F.plan.men) swing(rng, W.bowl_doubt, d.bowl, m * NC);
      out[bs] = d;
    }
    return out;
  }

  // -------------------------------------------------------------- static log-odds
  statFor(batKey, inn, bi, wi, ph) {
    const A = this.stat[batKey], S = this.sides[batKey], F = this.sides[other(batKey)];
    const idx = (((this.P.isT20 ? inn - 1 : 0) * S.n + bi) * F.n + wi) * 3 + ph;
    return A[idx] || (A[idx] = this.P.isT20 ? this.statT20(S, F, inn, bi, wi, ph) : this.statIntl(S, F, bi, wi, ph));
  }
  statT20(S, F, inn, bi, wi, ph) {
    const R = this.P.raw, C = this.C, b = S.bat[bi], bw = F.bowl[wi], v = new Float64Array(NC);
    const spin = bw.spin ? 1 : 0, lh = b.hand === 'L' ? 1 : 0;
    const sub = R.sub[bw.sub], subl = R.sub_lhb[bw.sub], subph = R.sub_phase[bw.sub][ph];
    const h2h = (R.pairs && R.pairs[S.ids[bi]] && R.pairs[S.ids[bi]][F.ids[wi]]) || null;
    const env = C.env, envPh = C.envPh, cond = C.cond, V = C.V;
    const home = R.ha && C.home ? R.ha[(C.home === S.key ? 'bat' : 'bowl') + '_home'] : null;
    for (let c = 0; c < NC; c++) {
      let x = env[c] + (envPh ? (envPh.length === 2 ? envPh[inn - 1][ph][c] : envPh[ph][c]) : 0) +
        (cond ? cond.all[c] + (spin ? cond.spin[c] : cond.pace[c]) + (inn === 2 ? cond.i2[c] : cond.i1[c]) : 0) +
        (b.ty && b.ty[bw.sub] ? b.ty[bw.sub][c] : 0) + (h2h ? h2h[c] : 0) + V.base[c] + (inn === 2 ? V.i2[c] : 0) + spin * V.spin[c] + sub[c] + subph[c] + bw.b[c] +
        (ph === 0 ? bw.pp[c] : 0) + (ph === 2 ? bw.de[c] : 0) +
        b.b[c] + (ph === 0 ? b.pp[c] : 0) + (ph === 2 ? b.de[c] : 0) + spin * b.sp[c] +
        lh * (subl[c] + bw.lh[c]);
      if (home) x += home[c];
      v[c] = x;
    }
    return v;
  }
  statIntl(S, F, bi, wi, p) {
    const raw = this.P.raw, C = this.C, ha = raw.ha, b = S.bat[bi], w = F.bowl[wi], out = new Float64Array(NC);
    const batHome = C.home === S.key, bowlHome = C.home === F.key, edge = batHome ? 1 : (bowlHome ? -1 : 0);
    const spin = w.spin ? 1 : 0, lh = b.hand === 'L' ? 1 : 0;
    const sub = raw.sub[w.sub], subl = raw.sub_lhb[w.sub], ty = b.ty && b.ty[w.sub], subph = raw.sub_phase[w.sub][p], eph = C.env.ph[p];
    // optional terms: a day-night match, and a side in its own kind of conditions against one that is not
    const night = C.night && raw.night ? raw.night : null, own = raw.own || null, oe = own ? ownEdge(own, S.name, F.name, C.country) : 0;
    for (let c = 0; c < NC; c++) {
      let v = C.env.all[c] + eph[c] + C.V.base[c] + sub[c] + subph[c] + w.b[c] + b.b[c] + C.cond.all[c] +
        (p === 0 ? w.pp[c] + b.pp[c] : 0) + (p === 2 ? w.de[c] + b.de[c] : 0) +
        (bowlHome ? 0 : w.aw[c]) + (batHome ? 0 : b.aw[c]) +
        (ty ? ty[c] : 0) + lh * (subl[c] + w.lh[c]);
      // home advantage: Tests carry one signed edge (the batting side at home +1, the bowling side -1), ODIs a term each way
      if (ha.edge) v += edge * (ha.edge[c] + (spin ? ha.edge_spin[c] : 0));
      else v += (batHome ? ha.bat_home[c] + (spin ? ha.bat_home_spin[c] : 0) : 0) + (bowlHome ? ha.bowl_home[c] + (spin ? ha.bowl_home_spin[c] : 0) : 0);
      if (spin) v += C.env.spin[c] + C.V.spin[c] + b.sp[c] + C.cond.spin[c];
      else v += C.cond.pace[c];
      if (night) v += night.all[c] + (spin ? night.spin[c] : 0);
      if (oe) v += oe * (own.edge[c] + (spin ? own.edge_spin[c] : 0));
      out[c] = v;
    }
    return out;
  }

  /** the swing a Test innings' passages of play are drawn from (a new one every stage_overs overs), or null */
  stageSwing(I) { const W = this.P.sw; return (W && !this.P.isT20 && ((I.inn > 2 && W.late_stage) || W.stage)) || null; }

  /** What every ball of an over has in common beyond the static terms: the day (the match's swing, the batting side's,
      the innings', the passage of play, the bowler's own and his spell's), and in a Test the age of the pitch and the
      bowler's work so far. clock and bb are the match's legal balls and the bowler's own at the start of the over. A
      bowler who is not on yet has no day of his own to add. */
  overAdd(I, j, clock, bb, out) {
    const P = this.P, W = I.sw, R = P.raw, o = I.o;
    const spellOn = W && P.sw.spell && o - W.at[j] <= R.spell_gap;
    if (P.isT20) {
      if (!W) { for (let c = 0; c < NC; c++) out[c] = 0; return out; }
      const M = this.sw.match, Sd = this.sw.side[I.bat], jo = j * NC, short = !!P.sw.short;
      for (let c = 0; c < NC; c++) {
        let a = 0;
        a += M[c]; a += Sd[c];
        out[c] = a + (W.inn[c] + W.bowl[jo + c] + (short ? W.short[c] : 0) + (spellOn ? W.spell[jo + c] : 0));
      }
      return out;
    }
    for (let c = 0; c < NC; c++) out[c] = I.shock[c] + I.innAdd[c];
    const spin = this.sides[I.fld].spin[j];
    if (W) {
      const jo = j * NC;
      for (let c = 0; c < NC; c++) out[c] += W.bowl[jo + c];
      if (this.stageSwing(I)) for (let c = 0; c < NC; c++) out[c] += W.stage[c];
      if (P.sw.short) for (let c = 0; c < NC; c++) out[c] += W.short[c];
      if (P.sw.spell) for (let c = 0; c < NC; c++) out[c] += spellOn ? W.spell[jo + c] : 0;
    }
    if (P.isTest) {
      const mob = bl(R.mo_edges, clock / 6) * NC, spb = (spin * R.spell_edges.length + bl(R.spell_edges, Math.floor(bb / 6))) * NC;
      for (let c = 0; c < NC; c++) out[c] += P.mo[mob + c] + (spin ? P.mo_spin[mob + c] : 0) + P.spell[spb + c];
    }
    if (P.toss && I.inn === 1 && this.chose >= 0) {
      const off = (this.chose * R.toss_overs.length + bl(R.toss_overs, o)) * NC;
      for (let c = 0; c < NC; c++) out[c] += P.toss[off + c];
    }
    if (P.spin_ov && spin) { const off = Math.floor(o / 5) * NC; for (let c = 0; c < NC; c++) out[c] += P.spin_ov[off + c]; }
    return out;
  }

  /** Everything hidden in the next ball's log-odds, in four parts: what the model drew for the match, the batting side
      and the innings; for the passage of play; for the bowler and his spell; and for the batter. Whatever else is in
      the sum can be read off the scoreboard. */
  dayParts(I, stk, j) {
    const P = this.P, W = I.sw, R = P.raw, whole = new Float64Array(NC), passage = new Float64Array(NC), bowler = new Float64Array(NC), batter = new Float64Array(NC);
    for (let c = 0; c < NC; c++) whole[c] = P.isT20 ? (I.shockOn ? I.zs * P.shockDir[c] : 0) : I.shock[c];
    if (W) {
      const jo = j * NC, so = stk * NC, spellOn = P.sw.spell && I.o - W.at[j] <= R.spell_gap, stage = !P.isT20 && !!this.stageSwing(I), short = !!P.sw.short;
      if (P.isT20) { const M = this.sw.match, Sd = this.sw.side[I.bat]; for (let c = 0; c < NC; c++) whole[c] += M[c] + Sd[c] + W.inn[c]; }
      for (let c = 0; c < NC; c++) {
        passage[c] = (stage ? W.stage[c] : 0) + (short ? W.short[c] : 0);
        bowler[c] = W.bowl[jo + c] + (spellOn ? W.spell[jo + c] : 0);
        batter[c] = W.bat[so + c];
      }
    }
    return [whole, passage, bowler, batter];
  }
  /** the four parts as one vector */
  dayVector(I, stk, j, out) {
    const p = this.dayParts(I, stk, j);
    out = out || new Float64Array(NC);
    for (let c = 0; c < NC; c++) out[c] = p[0][c] + p[1][c] + p[2][c] + p[3][c];
    return out;
  }

  /** log-odds of the next delivery with man `stk` on strike to bowler `j`, `nst` at the other end; ovAdd as overAdd gives it */
  logits(I, stk, nst, j, ovAdd, lg) {
    const P = this.P, R = P.raw, S = this.sides[I.bat], st = this.statFor(I.bat, I.inn, stk, j, I.ph), sbf = I.bf[stk], W = I.sw, so = stk * NC;
    if (P.isT20) {
      const oo = I.maxOvers === 20 ? I.o : 19;
      const baseOff = (((I.inn - 1) * 20 + oo) * P.nWk + Math.min(I.wk, P.nWk - 1)) * NC;
      const bfOff = (I.ph * 9 + bl(P.bfEdges, sbf)) * NC;
      let chOff = -1, cwOff = -1, chHiOff = -1;
      if (I.target !== null) {
        const rrr = (I.target - I.score) * 6.0 / Math.max(I.maxOvers * 6 - I.legal, 1), rbk = Math.min(Math.max(bk(P.rrrEdges, rrr), 0), 7);
        chOff = (I.ph * 8 + rbk) * NC;
        if (P.chaseHi && rrr >= 20) chHiOff = (I.ph * 2 + (rrr >= 24 ? 1 : 0)) * NC;
        if (P.chaseW) { const wih = 10 - I.wk; cwOff = ((I.ph * 8 + rbk) * 3 + (wih <= 3 ? 0 : (wih <= 6 ? 1 : 2))) * NC; }
      }
      const early = sbf < P.earlyBf ? 1 : 0, ea = S.bat[stk].ea;
      const spo = P.spin_ov && this.sides[I.fld].spin[j] && I.maxOvers === 20 ? Math.floor(I.o / 2) * NC : -1;     // spin, by two overs
      for (let c = 0; c < NC; c++) {
        let m = st[c];
        if (spo >= 0) m += P.spin_ov[spo + c];
        let x = P.base[baseOff + c] + m + P.bf[bfOff + c] + early * ea[c];
        if (chOff >= 0) x += P.chase[chOff + c];
        if (cwOff >= 0) x += P.chaseW[cwOff + c];
        if (chHiOff >= 0) x += P.chaseHi[chHiOff + c];
        lg[c] = x;
      }
      if (I.shockOn) for (let c = 0; c < NC; c++) lg[c] += I.zs * P.shockDir[c];
      for (let c = 0; c < NC; c++) lg[c] += ovAdd[c];
      if (W) for (let c = 0; c < NC; c++) lg[c] += W.bat[so + c];
    } else {
      const wk = I.wk, wkc = wk < 9 ? wk : 9, inn0 = I.inn - 1, ph = I.ph;
      const baseOff = ((inn0 * P.nOvb + bl(P.overEdges, I.o)) * 10 + wkc) * NC, ipwOff = ((inn0 * 3 + ph) * 10 + wkc) * NC;
      const bfOff = (ph * P.nBf + bl(P.bfEdges, sbf)) * NC;
      for (let c = 0; c < NC; c++) lg[c] = P.base[baseOff + c] + P.ipw[ipwOff + c] + P.bf[bfOff + c] + st[c] + ovAdd[c];
      if (W) for (let c = 0; c < NC; c++) lg[c] += W.bat[so + c];
      if (sbf < P.earlyBf) { const ea = S.bat[stk].ea; for (let c = 0; c < NC; c++) lg[c] += ea[c]; }
    }
    // the deliveries after a wicket: the new man's rows, then those of the one who stayed
    if (P.since && I.since >= 0 && I.since < R.since_end) {
      const off = ((sbf > I.since ? P.nSince : 0) + bl(R.since_edges, I.since)) * NC;
      for (let c = 0; c < NC; c++) lg[c] += P.since[off + c];
    }
    // who is in with whom in the lower order, and how the better man farms the strike by the ball of the over
    if (P.pair) {
      const ga = S.grp[stk], gp = nst >= 0 ? S.grp[nst] : 0;
      if (ga + gp > 0) {
        const off = (ga * 5 + gp) * NC, kind = ga < gp ? (gp >= 3 ? 0 : 1) : (ga > gp ? (ga >= 3 ? 2 : 3) : -1);
        for (let c = 0; c < NC; c++) lg[c] += P.pair[off + c];
        if (kind >= 0) { const fo = (kind * 6 + I.lio) * NC; for (let c = 0; c < NC; c++) lg[c] += P.farm[fo + c]; }
      }
    }
    if (P.had) { const off = I.lio * NC; for (let c = 0; c < NC; c++) lg[c] += P.had[off + c]; }
    if (P.mark && I.runs[stk] >= R.mark_edges[0]) { const off = bl(R.mark_edges, I.runs[stk]) * NC; for (let c = 0; c < NC; c++) lg[c] += P.mark[off + c]; }
    if (P.fresh && I.bBalls[j] < 6) { const off = I.bBalls[j] ? NC : 0; for (let c = 0; c < NC; c++) lg[c] += P.fresh[off + c]; }
    if (P.isT20) {
      if (I.free && P.freeHit) for (let c = 0; c < NC; c++) lg[c] += P.freeHit[c];
      if (P.lastBall && I.inn === 1 && I.maxOvers === 20 && I.legal === 119) for (let c = 0; c < NC; c++) lg[c] += P.lastBall[c];
      if (I.free) lg[WICKET] = -50;
    } else if (!P.isTest) {
      const ph = I.ph, wk = I.wk;
      if (I.target !== null) {
        const rrr = (I.target - I.score) * 6.0 / Math.max(I.maxOvers * 6 - I.legal, 1), rb = bk(P.rrrEdges, rrr), chOff = (ph * P.nRrr + rb) * NC;
        for (let c = 0; c < NC; c++) lg[c] += P.chase[chOff + c];
        if (P.chaseW) { const cw = ((ph * P.nRrr + rb) * 3 + (wk >= 7 ? 0 : (wk >= 4 ? 1 : 2))) * NC; for (let c = 0; c < NC; c++) lg[c] += P.chaseW[cw + c]; }
      }
      if (I.free && P.freeHit) for (let c = 0; c < NC; c++) lg[c] += P.freeHit[c];
      if (P.lastBall && I.inn === 1 && I.legal === I.maxOvers * 6 - 1) for (let c = 0; c < NC; c++) lg[c] += P.lastBall[c];
      if (I.free) lg[WICKET] = -50;
    } else {
      const wk = I.wk, score = I.score, wkg = wk <= 3 ? 0 : (wk <= 6 ? 1 : 2);
      let tbl, dOff;
      if (I.inn === 1) { tbl = P.pos12; dOff = (bk(R.score1_edges, score) * 3 + wkg) * NC; }
      else if (I.inn === 2) { tbl = P.pos12; dOff = ((5 + bk(R.lead2_edges, I.lead0 + score)) * 3 + wkg) * NC; }
      else if (I.inn === 3) {
        tbl = P.lead3; dOff = (bk(R.lead3_edges, I.lead0 + score) * 3 + wkg) * NC;
        if (P.setup) {      // setting a target: the lead, by the time left
          const off = (bk(R.setup_lead, I.lead0 + score) * (R.setup_left.length + 1) + bk(R.setup_left, Math.max(this.avail - this.balls / 6, 1))) * NC;
          for (let c = 0; c < NC; c++) lg[c] += P.setup[off + c];
        }
      } else {
        tbl = P.need4;
        const need = I.target - score, remO = Math.max(this.avail - this.balls / 6, 1);
        dOff = (bk(R.need4_edges, need) * 3 + wkg) * NC;
        const rOff = (bk(R.rr4_edges, need / remO) * 4 + bk(R.rem4_edges, remO)) * NC;
        for (let c = 0; c < NC; c++) lg[c] += P.rr4[rOff + c];
      }
      for (let c = 0; c < NC; c++) lg[c] += tbl[dOff + c];
      if (P.stumps) { const row = stumpsRow(P, this.balls); if (row >= 0) for (let c = 0; c < NC; c++) lg[c] += P.stumps[row * NC + c]; }
      if (wk >= 7 && !S.tl[stk]) { const tOff = (wk - 7 > 2 ? 2 : wk - 7) * NC; for (let c = 0; c < NC; c++) lg[c] += P.tail[tOff + c]; }
    }
    if (I.step >= 14) { lg[WIDE] = -50; lg[NOBALL] = -50; }     // a pathological run of extras: force a legal ball
    return lg;
  }

  /** chance of each outcome of the next ball. stk and j default to the men in place; give others to ask "what if". */
  probs(stk, j, out) {
    const I = this.cur;
    if (!I || I.end) return null;
    if (stk == null) stk = I.stk;
    if (j == null) j = I.bowler;
    if (stk < 0 || j < 0) return null;
    const same = j === I.bowler && I.ovAdd;
    const ov = same ? I.ovAdd : this.overAdd(I, j, I.lio || I.step ? I.ovClock : this.balls, j === I.bowler ? I.ovBB : I.bBalls[j], new Float64Array(NC));
    const lg = this.logits(I, stk, stk === I.stk ? I.nst : I.stk, j, ov, LG);
    out = out || new Float64Array(NC);
    let mx = -1e9, tot = 0;
    for (let c = 0; c < NC; c++) if (lg[c] > mx) mx = lg[c];
    for (let c = 0; c < NC; c++) { out[c] = Math.exp(lg[c] - mx); tot += out[c]; }
    for (let c = 0; c < NC; c++) out[c] /= tot;
    return out;
  }

  // -------------------------------------------------------------- innings
  newInnings(o) {
    const S = this.sides[o.bat], F = this.sides[other(o.bat)], P = this.P;
    const order = o.order || S.order0.slice();
    const I = {
      k: this.innings.length + 1, inn: o.inn, sup: o.sup || 0, bat: o.bat, fld: F.key, target: o.target == null ? null : o.target, lead0: o.lead0 || 0,
      maxOvers: o.maxOvers, allOut: o.allOut, order, nb: order.length,
      score: 0, wk: 0, legal: 0, exW: 0, exNb: 0, exB: 0, fours: 0, sixes: 0, end: '',
      o: 0, lio: 0, step: 0, free: false, ph: 0, since: -1,
      stk: order[0], nst: order.length > 1 ? order[1] : -1, nxt: 2, came: order.slice(0, 2), pend: null,
      runs: zeros(S.n), bf: zeros(S.n), f4: zeros(S.n), s6: zeros(S.n), out: zeros(S.n), outBy: new Array(S.n).fill(-1), batted: zeros(S.n),
      bBalls: zeros(F.n), bRuns: zeros(F.n), bWk: zeros(F.n), bMaid: zeros(F.n), bOvers: zeros(F.n), bPh: zeros(F.n * 3), bWd: zeros(F.n), bNb: zeros(F.n),
      // what a captain keeps an eye on: the over each man last bowled, the length of his spell, and how his last over went
      bSeen: new Array(F.n).fill(-99), bL: zeros(F.n), bLw: zeros(F.n), bLc: zeros(F.n), fell: 0,
      bowler: -1, prev: -1, fixed: o.fixed == null ? -1 : o.fixed, ovRuns: 0, ovConc: 0, ovBW: 0, ovWk0: 0, ovClock: 0, ovBB: 0, ovAdd: null,
      endB: [-1, -1], endL: [0, 0], onSched: true, declAsk: null, declAsked: false,
      zs: o.zs || 0, shockOn: !!o.shockOn, er: o.er || 0, ew: o.ew || 0, shock: null, innAdd: null,
      // the swings drawn inside an innings: its own, every man's with the bat, every bowler's, the passages of play, and
      // every spell with the over its bowler last bowled
      sw: P.sw ? { inn: zeros(NC), bat: zeros(S.n * NC), bowl: zeros(F.n * NC), on: zeros(F.n), stage: zeros(NC), short: zeros(NC), spell: zeros(F.n * NC), at: new Array(F.n).fill(-99) } : null,
      fow: [], overs: [], ovBalls: [], b0: this.balls,
    };
    I.batted[order[0]] = 1; if (order.length > 1) I.batted[order[1]] = 1;
    if (!P.isT20) this.innVectors(I);
    return I;
  }
  /** what the innings number adds in an ODI or a Test: the ground late in a match, and the conditions */
  innVectors(I) {
    const P = this.P, C = this.C, late0 = P.isTest ? 2 : 1;
    I.innAdd = new Float64Array(NC);
    const late = I.inn > late0 ? C.V.late : null, ci = C.cond.inn[I.inn - 1];
    for (let c = 0; c < NC; c++) I.innAdd[c] = (late ? late[c] : 0) + ci[c];
  }
  /** ODIs and Tests: the day as an innings carries it. The older shock on two axes, the match's swing, the batting
      side's, and a draw of the innings' own (`late`, where there is one, from the third innings on). */
  innShock(I, rng) {
    const P = this.P, W = P.sw, shock = zeros(NC);
    for (let c = 0; c < NC; c++) shock[c] = I.er * P.dirR[c] + I.ew * P.dirW[c];
    if (W) {
      const sM = this.sw.match, sS = this.sw.side[I.bat], s = I.inn > 2 && W.late ? W.late : W.inn, inn = I.sw.inn;
      for (let c = 0; c < NC; c++) { shock[c] += sM[c] + sS[c]; inn[c] = 0; }
      for (let k = 0; k < s.n; k++) {
        const g = gauss(rng);
        for (let c = 0; c < NC; c++) { const d = g * s.v[k * NC + c]; shock[c] += d; inn[c] += d; }
      }
    }
    I.shock = shock;
  }
  /** a batter's own day, drawn as he walks in */
  newMan(I, m, rng) {
    const P = this.P, W = P.sw;
    if (P.isT20) { swing(rng, W.bat, I.sw.bat, m * NC); if (W.bat_doubt) swing(rng, W.bat_doubt, I.sw.bat, m * NC, true); }
    else swing(rng, W.bat, I.sw.bat, m * NC, !!this.doubt);
  }
  /** the swings an innings begins with, in the order the published simulators draw them */
  innSwings(I, rng) {
    const P = this.P;
    if (!P.sw) return;
    if (P.isT20) swing(rng, P.sw.inn, I.sw.inn, 0);
    else if (this.doubt) { I.sw.bat = this.doubt[I.bat].bat.slice(); I.sw.bowl = this.doubt[I.bat].bowl.slice(); }
    for (let k = 0; k < Math.min(I.nb, 2); k++) this.newMan(I, I.order[k], rng);
  }

  /** Begin the next innings, or settle the match. Returns false when it has to stop for the follow-on to be decided. */
  startInnings() {
    const P = this.P, rng = this.rng, first = this.first, second = this.second;
    const k = this.k + 1;
    let batting = first, target = null;
    if (P.isT20) {
      if (k === 1 || k === 2) {
        if (k === 2) { batting = second; target = this.agg[first] + 1; }
        this.cur = this.newInnings({ inn: k, bat: batting, target, maxOvers: 20, allOut: Math.min(10, this.sides[batting].nb - 1), zs: this.sh.i[k - 1], shockOn: this.sh.on });
      } else {
        // the super over as the published simulator plays it: the top three of each order against the other side's
        // main death bowler, the side that batted second going first
        const sup = k - 2, bat = sup === 1 ? second : first, S = this.sides[bat], F = this.sides[other(bat)];
        const order = S.order0.slice(0, 3);
        this.cur = this.newInnings({ inn: sup, sup, bat, target: sup === 2 ? this.so1 + 1 : null, maxOvers: 1, allOut: Math.min(2, order.length - 1), order,
          fixed: deathBowler(F), zs: this.sh.m, shockOn: this.sh.onM });
      }
    } else {
      if (k === 2) batting = second;
      else if (k === 3) {
        const lead = this.agg[first] - this.agg[second];
        if (P.isTest && lead >= P.flow.follow_on.min_lead) {
          const pf = this.followOnChance();
          let enforce;
          if (this.ctl[first].followOn === 'manual') {
            // the model's own answer is the next number the dice give; it is used up when the captain has decided
            if (this.foChoice == null) { this.need = { what: 'followon', side: first, lead, p: pf, model: rng.peek() < pf }; return false; }
            rng(); enforce = !!this.foChoice;
          } else enforce = rng() < pf;
          this.foAsk = { lead, p: pf, enforced: enforce };
          if (enforce) { batting = second; this.fo = true; }
        }
      } else if (k === 4) batting = this.digs[first] === 2 ? second : first;
      const fielding = other(batting);
      if (!P.isTest && k === 2) target = this.agg[first] + 1;
      if (P.isTest && k === 4) {
        target = this.agg[fielding] - this.agg[batting] + 1;
        if (target <= 0) { this.finish({ winner: batting, by: 'innings', margin: 1 - target }); return true; }   // the side yet to bat again already leads
      }
      const g3 = gauss(rng), g4 = gauss(rng);
      let er = this.sh.zr + P.Li[0][0] * g3, ew = this.sh.zw + P.Li[1][0] * g3 + P.Li[1][1] * g4;
      if (this.sh.zs) { er += this.sh.zs[batting][0]; ew += this.sh.zs[batting][1]; }
      this.cur = this.newInnings({ inn: k, bat: batting, target, lead0: this.agg[batting] - this.agg[fielding], maxOvers: P.isTest ? 1e9 : P.maxOvers,
        allOut: this.sides[batting].nb - 1, er, ew });
      this.innShock(this.cur, rng);
    }
    this.innSwings(this.cur, rng);
    this.k = k;
    this.innings.push(this.cur);
    if (this.log) this.events.push({ t: 'innings', k: this.cur.k, bat: this.cur.bat, target: this.cur.target, sup: this.cur.sup, followOn: k === 3 && this.fo });
    return true;
  }

  followOnChance() {
    const P = this.P, fc = P.flow.follow_on.coef, lead = this.agg[this.first] - this.agg[this.second];
    const i2 = this.innings.find((x) => x.bat === this.second);
    return 1 / (1 + Math.exp(-(fc[0] + fc[1] * (lead - 200) / 100 + fc[2] * i2.legal / 300 + fc[3] * (this.avail - this.balls / 6) / 90)));
  }

  closeInnings() {
    const P = this.P, I = this.cur, batting = I.bat, fielding = I.fld, first = this.first, second = this.second;
    this.cur = null;
    if (this.log) this.events.push({ t: 'end', k: I.k, bat: batting, how: I.end, score: I.score, wk: I.wk, legal: I.legal });
    if (I.sup) {
      if (I.sup === 1) { this.so1 = I.score; return; }
      let fw = I.score > this.so1 ? 1 : 0, toss = false;
      if (I.score === this.so1) { fw = this.rng() < 0.5 ? 1 : 0; toss = true; }     // the published model stops at one super over
      this.finish({ winner: fw ? first : second, by: toss ? 'superover-toss' : 'superover', tie: true });
      return;
    }
    this.agg[batting] += I.score; this.digs[batting]++;
    if (P.isT20) {
      if (I.inn === 1) return;
      if (this.agg[first] > this.agg[second]) this.finish({ winner: first, by: 'runs', margin: this.agg[first] - this.agg[second] });
      else if (this.agg[second] > this.agg[first]) this.finish({ winner: second, by: 'wickets', margin: I.allOut - I.wk, ballsLeft: I.maxOvers * 6 - I.legal });
      // level: a super over follows
      return;
    }
    if (I.end === 'time') this.finish({ winner: null, by: 'draw' });
    else if (I.end === 'target') this.finish({ winner: batting, by: 'wickets', margin: I.allOut - I.wk, ballsLeft: P.isTest ? null : I.maxOvers * 6 - I.legal });
    else if (!P.isTest && I.inn === 2) this.finish(this.agg[second] === this.agg[first] ? { winner: null, by: 'tie' } : { winner: first, by: 'runs', margin: this.agg[first] - this.agg[second] });
    else if (P.isTest && I.inn === 4) this.finish(this.agg[batting] === this.agg[fielding] ? { winner: null, by: 'tie' } : { winner: fielding, by: 'runs', margin: this.agg[fielding] - this.agg[batting] });
  }

  finish(result) {
    this.result = result; this.done = true; this.cur = null; this.need = null;
    if (this.log) this.events.push({ t: 'result', ...result });
  }

  // -------------------------------------------------------------- who bowls
  /** may this man bowl the coming over? '' if he may, else the reason */
  bowlerBar(I, j) {
    const P = this.P;
    if (!Number.isInteger(j) || j < 0 || j >= this.sides[I.fld].n) return 'is not in the side';
    if (I.fixed >= 0) return j === I.fixed ? '' : 'the super over has its bowler';
    if (j === I.prev) return 'bowled the last over';
    if (P.cap && I.bOvers[j] >= P.cap) return `has bowled his ${P.cap}`;
    return '';
  }

  /** The model captain's scores for the coming over, one for each man of the attack in its order; -Infinity for a man
      who may not bowl it (he bowled the last over, has bowled his full allowance, or would leave too few overs among
      the rest). The chance of each is his share of exp(score). */
  captainScores(I) {
    const P = this.P, F = this.sides[I.fld], S = this.sides[I.bat], pm = F.plan.men, A = F.att, o = I.o, nw = pm.length, f = FACT;
    const used = pm.map((m) => I.bOvers[m]), cap = P.isTest ? 0 : P.cap, left = I.maxOvers - o - 1, ph = phaseOf(P, o, I.maxOvers), u = new Array(nw);
    f.o = o; f.inn = I.inn; f.rr = I.score / Math.max(o, 1); f.wt = I.wk; f.fell = I.fell; f.clock = P.isTest ? this.balls / 6 : 0;
    f.lefts = (I.stk >= 0 ? S.left[I.stk] : 0) + (I.nst >= 0 ? S.left[I.nst] : 0);
    for (let k = 0; k < nw; k++) {
      const m = pm[k];
      u[k] = -Infinity;
      if (m === I.prev || (cap && (used[k] >= cap || !enough(used, k, cap, left)))) continue;
      f.sh = A.share[ph][k]; f.sh0 = A.share[0][k]; f.sh2 = A.share[2][k]; f.tot = A.usual[k]; f.spin = A.spin[k]; f.turn = A.turn[k];
      f.used = used[k]; f.gap = used[k] ? o - I.bSeen[m] : 99; f.L = I.bL[m]; f.wk = I.bWk[m]; f.conc = I.bRuns[m]; f.lw = I.bLw[m]; f.lc = I.bLc[m];
      u[k] = captainScore(P.fmt, P.captain, f);
    }
    return u;
  }
  /** the man those scores give for a number x from the dice (0 to 1) */
  captainPick(I, u, x) {
    const pm = this.sides[I.fld].plan.men, nw = pm.length;
    let top = -Infinity, tot = 0, acc = 0, best = -1;
    for (let k = 0; k < nw; k++) if (u[k] > top) top = u[k];
    if (top === -Infinity) {          // too few men for the overs left: whoever has bowled least
      for (let k = 0; k < nw; k++) if ((pm[k] !== I.prev || nw === 1) && (best < 0 || I.bOvers[pm[k]] < I.bOvers[pm[best]])) best = k;
      if (best >= 0) return pm[best];
      const F = this.sides[I.fld];
      for (let m = 0; m < F.n; m++) if (m !== I.prev && (best < 0 || I.bOvers[m] < I.bOvers[best])) best = m;
      return best < 0 ? 0 : best;
    }
    const e = new Array(nw);
    for (let k = 0; k < nw; k++) { e[k] = u[k] === -Infinity ? 0 : Math.exp(u[k] - top); tot += e[k]; }
    const v = x * tot;
    for (let k = 0; k < nw; k++) if (e[k] > 0) { acc += e[k]; best = k; if (v < acc) break; }
    return pm[best];
  }
  /** does the model's captain use up a number from the dice for this over? (T20: always; ODIs and Tests: when someone may bowl) */
  captainDraws(u) { return this.P.isT20 || u.some((v) => v > -Infinity); }

  /** the model's captain picks the bowler of over I.o (and draws what he needs to) */
  autoBowler(I) {
    const P = this.P, F = this.sides[I.fld];
    this.picked = null;
    if (I.fixed >= 0) return I.fixed;
    if (F.led) {
      const u = this.captainScores(I), j = this.captainPick(I, u, this.captainDraws(u) ? this.rng() : 0);
      if (this.log) { const k = F.plan.men.indexOf(j); this.picked = { p: k >= 0 ? shares(u)[k] : 0 }; }
      return j;
    }
    if (P.isTest) return this.spellPick(I, this.rng);
    if (I.onSched && F.sched) return F.sched[I.o];        // the plan as it was laid out before the match
    // someone left the plan: the same rule, carried on from the overs as they were in fact bowled
    const pm = F.plan.men, q = F.plan.q;
    const pick = planPick(q, F.quota, pm.map((m) => I.bOvers[m]), pm.map((m) => [I.bPh[m * 3], I.bPh[m * 3 + 1], I.bPh[m * 3 + 2]]), pm.indexOf(I.prev), I.o, I.maxOvers, I.ph);
    let j = pm[pick];
    if (this.bowlerBar(I, j)) {         // the plan cannot be kept any more: the least-bowled man who may bowl
      let best = -1;
      for (const m of pm.concat(F.order0)) if (!this.bowlerBar(I, m) && (best < 0 || I.bOvers[m] < I.bOvers[best])) best = m;
      if (best >= 0) j = best;
    }
    return j;
  }
  /** Tests without a captain model: two ends, each with its bowler and the length of his spell. A spell ends by a
      hazard that rises with its length; the next man is drawn by his share of the phase's overs. The new ball is given
      afresh at both ends. */
  spellPick(I, rng) {
    const P = this.P, F = this.sides[I.fld], o = I.o, e = o & 1, oth = I.endB[1 - e], pm = F.plan.men, nw = pm.length;
    let cur = I.endB[e], len = I.endL[e];
    if (o >= 80 && (o % 80) < 2) cur = -1;
    let change = cur < 0;
    if (!change) change = rng() < P.haz[F.spin[cur] ? 'spin' : 'pace'][Math.min(len, MAX_SPELL) - 1];
    if (change) {
      const w = F.w[I.ph];
      let tot = 0, pick = -1, acc = 0;
      for (let k = 0; k < nw; k++) { WGT[k] = (pm[k] === oth || pm[k] === cur) ? 0 : w[k]; tot += WGT[k]; }
      if (tot <= 0) for (let k = 0; k < nw; k++) { WGT[k] = pm[k] === oth ? 0 : (w[k] > 0 ? w[k] : 1e-6); tot += WGT[k]; }
      const u = rng() * tot;
      for (let k = 0; k < nw; k++) { acc += WGT[k]; if (u < acc) { pick = k; break; } }
      if (pick < 0) for (let k = nw - 1; k >= 0; k--) if (WGT[k] > 0) { pick = k; break; }
      if (pick < 0) pick = pm.indexOf(oth) === 0 ? Math.min(1, nw - 1) : 0;
      cur = pm[pick]; len = 0;
    }
    I.endB[e] = cur; I.endL[e] = len + 1;
    return cur;
  }
  /** what the model's captain would do with the coming over, without doing it: [{j, p}], likeliest first */
  bowlerOdds() {
    const I = this.cur, P = this.P;
    if (!I || I.end) return [];
    const F = this.sides[I.fld];
    if (I.fixed >= 0) return [{ j: I.fixed, p: 1 }];
    if (F.led) {
      const u = this.captainScores(I), p = shares(u), pm = F.plan.men, out = [];
      if (!u.some((v) => v > -Infinity)) return [{ j: this.captainPick(I, u, 0), p: 1 }];
      for (let k = 0; k < pm.length; k++) if (p[k] > 0) out.push({ j: pm[k], p: p[k] });
      return out.sort((a, b) => b.p - a.p);
    }
    if (!P.isTest) return [{ j: this.autoBowler(I), p: 1 }];     // a fixed plan: no draw is made
    const o = I.o, e = o & 1, oth = I.endB[1 - e], pm = F.plan.men, nw = pm.length, out = [];
    let cur = I.endB[e];
    if (o >= 80 && (o % 80) < 2) cur = -1;
    const stay = cur < 0 ? 0 : 1 - P.haz[F.spin[cur] ? 'spin' : 'pace'][Math.min(I.endL[e], MAX_SPELL) - 1];
    const w = F.w[I.ph], wg = [];
    let tot = 0;
    for (let k = 0; k < nw; k++) { wg[k] = (pm[k] === oth || pm[k] === cur) ? 0 : w[k]; tot += wg[k]; }
    if (tot <= 0) { tot = 0; for (let k = 0; k < nw; k++) { wg[k] = pm[k] === oth ? 0 : (w[k] > 0 ? w[k] : 1e-6); tot += wg[k]; } }
    if (cur >= 0 && stay > 0) out.push({ j: cur, p: stay });
    for (let k = 0; k < nw; k++) if (wg[k] > 0) {
      const p = (1 - stay) * wg[k] / tot, had = out.find((x) => x.j === pm[k]);
      if (had) had.p += p; else out.push({ j: pm[k], p });
    }
    return out.sort((a, b) => b.p - a.p);
  }
  /** the man the model's captain would give the coming over to: with a captain model, the one the dice are about to
      name (nothing is used up); without one, the plan's man or the likeliest */
  modelBowler() {
    const I = this.cur;
    if (!I || I.end) return -1;
    const F = this.sides[I.fld];
    if (I.fixed >= 0) return I.fixed;
    if (F.led) { const u = this.captainScores(I); return this.captainPick(I, u, this.captainDraws(u) ? this.rng.peek() : 0); }
    const odds = this.bowlerOdds();
    return odds.length ? odds[0].j : -1;
  }

  /** the draws an over begins with once its bowler is known: his own day if he is new to the attack, a new passage of
      play where one starts, and a new spell if he has been away */
  overSwings(I, j) {
    const P = this.P, W = P.sw, D = I.sw, R = P.raw, rng = this.rng, o = I.o, jo = j * NC;
    if (!D.on[j]) {
      D.on[j] = 1;
      if (P.isT20) { swing(rng, W.bowl, D.bowl, jo); if (W.bowl_doubt) swing(rng, W.bowl_doubt, D.bowl, jo, true); }
      else swing(rng, W.bowl, D.bowl, jo, !!this.doubt);
    }
    const stage = this.stageSwing(I);
    if (stage && o % R.stage_overs === 0) swing(rng, stage, D.stage, 0);
    if (W.short && o % R.short_overs === 0) swing(rng, W.short, D.short, 0);
    if (W.spell) { if (o - D.at[j] > R.spell_gap) swing(rng, W.spell, D.spell, jo); D.at[j] = o; }
  }

  beginOver(j, manual) {
    const I = this.cur, P = this.P, F = this.sides[I.fld];
    I.ph = phaseOf(P, I.o, I.maxOvers);
    if (manual && !F.led) {
      if (P.isTest) {               // keep the two ends' spells in step with what the captain did
        const e = I.o & 1, fresh = I.o >= 80 && (I.o % 80) < 2;
        if (I.endB[e] === j && !fresh) I.endL[e]++; else { I.endB[e] = j; I.endL[e] = 1; }
      } else if (I.onSched && (!F.sched || F.sched[I.o] !== j)) I.onSched = false;
    }
    I.bL[j] = I.bOvers[j] && I.o - I.bSeen[j] === 2 ? I.bL[j] + 1 : 1; I.bSeen[j] = I.o;
    I.bowler = j; I.bOvers[j]++; I.bPh[j * 3 + I.ph]++;
    I.ovRuns = 0; I.ovConc = 0; I.ovBW = 0; I.ovWk0 = I.wk; I.ovClock = this.balls; I.ovBB = I.bBalls[j];
    if (I.sw) this.overSwings(I, j);
    I.ovAdd = this.overAdd(I, j, I.ovClock, I.ovBB, I.ovAdd || new Float64Array(NC));
    if (this.log) { I.ovBalls = []; this.events.push({ t: 'over', k: I.k, o: I.o, bowler: j, manual: !!manual, ...(this.picked || {}) }); }
    this.picked = null;
  }

  // -------------------------------------------------------------- who comes in
  /** the men still to come, as the order lists them */
  waiting() { const I = this.cur; return I ? I.order.filter((m) => !I.batted[m]) : []; }
  /** The model's scores for who comes in at this wicket, one for each place in the order (null: he has batted).
      Tests and ODIs without the table, and super overs, keep to the order. */
  nextScores(I) {
    const P = this.P, D = this.sides[I.bat].come, n = I.order.length, s = new Array(n).fill(null);
    const o = Math.min(I.legal / P.next.of, 1), eve = P.isTest ? evening(this.balls / 6) : 0, mate = I.order.indexOf(I.pend.stay);
    let nth = 0, due = 0;
    for (let k = 0; k < n; k++) {
      if (I.batted[I.order[k]]) continue;
      if (!nth) due = k;
      s[k] = nextScore(P.next.w, D, k, nth, due, o, I.wk, D.left[k] !== D.left[mate], eve);
      nth++;
    }
    return s;
  }
  nextPick(I, s, x) {
    const n = s.length, e = new Array(n).fill(0);
    let top = -Infinity, all = 0, only = -1, nth = 0;
    for (let k = 0; k < n; k++) if (s[k] !== null) { if (s[k] > top) top = s[k]; nth++; only = k; }
    if (nth < 2) return I.order[only];
    for (let k = 0; k < n; k++) if (s[k] !== null) all += e[k] = Math.exp(s[k] - top);
    let u = x * all;
    for (let k = 0; k < n; k++) if (s[k] !== null) { u -= e[k]; if (u < 0) return I.order[k]; }
    return I.order[only];
  }
  /** does the choice of the next man use a number from the dice? */
  nextDraws(I) { return !!this.sides[I.bat].come && !I.sup && this.waiting().length > 1; }
  /** what the model would do at this wicket, without doing it: {odds: [{m, p}] down the order or null (it keeps to the
      order), model: the man the dice are about to name, due: the next man as the order lists them} */
  nextOdds(I = this.cur) {
    const wait = this.waiting();
    if (!I || !I.pend || !wait.length) return { odds: null, model: -1, due: -1 };
    if (!this.sides[I.bat].come || I.sup) return { odds: null, model: wait[0], due: wait[0] };
    const s = this.nextScores(I), p = shares(s.map((v) => (v === null ? -Infinity : v))), odds = [];
    for (let k = 0; k < s.length; k++) if (s[k] !== null) odds.push({ m: I.order[k], p: p[k] });
    return { odds, model: this.nextPick(I, s, wait.length > 1 ? this.rng.peek() : 0), due: wait[0] };
  }
  /** what the log says of a man sent in: the chance the model gave him, and who was due */
  nextNote(info, who) {
    if (!info || !info.odds) return null;
    const x = info.odds.find((q) => q.m === who);
    return { p: x ? x.p : 0, due: info.due, model: info.model };
  }
  /** the model sends the next man in */
  sendIn(I) {
    const info = this.log ? this.nextOdds(I) : null;       // looked at before the dice are used
    const who = this.autoNext(I);
    this.comeIn(I, who, false, this.nextNote(info, who));
  }
  /** the model sends the next man in (and draws what it needs to) */
  autoNext(I) {
    const wait = this.waiting(), draws = this.nextDraws(I);
    if (!this.sides[I.bat].come || I.sup) return wait[0];
    const s = this.nextScores(I);
    return this.nextPick(I, s, draws ? this.rng() : 0);
  }
  /** the new man takes his place: the batters may have crossed before the wicket fell, so who faces is drawn */
  comeIn(I, who, manual, note) {
    const P = this.P, q = I.pend;
    if (who == null || who < 0 || I.batted[who]) throw new Error('that man cannot come in');
    if (P.strike) { if (q.faces >= 1 || this.rng() < q.faces) { I.stk = who; I.nst = q.stay; } else { I.stk = q.stay; I.nst = who; } }
    else if (q.striker) I.stk = who; else I.nst = who;
    I.batted[who] = 1; I.came.push(who); I.pend = null; I.nxt++;
    if (I.sw) this.newMan(I, who, this.rng);
    if (this.log) this.events.push({ t: 'in', k: I.k, man: who, manual: !!manual, wk: I.wk, ...(note || {}) });
  }

  /** Move on through everything that needs no ball and no person: the next innings, the next man, the next bowler.
      Stops when a ball can be bowled, when someone has to decide (this.need), or when the match is over. */
  settle() {
    for (;;) {
      this.need = null;
      if (this.done) return;
      const I = this.cur;
      if (!I) { if (!this.startInnings()) return; continue; }
      if (I.pend) {                 // a wicket has fallen and a man is to come in
        if (this.ctl[I.bat].bat === 'manual' && !I.sup) { this.need = { what: 'batter', side: I.bat, options: this.waiting(), ...this.nextOdds(I) }; return; }
        this.sendIn(I);
        this.afterBall(I);
        continue;
      }
      if (I.declAsk) {              // the model's captain would declare here: the dice are about to say so
        if (this.ctl[I.bat].declare === 'manual') { this.need = { what: 'declare', side: I.bat, p: I.declAsk.p }; return; }
        const p = I.declAsk.p; I.declAsk = null;
        if (this.rng() < p) this.declared(I, p, false);
        continue;
      }
      if (I.end) { this.closeInnings(); continue; }
      if (I.bowler < 0 && this.P.isTest && this.balls >= this.avail * 6) { I.end = 'time'; continue; }
      if (I.bowler < 0) {
        I.ph = phaseOf(this.P, I.o, I.maxOvers);
        if (this.ctl[I.fld].bowl === 'manual' && I.fixed < 0) { this.need = { what: 'bowler', side: I.fld, model: this.modelBowler() }; return; }
        this.beginOver(this.autoBowler(I), false);
      }
      return;
    }
  }

  // -------------------------------------------------------------- decisions
  setControl(side, patch) { Object.assign(this.ctl[side], patch); if (this.started && !this.done) this.settle(); }
  chooseBowler(j) {
    const I = this.cur;
    if (!this.need || this.need.what !== 'bowler') throw new Error('no bowler is wanted now');
    const bar = this.bowlerBar(I, j);
    if (bar) throw new Error('he ' + bar);
    const F = this.sides[I.fld];
    this.picked = null;
    if (F.led) {
      const u = this.captainScores(I), model = this.captainPick(I, u, this.captainDraws(u) ? this.rng() : 0);    // the number the model's captain would have used
      if (this.log) { const k = F.plan.men.indexOf(j); this.picked = { p: k >= 0 ? shares(u)[k] : 0, model }; }
    }
    this.beginOver(j, true);
    this.settle();
  }
  chooseBatter(m) {
    const I = this.cur;
    if (!this.need || this.need.what !== 'batter') throw new Error('no batter is wanted now');
    if (this.need.options.indexOf(m) < 0) throw new Error('he is not waiting to bat');
    const note = this.log ? this.nextNote(this.nextOdds(I), m) : null;
    if (this.nextDraws(I)) this.rng();           // the number the model's choice would have used
    this.comeIn(I, m, true, note);
    this.afterBall(I);
    this.settle();
  }
  chooseFollowOn(enforce) {
    if (!this.need || this.need.what !== 'followon') throw new Error('no follow-on to decide');
    this.foChoice = !!enforce;
    this.settle();
  }
  /** may the batting side declare now? Tests, the first three innings, between balls */
  canDeclare() { const I = this.cur; return !!(I && !I.end && this.P.isTest && I.inn <= 3 && !this.done); }
  declare() {
    if (!this.canDeclare()) throw new Error('nothing to declare');
    const I = this.cur, agreed = !!I.declAsk, p = agreed ? I.declAsk.p : this.declareChance(I);
    if (I.declAsk) { this.rng(); I.declAsk = null; }       // the number that was about to say so
    if (I.lio > 0 || I.step > 0) this.endOver(I, true);
    I.pend = null;
    this.declared(I, p, true, agreed);
    this.settle();
  }
  /** the captain bats on although the model's would have declared */
  batOn() {
    const I = this.cur;
    if (!this.need || this.need.what !== 'declare') throw new Error('no declaration to turn down');
    this.rng(); I.declAsk = null; I.declAsked = true;
    this.settle();
  }
  /** p: the chance the model's captain declares here; agreed: he was about to (a captain's own declaration) */
  declared(I, p, manual, agreed) {
    I.end = 'declared';
    if (this.log) this.events.push({ t: 'declared', k: I.k, bat: I.bat, score: I.score, wk: I.wk, manual, p, agreed: !!agreed });
  }
  /** the chance the model's own captain declares at the end of this over (Tests) */
  declareChance(I = this.cur) {
    const P = this.P;
    if (!I || !P.isTest || I.inn > 3 || (I.inn === 3 && I.lead0 + I.score <= 0)) return 0;
    const done = I.lio === 0 && I.step === 0 ? I.o : I.o + 1, lead = I.lead0 + I.score, rem = this.avail - this.balls / 6;
    if (!P.declare) return logistic(P.flow.decl[I.inn], declFeatures(I.inn, I.score, lead, I.wk, done, rem));
    const r = (m) => (m >= 0 ? I.runs[m] : 0);
    return logistic(P.declare[I.inn], declFacts(I.inn, I.score, lead, I.wk, done, rem, r(I.stk), r(I.nst), I.wk > I.ovWk0));
  }
  /** what the model's captain goes by when he thinks of declaring now: [{name, x, w}] (Tests with the table) */
  declareFacts(I = this.cur) {
    const P = this.P;
    if (!I || !P.declare || I.inn > 3) return [];
    const done = I.lio === 0 && I.step === 0 ? I.o : I.o + 1, r = (m) => (m >= 0 ? I.runs[m] : 0);
    const x = declFacts(I.inn, I.score, I.lead0 + I.score, I.wk, done, this.avail - this.balls / 6, r(I.stk), r(I.nst), I.wk > I.ovWk0);
    return DECLARE[I.inn].map((name, i) => ({ name, x: x[i], w: P.declare[I.inn][i] }));
  }

  // -------------------------------------------------------------- one delivery
  ball() {
    if (this.done || this.need) return null;
    const P = this.P, I = this.cur, rng = this.rng, j = I.bowler;
    const day = this.log ? this.dayParts(I, I.stk, j).map((v) => Array.from(v)) : null;
    const lg = this.logits(I, I.stk, I.nst, j, I.ovAdd, LG), pr = PR;
    let mx = -1e9, tot = 0;
    for (let c = 0; c < NC; c++) if (lg[c] > mx) mx = lg[c];
    for (let c = 0; c < NC; c++) { pr[c] = Math.exp(lg[c] - mx); tot += pr[c]; }
    const u = rng() * tot;
    let cls = NC - 1, acc = 0;
    for (let c = 0; c < NC; c++) { acc += pr[c]; if (u < acc) { cls = c; break; } }
    let runs = 0, batr = BAT_RUNS[cls], ran = batr, conc = 0, gone = cls === WICKET ? 1 : (cls === RUNOUT ? 2 : 0);
    const isl = cls > NOBALL, wasFree = I.free;
    // a wicket off a wide (stumped, run out) or off a no-ball (run out); no stumping off a free hit
    if (P.lost && !isl) { const lq = rng(), lp = P.lost[cls]; gone = lq < lp[0] ? (wasFree && !P.isTest ? 0 : 1) : (lq < lp[0] + lp[1] ? 2 : 0); }
    const batScoring = cls >= R0 || cls === NOBALL || cls === RUNOUT;
    if (cls === WIDE) { let wr = draw(P.ex.wide_runs, rng()); if (gone === 1) wr = 1; runs = wr; conc = wr; ran = wr === 5 ? 0 : wr - 1; }
    else if (cls === NOBALL) { const nbr = draw(P.ex.nb_bat, rng()); batr = nbr; ran = (nbr === 4 || nbr === 6) ? 0 : nbr; runs = 1 + nbr; conc = 1 + nbr; }
    else if (cls === BYES) { const byr = draw(P.ex.bye_runs, rng()); runs = byr; ran = byr === 4 ? 0 : byr; }
    else if (cls === RUNOUT) { const ror = draw(P.ex.runout_runs, rng()); batr = ror; ran = ror; }
    if (batScoring && cls !== NOBALL) { runs = batr; conc = batr; }
    const stk0 = I.stk, nst0 = I.nst;
    if (batScoring) I.runs[stk0] += batr;
    if (cls !== WIDE) I.bf[stk0] += 1;
    if (batScoring && cls !== RUNOUT) {
      if (batr === 4) { I.f4[stk0]++; I.fours++; } else if (batr === 6) { I.s6[stk0]++; I.sixes++; }
    }
    if (isl) { I.bBalls[j]++; I.legal++; I.lio++; if (P.isTest) this.balls++; }
    I.bRuns[j] += conc; I.ovConc += conc; I.ovRuns += runs;
    if (gone === 1) { I.bWk[j]++; I.ovBW++; }
    if (cls === WIDE) { I.exW += runs; I.bWd[j] += runs; } else if (cls === NOBALL) { I.exNb += 1; I.bNb[j] += 1; } else if (cls === BYES) I.exB += runs;
    I.score += runs;
    I.free = cls === NOBALL ? true : (isl ? false : I.free);
    I.step++;
    if (I.since >= 0) I.since++;
    if (ran % 2 === 1) { const t0 = I.stk; I.stk = I.nst; I.nst = t0; }
    let victim = -1;
    if (gone) {
      victim = stk0;
      // T20: the draw is made for every wicket, as the published simulator makes it
      if (P.isT20) { const roStriker = rng() < P.qRo; if (gone === 2 && !roStriker) victim = I.stk === stk0 ? I.nst : I.stk; }
      else if (gone === 2 && rng() >= P.qRo) victim = I.stk === stk0 ? I.nst : I.stk;
      I.out[victim] = gone; I.outBy[victim] = gone === 1 ? j : -1;
      I.wk++; I.since = 0;
      I.fow.push([I.score, I.wk, I.legal, victim, isl ? 0 : 1, I.legal + I.exNb]);     // score, wickets, legal balls, the man out, off a ball that did not count, balls faced by the side
      if (I.nxt < I.nb) {
        const stay = I.stk === victim ? I.nst : I.stk;
        I.pend = { victim, stay, striker: I.stk === victim, faces: P.strike ? (gone === 1 ? P.strike.wicket : P.strike.runout[Math.min(ran, 2)][victim === stk0 ? 0 : 1]) : 1 };
        if (I.stk === victim) I.stk = -1; else I.nst = -1;
      } else I.nxt++;
      if (I.wk >= I.allOut) I.end = 'allout';
    }
    const won = I.target !== null && I.score >= I.target;
    let ev = null;
    if (this.log) {
      ev = { t: 'ball', k: I.k, o: I.o, n: I.lio, cls, runs, batr, stk: stk0, nst: nst0, bowler: j, gone, victim, score: I.score, wk: I.wk, legal: isl, free: wasFree,
        p: Array.from(pr, (x) => x / tot), u: u / tot, day };
      I.ovBalls.push(symbol(cls, runs, batr, gone));
      this.events.push(ev);
    }
    if (I.pend) {
      // a man the captain has to choose is asked for only if he will bat: not when the innings is over with this ball
      const over = won || (!P.isTest && I.legal >= I.maxOvers * 6);
      if (over || this.ctl[I.bat].bat !== 'manual' || I.sup || this.waiting().length < 2) this.sendIn(I);
    }
    if (won) I.end = 'target';
    if (!I.pend) this.afterBall(I);
    this.settle();
    return ev;
  }
  afterBall(I) { if (I.lio >= 6 || I.end) this.endOver(I, false); }

  endOver(I, early) {
    const P = this.P, j = I.bowler, full = I.lio >= 6;
    if (full && I.ovConc === 0) I.bMaid[j]++;
    if (this.log) I.overs.push({ o: I.o, b: j, r: I.ovRuns, w: I.wk - I.ovWk0, s: I.score, k: I.wk, x: I.ovBalls.join(' '), part: !full });
    I.prev = j; I.bLw[j] = I.ovBW; I.bLc[j] = I.ovConc; I.fell = I.wk - I.ovWk0;
    if (early || !full) return;                 // the innings ended inside the over
    I.bowler = -1; I.o++; I.lio = 0; I.step = 0;
    if (I.end) return;
    const t = I.stk; I.stk = I.nst; I.nst = t;
    if (P.isTest) {
      // the model's captain thinks about declaring at the end of every over of the first three innings
      if (I.inn <= 3 && !(I.inn === 3 && I.lead0 + I.score <= 0)) {
        const pd = this.declareChance(I);
        if (this.ctl[I.bat].declare !== 'manual') { if (this.rng() < pd) this.declared(I, pd, false); }
        else if (!I.declAsked && this.rng.peek() < pd) I.declAsk = { p: pd };        // ask, with the number still unused
        else if (this.rng() < pd && this.log) this.events.push({ t: 'hint', what: 'declare', k: I.k, bat: I.bat, p: pd, score: I.score, wk: I.wk });
      }
    } else if (I.legal >= I.maxOvers * 6) I.end = 'overs';
  }

  // -------------------------------------------------------------- copies and saved matches
  /** a copy that can be played on without touching this one: both sides on the model's captaincy, no log */
  fork(seed) {
    const m = Object.create(Match.prototype);
    Object.assign(m, this);
    m.ctl = { A: { ...AUTO }, B: { ...AUTO } };
    m.rng = makeRng(seed);
    m.agg = { ...this.agg }; m.digs = { ...this.digs };
    m.innings = this.innings.slice(); m.log = false; m.events = []; m.need = null; m.picked = null;
    m.sh = this.P.isT20 ? { ...this.sh, i: this.sh.i.slice() } : { ...this.sh };
    if (this.cur) { m.cur = copyInnings(this.cur); m.innings[m.innings.length - 1] = m.cur; }
    return m;
  }

  /** For a forecast that does not know the day: draw every hidden term again from where it came from. The match's
      swing and each side's, what is not known of each man, the innings' own swing, the passage of play, the day of
      the men at the crease and of the bowler, and in a Test the overs the weather leaves. Bowlers who are not on get
      theirs afresh when they next bowl. Meant for a fork. */
  reshock(rng) {
    const P = this.P, I = this.cur, W = P.sw, live = I && !I.end;
    if (P.isT20) {
      const m = P.shockSd > 0 ? gauss(rng) * P.shockSd : 0, sh = { ...this.sh, m, i: [m, m] };
      if (P.shockInnSd > 0) { sh.i[0] = m + gauss(rng) * P.shockInnSd; sh.i[1] = m + gauss(rng) * P.shockInnSd; }
      this.sh = sh;
      if (I) I.zs = I.sup ? m : sh.i[I.inn - 1];
      if (W) {
        const sw = { match: zeros(NC), side: { A: zeros(NC), B: zeros(NC) } };
        swing(rng, W.match, sw.match, 0); swing(rng, W.side, sw.side.A, 0); swing(rng, W.side, sw.side.B, 0);
        this.sw = sw;
        if (live) swing(rng, W.inn, I.sw.inn, 0);
      }
    } else {
      const g1 = gauss(rng), g2 = gauss(rng), sh = { zr: P.Lm[0][0] * g1, zw: P.Lm[1][0] * g1 + P.Lm[1][1] * g2, zs: null };
      if (P.Ls) {
        const t1 = gauss(rng), t2 = gauss(rng), t3 = gauss(rng), t4 = gauss(rng), L = P.Ls;
        sh.zs = { A: [L[0][0] * t1, L[1][0] * t1 + L[1][1] * t2], B: [L[0][0] * t3, L[1][0] * t3 + L[1][1] * t4] };
      }
      this.sh = sh;
      if (W) { this.sw = this.drawMatchSwings(rng); this.doubt = this.drawDoubts(rng); }
      if (P.isTest && this.setup.overs == null) {            // the weather: any of the usual values the match has not already outlasted
        const q = this.C.availQ.filter((a) => a * 6 > this.balls);
        if (q.length) this.avail = q[Math.min(q.length - 1, Math.floor(rng() * q.length))];
      }
      if (live) {
        const g3 = gauss(rng), g4 = gauss(rng);
        I.er = sh.zr + P.Li[0][0] * g3 + (sh.zs ? sh.zs[I.bat][0] : 0);
        I.ew = sh.zw + P.Li[1][0] * g3 + P.Li[1][1] * g4 + (sh.zs ? sh.zs[I.bat][1] : 0);
        this.innShock(I, rng);
        if (W && this.doubt) { I.sw.bat = this.doubt[I.bat].bat.slice(); I.sw.bowl = this.doubt[I.bat].bowl.slice(); }
      }
    }
    if (live && W) {
      const D = I.sw, j = I.bowler, stage = this.stageSwing(I);
      for (const m of [I.stk, I.nst]) if (m >= 0) this.newMan(I, m, rng);
      D.on.fill(0); D.at.fill(-99);
      if (stage) swing(rng, stage, D.stage, 0);
      if (W.short) swing(rng, W.short, D.short, 0);
      if (j >= 0) {
        D.on[j] = 1;
        if (P.isT20) { swing(rng, W.bowl, D.bowl, j * NC); if (W.bowl_doubt) swing(rng, W.bowl_doubt, D.bowl, j * NC, true); }
        else swing(rng, W.bowl, D.bowl, j * NC, !!this.doubt);
        if (W.spell) { swing(rng, W.spell, D.spell, j * NC); D.at[j] = I.o; }
      }
    }
    if (live && I.bowler >= 0) I.ovAdd = this.overAdd(I, I.bowler, I.ovClock, I.ovBB, new Float64Array(NC));
    return this;
  }

  /** the state a forecast needs and no more (no logs), as a deep copy that can be handed to a worker */
  snapshot() {
    const j = this.toJSON();
    j.innings = j.innings.map((x) => ({ ...x, overs: [], ovBalls: [], fow: [] }));
    return JSON.parse(JSON.stringify(j));
  }

  toJSON() {
    const I = this.cur;
    return {
      v: SAVE_V, fmt: this.P.fmt, setup: this.setup, ctl: this.ctl, rng: this.rng.save(), sh: this.sh, sw: this.sw, doubt: this.doubt, chose: this.chose, started: this.started,
      balls: this.balls, avail: this.avail, agg: this.agg, digs: this.digs, k: this.k, fo: this.fo, foChoice: this.foChoice, foAsk: this.foAsk,
      so1: this.so1 == null ? null : this.so1, result: this.result, done: this.done,
      innings: this.innings.map((x) => packInnings(x)), live: I ? this.innings.indexOf(I) : -1,
    };
  }
  static fromJSON(P, j) {
    if (!j || j.v !== SAVE_V || j.fmt !== P.fmt) throw new Error('not a saved match of this kind');
    const m = new Match(P, j.setup);
    m.ctl = j.ctl; m.rng.load(j.rng); m.sh = j.sh; m.sw = j.sw || null; m.doubt = j.doubt || null; m.chose = j.chose == null ? -1 : j.chose; m.started = j.started;
    m.balls = j.balls; m.avail = j.avail; m.agg = j.agg; m.digs = j.digs; m.k = j.k; m.fo = j.fo; m.foChoice = j.foChoice; m.foAsk = j.foAsk || null;
    if (j.so1 != null) m.so1 = j.so1;
    m.result = j.result; m.done = j.done;
    m.innings = j.innings.map((x) => {
      const I = { ...x, ovAdd: null, innAdd: null };
      if (!P.isT20) m.innVectors(I);
      return I;
    });
    m.cur = j.live >= 0 ? m.innings[j.live] : null;
    const I = m.cur;
    if (I && I.bowler >= 0) I.ovAdd = m.overAdd(I, I.bowler, I.ovClock, I.ovBB, new Float64Array(NC));
    if (m.started && !m.done) m.settle();
    return m;
  }
}

/** the version of a saved match; a save of another version is not read */
export const SAVE_V = 3;

const ARRS = ['runs', 'bf', 'f4', 's6', 'out', 'outBy', 'batted', 'bBalls', 'bRuns', 'bWk', 'bMaid', 'bOvers', 'bPh', 'bWd', 'bNb', 'order', 'endB', 'endL', 'bSeen', 'bL', 'bLw', 'bLc', 'came'];
const SWARRS = ['inn', 'bat', 'bowl', 'on', 'stage', 'short', 'spell', 'at'];
function copyInnings(I) {
  const o = { ...I };
  for (const k of ARRS) o[k] = I[k].slice();
  o.fow = I.fow.slice(); o.overs = []; o.ovBalls = [];
  o.ovAdd = I.ovAdd ? Float64Array.from(I.ovAdd) : null;
  if (I.shock) o.shock = I.shock.slice();
  if (I.sw) { o.sw = {}; for (const k of SWARRS) o.sw[k] = I.sw[k].slice(); }
  if (I.pend) o.pend = { ...I.pend };
  if (I.declAsk) o.declAsk = { ...I.declAsk };
  return o;
}
function packInnings(I) {
  const o = { ...I };
  delete o.ovAdd; delete o.innAdd;
  if (o.maxOvers > 1e6) o.maxOvers = 1e9;
  return o;
}

/** the main death bowler of a side: with a captain, the man with the largest share of the last overs; with a fixed
    plan, who bowls most of the last five */
function deathBowler(F) {
  if (F.led) { const s = F.att.share[2]; return F.plan.men[s.indexOf(Math.max(...s))]; }
  const last5 = F.sched.slice(15);
  let best = last5[0], bc = 0;
  for (const b of last5) { const c = last5.filter((x) => x === b).length; if (c > bc) { bc = c; best = b; } }
  return best;
}

/** Tests: which row of the day's-end table applies with `balls` of the match gone. A day is ninety overs. 0: the last
    over, 1: the last five, 2: the last fifteen, 3: the first five of a day after the first, -1: none. */
export function stumpsRow(P, balls) {
  const left = 540 - balls % 540;
  return left <= 6 ? 0 : (left <= 30 ? 1 : (left <= 90 ? 2 : (left > 510 && balls >= 540 && P.stumps.length > 3 * NC ? 3 : -1)));
}

export function declFeatures(inn, score, lead, wk, ov, rem) {
  if (inn === 1) return [1, score / 100, Math.max(score - 400, 0) / 100, wk, ov / 50, rem / 90];
  if (inn === 2) return [1, lead / 100, Math.max(lead, 0) / 100, wk, ov / 50, rem / 90];
  return [1, lead / 100, Math.max(lead - 200, 0) / 100, wk, rem / 90, Math.min(lead / Math.max(rem, 1), 12)];
}
const nearHundred = (r) => r > 80 && r % 100 >= 85, pastHundred = (r) => r >= 100 && r % 100 < 6;
/** what a declaration goes by. wk: wickets down; ov: overs of the innings; rem: overs left in the match; r1, r2: runs
    of the two men in; fell: a wicket in the over just bowled */
export function declFacts(inn, score, lead, wk, ov, rem, r1, r2, fell) {
  const men = [nearHundred(r1) || nearHundred(r2) ? 1 : 0, pastHundred(r1) || pastHundred(r2) ? 1 : 0, fell ? 1 : 0];
  if (inn === 1) return [1, score / 100, Math.max(score - 400, 0) / 100, Math.max(score - 550, 0) / 100, wk, ov / 50, rem / 90].concat(men);
  if (inn === 2) return [1, lead / 100, Math.max(lead, 0) / 100, wk, ov / 50, rem / 90].concat(men);
  const rate = Math.min(Math.max(lead / Math.max(rem - 2, 1), 0), 12);      // what the other side would need an over; two overs go on the change
  return [1, lead / 100, Math.max(lead - 200, 0) / 100, wk, rem / 90, Math.min(Math.max(rate - 3, 0), 4), Math.max(3 - rate, 0)].concat(men);
}
export function logistic(coef, x) { let s = 0; for (let i = 0; i < coef.length; i++) s += coef[i] * x[i]; return 1 / (1 + Math.exp(-s)); }

/** how a delivery is written in an over: 1 4 W . wd 2wd nb 5nb 1b. A figure before wd or nb is every run off that
    ball, as scorers write it: four off a no-ball is 5nb. */
export function symbol(cls, runs, batr, gone) {
  if (cls === WIDE) return (runs > 1 ? runs : '') + 'wd' + (gone ? 'W' : '');
  if (cls === NOBALL) return (runs > 1 ? runs : '') + 'nb' + (gone ? 'W' : '');
  if (cls === BYES) return runs + 'b';
  if (cls === WICKET) return 'W';
  if (cls === RUNOUT) return (batr || '') + 'W';
  return batr ? String(batr) : '.';
}

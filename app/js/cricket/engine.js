// The cricket game's match engine: the BeatingAnything ball-by-ball models, one delivery at a time.
//
// BeatingAnything publishes two Monte Carlo simulators (docs/models/ipl/sim.js for T20, docs/models/cricket/sim.js
// for ODIs and Tests). They play whole matches in bulk and cannot be stopped mid-innings, so this file plays the same
// models as a state machine that a person can captain: it stops for a decision, takes one, and bowls the next ball.
//
// The arithmetic is theirs, not ours. A delivery has eleven outcomes; each gets a log-odds that is the sum of the
// published tables that apply (the state of the match, the batter, the bowler, the ground, the season, the pitch on
// the day); the softmax of those is the chance of each outcome. With both sides left to the model's own captaincy and
// the same seed, a match here is the same match, ball for ball, as the published simulator plays
// (tests/unit/cricket-engine.test.mjs holds that check).
//
// No DOM here: the file runs in the page, in a worker and under node.

export const NC = 11;
export const CLASSES = ['wide', 'noball', 'byes', 'wicket', 'runout', 'r0', 'r1', 'r2', 'r3', 'r4', 'r6'];
export const WIDE = 0, NOBALL = 1, BYES = 2, WICKET = 3, RUNOUT = 4, R0 = 5;
export const BAT_RUNS = [0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 6];
const PHASE_T20 = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2];
const MAX_SPELL = 25;
const ZERO = new Array(NC).fill(0);
export const PLAN_KEYS = { t20: ['pp', 'mid', 'death'], odi: ['pp', 'mid', 'death'], test: ['nb', 'mid', 'old'] };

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
  return next;
}
export function gauss(rng) {
  let u = 0;
  while (u === 0) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

// ---------------------------------------------------------------- parameters
/** bucket of x in a list of interior edges: 0 .. edges.length */
export function bk(edges, x) { let k = 0; for (let i = 0; i < edges.length; i++) if (x >= edges[i]) k = i + 1; return k; }
/** bucket of x in a list of lower edges that starts at the lowest value */
export function bl(edges, x) { let k = 0; for (let i = 1; i < edges.length; i++) if (x >= edges[i]) k = i; return k; }

// Terms the published simulators know how to read but that no published parameter file carries yet. The game does not
// implement them, so it refuses a file that has one rather than play a different model from the one it names.
function unsupported(raw, fmt) {
  const has = (v) => v != null && !(Array.isArray(v) && !v.length) && !(typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);
  const bad = ['since', 'pair', 'farm', 'had', 'mark', 'fresh', 'spin_ov', 'free_hit', 'last_ball', 'swings', 'captain', 'next', 'chase_w'].filter((k) => has(raw[k]));
  if (raw.extras && has(raw.extras.lost)) bad.push('extras.lost');
  if (raw.extras && has(raw.extras.strike)) bad.push('extras.strike');
  if (fmt === 't20') bad.push(...['ha', 'env_spin'].filter((k) => has(raw[k])));
  else {
    bad.push(...['stumps', 'setup', 'toss', 'toss2', 'night', 'own'].filter((k) => has(raw[k])));
    if (raw.flow && has(raw.flow.declare)) bad.push('flow.declare');
  }
  if (bad.length) throw new Error('These model parameters use terms the game engine does not implement: ' + bad.join(', '));
}

export function prepare(raw) {
  const fmt = raw.fmt === 'odi' || raw.fmt === 'test' ? raw.fmt : 't20';
  unsupported(raw, fmt);
  const P = { raw, fmt, isT20: fmt === 't20', isODI: fmt === 'odi', isTest: fmt === 'test' };
  const f64 = (a) => Float64Array.from(a);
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
  if (P.isT20) {
    P.nWk = raw.base_shape ? raw.base_shape[2] : 8;
    P.chase = f64(raw.chase); P.chaseHi = raw.chase_hi ? f64(raw.chase_hi) : null; P.rrrEdges = raw.rrr_edges;
    const ms = raw.match_shock || { sd: 0, dir: ZERO };
    P.shockSd = ms.sd; P.shockDir = ms.dir; P.shockInnSd = ms.innings_sd || 0;
    P.maxOvers = 20; P.cap = 4; P.nInn = 2; P.bounds = [6, 15];
  } else {
    P.nInn = raw.n_inn; P.nOvb = raw.n_ovb; P.maxOvers = raw.max_overs; P.cap = raw.max_bowler_overs;
    P.ipw = f64(raw.ipw); P.nBf = raw.bf_edges.length; P.overEdges = raw.over_edges; P.bounds = [10, 40];
    const sh = raw.shock || {};
    P.dirR = sh.dir_r || ZERO; P.dirW = sh.dir_w || ZERO;
    P.Lm = sh.L_match || [[0, 0], [0, 0]]; P.Li = sh.L_inn || [[0, 0], [0, 0]];
    const Ls = sh.L_side;
    P.Ls = Ls && (Ls[0][0] || Ls[1][0] || Ls[1][1]) ? Ls : null;
    if (P.isTest) {
      for (const k of ['mo', 'mo_spin', 'pos12', 'lead3', 'need4', 'rr4', 'spell', 'tail']) P[k] = f64(raw[k]);
      P.flow = raw.flow;
      P.haz = { pace: raw.flow.spell_hazard.pace, spin: raw.flow.spell_hazard.spin };
      P.meanSpell = {};
      for (const t of ['pace', 'spin']) {       // expected spell length under the hazard curve
        let s = 0, surv = 1; const h = P.haz[t];
        for (let k = 0; k < 60; k++) { s += surv; surv *= 1 - h[Math.min(k, h.length - 1)]; }
        P.meanSpell[t] = s;
      }
    } else {
      P.chase = f64(raw.chase); P.nRrr = raw.n_rrr; P.rrrEdges = raw.rrr_edges;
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
/** a man's batting terms; `rated` is false when the model has no rating for him and a prior stands in */
export function batterOf(P, id, team) {
  const b = P.raw.batters[id];
  if (b) return b;
  if (P.isT20) return P.raw.batter_priors.middle;
  const role = (team.roles && team.roles[id] && team.roles[id].bat) || 'middle';
  const pri = P.raw.batter_priors, v = (pri[role] || pri[OLDER[role]] || pri.middle).slice();
  add(v, (P.raw.team_prior[team.name] || P.raw.team_prior.other || {}).bat);
  return { b: v, pp: ZERO, de: ZERO, sp: ZERO, ea: ZERO, aw: ZERO, hand: (team.roles && team.roles[id] && team.roles[id].hand) || 'R', tl: ROLE_ROW[role] >= 3 ? 1 : 0, ro: ROLE_ROW[role] || 0 };
}
export function bowlerOf(P, id, team) {
  const w = P.raw.bowlers[id];
  if (w) return w;
  if (P.isT20) return P.raw.bowler_priors.pace_reg;
  const role = (team.roles && team.roles[id] && team.roles[id].bowl) || 'pace_part';
  const v = (P.raw.bowler_priors[role] || P.raw.bowler_priors.pace_part).slice();
  add(v, (P.raw.team_prior[team.name] || P.raw.team_prior.other || {}).bowl);
  const spin = role.indexOf('spin') === 0 ? 1 : 0;
  let sub = spin ? 'spin_U' : 'pace_U';
  const su = P.raw.sub_unrated, rs = team.roles && team.roles[id] && team.roles[id].sub;
  if (rs && P.raw.sub[rs]) sub = rs;
  else if (su && su[spin ? 'spin' : 'pace'] && P.raw.sub[su[spin ? 'spin' : 'pace']]) sub = su[spin ? 'spin' : 'pace'];
  return { b: v, pp: ZERO, de: ZERO, lh: ZERO, aw: ZERO, sub, spin };
}

// ---------------------------------------------------------------- bowling plans
/** The limited-overs captain of the published simulators: whole overs per phase, handed out one over at a time. Each
    over goes to the man with the most planned overs left in that phase who did not bowl the last one, is under his
    quota, and whose choice leaves the rest bowlable. `used`, `phUsed` and `last` are the innings so far, so the same
    rule carries on from any point. Returns an index into the plan. */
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

/** One side as the engine sees it. Its men are numbered: the batting order first, then anyone who only bowls. */
function buildSide(P, key, team) {
  const order = team.order.slice(0, 11), ids = order.slice(), keys = PLAN_KEYS[P.fmt];
  const planIds = [], q = [];
  for (const x of team.plan || []) {
    let k = planIds.indexOf(x.id);
    if (k < 0) { planIds.push(x.id); q.push([0, 0, 0]); k = q.length - 1; }
    for (let p = 0; p < 3; p++) q[k][p] += Math.max(0, +x[keys[p]] || 0);
    if (ids.indexOf(x.id) < 0) ids.push(x.id);
  }
  if (P.isT20) for (const id of team.schedule || []) if (ids.indexOf(id) < 0) ids.push(id);
  for (const id of team.extra || []) if (ids.indexOf(id) < 0) ids.push(id);
  const bat = ids.map((id) => batterOf(P, id, team)), bowl = ids.map((id) => bowlerOf(P, id, team));
  const S = {
    key, name: team.name, ids, n: ids.length, nb: order.length, bat, bowl,
    left: bat.map((b) => (b.hand === 'L' ? 1 : 0)), spin: bowl.map((w) => (w.spin ? 1 : 0)), tl: bat.map((b) => (b.tl ? 1 : 0)),
    order0: order.map((id) => ids.indexOf(id)),
    plan: { men: planIds.map((id) => ids.indexOf(id)), q },
    sched: null, quota: null, w: null,
  };
  const nw = planIds.length;
  if (P.isTest) {
    // spell model: the chance of being handed the ball is the share of the phase's overs over the usual length of a spell
    S.w = [0, 1, 2].map((ph) => q.map((x, k) => x[ph] / P.meanSpell[S.spin[S.plan.men[k]] ? 'spin' : 'pace']));
  } else if (nw) {
    const n = P.maxOvers, tries = P.isT20 ? 200 : 2000;
    S.quota = planQuota(q, n, P.cap, tries);
    if (team.schedule && team.schedule.length === n) S.sched = team.schedule.map((id) => (ids.indexOf(id) < 0 ? S.plan.men[0] : ids.indexOf(id)));
    else S.sched = planSchedule(q, n, P.cap, P.bounds, tries).map((j) => S.plan.men[j]);
  }
  return S;
}

const AUTO = { bowl: 'auto', bat: 'auto', declare: 'auto', followOn: 'auto' };
const other = (k) => (k === 'A' ? 'B' : 'A');
const zeros = (n) => new Array(n).fill(0);

// scratch buffers: one delivery at a time, nothing kept between calls
const LG = new Float64Array(NC), PR = new Float64Array(NC), WGT = new Float64Array(32);

// ---------------------------------------------------------------- the match
export class Match {
  /**
   * setup = { A, B: {name, order: [11 ids], plan: [{id, pp, mid, death} | {id, nb, mid, old}], schedule?, roles?, extra?},
   *           first: 'A' | 'B', seed, venue, home: 'A' | 'B' | null, conditions: {pitch, dew} | null,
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
    this.sh = null;
  }

  context() {
    const P = this.P, raw = P.raw, s = this.setup;
    const V = (s.venue && raw.venues[s.venue]) || raw.venue_neutral;
    if (P.isT20) {
      const ek = s.env || raw.default_env;
      if (!raw.env[ek]) throw new Error('no environment for ' + ek);
      return { V, envKey: ek, env: raw.env[ek], envPh: (raw.env_phase_inn || {})[ek] || (raw.env_phase || {})[ek] || null, cond: conditionsT20(P, s.conditions) };
    }
    const country = s.country || V.country || null;
    const C = { V, country, env: raw.env[country] || raw.env._default, cond: conditionsIntl(P, s.conditions), home: s.home || null };
    if (P.isTest) {
      C.availQ = s.availQ && s.availQ.length ? s.availQ.map(Number) : (raw.avail_q ? (raw.avail_q[country] || raw.avail_q._pooled) : null);
    }
    return C;
  }

  /** the draws a match begins with, in the order the published simulators make them */
  start() {
    const P = this.P, rng = this.rng;
    if (this.started) return this;
    this.started = true;
    if (P.isT20) {
      const m = P.shockSd > 0 ? gauss(rng) * P.shockSd : 0;
      const sh = { m, i: [m, m], on: P.shockSd > 0 || P.shockInnSd > 0, onM: P.shockSd > 0 };
      if (P.shockInnSd > 0) { sh.i[0] = m + gauss(rng) * P.shockInnSd; sh.i[1] = m + gauss(rng) * P.shockInnSd; }
      this.sh = sh;
    } else {
      const g1 = gauss(rng), g2 = gauss(rng);
      const sh = { zr: P.Lm[0][0] * g1, zw: P.Lm[1][0] * g1 + P.Lm[1][1] * g2, zs: null };
      if (P.Ls) {
        const t1 = gauss(rng), t2 = gauss(rng), t3 = gauss(rng), t4 = gauss(rng), L = P.Ls;
        sh.zs = { A: [L[0][0] * t1, L[1][0] * t1 + L[1][1] * t2], B: [L[0][0] * t3, L[1][0] * t3 + L[1][1] * t4] };
      }
      this.sh = sh;
      if (P.isTest) {
        const q = this.C.availQ;
        this.avail = this.setup.overs != null ? +this.setup.overs : q[Math.min(q.length - 1, Math.floor(rng() * q.length))];
        if (this.avail < 1) this.avail = 1;
      }
    }
    this.settle();
    return this;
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
    for (let c = 0; c < NC; c++) {
      v[c] = env[c] + (envPh ? (envPh.length === 2 ? envPh[inn - 1][ph][c] : envPh[ph][c]) : 0) +
        (cond ? cond.all[c] + (spin ? cond.spin[c] : cond.pace[c]) + (inn === 2 ? cond.i2[c] : cond.i1[c]) : 0) +
        (b.ty && b.ty[bw.sub] ? b.ty[bw.sub][c] : 0) + (h2h ? h2h[c] : 0) + V.base[c] + (inn === 2 ? V.i2[c] : 0) + spin * V.spin[c] + sub[c] + subph[c] + bw.b[c] +
        (ph === 0 ? bw.pp[c] : 0) + (ph === 2 ? bw.de[c] : 0) +
        b.b[c] + (ph === 0 ? b.pp[c] : 0) + (ph === 2 ? b.de[c] : 0) + spin * b.sp[c] +
        lh * (subl[c] + bw.lh[c]);
    }
    return v;
  }
  statIntl(S, F, bi, wi, p) {
    const raw = this.P.raw, C = this.C, ha = raw.ha, b = S.bat[bi], w = F.bowl[wi], out = new Float64Array(NC);
    const batHome = C.home === S.key, bowlHome = C.home === F.key, edge = batHome ? 1 : (bowlHome ? -1 : 0);
    const spin = w.spin ? 1 : 0, lh = b.hand === 'L' ? 1 : 0;
    const sub = raw.sub[w.sub], subl = raw.sub_lhb[w.sub], ty = b.ty && b.ty[w.sub], subph = raw.sub_phase[w.sub][p], eph = C.env.ph[p];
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
      out[c] = v;
    }
    return out;
  }

  /** what every ball of an over has in common beyond the static terms (ODIs and Tests): the day's shock, the innings,
      and in a Test the age of the pitch and the bowler's work so far. clock and bb are the match's legal balls and the
      bowler's own at the start of the over. */
  overAdd(I, j, clock, bb, out) {
    const P = this.P;
    for (let c = 0; c < NC; c++) out[c] = I.shock[c] + I.innAdd[c];
    if (P.isTest) {
      const spin = this.sides[I.fld].spin[j];
      const mob = bl(P.raw.mo_edges, clock / 6) * NC, spb = (spin * P.raw.spell_edges.length + bl(P.raw.spell_edges, Math.floor(bb / 6))) * NC;
      for (let c = 0; c < NC; c++) out[c] += P.mo[mob + c] + (spin ? P.mo_spin[mob + c] : 0) + P.spell[spb + c];
    }
    return out;
  }

  /** log-odds of the next delivery with man `stk` on strike to bowler `j`; ovAdd as overAdd gives it (unused in T20) */
  logits(I, stk, j, ovAdd, lg) {
    const P = this.P, S = this.sides[I.bat], st = this.statFor(I.bat, I.inn, stk, j, I.ph), sbf = I.bf[stk];
    if (P.isT20) {
      const oo = I.maxOvers === 20 ? I.o : 19;
      const baseOff = (((I.inn - 1) * 20 + oo) * P.nWk + Math.min(I.wk, P.nWk - 1)) * NC;
      const bfOff = (I.ph * 9 + bl(P.bfEdges, sbf)) * NC;
      let chOff = -1, chHiOff = -1;
      if (I.target !== null) {
        const rrr = (I.target - I.score) * 6.0 / Math.max(I.maxOvers * 6 - I.legal, 1);
        chOff = (I.ph * 8 + Math.min(Math.max(bk(P.rrrEdges, rrr), 0), 7)) * NC;
        if (P.chaseHi && rrr >= 20) chHiOff = (I.ph * 2 + (rrr >= 24 ? 1 : 0)) * NC;
      }
      const early = sbf < P.earlyBf ? 1 : 0, ea = S.bat[stk].ea;
      for (let c = 0; c < NC; c++) {
        let x = P.base[baseOff + c] + st[c] + P.bf[bfOff + c] + early * ea[c];
        if (chOff >= 0) x += P.chase[chOff + c];
        if (chHiOff >= 0) x += P.chaseHi[chHiOff + c];
        lg[c] = x;
      }
      if (I.shockOn) for (let c = 0; c < NC; c++) lg[c] += I.zs * P.shockDir[c];
      if (I.free) lg[WICKET] = -50;
    } else {
      const wk = I.wk, wkc = wk < 9 ? wk : 9, inn0 = I.inn - 1, ph = I.ph, score = I.score;
      const baseOff = ((inn0 * P.nOvb + bl(P.overEdges, I.o)) * 10 + wkc) * NC, ipwOff = ((inn0 * 3 + ph) * 10 + wkc) * NC;
      const bfOff = (ph * P.nBf + bl(P.bfEdges, sbf)) * NC;
      for (let c = 0; c < NC; c++) lg[c] = P.base[baseOff + c] + P.ipw[ipwOff + c] + P.bf[bfOff + c] + st[c] + ovAdd[c];
      if (sbf < P.earlyBf) { const ea = S.bat[stk].ea; for (let c = 0; c < NC; c++) lg[c] += ea[c]; }
      if (!P.isTest) {
        if (I.target !== null) {
          const rrr = (I.target - score) * 6.0 / Math.max(I.maxOvers * 6 - I.legal, 1), chOff = (ph * P.nRrr + bk(P.rrrEdges, rrr)) * NC;
          for (let c = 0; c < NC; c++) lg[c] += P.chase[chOff + c];
        }
        if (I.free) lg[WICKET] = -50;
      } else {
        const R = P.raw, wkg = wk <= 3 ? 0 : (wk <= 6 ? 1 : 2);
        let tbl, dOff;
        if (I.inn === 1) { tbl = P.pos12; dOff = (bk(R.score1_edges, score) * 3 + wkg) * NC; }
        else if (I.inn === 2) { tbl = P.pos12; dOff = ((5 + bk(R.lead2_edges, I.lead0 + score)) * 3 + wkg) * NC; }
        else if (I.inn === 3) { tbl = P.lead3; dOff = (bk(R.lead3_edges, I.lead0 + score) * 3 + wkg) * NC; }
        else {
          tbl = P.need4;
          const need = I.target - score, remO = Math.max(this.avail - this.balls / 6, 1);
          dOff = (bk(R.need4_edges, need) * 3 + wkg) * NC;
          const rOff = (bk(R.rr4_edges, need / remO) * 4 + bk(R.rem4_edges, remO)) * NC;
          for (let c = 0; c < NC; c++) lg[c] += P.rr4[rOff + c];
        }
        for (let c = 0; c < NC; c++) lg[c] += tbl[dOff + c];
        if (wk >= 7 && !S.tl[stk]) { const tOff = (wk - 7 > 2 ? 2 : wk - 7) * NC; for (let c = 0; c < NC; c++) lg[c] += P.tail[tOff + c]; }
      }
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
    const ov = this.P.isT20 ? null : (same ? I.ovAdd : this.overAdd(I, j, I.lio || I.step ? I.ovClock : this.balls, j === I.bowler ? I.ovBB : I.bBalls[j], new Float64Array(NC)));
    const lg = this.logits(I, stk, j, ov, LG);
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
      o: 0, lio: 0, step: 0, free: false, ph: 0,
      stk: order[0], nst: order.length > 1 ? order[1] : -1, nxt: 2,
      runs: zeros(S.n), bf: zeros(S.n), f4: zeros(S.n), s6: zeros(S.n), out: zeros(S.n), outBy: new Array(S.n).fill(-1), batted: zeros(S.n),
      bBalls: zeros(F.n), bRuns: zeros(F.n), bWk: zeros(F.n), bMaid: zeros(F.n), bOvers: zeros(F.n), bPh: zeros(F.n * 3),
      bowler: -1, prev: -1, fixed: o.fixed == null ? -1 : o.fixed, ovRuns: 0, ovConc: 0, ovWk0: 0, ovClock: 0, ovBB: 0, ovAdd: null,
      endB: [-1, -1], endL: [0, 0], onSched: true,
      zs: o.zs || 0, shockOn: !!o.shockOn, er: o.er || 0, ew: o.ew || 0, shock: null, innAdd: null,
      fow: [], overs: [], ovBalls: [], b0: this.balls,
    };
    I.batted[order[0]] = 1; if (order.length > 1) I.batted[order[1]] = 1;
    if (!P.isT20) this.innVectors(I);
    return I;
  }
  /** the 11-vectors an ODI or Test innings carries: the day's shock, and what the innings number adds */
  innVectors(I) {
    const P = this.P, C = this.C, late0 = P.isTest ? 2 : 1;
    I.shock = new Float64Array(NC); I.innAdd = new Float64Array(NC);
    for (let c = 0; c < NC; c++) I.shock[c] = I.er * P.dirR[c] + I.ew * P.dirW[c];
    const late = I.inn > late0 ? C.V.late : null, ci = C.cond.inn[I.inn - 1];
    for (let c = 0; c < NC; c++) I.innAdd[c] = (late ? late[c] : 0) + ci[c];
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
            if (this.foChoice == null) { this.need = { what: 'followon', side: first, lead, p: pf }; return false; }
            enforce = !!this.foChoice;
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
    }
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
  /** the model's captain picks the bowler of over I.o (and draws what he needs to) */
  autoBowler(I) {
    const P = this.P, F = this.sides[I.fld];
    if (I.fixed >= 0) return I.fixed;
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
  /** Tests: two ends, each with its bowler and the length of his spell. A spell ends by a hazard that rises with its
      length; the next man is drawn by his share of the phase's overs. The new ball is given afresh at both ends. */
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
  /** what the model's captain would do with the coming over, without doing it: [{j, p}] */
  bowlerOdds() {
    const I = this.cur, P = this.P;
    if (!I || I.end) return [];
    const F = this.sides[I.fld];
    if (!P.isTest || I.fixed >= 0) return [{ j: this.autoBowler(I), p: 1 }];     // limited overs: no draw is made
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

  beginOver(j, manual) {
    const I = this.cur, P = this.P;
    I.ph = phaseOf(P, I.o, I.maxOvers);
    if (manual) {
      if (P.isTest) {               // keep the two ends' spells in step with what the captain did
        const e = I.o & 1, fresh = I.o >= 80 && (I.o % 80) < 2;
        if (I.endB[e] === j && !fresh) I.endL[e]++; else { I.endB[e] = j; I.endL[e] = 1; }
      } else if (I.onSched) {
        const F = this.sides[I.fld];
        if (!F.sched || F.sched[I.o] !== j) I.onSched = false;
      }
    }
    I.bowler = j; I.bOvers[j]++; I.bPh[j * 3 + I.ph]++;
    I.ovRuns = 0; I.ovConc = 0; I.ovWk0 = I.wk; I.ovClock = this.balls; I.ovBB = I.bBalls[j];
    if (!P.isT20) I.ovAdd = this.overAdd(I, j, I.ovClock, I.ovBB, I.ovAdd || new Float64Array(NC));
    if (this.log) { I.ovBalls = []; this.events.push({ t: 'over', k: I.k, o: I.o, bowler: j, manual: !!manual }); }
  }

  /** Move on through everything that needs no ball and no person: the next innings, the next man, the next bowler.
      Stops when a ball can be bowled, when someone has to decide (this.need), or when the match is over. */
  settle() {
    for (;;) {
      this.need = null;
      if (this.done) return;
      const I = this.cur;
      if (!I) { if (!this.startInnings()) return; continue; }
      if (I.end) { this.closeInnings(); continue; }
      if (I.bowler < 0 && this.P.isTest && this.balls >= this.avail * 6) { I.end = 'time'; continue; }
      if (I.stk < 0 || I.nst < 0) {
        const left = I.order.filter((m) => !I.batted[m]);
        if (this.ctl[I.bat].bat === 'manual' && left.length > 1 && !I.sup) { this.need = { what: 'batter', side: I.bat, options: left }; return; }
        this.sendIn(left[0]);
        continue;
      }
      if (I.bowler < 0) {
        I.ph = phaseOf(this.P, I.o, I.maxOvers);
        if (this.ctl[I.fld].bowl === 'manual' && I.fixed < 0) { this.need = { what: 'bowler', side: I.fld }; return; }
        this.beginOver(this.autoBowler(I), false);
      }
      return;
    }
  }

  sendIn(m) {
    const I = this.cur;
    if (m == null || I.batted[m]) throw new Error('that man cannot come in');
    // keep the order honest: the man who came in is the next in it
    const at = I.order.indexOf(m), want = I.nxt - 1;
    if (at !== want && at >= 0 && want < I.order.length) { I.order.splice(at, 1); I.order.splice(want, 0, m); }
    if (I.stk < 0) I.stk = m; else I.nst = m;
    I.batted[m] = 1;
    if (this.log) this.events.push({ t: 'in', k: I.k, man: m });
  }

  // -------------------------------------------------------------- decisions
  setControl(side, patch) { Object.assign(this.ctl[side], patch); if (this.started && !this.done) this.settle(); }
  chooseBowler(j) {
    const I = this.cur;
    if (!this.need || this.need.what !== 'bowler') throw new Error('no bowler is wanted now');
    const bar = this.bowlerBar(I, j);
    if (bar) throw new Error('he ' + bar);
    this.beginOver(j, true);
    this.settle();
  }
  chooseBatter(m) {
    if (!this.need || this.need.what !== 'batter') throw new Error('no batter is wanted now');
    if (this.need.options.indexOf(m) < 0) throw new Error('he is not waiting to bat');
    this.sendIn(m);
    this.settle();
  }
  chooseFollowOn(enforce) {
    if (!this.need || this.need.what !== 'followon') throw new Error('no follow-on to decide');
    this.foChoice = !!enforce;
    this.settle();
  }
  /** put a man who is yet to bat next in the order (the order is then followed as it stands) */
  promote(m) {
    const I = this.cur;
    if (!I || I.end || I.sup) throw new Error('no innings to reorder');
    const at = I.order.indexOf(m);
    if (at < 0 || I.batted[m]) throw new Error('he is not waiting to bat');
    if (I.nxt >= I.order.length) return;
    I.order.splice(at, 1); I.order.splice(I.nxt, 0, m);
  }
  /** the men still to come, in the order they will come */
  waiting() { const I = this.cur; return I ? I.order.filter((m) => !I.batted[m]) : []; }
  /** may the batting side declare now? Tests, the first three innings, between balls */
  canDeclare() { const I = this.cur; return !!(I && !I.end && this.P.isTest && I.inn <= 3 && !this.done); }
  declare() {
    if (!this.canDeclare()) throw new Error('nothing to declare');
    const I = this.cur;
    if (I.lio > 0 || I.step > 0) this.endOver(I, true);
    I.end = 'declared';
    if (this.log) this.events.push({ t: 'declared', k: I.k, bat: I.bat, score: I.score, wk: I.wk, manual: true });
    this.settle();
  }
  /** the chance the model's own captain would declare at the end of this over (Tests) */
  declareChance(I = this.cur) {
    const P = this.P;
    if (!I || !P.isTest || I.inn > 3 || (I.inn === 3 && I.lead0 + I.score <= 0)) return 0;
    const done = I.lio === 0 && I.step === 0 ? I.o : I.o + 1;
    return logistic(P.flow.decl[I.inn], declFeatures(I.inn, I.score, I.lead0 + I.score, I.wk, done, this.avail - this.balls / 6));
  }

  // -------------------------------------------------------------- one delivery
  ball() {
    if (this.done || this.need) return null;
    const P = this.P, I = this.cur, rng = this.rng, j = I.bowler, S = this.sides[I.bat];
    const lg = this.logits(I, I.stk, j, I.ovAdd, LG), pr = PR;
    let mx = -1e9, tot = 0;
    for (let c = 0; c < NC; c++) if (lg[c] > mx) mx = lg[c];
    for (let c = 0; c < NC; c++) { pr[c] = Math.exp(lg[c] - mx); tot += pr[c]; }
    const u = rng() * tot;
    let cls = NC - 1, acc = 0;
    for (let c = 0; c < NC; c++) { acc += pr[c]; if (u < acc) { cls = c; break; } }
    let runs = 0, batr = BAT_RUNS[cls], ran = batr, conc = 0;
    const isl = cls > NOBALL, gone = cls === WICKET ? 1 : (cls === RUNOUT ? 2 : 0);
    const batScoring = cls >= R0 || cls === NOBALL || cls === RUNOUT;
    if (cls === WIDE) { const wr = draw(P.ex.wide_runs, rng()); runs = wr; conc = wr; ran = wr === 5 ? 0 : wr - 1; }
    else if (cls === NOBALL) { const nbr = draw(P.ex.nb_bat, rng()); batr = nbr; ran = (nbr === 4 || nbr === 6) ? 0 : nbr; runs = 1 + nbr; conc = 1 + nbr; }
    else if (cls === BYES) { const byr = draw(P.ex.bye_runs, rng()); runs = byr; ran = byr === 4 ? 0 : byr; }
    else if (cls === RUNOUT) { const ror = draw(P.ex.runout_runs, rng()); batr = ror; ran = ror; }
    if (batScoring && cls !== NOBALL) { runs = batr; conc = batr; }
    const stk0 = I.stk, nst0 = I.nst, wasFree = I.free;
    if (batScoring) I.runs[stk0] += batr;
    if (cls !== WIDE) I.bf[stk0] += 1;
    if (batScoring && cls !== RUNOUT) {
      if (batr === 4) { I.f4[stk0]++; I.fours++; } else if (batr === 6) { I.s6[stk0]++; I.sixes++; }
    }
    if (isl) { I.bBalls[j]++; I.legal++; I.lio++; if (P.isTest) this.balls++; }
    I.bRuns[j] += conc; I.ovConc += conc; I.ovRuns += runs;
    if (gone === 1) I.bWk[j]++;
    if (cls === WIDE) I.exW += runs; else if (cls === NOBALL) I.exNb += 1; else if (cls === BYES) I.exB += runs;
    I.score += runs;
    I.free = cls === NOBALL ? true : (isl ? false : I.free);
    I.step++;
    if (ran % 2 === 1) { const t0 = I.stk; I.stk = I.nst; I.nst = t0; }
    let victim = -1;
    if (gone) {
      victim = stk0;
      // T20: the draw is made for every wicket, as the published simulator makes it
      if (P.isT20) { const roStriker = rng() < P.qRo; if (gone === 2 && !roStriker) victim = I.stk === stk0 ? I.nst : I.stk; }
      else if (gone === 2 && rng() >= P.qRo) victim = I.stk === stk0 ? I.nst : I.stk;
      I.out[victim] = gone; I.outBy[victim] = gone === 1 ? j : -1;
      I.wk++;
      I.fow.push([I.score, I.wk, I.legal, victim]);
      if (I.nxt < I.nb) {
        if (I.stk === victim) I.stk = -1; else I.nst = -1;
        if (this.ctl[I.bat].bat !== 'manual' || I.sup || I.nb - I.nxt < 2) {
          const who = I.order[I.nxt];
          if (I.stk < 0) I.stk = who; else I.nst = who;
          I.batted[who] = 1;
        }
      }
      I.nxt++;
      if (I.wk >= I.allOut) I.end = 'allout';
    }
    if (I.target !== null && I.score >= I.target) I.end = 'target';
    let ev = null;
    if (this.log) {
      ev = { t: 'ball', k: I.k, o: I.o, n: I.lio, cls, runs, batr, stk: stk0, nst: nst0, bowler: j, gone, victim, score: I.score, wk: I.wk, legal: isl, free: wasFree,
        p: Array.from(pr, (x) => x / tot), u: u / tot };
      I.ovBalls.push(symbol(cls, runs, batr, gone));
      this.events.push(ev);
    }
    if (I.lio >= 6 || I.end) this.endOver(I, false);
    this.settle();
    return ev;
  }

  endOver(I, early) {
    const P = this.P, j = I.bowler, full = I.lio >= 6;
    if (full && I.ovConc === 0) I.bMaid[j]++;
    if (this.log) I.overs.push({ o: I.o, b: j, r: I.ovRuns, w: I.wk - I.ovWk0, s: I.score, k: I.wk, x: I.ovBalls.join(' '), part: !full });
    I.prev = j;
    if (early || !full) return;                 // the innings ended inside the over
    I.bowler = -1; I.o++; I.lio = 0; I.step = 0;
    if (I.end) return;
    const t = I.stk; I.stk = I.nst; I.nst = t;
    if (P.isTest) {
      // the model's captain thinks about declaring at the end of every over of the first three innings
      if (I.inn <= 3 && !(I.inn === 3 && I.lead0 + I.score <= 0) && this.ctl[I.bat].declare !== 'manual') {
        const pd = logistic(P.flow.decl[I.inn], declFeatures(I.inn, I.score, I.lead0 + I.score, I.wk, I.o, this.avail - this.balls / 6));
        if (this.rng() < pd) {
          I.end = 'declared';
          if (this.log) this.events.push({ t: 'declared', k: I.k, bat: I.bat, score: I.score, wk: I.wk, manual: false, p: pd });
        }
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
    m.innings = this.innings.slice(); m.log = false; m.events = []; m.need = null;
    m.sh = this.P.isT20 ? { ...this.sh, i: this.sh.i.slice() } : { ...this.sh };
    if (this.cur) { m.cur = copyInnings(this.cur); m.innings[m.innings.length - 1] = m.cur; }
    return m;
  }

  /** For a forecast that does not know the day: draw the hidden terms again from where they came from (the pitch on
      the day, each innings' own draw, each side's, and in a Test the overs the weather leaves). Meant for a fork. */
  reshock(rng) {
    const P = this.P, I = this.cur;
    if (P.isT20) {
      const m = P.shockSd > 0 ? gauss(rng) * P.shockSd : 0, sh = { ...this.sh, m, i: [m, m] };
      if (P.shockInnSd > 0) { sh.i[0] = m + gauss(rng) * P.shockInnSd; sh.i[1] = m + gauss(rng) * P.shockInnSd; }
      this.sh = sh;
      if (I) I.zs = I.sup ? m : sh.i[I.inn - 1];
      return this;
    }
    const g1 = gauss(rng), g2 = gauss(rng), sh = { zr: P.Lm[0][0] * g1, zw: P.Lm[1][0] * g1 + P.Lm[1][1] * g2, zs: null };
    if (P.Ls) {
      const t1 = gauss(rng), t2 = gauss(rng), t3 = gauss(rng), t4 = gauss(rng), L = P.Ls;
      sh.zs = { A: [L[0][0] * t1, L[1][0] * t1 + L[1][1] * t2], B: [L[0][0] * t3, L[1][0] * t3 + L[1][1] * t4] };
    }
    this.sh = sh;
    if (P.isTest && this.setup.overs == null) {            // the weather: any of the usual values the match has not already outlasted
      const q = this.C.availQ.filter((a) => a * 6 > this.balls);
      if (q.length) this.avail = q[Math.min(q.length - 1, Math.floor(rng() * q.length))];
    }
    if (I && !I.end) {
      const g3 = gauss(rng), g4 = gauss(rng);
      I.er = sh.zr + P.Li[0][0] * g3 + (sh.zs ? sh.zs[I.bat][0] : 0);
      I.ew = sh.zw + P.Li[1][0] * g3 + P.Li[1][1] * g4 + (sh.zs ? sh.zs[I.bat][1] : 0);
      this.innVectors(I);
      if (I.bowler >= 0) I.ovAdd = this.overAdd(I, I.bowler, I.ovClock, I.ovBB, new Float64Array(NC));
    }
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
      v: 1, fmt: this.P.fmt, setup: this.setup, ctl: this.ctl, rng: this.rng.save(), sh: this.sh, started: this.started,
      balls: this.balls, avail: this.avail, agg: this.agg, digs: this.digs, k: this.k, fo: this.fo, foChoice: this.foChoice, foAsk: this.foAsk,
      so1: this.so1 == null ? null : this.so1, result: this.result, done: this.done,
      innings: this.innings.map((x) => packInnings(x)), live: I ? this.innings.indexOf(I) : -1,
    };
  }
  static fromJSON(P, j) {
    if (!j || j.v !== 1 || j.fmt !== P.fmt) throw new Error('not a saved match of this kind');
    const m = new Match(P, j.setup);
    m.ctl = j.ctl; m.rng.load(j.rng); m.sh = j.sh; m.started = j.started;
    m.balls = j.balls; m.avail = j.avail; m.agg = j.agg; m.digs = j.digs; m.k = j.k; m.fo = j.fo; m.foChoice = j.foChoice; m.foAsk = j.foAsk || null;
    if (j.so1 != null) m.so1 = j.so1;
    m.result = j.result; m.done = j.done;
    m.innings = j.innings.map((x) => {
      const I = { ...x, ovAdd: null, shock: null, innAdd: null };
      if (!P.isT20) { m.innVectors(I); if (I.bowler >= 0) I.ovAdd = m.overAdd(I, I.bowler, I.ovClock, I.ovBB, new Float64Array(NC)); }
      return I;
    });
    m.cur = j.live >= 0 ? m.innings[j.live] : null;
    if (m.started && !m.done) m.settle();
    return m;
  }
}

const ARRS = ['runs', 'bf', 'f4', 's6', 'out', 'outBy', 'batted', 'bBalls', 'bRuns', 'bWk', 'bMaid', 'bOvers', 'bPh', 'order', 'endB', 'endL'];
function copyInnings(I) {
  const o = { ...I };
  for (const k of ARRS) o[k] = I[k].slice();
  o.fow = I.fow.slice(); o.overs = []; o.ovBalls = [];
  o.ovAdd = I.ovAdd ? Float64Array.from(I.ovAdd) : null;
  return o;
}
function packInnings(I) {
  const o = { ...I };
  delete o.ovAdd; delete o.shock; delete o.innAdd;
  if (o.maxOvers > 1e6) o.maxOvers = 1e9;
  return o;
}

/** the main death bowler of a side's plan: who bowls most of the last five overs */
function deathBowler(F) {
  const last5 = F.sched.slice(15);
  let best = last5[0], bc = 0;
  for (const b of last5) { const c = last5.filter((x) => x === b).length; if (c > bc) { bc = c; best = b; } }
  return best;
}

export function declFeatures(inn, score, lead, wk, ov, rem) {
  if (inn === 1) return [1, score / 100, Math.max(score - 400, 0) / 100, wk, ov / 50, rem / 90];
  if (inn === 2) return [1, lead / 100, Math.max(lead, 0) / 100, wk, ov / 50, rem / 90];
  return [1, lead / 100, Math.max(lead - 200, 0) / 100, wk, rem / 90, Math.min(lead / Math.max(rem, 1), 12)];
}
export function logistic(coef, x) { let s = 0; for (let i = 0; i < coef.length; i++) s += coef[i] * x[i]; return 1 / (1 + Math.exp(-s)); }

/** how a delivery is written in an over: 1 4 W . 2wd 1nb 1b */
export function symbol(cls, runs, batr, gone) {
  if (cls === WIDE) return (runs > 1 ? runs : '') + 'wd' + (gone ? 'W' : '');
  if (cls === NOBALL) return (batr || '') + 'nb';
  if (cls === BYES) return runs + 'b';
  if (cls === WICKET) return 'W';
  if (cls === RUNOUT) return (batr || '') + 'W';
  return batr ? String(batr) : '.';
}

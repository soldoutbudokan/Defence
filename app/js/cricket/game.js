// One match of the cricket game: the engine, the person's decisions, the commentary and the saved copy.
//
// The engine (engine.js) is the model. This file is everything a captain adds to it: which side is whose, the choice
// of bowler waiting to be confirmed, the running commentary, the points of the win-probability story, and saving.

import { Match, WICKET, NC } from './engine.js';
import { expected } from './explain.js';
import * as data from './data.js';
import * as V from './view.js';

export const SAVE_KEY = 'defence:cricket:save';
const FEED_KEEP = 260, FEED_MAX = 900;
const STRIDE = { t20: 1, odi: 2, test: 5 };          // overs between points of the win-probability story
const NOVERS = { overs5: 5, overs10: 10, session: 30, day: 90 };
export const STEPS = {
  t20: [['ball', 'Ball'], ['over', 'Over'], ['overs5', '5 overs'], ['wicket', 'To the next wicket'], ['innings', 'To the end of the innings'], ['match', 'To the end of the match']],
  odi: [['ball', 'Ball'], ['over', 'Over'], ['overs5', '5 overs'], ['wicket', 'To the next wicket'], ['innings', 'To the end of the innings'], ['match', 'To the end of the match']],
  test: [['ball', 'Ball'], ['over', 'Over'], ['overs10', '10 overs'], ['wicket', 'To the next wicket'], ['session', '30 overs (a session)'], ['day', '90 overs (a day)'], ['innings', 'To the end of the innings'], ['match', 'To the end of the match']],
};
const BAT_MARKS = [50, 100, 150, 200, 250, 300, 350, 400], PART_MARKS = [50, 100, 150, 200, 250, 300, 400];
const TEAM_MARKS = { t20: [50, 100, 150, 200, 250, 300], odi: [100, 200, 300, 400, 500], test: [100, 200, 300, 400, 500, 600, 700, 800] };
const HAULS = { t20: [3, 4, 5, 6], odi: [4, 5, 6, 7], test: [5, 6, 7, 8, 9, 10] };
const other = (k) => (k === 'A' ? 'B' : 'A');

export function newSeed() {
  try { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] || 1; } catch { return (Math.floor(Math.random() * 4294967295) + 1) >>> 0; }
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---------------------------------------------------------------- setting a match up
/** a side's lineup as a mode takes it: outside the IPL there is no Impact Player, so a franchise's plan is laid again for its eleven */
export function lineupFor(D, mode, team, key) {
  const L = data.lineupOf(D, team, key), comp = data.compOf(D, mode);
  if (D.fmt === 't20' && L.impact && !(comp && comp.impact)) {
    const { plan, filled } = data.autoPlan(D, team, L.order, null);
    return { ...L, impact: null, plan, schedule: null, filled, relaid: true };
  }
  return L;
}
function defaultGround(D, team) {
  if (team.home && data.venueOf(D, team.home)) return { venue: team.home };
  const own = D.game.venues.filter((v) => v.country === team.name).sort((a, b) => b.n - a.n)[0];
  if (own) return { venue: own.id };
  const top = D.game.venues.slice().sort((a, b) => b.n - a.n)[0];
  return top ? { venue: top.id } : {};
}
/** a match ready to play in a mode: the two best-ranked sides, the first one's ground, nothing adjusted */
export function newConfig(D, mode, keep) {
  const teams = data.teamsFor(D, mode), env = data.envChoices(D, mode);
  const has = (n) => teams.find((t) => t.name === n);
  const a = (keep && has(keep.A)) || teams[0], b = (keep && keep.B !== a.name && has(keep.B)) || teams.find((t) => t !== a);
  let cfg = { v: 1, id: newId(), mode, fmt: D.fmt, sides: {}, ground: defaultGround(D, a), conditions: { pitch: 'normal', ...(D.raw.conditions && D.raw.conditions.dew ? { dew: 'normal' } : {}) },
    env: env.dflt, time: 'weather', first: 'A', toss: { how: 'coin' }, user: 'A', hands: { bowl: false, declare: false }, seed: newSeed() };
  cfg = setTeam(D, cfg, 'A', a.name); cfg = setTeam(D, cfg, 'B', b.name);
  return cfg;
}
export function setTeam(D, cfg, side, name) {
  const team = D.teams[name], key = data.lineupKeyFor(D, team, data.hostCountry(D, cfg.ground));
  return { ...cfg, sides: { ...cfg.sides, [side]: { team: name, lineup: lineupFor(D, cfg.mode, team, key) } } };
}
/** a new ground: sides that still have the eleven the model gave them take the one they would bring to that part of the world */
export function setGround(D, cfg, ground) {
  let next = { ...cfg, ground };
  for (const side of ['A', 'B']) {
    const s = cfg.sides[side];
    if (!s || s.lineup.edited) continue;
    const key = data.lineupKeyFor(D, D.teams[s.team], data.hostCountry(D, ground));
    if (key !== s.lineup.key) next = { ...next, sides: { ...next.sides, [side]: { team: s.team, lineup: lineupFor(D, cfg.mode, D.teams[s.team], key) } } };
  }
  return next;
}
export function setLineup(D, cfg, side, key) {
  const s = cfg.sides[side];
  return { ...cfg, sides: { ...cfg.sides, [side]: { team: s.team, lineup: lineupFor(D, cfg.mode, D.teams[s.team], key) } } };
}
/** a changed eleven, order or Impact Player: the bowling plan is laid again by the pipeline's rules */
export function editLineup(D, cfg, side, order, impact) {
  const s = cfg.sides[side], team = D.teams[s.team];
  const { plan, filled } = data.autoPlan(D, team, order, impact || null);
  return { ...cfg, sides: { ...cfg.sides, [side]: { team: s.team, lineup: { ...s.lineup, order: order.slice(0, 11), impact: impact || null, plan, schedule: null, edited: true, filled } } } };
}

/** the engine's own description of the match */
export function buildSetup(D, cfg, control) {
  const A = cfg.sides.A, B = cfg.sides.B, isT20 = D.fmt === 't20';
  const s = { A: data.sideSpec(D, D.teams[A.team], A.lineup), B: data.sideSpec(D, D.teams[B.team], B.lineup), first: cfg.first, seed: cfg.seed, venue: cfg.ground.venue || null };
  const c = cfg.conditions || {}, cond = {};
  for (const k of Object.keys(c)) if (c[k] && c[k] !== 'normal') cond[k] = c[k];
  if (Object.keys(cond).length) s.conditions = cond;
  if (isT20) s.env = cfg.env;
  else {
    if (!s.venue && cfg.ground.country) s.country = cfg.ground.country;
    else if (!s.venue) s.country = '_default';
    s.home = data.homeSide(D, cfg.ground, A.team, B.team);
    if (D.fmt === 'test') { const t = data.TEST_TIME.find((x) => x.key === cfg.time); if (t && t.overs) s.overs = t.overs; }
  }
  s.control = control || controlOf(cfg);
  return s;
}
function controlOf(cfg) {
  const mine = (side) => cfg.user === 'both' || cfg.user === side;
  const of = (side) => (mine(side) ? { bowl: cfg.hands.bowl ? 'auto' : 'manual', bat: 'auto', declare: cfg.hands.declare ? 'auto' : 'manual', followOn: cfg.hands.declare ? 'auto' : 'manual' } : {});
  return { A: of('A'), B: of('B') };
}
/** the match before a ball is bowled with either side batting first, for the toss: { A, B } states to forecast */
export function tossStates(D, cfg) {
  const out = {};
  for (const first of ['A', 'B']) out[first] = new Match(D.P, buildSetup(D, { ...cfg, first }, {})).start().snapshot();
  return out;
}

// ---------------------------------------------------------------- the match in play
export class Game {
  constructor(D, cfg) {
    this.D = D; this.cfg = cfg; this.id = cfg.id;
    this.match = new Match(D.P, buildSetup(D, cfg));
    this.match.log = true;
    this.feed = []; this.hist = []; this.snaps = []; this.last = null; this.pick = null;
    this.rev = 0; this.seq = 0; this.fid = 0; this.ovSeen = {}; this.lastSnap = -1; this.saved = 0;
    this.day = {};                // by innings: what the hidden draws have been worth over the balls bowled
  }
  static create(D, cfg) {
    const g = new Game(D, cfg);
    g.say({ t: 'toss', ...cfg.toss, first: cfg.first });
    g.match.start();
    g.after();
    g.snap(true);
    return g;
  }

  isUser(side) { return this.cfg.user === 'both' || this.cfg.user === side; }
  get need() { return this.match.need; }
  get done() { return this.match.done; }
  /** legal balls of the match so far: the x of the win-probability story */
  clock() { let n = 0; for (const I of this.match.innings) if (!I.sup) n += I.legal; return n; }

  /**
   * What the hidden draws were worth on one ball: the chances as drawn against the same ball with the draws taken out.
   * The chances are a softmax, so the second set is the first with each class divided by its share of the draw.
   */
  dayAdd(I, p) {
    const P = this.D.P;
    if (!p || I.sup) return;
    const q = new Float64Array(NC); let t = 0;
    for (let c = 0; c < NC; c++) { const sh = P.isT20 ? (I.shockOn ? I.zs * P.shockDir[c] : 0) : (I.shock ? I.shock[c] : 0); q[c] = p[c] * Math.exp(-sh); t += q[c]; }
    if (!(t > 0)) return;
    for (let c = 0; c < NC; c++) q[c] /= t;
    const a = expected(P, p), b = expected(P, q), d = this.day[I.k] || (this.day[I.k] = { runs: 0, wk: 0, n: 0 });
    d.runs += a.runs - b.runs; d.wk += a.wicket - b.wicket; d.n++;
  }
  /** the same, innings by innings, for the page */
  dayWorth() {
    const out = [];
    const m = this.match, nth = (I) => (m.innings.filter((x) => !x.sup && x.bat === I.bat && x.k <= I.k).length === 1 ? '1st' : '2nd');
    for (const I of m.innings) {
      const d = this.day[I.k];
      if (!I.sup && d && d.n) out.push({ k: I.k, side: I.bat, label: `${V.teamOf(this.D, m, I.bat).short}${m.P.isTest ? ` ${nth(I)}` : ''}`, runs: d.runs, wk: d.wk, n: d.n });
    }
    return out;
  }
  say(item) { item.id = ++this.fid; this.feed.push(item); if (this.feed.length > FEED_MAX) this.feed.splice(0, this.feed.length - FEED_KEEP * 2); return item; }

  /** take in whatever the engine did since the last look */
  after() {
    const m = this.match, evs = m.events;
    m.events = [];
    for (const e of evs) this.absorb(e);
    if (m.need && m.need.what === 'bowler') { if (this.pick == null || m.bowlerBar(m.cur, this.pick)) this.pick = this.defaultBowler(); } else this.pick = null;
    this.rev++;
  }
  absorb(e) {
    const m = this.match, fmt = this.D.fmt;
    if (e.t === 'innings') return this.say({ t: 'inn', k: e.k, bat: e.bat, target: e.target, sup: e.sup, fo: e.followOn });
    if (e.t === 'over') { const it = this.say({ t: 'ov', k: e.k, o: e.o, j: e.bowler, manual: e.manual }); if (e.manual && this.modelPick != null && this.modelPick !== e.bowler) it.model = this.modelPick; this.modelPick = null; return it; }
    if (e.t === 'in') return this.say({ t: 'in', k: e.k, m: e.man });
    if (e.t === 'declared') return this.say({ t: 'dec', k: e.k, bat: e.bat, s: e.score, w: e.wk, manual: e.manual, p: e.p });
    if (e.t === 'end') { this.overEnd(m.innings[e.k - 1]); return this.say({ t: 'end', k: e.k, bat: e.bat, how: e.how, s: e.score, w: e.wk, legal: e.legal }); }
    if (e.t === 'result') { this.final(); return this.say({ t: 'res', text: V.resultText(this.D, m) }); }
    if (e.t !== 'ball') return null;
    const I = m.innings[e.k - 1], it = { t: 'b', k: e.k, o: e.o, n: e.n, cls: e.cls, runs: e.runs, batr: e.batr, gone: e.gone, stk: e.stk, j: e.bowler, free: e.free, s: e.score, w: e.wk };
    const prevFow = I.fow.length > (e.gone ? 1 : 0) ? I.fow[I.fow.length - (e.gone ? 2 : 1)] : [0, 0, 0];
    if (e.gone) { const v = e.victim; Object.assign(it, { v, vr: I.runs[v], vb: I.bf[v], v4: I.f4[v], v6: I.s6[v], pr: e.score - prevFow[0], pb: I.legal - prevFow[2] }); }
    this.say(it);
    this.last = { ...e, seq: ++this.seq };
    this.dayAdd(I, e.p);
    // landmarks
    const after = I.runs[e.stk], before = after - e.batr;
    for (const x of BAT_MARKS) if (before < x && after >= x) this.say({ t: 'ms', kind: 'bat', k: e.k, m: e.stk, mark: x, bf: I.bf[e.stk], f4: I.f4[e.stk], s6: I.s6[e.stk] });
    if (!I.sup) for (const x of TEAM_MARKS[fmt]) if (e.score - e.runs < x && e.score >= x) this.say({ t: 'ms', kind: 'team', k: e.k, bat: I.bat, mark: x, legal: I.legal, w: I.wk });
    if (!e.gone) { const pr = e.score - prevFow[0]; for (const x of PART_MARKS) if (pr - e.runs < x && pr >= x) this.say({ t: 'ms', kind: 'part', k: e.k, mark: x, a: I.stk, b: I.nst, wk: I.wk + 1 }); }
    if (e.gone === 1 && HAULS[fmt].indexOf(I.bWk[e.bowler]) >= 0) this.say({ t: 'ms', kind: 'bowl', k: e.k, j: e.bowler, mark: I.bWk[e.bowler], runs: I.bRuns[e.bowler] });
    this.overEnd(I);
    return it;
  }
  /** an over went into the book: say so */
  overEnd(I) {
    const seen = this.ovSeen[I.k] || 0;
    if (I.overs.length <= seen) return;
    this.ovSeen[I.k] = I.overs.length;
    const ov = I.overs[I.overs.length - 1], j = ov.b;
    const it = { t: 'oe', k: I.k, o: ov.o, r: ov.r, w: ov.w, s: ov.s, wk: ov.k, out: ov.k >= I.allOut, j, x: ov.x, part: ov.part, fig: [I.bBalls[j], I.bMaid[j], I.bRuns[j], I.bWk[j]], bats: [] };
    if (!I.end) for (const b of [I.stk, I.nst]) if (b >= 0) it.bats.push([b, I.runs[b], I.bf[b]]);
    this.say(it);
  }

  // ------------------------------------------------------------ who bowls
  /** the bowler the captain is offered: the model's own choice in limited overs; in a Test, the man already on at that end */
  defaultBowler() {
    const m = this.match, I = m.cur;
    if (!I) return null;
    const odds = m.bowlerOdds();
    if (this.D.fmt === 'test') { const on = I.endB[I.o & 1]; if (on >= 0 && !m.bowlerBar(I, on) && !(I.o >= 80 && I.o % 80 < 2)) return on; }
    for (const x of odds) if (!m.bowlerBar(I, x.j)) return x.j;
    const F = m.sides[I.fld];
    for (let j = F.n - 1; j >= 0; j--) if (!m.bowlerBar(I, j)) return j;
    return null;
  }
  /** everyone who could be given the over, with what the model makes of each against the two batters */
  bowlerSheet() {
    const m = this.match, I = m.cur, D = this.D, P = m.P;
    if (!I || I.end) return [];
    const F = m.sides[I.fld], odds = m.bowlerOdds(), keys = ['pp', 'mid', 'death'], rows = [];
    const inPlan = F.plan.men.slice(), rest = [];
    for (let j = 0; j < F.n; j++) if (inPlan.indexOf(j) < 0) rest.push(j);
    const dflt = m.need && m.need.what === 'bowler' ? this.defaultBowler() : null;
    for (const j of inPlan.concat(rest)) {
      const pk = F.plan.men.indexOf(j), line = V.bowlerLine(D, m, I, j), od = odds.find((x) => x.j === j);
      const row = { ...line, bar: m.bowlerBar(I, j), planned: pk >= 0 ? F.plan.q[pk].slice() : null, quota: F.quota && pk >= 0 ? F.quota[pk] : null, model: od ? od.p : 0, isDefault: j === dflt, isPick: j === this.pick, vs: [] };
      row.left = P.cap ? P.cap - I.bOvers[j] : null;
      row.phaseDone = [I.bPh[j * 3], I.bPh[j * 3 + 1], I.bPh[j * 3 + 2]];
      for (const b of [I.stk, I.nst]) if (b >= 0) { const e = V.matchup(m, b, j); if (e) row.vs.push({ m: b, short: V.shortName(D, m, I.bat, b), runs: e.runs, wicket: e.wicket, four: e.four, six: e.six, dot: e.dot }); }
      rows.push(row);
    }
    void keys;
    return rows;
  }
  setPick(j) {
    const m = this.match;
    if (!m.need || m.need.what !== 'bowler' || m.bowlerBar(m.cur, j)) return false;
    this.pick = j; this.rev++;
    return true;
  }
  /** put the chosen bowler on */
  commit() {
    const m = this.match;
    if (!m.need || m.need.what !== 'bowler') return;
    const odds = m.bowlerOdds(), j = this.pick != null ? this.pick : this.defaultBowler();
    this.modelPick = odds.length && this.D.fmt !== 'test' ? odds[0].j : null;
    m.chooseBowler(j);
    this.after();
  }
  /** a decision is waiting and the captain is skipping ahead: the model's own captain takes it */
  autoDecide() {
    const m = this.match;
    if (!m.need) return;
    const side = m.need.side, saved = { ...m.ctl[side] };
    m.setControl(side, { bowl: 'auto', bat: 'auto', followOn: 'auto' });
    m.ctl[side] = saved;
    this.after();
  }
  followOn(enforce) {
    const m = this.match;
    if (!m.need || m.need.what !== 'followon') return;
    this.say({ t: 'fo', side: m.need.side, enforce: !!enforce, lead: m.need.lead, p: m.need.p });
    m.chooseFollowOn(enforce);
    this.after(); this.snap(true);
  }
  canDeclare() { const m = this.match; return m.canDeclare() && this.isUser(m.cur.bat) && m.ctl[m.cur.bat].declare === 'manual'; }
  declare() {
    if (!this.canDeclare()) return false;
    this.match.declare();
    this.after(); this.snap(true);
    return true;
  }
  promote(man) { this.match.promote(man); this.rev++; }
  /** hand the bowling changes or the declarations to the model's captain, or take them back */
  setHands(patch) {
    this.cfg = { ...this.cfg, hands: { ...this.cfg.hands, ...patch } };
    const ctl = controlOf(this.cfg);
    for (const side of ['A', 'B']) if (this.isUser(side)) this.match.setControl(side, ctl[side]);
    this.after();
  }

  // ------------------------------------------------------------ playing
  mark(kind) { const I = this.match.cur; return { kind, long: kind !== 'ball' && kind !== 'over', k: I ? I.k : 0, wk: I ? I.wk : 0, until: I && NOVERS[kind] ? (Math.floor(I.legal / 6) + NOVERS[kind]) * 6 : 0, n: 0 }; }
  /** one step of a run begun with mark(): a decision taken if one is waiting, then a ball. Returns { ev, stop }. */
  tick(mark) {
    const m = this.match;
    if (m.done) return { ev: null, stop: true };
    if (m.need) {
      if (m.need.what === 'followon' && mark.kind !== 'match') return { ev: null, stop: true };
      if (m.need.what === 'bowler' && !(mark.long && mark.n > 0)) this.commit(); else this.autoDecide();
      if (m.done || m.need) return { ev: null, stop: true };
    }
    // while the captain skips ahead the model's captain also decides when his side declares
    const I0 = m.cur, lend = mark.long && I0 && m.ctl[I0.bat].declare === 'manual' ? m.ctl[I0.bat] : null;
    if (lend) lend.declare = 'auto';
    m.ball(); mark.n++;
    if (lend) lend.declare = 'manual';
    this.after();
    const stop = this.reached(mark);
    this.snap(false);
    return { ev: this.last, stop };
  }
  reached(mark) {
    const m = this.match, I = m.cur, kind = mark.kind;
    if (m.done) return true;
    if (kind === 'match') return false;
    if (!I || I.k !== mark.k) return true;                        // a new innings is always a place to stop
    if (m.need && m.need.what === 'followon') return true;
    const between = I.lio === 0 && I.step === 0;
    if (kind === 'ball') return true;
    if (kind === 'over') return between;
    if (kind === 'wicket') return I.wk > mark.wk;
    if (kind === 'innings') return false;
    return between && I.legal >= mark.until;
  }

  // ------------------------------------------------------------ the win-probability story
  /** leave a state to be forecast: at the start, between innings, and every few overs */
  snap(force) {
    const m = this.match;
    if (m.done) return;
    const I = m.cur, x = this.clock();
    if (!force) {
      if (!I || I.sup || !(I.lio === 0 && I.step === 0) || I.o % STRIDE[this.D.fmt] !== 0) return;
    }
    if (x === this.lastSnap) return;
    this.lastSnap = x;
    this.snaps.push({ x, k: I ? I.k : m.k, state: m.snapshot() });
  }
  /** a forecast for the state at x has come back */
  record(x, f) {
    const pt = { x, A: f.A, B: f.B, draw: f.draw, tie: f.tie, n: f.n }, at = this.hist.findIndex((h) => h.x >= x);
    if (at >= 0 && this.hist[at].x === x) { if (this.hist[at].final || this.hist[at].n > f.n) return; this.hist[at] = pt; }
    else if (at < 0) this.hist.push(pt); else this.hist.splice(at, 0, pt);
    this.rev++;
  }
  final() {
    const r = this.match.result, x = this.clock();
    this.hist = this.hist.filter((h) => h.x < x);
    this.hist.push({ x, A: r.winner === 'A' ? 1 : 0, B: r.winner === 'B' ? 1 : 0, draw: r.by === 'draw' ? 1 : 0, tie: r.by === 'tie' ? 1 : 0, n: 0, final: true });
  }

  // ------------------------------------------------------------ keeping
  /** one line for lists: who, what the scores are, how it ended */
  summary() {
    const m = this.match, D = this.D, v = data.venueOf(D, this.cfg.ground.venue);
    return { id: this.id, at: Date.now(), mode: this.cfg.mode, A: V.teamOf(D, m, 'A'), B: V.teamOf(D, m, 'B'), lines: V.scoreLines(D, m), text: m.done ? V.resultText(D, m) : V.situation(D, m).head,
      done: m.done, user: this.cfg.user, winner: m.result ? m.result.winner : null, ground: v ? v.name : (this.cfg.ground.country || 'Neutral ground'), seed: this.cfg.seed };
  }
  toJSON() {
    return { v: 1, id: this.id, at: Date.now(), cfg: this.cfg, match: this.match.toJSON(), feed: this.feed.slice(-FEED_KEEP), hist: this.hist, pick: this.pick, seq: this.seq, fid: this.fid, ovSeen: this.ovSeen, lastSnap: this.lastSnap, day: this.day, sum: this.summary() };
  }
  static fromJSON(D, j) {
    if (!j || j.v !== 1 || j.cfg.fmt !== D.fmt) throw new Error('not a saved match of this kind');
    const g = new Game(D, j.cfg);
    g.match = Match.fromJSON(D.P, j.match);
    g.match.log = true; g.match.events = [];
    g.feed = j.feed || []; g.hist = j.hist || []; g.pick = j.pick; g.seq = j.seq || 0; g.fid = j.fid || g.feed.length; g.ovSeen = j.ovSeen || {}; g.lastSnap = j.lastSnap == null ? -1 : j.lastSnap; g.day = j.day || {};
    const I = g.match.cur;
    if (I) I.ovBalls = I.ovBalls || [];
    g.after();
    return g;
  }
}

// ---------------------------------------------------------------- the copy kept on this device
function ls() { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } }
export function saveGame(game) { try { const s = ls(); if (s) s.setItem(SAVE_KEY, JSON.stringify(game)); game.saved = game.rev; return true; } catch { return false; } }
export function readSave() { try { const s = ls(), v = s && s.getItem(SAVE_KEY); return v ? JSON.parse(v) : null; } catch { return null; } }
export function clearSave() { try { const s = ls(); if (s) s.removeItem(SAVE_KEY); } catch { /* nothing to clear */ } }
void WICKET; void other;

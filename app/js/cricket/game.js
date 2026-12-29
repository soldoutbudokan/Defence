// One match of the cricket game: the engine, the person's decisions, the commentary and the saved copy.
//
// The engine (engine.js) is the model. This file is everything a captain adds to it: which side is whose, the choice
// waiting to be confirmed (a bowler for the over, a batter at the fall of a wicket), the running commentary, the
// points of the win-probability story, and saving.

import { Match, makeRng } from './engine.js';
import * as data from './data.js';
import * as V from './view.js';

export const SAVE_KEY = 'defence:cricket:save';
/** the version of a saved game: one written for other models is not read */
export const GAME_V = 3;
const FEED_KEEP = 260, FEED_MAX = 900;
const STRIDE = { t20: 1, odi: 2, test: 5 };          // overs between points of the win-probability story
/** How many times the model plays a match out for a forecast: the one on the scoreboard, a point of the story worked
    out behind the play, and the count the model's own captain decides a toss on. */
export const FUTURES = { live: { t20: 3000, odi: 2000, test: 900 }, story: { t20: 1000, odi: 700, test: 400 }, toss: { t20: 900, odi: 500, test: 260 } };
/** The seed of the forecast made x balls into a match. One seed for one moment: a count that is cut short is the start
    of the full count, and the same moment counted again gives the same figures. */
export const forecastSeed = (seed, x) => ((seed >>> 0) ^ Math.imul(x + 1, 0x85ebca6b)) >>> 0;
/** how far a share counted over n futures may sit from the model's own figure, 19 times in 20 */
export const noiseOf = (p, n) => (n > 0 ? 1.96 * Math.sqrt(Math.max(p * (1 - p), 0.0001) / n) : 0);
const NOVERS = { overs5: 5, overs10: 10, session: 30, day: 90 };
export const STEPS = {
  t20: [['ball', 'Ball'], ['over', 'Over'], ['overs5', '5 overs'], ['wicket', 'To the next wicket'], ['innings', 'To the end of the innings'], ['match', 'To the end of the match']],
  odi: [['ball', 'Ball'], ['over', 'Over'], ['overs5', '5 overs'], ['wicket', 'To the next wicket'], ['innings', 'To the end of the innings'], ['match', 'To the end of the match']],
  test: [['ball', 'Ball'], ['over', 'Over'], ['overs10', '10 overs'], ['wicket', 'To the next wicket'], ['session', '30 overs (a session)'], ['day', '90 overs (a day)'], ['innings', 'To the end of the innings'], ['match', 'To the end of the match']],
};
/** what the captain keeps in his own hands (false) or leaves to the model's captain (true) */
export const HANDS = { bowl: false, bat: false, declare: false };
const BAT_MARKS = [50, 100, 150, 200, 250, 300, 350, 400], PART_MARKS = [50, 100, 150, 200, 250, 300, 400];
const TEAM_MARKS = { t20: [50, 100, 150, 200, 250, 300], odi: [100, 200, 300, 400, 500], test: [100, 200, 300, 400, 500, 600, 700, 800] };
const HAULS = { t20: [3, 4, 5, 6], odi: [4, 5, 6, 7], test: [5, 6, 7, 8, 9, 10] };

export function newSeed() {
  try { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] || 1; } catch { return (Math.floor(Math.random() * 4294967295) + 1) >>> 0; }
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---------------------------------------------------------------- setting a match up
/** a side's lineup as a mode takes it: outside the IPL there is no Impact Player, so a franchise's bowling is laid again for its eleven */
export function lineupFor(D, mode, team, key) {
  const L = data.lineupOf(D, team, key), comp = data.compOf(D, mode);
  if (D.fmt === 't20' && L.impact && !(comp && comp.impact)) {
    const { plan, filled } = data.autoPlan(D, team, L.order, null);
    return { ...L, impact: null, plan, filled, relaid: true };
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
  let cfg = { v: GAME_V, id: newId(), mode, fmt: D.fmt, sides: {}, ground: defaultGround(D, a), conditions: { pitch: 'normal', ...(D.raw.conditions && D.raw.conditions.dew ? { dew: 'normal' } : {}) },
    env: env.dflt, time: 'weather', first: 'A', toss: { how: 'coin' }, user: 'A', hands: { ...HANDS }, seed: newSeed() };
  cfg = setTeam(D, cfg, 'A', a.name); cfg = setTeam(D, cfg, 'B', b.name);
  return cfg;
}
/** the eleven the model expects of a side at this ground today. `auto` marks it as the model's pick, so that it follows the ground. */
function expected(D, cfg, name, now) {
  const team = D.teams[name];
  return { ...lineupFor(D, cfg.mode, team, data.lineupKeyFor(D, team, data.hostCountry(D, cfg.ground), now)), auto: true };
}
/** a side with the eleven the model expects of it today */
export function setTeam(D, cfg, side, name, now) {
  return { ...cfg, sides: { ...cfg.sides, [side]: { team: name, lineup: expected(D, cfg, name, now) } } };
}
/** A ground. An eleven the model picked follows it: in Tests a side's usual eleven has more spinners in Asia than
    elsewhere. An eleven the captain chose or changed stays as it is. */
export function setGround(D, cfg, ground, now) {
  const next = { ...cfg, ground }, sides = { ...cfg.sides };
  for (const k of ['A', 'B']) { const s = sides[k]; if (s && s.lineup && s.lineup.auto && !s.lineup.edited) sides[k] = { team: s.team, lineup: expected(D, next, s.team, now) }; }
  return { ...next, sides };
}
/** the eleven the model would pick for a side here today: the key of one of its lineups */
export function expectedKey(D, cfg, side, now) { return data.lineupKeyFor(D, D.teams[cfg.sides[side].team], data.hostCountry(D, cfg.ground), now); }
/** one of a side's lineups on file. Choosing the one the model would pick here keeps it the model's pick. */
export function setLineup(D, cfg, side, key, now) {
  const s = cfg.sides[side], L = lineupFor(D, cfg.mode, D.teams[s.team], key);
  return { ...cfg, sides: { ...cfg.sides, [side]: { team: s.team, lineup: L.key === expectedKey(D, cfg, side, now) ? { ...L, auto: true } : L } } };
}
/** a changed eleven, order or Impact Player: the usual bowling is laid again by the pipeline's rules */
export function editLineup(D, cfg, side, order, impact) {
  const s = cfg.sides[side], team = D.teams[s.team];
  const { plan, filled } = data.autoPlan(D, team, order, impact || null);
  return { ...cfg, sides: { ...cfg.sides, [side]: { team: s.team, lineup: { ...s.lineup, order: order.slice(0, 11), impact: impact || null, plan, edited: true, filled } } } };
}
/** where a match is, as the model sees it: the host country (ODIs and Tests) and which side is at home */
export function place(D, cfg) {
  const A = D.teams[cfg.sides.A.team], B = D.teams[cfg.sides.B.team];
  return { host: data.hostCountry(D, cfg.ground), home: data.homeSide(D, cfg.ground, A, B) };
}
/** the bowling a side takes into this match. A Test attack bowls as sides bowl in that part of the world. */
export function planAt(D, cfg, side) {
  const L = cfg.sides[side].lineup;
  if (D.fmt !== 'test') return L.plan;
  const at = place(D, cfg);
  return data.groundPlan(D, L.plan, at.host, at.home === side);
}

/** the engine's own description of the match */
export function buildSetup(D, cfg, control) {
  const A = cfg.sides.A, B = cfg.sides.B, isT20 = D.fmt === 't20', at = place(D, cfg);
  const where = (side) => (D.fmt === 'test' ? { country: at.host, home: at.home === side } : null);
  const s = { A: data.sideSpec(D, D.teams[A.team], A.lineup, where('A')), B: data.sideSpec(D, D.teams[B.team], B.lineup, where('B')), first: cfg.first, seed: cfg.seed,
    venue: cfg.ground.venue || null, home: at.home };
  const c = cfg.conditions || {}, cond = {};
  for (const k of Object.keys(c)) if (c[k] && c[k] !== 'normal') cond[k] = c[k];
  if (Object.keys(cond).length) s.conditions = cond;
  if (isT20) s.env = cfg.env;
  else {
    if (!s.venue && cfg.ground.country) s.country = cfg.ground.country;
    else if (!s.venue) s.country = '_default';
    if (cfg.toss && cfg.toss.chose) s.toss = cfg.toss.chose;             // what the winner of the toss chose, where there was a toss
    if (D.fmt === 'test') { const t = data.TEST_TIME.find((x) => x.key === cfg.time); if (t && t.overs) s.overs = t.overs; }
  }
  s.control = control || controlOf(cfg);
  return s;
}
function controlOf(cfg) {
  const mine = (side) => cfg.user === 'both' || cfg.user === side, h = { ...HANDS, ...(cfg.hands || {}) };
  const of = (side) => (mine(side) ? { bowl: h.bowl ? 'auto' : 'manual', bat: h.bat ? 'auto' : 'manual', declare: h.declare ? 'auto' : 'manual', followOn: h.declare ? 'auto' : 'manual' } : {});
  return { A: of('A'), B: of('B') };
}
/** the match before a ball is bowled with either side batting first after `won` took the toss, for the toss screen: { A, B } states to forecast */
export function tossStates(D, cfg, won) {
  const out = {};
  // each is the match exactly as the game would begin it, the captain's own hands included: its forecast is then the
  // forecast the scoreboard opens on
  for (const first of ['A', 'B']) out[first] = new Match(D.P, buildSetup(D, { ...cfg, first, toss: { how: 'coin', won, chose: first === won ? 'bat' : 'bowl' } })).start().snapshot();
  return out;
}
/** Tests: what captains who win the toss do in that country, as the model has it. { p: the share who bat first, bat:
    what this one does (a draw from that share, fixed by the match's seed) }, or null where the model has no such figure. */
export function tossHabit(D, cfg) {
  if (!D.P.toss) return null;
  const p = new Match(D.P, buildSetup(D, cfg, {})).tossBat();
  return { p, bat: makeRng((cfg.seed ^ 0x51ed270b) >>> 0)() < p };
}

// ---------------------------------------------------------------- the match in play
export class Game {
  constructor(D, cfg) {
    this.D = D; this.cfg = cfg; this.id = cfg.id;
    this.match = new Match(D.P, buildSetup(D, cfg));
    this.match.log = true;
    this.feed = []; this.hist = []; this.snaps = []; this.last = null; this.pick = null; this.pickKey = ''; this.picked = false;
    this.rev = 0; this.seq = 0; this.fid = 0; this.ovSeen = {}; this.lastSnap = -1; this.saved = 0; this.foSaid = false;
    this.day = {};                // by innings: what the hidden draws have been worth over the balls bowled
    this.opening = null;          // the forecast the toss was decided on, where it was counted in full: { rev, fc }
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

  /** what the hidden draws were worth on one ball, added to the innings' running count (all of them, and each part) */
  dayAdd(I, e) {
    if (!e.p || !e.day || I.sup) return;
    const w = V.dayWorth(this.D.P, e.p, e.day), d = this.day[I.k] || (this.day[I.k] = { runs: 0, wk: 0, n: 0, parts: e.day.map(() => [0, 0]) });
    d.runs += w.all.runs; d.wk += w.all.wicket; d.n++;
    w.parts.forEach((x, i) => { d.parts[i][0] += x.runs; d.parts[i][1] += x.wicket; });
  }
  /** the same, innings by innings, for the page */
  dayRows() {
    const out = [];
    const m = this.match, nth = (I) => (m.innings.filter((x) => !x.sup && x.bat === I.bat && x.k <= I.k).length === 1 ? '1st' : '2nd');
    for (const I of m.innings) {
      const d = this.day[I.k];
      if (!I.sup && d && d.n) out.push({ k: I.k, side: I.bat, label: `${V.teamOf(this.D, m, I.bat).short}${m.P.isTest ? ` ${nth(I)}` : ''}`, runs: d.runs, wk: d.wk, n: d.n, parts: d.parts });
    }
    return out;
  }
  say(item) { item.id = ++this.fid; this.feed.push(item); if (this.feed.length > FEED_MAX) this.feed.splice(0, this.feed.length - FEED_KEEP * 2); return item; }

  /** take in whatever the engine did since the last look */
  after() {
    const m = this.match, evs = m.events;
    m.events = [];
    for (const e of evs) this.absorb(e);
    const n = m.need, I = m.cur;
    // the choice on offer is the model's own until the captain makes another
    const key = n && I ? (n.what === 'bowler' ? `w:${I.k}:${I.o}` : n.what === 'batter' ? `b:${I.k}:${I.wk}` : '') : '';
    if (!key) { this.pick = null; this.pickKey = ''; this.picked = false; }
    else if (key !== this.pickKey || this.pick == null || (n.what === 'bowler' ? !!m.bowlerBar(I, this.pick) : n.options.indexOf(this.pick) < 0)) {
      this.pick = n.what === 'bowler' ? this.defaultBowler() : n.model;
      this.pickKey = key;
      this.picked = false;                                 // nobody has chosen yet: the man on offer is the model's
    }
    this.rev++;
  }
  absorb(e) {
    const m = this.match, fmt = this.D.fmt;
    if (e.t === 'innings') {
      // the follow-on, when the model's captain had the say (a captain's own choice is put down when he makes it)
      if (e.k === 3 && m.foAsk && !this.foSaid) { this.foSaid = true; this.say({ t: 'fo', side: m.first, enforce: m.foAsk.enforced, lead: m.foAsk.lead, p: m.foAsk.p, auto: true }); }
      return this.say({ t: 'inn', k: e.k, bat: e.bat, target: e.target, sup: e.sup, fo: e.followOn });
    }
    if (e.t === 'over') return this.say({ t: 'ov', k: e.k, o: e.o, j: e.bowler, manual: e.manual, p: e.p == null ? null : e.p, model: e.manual && e.model != null && e.model !== e.bowler ? e.model : null });
    if (e.t === 'in') return this.say({ t: 'in', k: e.k, m: e.man, manual: e.manual, p: e.p == null ? null : e.p, due: e.due != null && e.due !== e.man ? e.due : null, model: e.manual && e.model != null && e.model !== e.man ? e.model : null });
    if (e.t === 'declared') return this.say({ t: 'dec', k: e.k, bat: e.bat, s: e.score, w: e.wk, manual: e.manual, p: e.p, agreed: e.agreed });
    if (e.t === 'hint') return this.say({ t: 'hint', k: e.k, bat: e.bat, s: e.score, w: e.wk, p: e.p });     // the model's captain would have declared: the captain was asked earlier and batted on
    if (e.t === 'end') { this.overEnd(m.innings[e.k - 1]); return this.say({ t: 'end', k: e.k, bat: e.bat, how: e.how, s: e.score, w: e.wk, legal: e.legal }); }
    if (e.t === 'result') { this.final(); return this.say({ t: 'res', text: V.resultText(this.D, m) }); }
    if (e.t !== 'ball') return null;
    const I = m.innings[e.k - 1], it = { t: 'b', k: e.k, o: e.o, n: e.n, cls: e.cls, runs: e.runs, batr: e.batr, gone: e.gone, stk: e.stk, j: e.bowler, free: e.free && !m.P.isTest, s: e.score, w: e.wk };
    const prevFow = I.fow.length > (e.gone ? 1 : 0) ? I.fow[I.fow.length - (e.gone ? 2 : 1)] : [0, 0, 0, -1, 0, 0];
    // a stand's balls are the balls its two men faced: no-balls count, wides do not
    if (e.gone) { const v = e.victim; Object.assign(it, { v, vr: I.runs[v], vb: I.bf[v], v4: I.f4[v], v6: I.s6[v], pr: e.score - prevFow[0], pb: I.legal + I.exNb - prevFow[5], ao: I.wk >= I.allOut ? 1 : 0 }); }
    this.say(it);
    this.last = { ...e, day: null, seq: ++this.seq };
    this.dayAdd(I, e);
    // landmarks
    const after = I.runs[e.stk], before = after - e.batr;
    for (const x of BAT_MARKS) if (before < x && after >= x) this.say({ t: 'ms', kind: 'bat', k: e.k, m: e.stk, mark: x, bf: I.bf[e.stk], f4: I.f4[e.stk], s6: I.s6[e.stk] });
    if (!I.sup) for (const x of TEAM_MARKS[fmt]) if (e.score - e.runs < x && e.score >= x) this.say({ t: 'ms', kind: 'team', k: e.k, bat: I.bat, mark: x, legal: I.legal, w: I.wk });
    if (!e.gone && e.nst >= 0) { const pr = e.score - prevFow[0]; for (const x of PART_MARKS) if (pr - e.runs < x && pr >= x) this.say({ t: 'ms', kind: 'part', k: e.k, mark: x, a: e.stk, b: e.nst, wk: I.wk + 1 }); }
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

  // ------------------------------------------------------------ who bowls, and who comes in
  /** the bowler the captain is offered: the one the model's own captain is about to name */
  defaultBowler() {
    const m = this.match, I = m.cur, n = m.need;
    if (!I) return null;
    if (n && n.what === 'bowler' && n.model >= 0 && !m.bowlerBar(I, n.model)) return n.model;
    for (const x of m.bowlerOdds()) if (!m.bowlerBar(I, x.j)) return x.j;
    const F = m.sides[I.fld];
    for (let j = F.n - 1; j >= 0; j--) if (!m.bowlerBar(I, j)) return j;
    return null;
  }
  /** everyone who could be given the over: what the model's captain makes of each, and what the model expects of one
      ball from him to each of the two batters */
  bowlerSheet() {
    const m = this.match, I = m.cur, D = this.D, P = m.P;
    if (!I || I.end) return [];
    const F = m.sides[I.fld], odds = m.bowlerOdds(), rows = [], n = m.need && m.need.what === 'bowler' ? m.need : null;
    // as a bowling card lists them: the men who have bowled this innings in the order they came on; then the rest of
    // the attack, the man the model's captain is likeliest to turn to first; then anyone else who could turn his arm over
    const first = new Map();
    for (const ov of I.overs || []) if (!first.has(ov.b)) first.set(ov.b, ov.o);
    if (I.bowler >= 0 && !first.has(I.bowler)) first.set(I.bowler, I.o);
    const load = (j) => { const k = F.plan.men.indexOf(j); return k >= 0 ? F.plan.q[k].reduce((a, x) => a + x, 0) : -1; };
    const often = (j) => { const od = odds.find((x) => x.j === j); return od ? od.p : 0; };
    const all = []; for (let j = 0; j < F.n; j++) all.push(j);
    all.sort((a, b) => (first.has(a) ? 0 : 1) - (first.has(b) ? 0 : 1)
      || (first.has(a) ? first.get(a) - first.get(b) : (load(b) >= 0) - (load(a) >= 0) || often(b) - often(a) || load(b) - load(a)) || a - b);
    for (const j of all) {
      const pk = F.plan.men.indexOf(j), line = V.bowlerLine(D, m, I, j), od = odds.find((x) => x.j === j);
      const row = { ...line, bar: m.bowlerBar(I, j), usual: pk >= 0 ? F.plan.q[pk].slice() : null, share: V.usualShare(m, I, j), state: V.bowlerState(m, I, j),
        model: od ? od.p : 0, isModel: !!n && j === n.model, isPick: !!n && j === this.pick, on: j === I.bowler, vs: [] };
      row.left = P.cap ? P.cap - I.bOvers[j] : null;
      for (const b of [I.stk, I.nst]) if (b >= 0) { const e = V.matchup(m, b, j); if (e) row.vs.push({ m: b, short: V.shortName(D, m, I.bat, b), runs: e.runs, wicket: e.wicket, four: e.four, six: e.six, dot: e.dot }); }
      rows.push(row);
    }
    // the captain's odds as they are written: whole per cent that add up to a hundred over the men he could turn to
    V.wholeShares(rows.map((r) => (r.bar ? 0 : r.model))).forEach((t, i) => { rows[i].pct = rows[i].bar ? '' : (t || '0%'); });
    return rows;
  }
  /** the men who could come in at this wicket, as the order lists them, with the chance the model gives each (null where it keeps to the order) */
  batterSheet() {
    const m = this.match, I = m.cur, D = this.D, n = m.need;
    if (!I || !n || n.what !== 'batter') return this.toCome();
    const rows = n.options.map((x) => {
      const od = n.odds ? n.odds.find((q) => q.m === x) : null, id = V.idOf(m, I.bat, x), p = D.players[id] || {};
      return { m: x, id, name: V.fullName(D, m, I.bat, x), short: V.shortName(D, m, I.bat, x), hand: m.sides[I.bat].left[x] ? 'L' : 'R', rated: data.ratedBat(D, id), ba: p.ba || null,
        model: od ? od.p : null, isModel: x === n.model, isDue: x === n.due, isPick: x === this.pick };
    });
    if (n.odds) V.wholeShares(rows.map((r) => r.model || 0)).forEach((t, i) => { rows[i].pct = rows[i].model != null ? (t || '0%') : ''; });
    return rows;
  }
  /** the men still to bat, as the order lists them: who they are, with no choice being made */
  toCome() {
    const m = this.match, I = m.cur, D = this.D;
    if (!I || I.end) return [];
    return m.waiting().map((x, i) => {
      const id = V.idOf(m, I.bat, x), p = D.players[id] || {};
      return { m: x, id, name: V.fullName(D, m, I.bat, x), short: V.shortName(D, m, I.bat, x), hand: m.sides[I.bat].left[x] ? 'L' : 'R', rated: data.ratedBat(D, id), ba: p.ba || null,
        model: null, isModel: false, isDue: i === 0, isPick: false, pct: '' };
    });
  }
  setPick(x) {
    const m = this.match, n = m.need;
    if (!n) return false;
    if (n.what === 'bowler' ? !!m.bowlerBar(m.cur, x) : (n.what !== 'batter' || n.options.indexOf(x) < 0)) return false;
    this.pick = x; this.picked = true; this.rev++;
    return true;
  }
  /** put the chosen man on, or send the chosen man in */
  commit() {
    const m = this.match, n = m.need;
    if (!n) return;
    if (n.what === 'bowler') m.chooseBowler(this.pick != null && !m.bowlerBar(m.cur, this.pick) ? this.pick : this.defaultBowler());
    else if (n.what === 'batter') m.chooseBatter(n.options.indexOf(this.pick) >= 0 ? this.pick : n.model);
    else return;
    this.after();
  }
  /** a decision is waiting and the captain is skipping ahead: the model's own captain takes it, and any bowling change or
      new batter that follows before the next ball. A declaration or a follow-on he takes only when it is the one waiting
      or `all` is set (the match is being played out to its end); otherwise it is left to wait for the captain. */
  autoDecide(all) {
    const m = this.match;
    if (!m.need) return;
    const side = m.need.side, saved = { ...m.ctl[side] }, big = !!all || this.held();
    if (m.need.what === 'followon') { this.foSaid = true; this.say({ t: 'fo', side, enforce: !!m.need.model, lead: m.need.lead, p: m.need.p, auto: true }); }
    m.setControl(side, big ? { bowl: 'auto', bat: 'auto', followOn: 'auto', declare: 'auto' } : { bowl: 'auto', bat: 'auto' });
    m.ctl[side] = saved;
    this.after();
  }
  followOn(enforce) {
    const m = this.match;
    if (!m.need || m.need.what !== 'followon') return;
    this.foSaid = true;
    this.say({ t: 'fo', side: m.need.side, enforce: !!enforce, lead: m.need.lead, p: m.need.p, model: !!m.need.model });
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
  /** the model's captain would declare here; this one bats on */
  batOn() {
    const m = this.match, n = m.need, I = m.cur;
    if (!n || n.what !== 'declare') return false;
    this.say({ t: 'baton', k: I.k, bat: I.bat, s: I.score, w: I.wk, p: n.p });
    m.batOn();
    this.after();
    return true;
  }
  /** hand the bowling changes, the batting order or the declarations to the model's captain, or take them back */
  setHands(patch) {
    this.cfg = { ...this.cfg, hands: { ...HANDS, ...this.cfg.hands, ...patch } };
    const ctl = controlOf(this.cfg);
    for (const side of ['A', 'B']) if (this.isUser(side)) this.match.setControl(side, ctl[side]);
    this.after();
  }

  // ------------------------------------------------------------ playing
  mark(kind) { const I = this.match.cur; return { kind, long: kind !== 'ball' && kind !== 'over', k: I ? I.k : 0, wk: I ? I.wk : 0, until: I && NOVERS[kind] ? (Math.floor(I.legal / 6) + NOVERS[kind]) * 6 : 0, n: 0 }; }
  /** a decision only its captain can take: nothing but a skip to the end of the match goes past it */
  held() { const n = this.match.need; return !!n && (n.what === 'followon' || n.what === 'declare'); }
  /** one step of a run begun with mark(): a decision taken if one is waiting, then a ball. Returns { ev, stop }. */
  tick(mark) {
    const m = this.match;
    if (m.done) return { ev: null, stop: true };
    if (m.need) {
      if (this.held() && mark.kind !== 'match') return { ev: null, stop: true };
      // the choice on show is confirmed by the first step; after that a skip leaves every call to the model's captain
      if (!this.held() && !(mark.long && mark.n > 0)) this.commit(); else this.autoDecide(mark.kind === 'match');
      if (m.done || m.need) return { ev: null, stop: true };
    }
    // only on the way to the end of the match does the model's captain also decide when this side declares; any other
    // skip stops at the over he would call them in, and asks
    const I0 = m.cur, lend = mark.kind === 'match' && I0 && m.ctl[I0.bat].declare === 'manual' ? m.ctl[I0.bat] : null;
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
    if (this.held()) return true;
    if (!mark.long && m.need) return true;                        // a ball or an over at a time: every choice is the captain's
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
  /** The forecast on the scoreboard has finished counting. Where the story has a point for this very moment, that
      point is this forecast: one moment, one figure. True if the story took it. */
  noteLive(f) {
    const m = this.match, I = m.cur, x = this.clock();
    if (m.done || !f || x !== this.lastSnap || (I && (I.sup || I.lio !== 0 || I.step !== 0))) return false;
    const at = this.snaps.findIndex((q) => q.x === x);
    if (at >= 0) this.snaps.splice(at, 1);
    return this.record(x, f);
  }
  /** the next moment of the story to be forecast behind the play. The one the scoreboard is counting is left to it. */
  nextSnap() {
    const x = this.clock(), done = this.match.done;
    return this.snaps.find((q) => done || q.x !== x) || null;
  }
  /** a forecast for the state at x has come back. The fuller count of a moment is the one kept. True if it was taken. */
  record(x, f) {
    const pt = { x, A: f.A, B: f.B, draw: f.draw, tie: f.tie, n: f.n }, at = this.hist.findIndex((h) => h.x >= x);
    if (at >= 0 && this.hist[at].x === x) { if (this.hist[at].final || this.hist[at].n > f.n) return false; this.hist[at] = pt; }
    else if (at < 0) this.hist.push(pt); else this.hist.splice(at, 0, pt);
    return true;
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
    return { v: GAME_V, build: buildOf(this.D), id: this.id, at: Date.now(), cfg: this.cfg, match: this.match.toJSON(), feed: this.feed.slice(-FEED_KEEP), hist: this.hist, pick: this.pick, picked: !!this.picked, pickKey: this.pickKey, seq: this.seq, fid: this.fid,
      ovSeen: this.ovSeen, lastSnap: this.lastSnap, day: this.day, foSaid: this.foSaid, sum: this.summary() };
  }
  static fromJSON(D, j) {
    if (!j || j.v !== GAME_V || j.cfg.fmt !== D.fmt) throw new Error('not a saved match of this kind');
    // a match is played on one build of the models: its hidden draws and its odds mean nothing on another
    if ((j.build || null) !== buildOf(D)) throw new Error('that saved match was played on another build of the models');
    const g = new Game(D, j.cfg);
    g.match = Match.fromJSON(D.P, j.match);
    g.match.log = true; g.match.events = [];
    g.feed = j.feed || []; g.hist = j.hist || []; g.pick = j.pick == null ? null : j.pick; g.picked = !!j.picked; g.pickKey = j.pickKey || ''; g.seq = j.seq || 0; g.fid = j.fid || g.feed.length;
    g.ovSeen = j.ovSeen || {}; g.lastSnap = j.lastSnap == null ? -1 : j.lastSnap; g.day = j.day || {}; g.foSaid = !!j.foSaid;
    const I = g.match.cur;
    if (I) I.ovBalls = I.ovBalls || [];
    g.after();
    return g;
  }
}

/** which build of the models a format's data came from */
export const buildOf = (D) => (D && D.game && D.game.meta && D.game.meta.build) || null;

// ---------------------------------------------------------------- the copy kept on this device
function ls() { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } }
export function saveGame(game) { try { const s = ls(); if (s) s.setItem(SAVE_KEY, JSON.stringify(game)); game.saved = game.rev; return true; } catch { return false; } }
/** the saved match, if there is one this version of the game can read (one kept from older models is dropped) */
export function readSave() {
  try {
    const s = ls(), v = s && s.getItem(SAVE_KEY), j = v ? JSON.parse(v) : null;
    if (j && (j.v !== GAME_V || !j.cfg || !j.match)) { s.removeItem(SAVE_KEY); return null; }
    return j;
  } catch { return null; }
}
export function clearSave() { try { const s = ls(); if (s) s.removeItem(SAVE_KEY); } catch { /* nothing to clear */ } }

// What the page shows of a match, worked out from the engine's state: names, score lines, scorecards, commentary and
// the numbers behind the charts. No DOM and no opinions: every figure here is either the scorebook or the model's.

import { NC, WIDE, NOBALL, BYES, WICKET, RUNOUT, bl, phaseOf } from './engine.js';
import { expected } from './explain.js';
import * as data from './data.js';

const other = (k) => (k === 'A' ? 'B' : 'A');
export const oversText = (legal) => `${Math.floor(legal / 6)}.${legal % 6}`;
export const oversShort = (legal) => (legal % 6 === 0 ? String(legal / 6) : oversText(legal));
/** the ball something happened on, as scorers write it: the last ball of the 56th over is 55.6, never 56.0 */
export const ballAt = (n) => (n > 0 ? `${Math.floor((n - 1) / 6)}.${((n - 1) % 6) + 1}` : '0.0');
export const rate = (runs, legal) => (legal > 0 ? runs * 6 / legal : 0);
export const fx = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '-');
export const pct = (p, d = 0) => `${(100 * p).toFixed(d)}%`;
export const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];
export const ordinal = (n) => ORD[n] || `${n}th`;

// ---------------------------------------------------------------- people
export function idOf(match, side, m) { return match.sides[side].ids[m]; }
export function fullName(D, match, side, m) { return data.playerName(D, idOf(match, side, m)); }
const SHORTS = new WeakMap();
/** a surname where that is enough in this match; the whole name where two men in it share one ("AR Patel to Urvil Patel") */
export function shortName(D, match, side, m) {
  let c = SHORTS.get(match);
  if (!c) { c = data.shortNames(D, [...match.sides.A.ids, ...match.sides.B.ids]); SHORTS.set(match, c); }
  const id = idOf(match, side, m);
  return c.get(id) || data.surname(D, id);
}
export function teamOf(D, match, side) {
  const t = D.teams[match.sides[side].name];
  return { name: match.sides[side].name, short: (t && t.short) || match.sides[side].name.slice(0, 3).toUpperCase() };
}

// ---------------------------------------------------------------- the innings in words
export function inningsLabel(D, match, I) {
  const t = teamOf(D, match, I.bat);
  if (I.sup) return `${t.short} super over`;
  if (!match.P.isTest) return t.name;
  return `${t.name}, ${match.innings.filter((x) => x.bat === I.bat && x.k <= I.k).length === 1 ? 'first' : 'second'} innings`;
}
/** the chances of each result as whole percentages that add up to 100, with "<1%" and ">99%" for what is small but alive.
 *  f: { A, B, draw, tie } as shares of one. Returns text for A, B and the middle (draw and tie together); the middle
 *  takes a share only when it is worth showing (half a point or more). */
export function shares(f) {
  const mid0 = (f.draw || 0) + (f.tie || 0), hasMid = mid0 >= 0.005;
  const raw = [f.A || 0, hasMid ? mid0 : 0, f.B || 0], tot = raw[0] + raw[1] + raw[2] || 1;
  const v = raw.map((x) => (100 * x) / tot), out = v.map(Math.floor);
  const order = [0, 2, 1].sort((a, b) => (v[b] - out[b]) - (v[a] - out[a]));
  for (let i = 0, left = 100 - out[0] - out[1] - out[2]; left > 0; i++, left--) out[order[i % 3]]++;
  const text = (i) => (out[i] === 0 && v[i] > 0.0001 ? '<1%' : out[i] === 100 && v[i] < 99.9999 ? '>99%' : `${out[i]}%`);
  return { A: text(0), mid: !hasMid && mid0 > 0.000001 ? '<1%' : text(1), B: text(2), hasMid, n: out };
}
/** Figures that add up as written. Each value is rounded to `unit` and the odd units go to the largest remainders, so
    the lot comes to `total` (their own sum, unless told) rounded the same way: whoever adds the row up gets the figure
    beside it. Returns whole numbers of units. */
export function apportion(vals, unit = 1, total) {
  const T = Math.round((total == null ? vals.reduce((a, b) => a + b, 0) : total) / unit);
  const q = vals.map((v) => v / unit), out = q.map((v) => Math.floor(v + 1e-9));
  let left = T - out.reduce((a, b) => a + b, 0);
  const order = q.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0 && k < order.length; k++, left--) out[order[k][1]]++;
  for (let k = order.length - 1; left < 0 && k >= 0; k--, left++) out[order[k][1]]--;
  return out;
}
/** Chances that share out one whole (the men a captain could turn to) in whole per cent that add up to a hundred;
    never a chance rounded to nothing or to a certainty: "<1%", ">99%". */
export function wholeShares(ps) {
  const tot = ps.reduce((a, b) => a + b, 0);
  if (!(tot > 0)) return ps.map(() => '');
  return apportion(ps.map((p) => p / tot), 0.01, 1).map((u, i) => (u === 0 && ps[i] > 0 ? '<1%' : u === 100 && ps[i] / tot < 0.99995 ? '>99%' : `${u}%`));
}
/** tenths of a per cent as text: "28.4", and "<0.1" for a chance that is there but too small to write */
export const tenths = (u, p) => (u === 0 && p > 0 ? '<0.1' : (u / 10).toFixed(1));
export function scoreText(I) { return I.wk >= I.allOut ? String(I.score) : `${I.score}/${I.wk}`; }
export function scoreFull(match, I) {
  const dec = I.end === 'declared' ? ' dec' : '';
  return `${I.wk >= I.allOut ? I.score : `${I.score}/${I.wk}`}${dec}`;
}
/** every innings so far as { side, k, text, overs, live } */
export function scoreLines(D, match) {
  return match.innings.map((I) => ({ side: I.bat, k: I.k, sup: I.sup, text: scoreFull(match, I), overs: oversShort(I.legal), live: I === match.cur, short: teamOf(D, match, I.bat).short }));
}

/** the clock of a Test in familiar units. The model has no days or sessions, only overs of the match: these are 90 a
    day and 30 a session, for bearings. */
export function testClock(match) {
  const ov = match.balls / 6, day = Math.min(5, Math.floor(ov / 90) + 1), inDay = ov - (day - 1) * 90;
  return { overs: ov, day, session: Math.min(3, Math.floor(inDay / 30) + 1), inDay, left: Math.max(0, match.avail - ov), avail: match.avail };
}

/** what the batting side needs, or where the match stands: { head, tail } short lines for the scoreboard */
export function situation(D, match, { xray = false } = {}) {
  const I = match.cur, P = match.P;
  if (match.done) return { head: resultText(D, match), tail: '' };
  if (match.need && match.need.what === 'followon') return { head: `${teamOf(D, match, match.need.side).short} lead by ${match.need.lead}`, tail: 'The follow-on is theirs to enforce' };
  if (!I) return { head: '', tail: '' };
  const bat = teamOf(D, match, I.bat), ballsLeft = I.maxOvers < 1e6 ? I.maxOvers * 6 - I.legal : null;
  if (I.sup) return I.target ? { head: `${bat.short} need ${I.target - I.score} from ${plural(ballsLeft, 'ball')}`, tail: 'Super over' } : { head: 'Super over', tail: `${plural(ballsLeft, 'ball')} left` };
  if (!P.isTest) {
    if (I.target === null) return { head: I.legal ? `Run rate ${fx(rate(I.score, I.legal), 2)}` : 'First ball to come', tail: `${oversShort(ballsLeft)} overs left` };
    const need = I.target - I.score;
    return { head: `${bat.short} need ${need} from ${plural(ballsLeft, 'ball')}`, tail: `Required rate ${fx(need * 6 / Math.max(ballsLeft, 1), 2)}` };
  }
  const lead = I.lead0 + I.score, c = testClock(match);
  const tail = xray ? `${fx(c.left, 0)} overs left in the match` : `Day ${c.day}, match over ${Math.floor(c.overs) + 1}`;
  if (I.inn === 4) return { head: `${bat.short} need ${I.target - I.score} to win`, tail };
  if (I.inn === 1) return { head: I.legal ? `Run rate ${fx(rate(I.score, I.legal), 2)}` : 'First ball to come', tail };
  return { head: lead === 0 ? 'Scores level' : `${bat.short} ${lead > 0 ? 'lead' : 'trail'} by ${Math.abs(lead)}`, tail };
}

/** the result in words; `brief` for a line with little room: the short name, and nothing of the balls to spare */
export function resultText(D, match, brief = false) {
  const r = match.result;
  if (!r) return '';
  if (r.by === 'draw') return 'Match drawn';
  if (r.by === 'tie') return 'Match tied';
  const w = teamOf(D, match, r.winner)[brief ? 'short' : 'name'];
  if (brief) return r.by === 'superover' || r.by === 'superover-toss' ? `Tied: ${w} won the super over` : r.by === 'innings' ? `${w} won by an innings and ${r.margin}` : `${w} won by ${plural(r.margin, r.by === 'runs' ? 'run' : 'wicket')}`;
  if (r.by === 'superover') return `Tied. ${w} won the super over`;
  if (r.by === 'superover-toss') return `Tied, and the super over too. ${w} take it on the model's coin`;
  if (r.by === 'innings') return `${w} won by an innings and ${plural(r.margin, 'run')}`;
  if (r.by === 'runs') return `${w} won by ${plural(r.margin, 'run')}`;
  const left = r.ballsLeft != null && r.ballsLeft > 0 ? ` with ${plural(r.ballsLeft, 'ball')} to spare` : '';
  return `${w} won by ${plural(r.margin, 'wicket')}${left}`;
}

// ---------------------------------------------------------------- the two at the crease, and the bowler
/** how settled the model thinks a batter is: which of its balls-faced steps he is on */
export function settled(P, bf) {
  const edges = P.bfEdges, k = bl(edges, bf), lo = edges[k], hi = edges[k + 1];
  return { step: k, steps: edges.length, frac: k / (edges.length - 1), lo, hi: hi == null ? null : hi - 1, early: bf < P.earlyBf,
    text: hi == null ? `${lo}+ balls` : (hi - lo === 1 ? plural(lo, 'ball') : `${lo}–${hi - 1} balls`) };
}
export function batterLine(D, match, I, m) {
  const out = I.out[m];
  return { m, id: idOf(match, I.bat, m), name: fullName(D, match, I.bat, m), short: shortName(D, match, I.bat, m), runs: I.runs[m], bf: I.bf[m], f4: I.f4[m], s6: I.s6[m],
    sr: I.bf[m] ? 100 * I.runs[m] / I.bf[m] : null, out, by: out === 1 ? shortName(D, match, I.fld, I.outBy[m]) : null, batted: !!I.batted[m],
    onStrike: m === I.stk, atCrease: !out && I.batted[m] && (m === I.stk || m === I.nst), hand: match.sides[I.bat].left[m] ? 'L' : 'R', rated: data.ratedBat(D, idOf(match, I.bat, m)) };
}
export function bowlerLine(D, match, I, j) {
  const F = match.sides[I.fld], balls = I.bBalls[j];
  return { j, id: F.ids[j], name: fullName(D, match, I.fld, j), short: shortName(D, match, I.fld, j), balls, overs: oversText(balls), maidens: I.bMaid[j], runs: I.bRuns[j], wk: I.bWk[j],
    wd: I.bWd[j], nb: I.bNb[j], econ: balls ? I.bRuns[j] * 6 / balls : null, spin: !!F.spin[j], kind: data.bowlKind(D, F.ids[j]), started: I.bOvers[j], rated: data.ratedBowl(D, F.ids[j]) };
}
/** the stand in progress. Its balls are the balls its two men have faced: no-balls count, wides do not. */
export function partnership(I) {
  const last = I.fow.length ? I.fow[I.fow.length - 1] : [0, 0, 0, -1, 0, 0];
  return { runs: I.score - last[0], balls: I.legal + I.exNb - last[5], wicket: I.wk + 1 };
}
export function crease(D, match) {
  const I = match.cur;
  if (!I) return null;
  const P = match.P, men = [I.stk, I.nst].filter((m) => m >= 0).map((m) => ({ ...batterLine(D, match, I, m), settled: settled(P, I.bf[m]) }));
  return { men, bowler: I.bowler >= 0 ? bowlerLine(D, match, I, I.bowler) : null, last: I.prev >= 0 ? bowlerLine(D, match, I, I.prev) : null, part: partnership(I),
    over: I.o, ball: I.lio, tokens: I.ovBalls.slice(), phase: phaseName(P, I), free: I.free && !P.isTest };
}
export function phaseName(P, I) {
  if (I.sup) return 'Super over';
  // Tests: the model has three ages of ball (under 20 overs, 20 to 54, 55 and over), and the age is what a captain watches
  if (P.isTest) { const age = I.o % 80; return I.ph === 0 ? (age ? `New ball (${age} ${age === 1 ? 'over' : 'overs'} old)` : 'New ball') : I.ph === 1 ? `Ball ${age} overs old` : `Old ball (${age} overs)`; }
  // one-day cricket has the same three passages as a T20: overs 1 to 10, 11 to 40 and 41 to 50
  return ['Powerplay', 'Middle overs', 'Death overs'][I.ph];
}

// ---------------------------------------------------------------- scorecards
export function scorecard(D, match, I) {
  const S = match.sides[I.bat], F = match.sides[I.fld];
  const bat = I.came.map((m) => {            // in the order they came in, which the model may have changed from the one listed
    const b = batterLine(D, match, I, m);
    b.how = b.out === 1 ? `out to ${b.by}` : (b.out === 2 ? 'run out' : (I.end || match.done ? 'not out' : 'batting'));
    if (!b.out && !I.sup && I.wk >= I.allOut && (m === I.came[0] || m === I.came[1])) b.how = 'not out: carried his bat';
    return b;
  });
  const dnb = I.order.filter((m) => !I.batted[m]).map((m) => shortName(D, match, I.bat, m));
  const bowl = [];
  for (let j = 0; j < F.n; j++) if (I.bOvers[j] > 0) bowl.push(bowlerLine(D, match, I, j));
  bowl.sort((a, b) => firstOver(I, a.j) - firstOver(I, b.j));
  // the ball a wicket fell on: the one just bowled, or the one being bowled when it fell off a wide or a no-ball
  const fow = I.fow.map(([score, wk, legal, victim, off]) => ({ score, wk, overs: ballAt(legal + (off ? 1 : 0)), name: shortName(D, match, I.bat, victim) }));
  const extras = I.exW + I.exNb + I.exB;
  void S;
  return { label: inningsLabel(D, match, I), bat, dnb, bowl, fow, extras, exW: I.exW, exNb: I.exNb, exB: I.exB, total: scoreFull(match, I), overs: oversShort(I.legal), rr: rate(I.score, I.legal), end: I.end, allOut: I.wk >= I.allOut };
}
function firstOver(I, j) { const o = I.overs.find((x) => x.b === j); return o ? o.o : 1e9; }

// ---------------------------------------------------------------- commentary
const RUNWORD = ['no run', '1 run', '2 runs', '3 runs', 'FOUR', '5 runs', 'SIX'];
/** what happened on a ball, as the scorebook knows it: { text, tone, flag } - the model has classes of outcome, not
    strokes. `flag` is the same in fewer words, for the marker on the scoreboard. */
export function ballText(ev, isTest) {
  const t = ballWords(ev, isTest);
  return { ...t, flag: t.text.replace('. Free hit next', '').replace(', and a RUN OUT', ' · RUN OUT').replace(', and STUMPED off it', ' · STUMPED').replace(', and OUT', ' · OUT') };
}
function ballWords(ev, isTest) {
  const c = ev.cls;
  // a wicket can fall off a ball that does not count: stumped off a wide, or run out off either (the model has a small table for each)
  const lost = ev.gone === 2 ? ', and a RUN OUT' : ev.gone ? (c === WIDE ? ', and STUMPED off it' : ', and OUT') : '';
  if (c === WIDE) return { text: (ev.runs === 1 ? 'wide' : (ev.runs === 5 ? 'five wides' : `wide, and they run ${ev.runs - 1}`)) + lost, tone: lost ? 'wicket' : 'extra' };
  if (c === NOBALL) return { text: 'no-ball' + (ev.batr ? `, ${ev.batr === 4 ? 'FOUR' : ev.batr === 6 ? 'SIX' : ev.batr} off the bat` : '') + lost + (isTest ? '' : '. Free hit next'), tone: lost ? 'wicket' : ev.batr >= 4 ? 'bound' : 'extra' };
  if (c === BYES) return { text: `${plural(ev.runs, 'bye')} or leg-bye${ev.runs === 1 ? '' : 's'}`, tone: 'extra' };
  if (c === WICKET) return { text: 'OUT', tone: 'wicket' };
  if (c === RUNOUT) return { text: 'RUN OUT' + (ev.batr ? `, with ${ev.batr} run` : ''), tone: 'wicket' };
  return { text: RUNWORD[ev.batr], tone: ev.batr === 4 ? 'four' : ev.batr === 6 ? 'six' : (ev.batr ? 'run' : 'dot') };
}
/** a wicket off a ball that does not count comes from a second draw, off a small table of the model's: what it gave
    and how rare that is, or null */
export function secondDraw(P, ev) {
  if (!ev || !ev.gone || ev.cls > NOBALL || !P.lost) return null;
  const p = P.lost[ev.cls][ev.gone === 2 ? 1 : 0];
  if (!(p > 0)) return null;
  const n = 1 / p, step = Math.pow(10, Math.max(0, Math.floor(Math.log10(n)) - 1));
  return { what: ev.gone === 2 ? 'a run out' : 'a stumping', of: ev.cls === WIDE ? 'wide' : 'no-ball', oneIn: Math.round(n / step) * step };
}
export const ballTag = (ev) => `${ev.o}.${ev.n}`;

// ---------------------------------------------------------------- the model's view of a ball
/** the eleven chances laid out as the page shows them: dot, 1, 2, 3, 4, 6, wicket, extras */
export const SHOW = [
  { key: 'dot', label: 'Dot', short: '0', cls: [5] },
  { key: 'r1', label: '1', short: '1', cls: [6] },
  { key: 'r2', label: '2', short: '2', cls: [7] },
  { key: 'r3', label: '3', short: '3', cls: [8] },
  { key: 'r4', label: 'Four', short: '4', cls: [9] },
  { key: 'r6', label: 'Six', short: '6', cls: [10] },
  { key: 'wkt', label: 'Wicket', short: 'W', cls: [WICKET, RUNOUT] },
  { key: 'ext', label: 'Extra', short: 'Ex', cls: [WIDE, NOBALL, BYES] },
];
const SHOW_OF = new Array(NC);
SHOW.forEach((s, i) => s.cls.forEach((c) => { SHOW_OF[c] = i; }));
/** eight widths that sum to 1 */
export function showProbs(p) { return SHOW.map((s) => s.cls.reduce((a, c) => a + p[c], 0)); }
/** The eight bands' chances as the page writes them: per cent to one decimal, and the eight add up to 100.0.
    [{ u: tenths of a per cent, t: "28.4" }] */
export function bandFigures(p8) {
  return apportion(p8, 0.001, 1).map((u, i) => ({ u, t: tenths(u, p8[i]) }));
}
const PART_NAME = { [WIDE]: 'wide', [NOBALL]: 'no-ball', [BYES]: 'byes or leg-byes', [WICKET]: 'out to the bowler', [RUNOUT]: 'run out' };
/** The two bands that hold more than one of the model's eleven outcomes, taken apart: for each, its parts in figures
    that add up to the band's own. p: the eleven chances; figs: bandFigures of them. */
export function bandSplit(p, figs) {
  return SHOW.map((s, i) => ({ s, i })).filter((x) => x.s.cls.length > 1).map(({ s, i }) => {
    const u = apportion(s.cls.map((c) => p[c]), 0.001, figs[i].u * 0.001);
    return { key: s.key, label: s.label, t: figs[i].t, parts: s.cls.map((c, k) => ({ name: PART_NAME[c], t: tenths(u[k], p[c]) })) };
  });
}
/** how often a ball that does not count costs a wicket as well (its second draw): one wide in so many, one no-ball in so many */
export function lostOdds(P) {
  if (!P.lost) return null;
  const one = (a) => { const q = a[0] + a[1]; if (!(q > 0)) return 0; const n = 1 / q, step = Math.pow(10, Math.max(0, Math.floor(Math.log10(n)) - 1)); return Math.round(n / step) * step; };
  return { wide: one(P.lost[WIDE]), noball: one(P.lost[NOBALL]) };
}
/** where a draw u in [0,1) over the model's own order of outcomes falls on the page's order: { seg, x } with x in [0,1) */
export function showDraw(p, u, cls) {
  let before = 0;
  for (let c = 0; c < cls; c++) before += p[c];
  const within = p[cls] > 0 ? Math.min(Math.max((u - before) / p[cls], 0), 0.999999) : 0.5, seg = SHOW_OF[cls];
  let x = 0;
  for (let i = 0; i < seg; i++) x += SHOW[i].cls.reduce((a, c) => a + p[c], 0);
  for (const c of SHOW[seg].cls) { if (c === cls) break; x += p[c]; }
  return { seg, x: x + within * p[cls] };
}
/** runs a ball and wicket chance for a batter against a bowler, as things stand */
export function matchup(match, stk, j) {
  const p = match.probs(stk, j);
  return p ? expected(match.P, p) : null;
}

// ---------------------------------------------------------------- the numbers behind the charts
/** runs after each over of every innings: [{ k, side, pts: [{ o, s, w }], wk: [{ o, s }] }] */
export function worms(match) {
  return match.innings.filter((I) => !I.sup).map((I) => {
    const pts = [{ o: 0, s: 0, w: 0 }];
    for (const ov of I.overs) pts.push({ o: ov.part ? ov.o + Math.max(1, I.legal - ov.o * 6) / 6 : ov.o + 1, s: ov.s, w: ov.k });
    if (I === match.cur && I.lio > 0) pts.push({ o: I.o + I.lio / 6, s: I.score, w: I.wk });
    return { k: I.k, side: I.bat, pts, wk: I.fow.map(([score, , legal]) => ({ o: legal / 6, s: score })) };
  });
}
/** runs and wickets over by over: [{ k, side, bars: [{ o, r, w }] }] */
export function manhattan(match) {
  return match.innings.filter((I) => !I.sup).map((I) => ({ k: I.k, side: I.bat, bars: I.overs.map((ov) => ({ o: ov.o + 1, r: ov.r, w: ov.w, part: ov.part })) }));
}
/** every stand of an innings: [{ wk, runs, balls, a, b, open }] */
export function stands(D, match, I) {
  const out = [], pair = [I.came[0], I.came[1]];
  let ps = 0, pl = 0, nxt = 2;                 // pl: the balls the side had faced when the stand began (no-balls count, wides do not)
  for (const [score, wk, , victim, , faced] of I.fow) {
    out.push({ wk, runs: score - ps, balls: faced - pl, a: shortName(D, match, I.bat, pair[0]), b: pair[1] == null ? '' : shortName(D, match, I.bat, pair[1]), open: false });
    ps = score; pl = faced;
    const at = pair.indexOf(victim);
    pair[at < 0 ? 0 : at] = nxt < I.came.length ? I.came[nxt] : null;
    nxt++;
  }
  if (I.wk < I.allOut && pair[0] != null && pair[1] != null) out.push({ wk: I.wk + 1, runs: I.score - ps, balls: I.legal + I.exNb - pl, a: shortName(D, match, I.bat, pair[0]), b: shortName(D, match, I.bat, pair[1]), open: !I.end });
  return out;
}

/** the match in a few lines: for every innings its two best scores and its two best sets of figures */
export function matchSummary(D, match) {
  return match.innings.filter((I) => !I.sup).map((I) => {
    const F = match.sides[I.fld], bowl = [];
    const bat = I.order.filter((m) => I.batted[m]).map((m) => batterLine(D, match, I, m)).sort((x, y) => y.runs - x.runs || x.bf - y.bf).slice(0, 2);
    for (let j = 0; j < F.n; j++) if (I.bBalls[j] > 0) bowl.push(bowlerLine(D, match, I, j));
    bowl.sort((x, y) => y.wk - x.wk || x.econ - y.econ);
    return { k: I.k, side: I.bat, short: teamOf(D, match, I.bat).short, score: scoreFull(match, I), overs: oversShort(I.legal), allOut: I.wk >= I.allOut, bat, bowl: bowl.slice(0, 2) };
  });
}

// ---------------------------------------------------------------- the hidden day
/** The four parts the hidden draws of a ball come in, as the engine hands them over (Match.dayParts). */
export const DAY_PARTS = [
  { key: 'whole', label: 'The match, the side, the innings', short: 'match and innings' },
  { key: 'passage', label: 'The passage of play', short: 'passage of play' },
  { key: 'bowler', label: 'The bowlers’ days and spells', short: 'bowlers' },
  { key: 'batter', label: 'The batters’ days', short: 'batters' },
];
/** What hidden draws are worth on a ball with chances p: runs off it and wicket chance, all of them together and each
    part's share of that. The chances are a softmax, so the ball without a draw is the ball with each outcome divided
    by its share of the draw. The parts compound, so no part has a worth of its own: each is given its average over
    every order in which the parts could be taken away (a Shapley value), and those add up to the whole exactly.
    parts: lists of eleven log-odds, six at most. */
export function dayWorth(P, p, parts) {
  const n = parts.length, N = 1 << n, runs = new Float64Array(N), wk = new Float64Array(N), q = new Float64Array(NC);
  for (let T = 0; T < N; T++) {             // the ball with only the parts in T left in it
    let t = 0;
    for (let c = 0; c < NC; c++) { let a = 0; for (let i = 0; i < n; i++) if (!(T >> i & 1)) a += parts[i][c]; q[c] = p[c] * Math.exp(-a); t += q[c]; }
    if (!(t > 0)) return { all: { runs: 0, wicket: 0 }, parts: parts.map(() => ({ runs: 0, wicket: 0 })) };
    for (let c = 0; c < NC; c++) q[c] /= t;
    const e = expected(P, q);
    runs[T] = e.runs; wk[T] = e.wicket;
  }
  const fact = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600], out = parts.map(() => ({ runs: 0, wicket: 0 }));
  for (let i = 0; i < n; i++) for (let T = 0; T < N; T++) {
    if (T >> i & 1) continue;
    let size = 0; for (let k = 0; k < n; k++) size += T >> k & 1;
    const w = fact[size] * fact[n - size - 1] / fact[n];
    out[i].runs += w * (runs[T | 1 << i] - runs[T]); out[i].wicket += w * (wk[T | 1 << i] - wk[T]);
  }
  return { all: { runs: runs[N - 1] - runs[0], wicket: wk[N - 1] - wk[0] }, parts: out };
}

/** The Why ledger as it is written: each group's share in hundredths of a run and in tenths of a point of wicket chance,
    rounded as a column so that the rows come to the gap between the first figure and the last. */
export function ledgerRows(ex) {
  const sh = ex.share(), figStart = bandFigures(showProbs(ex.p0)), figNow = bandFigures(showProbs(ex.probs));
  const rows = ex.groups.map((g, i) => i).filter((i) => sh[i]);
  const uR = apportion(rows.map((i) => sh[i].runs), 0.01, Number(ex.now.runs.toFixed(2)) - Number(ex.start.runs.toFixed(2)));
  const uW = apportion(rows.map((i) => sh[i].wicket), 0.001, (figNow[6].u - figStart[6].u) * 0.001);
  const wr = {}; rows.forEach((i, k) => { wr[i] = { runs: uR[k] / 100, wicket: uW[k] / 10 }; });
  return { sh, wr, figStart, figNow };
}
/** The hidden draws in play on one ball. Each has its share of what they do to the ball together (averaged over every
    order they could be added in, with everything else in place), and the shares are written to come to the ledger's own
    row for the hidden day. Returns { live, parts, runs, wicket, total } or null when no draw is in play. */
export function drawShares(P, ex) {
  const live = ex.terms.filter((t) => t.group === 'day'), at = ex.groups.findIndex((g) => g.group === 'day');
  if (!live.length || live.length > 12 || at < 0) return null;
  const w = dayWorth(P, ex.probs, live.map((t) => t.v)), total = ledgerRows(ex).wr[at];
  const uR = apportion(w.parts.map((x) => x.runs), 0.01, total.runs), uW = apportion(w.parts.map((x) => x.wicket), 0.001, total.wicket / 100);
  return { live, parts: w.parts, all: w.all, runs: uR.map((u) => u / 100), wicket: uW.map((u) => u / 10), total };
}
/** the draws that belong to no one ball: in a Test the overs the weather will allow, and what the toss is taken to have been */
export function hidden(match) {
  const P = match.P;
  return { avail: P.isTest ? match.avail : null, availSet: P.isTest && match.setup.overs != null, chose: match.chose, tossTold: !!match.setup.toss };
}
/** what the hidden draws are worth on the ball about to be bowled: { all: {runs, wicket}, parts: [4 of the same] } */
export function dayEffect(match) {
  const I = match.cur;
  if (!I || I.end || I.stk < 0 || I.bowler < 0) return null;
  return dayWorth(match.P, match.probs(), match.dayParts(I, I.stk, I.bowler));
}

// ---------------------------------------------------------------- the model's captain
/** how a bowler stands as the over begins: 'new' to the attack, 'on' (he bowled the over before last from this end,
    with the length of the spell), or 'back' after a rest of so many overs */
export function bowlerState(match, I, j) {
  if (!I.bOvers[j]) return { state: 'new', text: 'yet to bowl' };
  const gap = I.o - I.bSeen[j];
  if (gap === 0) return { state: 'on', spell: I.bL[j], text: 'bowling now' };
  if (gap === 2) return { state: 'on', spell: I.bL[j], text: `${plural(I.bL[j], 'over')} into his spell` };
  return { state: 'back', gap, text: gap <= 1 ? 'bowled the last over' : `${gap - 1} ${gap - 1 === 1 ? 'over' : 'overs'} since his last` };
}
/** a man's usual share of the overs of the phase the innings is in, as the model's captain has it (0 to 1), or null */
export function usualShare(match, I, j) {
  const F = match.sides[I.fld], k = F.plan.men.indexOf(j);
  return F.att && k >= 0 ? F.att.share[phaseOf(match.P, I.o, I.maxOvers)][k] : null;
}
void other;

// ---------------------------------------------------------------- small sums and dates the report cards use
/** Where the true rate could lie when a share p of n matches went one way: Wilson's 95% interval. */
export function wilson(p, n, z = 1.96) {
  const d = 1 + (z * z) / n, c = (p + (z * z) / (2 * n)) / d, h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** '2026-12-29…' as '29 December 2026' */
export const longDate = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : String(d || ''); };

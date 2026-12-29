// The cricket game's engine against the simulators BeatingAnything publishes.
//
// tests/fixtures/cricket/upstream/ holds the two published simulators as they stood at the commit in SOURCE.json.
// With both sides left to the model's captaincy and the same seed, the game's engine has to play the same match:
// the same scorecards for a T20, and for ODIs and Tests the same state, chances and outcome at every ball.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { prepare, Match, NC, WICKET, RUNOUT, WIDE, NOBALL } from '../../app/js/cricket/engine.js';
import { explain } from '../../app/js/cricket/explain.js';
import { rollOnce, newTally, summarise, Roller, histogram } from '../../app/js/cricket/forecast.js';
import { assemble, rolesFor } from '../../app/js/cricket/data.js';

const require = createRequire(import.meta.url);
const IPLSim = require('../fixtures/cricket/upstream/ipl-sim.cjs');
const CricketSim = require('../fixtures/cricket/upstream/cricket-sim.cjs');
const read = (f) => JSON.parse(readFileSync(new URL(`../../app/data/cricket/${f}`, import.meta.url), 'utf8'));

const DATA = {};
function load(fmt) {
  if (!DATA[fmt]) { const raw = read(`${fmt}.params.json`), game = read(`${fmt}.game.json`); DATA[fmt] = { raw, game, P: prepare(raw), D: assemble(fmt, game, raw) }; }
  return DATA[fmt];
}
const other = (k) => (k === 'A' ? 'B' : 'A');

// ------------------------------------------------------------------ sides for the tests
function t20Sides(seed, useSched = true) {
  const { game } = load('t20'), teams = game.teams.filter((t) => t.comp === 'IPL');
  const a = teams[seed % teams.length], b = teams[(seed * 7 + 3) % teams.length];
  if (a === b) return null;
  const side = (t) => { const L = t.lineups.default; return { name: t.name, order: L.order, plan: L.plan, ...(useSched ? { schedule: L.schedule } : {}) }; };
  return { A: side(a), B: side(b) };
}
function intlSides(fmt, seed) {
  const { game, D } = load(fmt);
  const ta = game.teams[seed % game.teams.length], tb = game.teams[(seed * 5 + 3) % game.teams.length];
  if (ta === tb) return null;
  const pick = (t) => { const keys = Object.keys(t.lineups), L = t.lineups[keys[seed % keys.length]]; return { name: t.name, order: L.order, plan: L.plan, roles: rolesFor(D, L.order) }; };
  return { A: pick(ta), B: pick(tb), ta, tb };
}
function intlOpts(fmt, seed, s) {
  const { game, raw } = load(fmt), venues = game.venues, countries = game.countries.map((c) => c.name);
  const pitches = Object.keys(raw.conditions.pitch || {}), dews = Object.keys(raw.conditions.dew || {});
  const v = venues[(seed * 11) % venues.length], opts = { n: 1, seed, batFirst: seed % 2 ? 'A' : 'B', diag: 'balls' };
  if (seed % 7 === 0) opts.country = countries[seed % countries.length];
  else if (seed % 7 === 1) opts.country = '_default';
  else opts.venue = v.id;
  const host = opts.country || v.country;
  opts.home = host === s.ta.name ? 'A' : (host === s.tb.name ? 'B' : null);
  if (seed % 9 === 0) opts.home = seed % 2 ? 'A' : 'B';
  if (seed % 4 === 0) { opts.conditions = { pitch: pitches[seed % pitches.length] }; if (dews.length) opts.conditions.dew = dews[seed % dews.length]; }
  if (fmt === 'test' && seed % 5 === 0) opts.overs = [450, 360, 300, 200][seed % 4];
  return opts;
}
const setupOf = (s, opts, extra = {}) => ({ A: s.A, B: s.B, first: opts.batFirst, seed: opts.seed, venue: opts.venue, country: opts.country, home: opts.home, conditions: opts.conditions, overs: opts.overs, env: opts.env, ...extra });
function playOut(m, limit = 60000) { let g = 0; while (!m.done) { assert.ok(!m.need, 'a match on the model\'s captaincy asked for a decision'); assert.ok(++g < limit, 'the match did not end'); m.ball(); } return m; }
/** everything a scorecard shows, as one string */
function card(m) {
  return JSON.stringify({ r: m.result, fo: m.fo, balls: m.balls, avail: m.avail,
    inn: m.innings.map((I) => [I.bat, I.score, I.wk, I.legal, I.end, I.exW, I.exNb, I.exB, I.runs, I.bf, I.out, I.outBy, I.bBalls, I.bRuns, I.bWk, I.bMaid, I.fow]) });
}

// ------------------------------------------------------------------ parity
test('T20: the same scorecard as the published simulator, seed for seed', () => {
  const { raw, game, P } = load('t20'), UP = IPLSim.prepare(raw);
  const venues = game.venues.map((v) => v.id), envs = Object.keys(raw.env), pitches = Object.keys(raw.conditions.pitch), dews = Object.keys(raw.conditions.dew);
  let n = 0, ties = 0;
  for (let seed = 1; seed <= 420; seed++) {
    const s = t20Sides(seed, seed % 3 !== 0);
    if (!s) continue;
    const opts = { n: 1, seed, batFirst: seed % 2 ? 'A' : 'B', venue: seed % 5 === 0 ? null : venues[(seed * 13) % venues.length], env: seed % 4 === 0 ? envs[seed % envs.length] : undefined,
      conditions: seed % 6 === 0 ? { pitch: pitches[seed % pitches.length], dew: dews[seed % dews.length] } : undefined };
    const up = IPLSim.simMatch(UP, s.A, s.B, opts);
    const m = playOut(new Match(P, setupOf(s, opts)).start(), 3000);
    const eq = (a, b, what) => assert.ok(a === b || Math.abs(a - b) < 1e-9, `seed ${seed}: ${what}: published ${a}, game ${b}`);
    for (const side of ['A', 'B']) {
      const I = m.innings.find((x) => x.bat === side && !x.sup), J = m.innings.find((x) => x.bat !== side && !x.sup), S = m.sides[side], u = up[side];
      eq(u.total_mean, I.score, side + ' total'); eq(u.wkts_mean, I.wk, side + ' wickets'); eq(u.fours_mean, I.fours, side + ' fours'); eq(u.sixes_mean, I.sixes, side + ' sixes');
      eq(u.extras_mean, I.exW + I.exNb + I.exB, side + ' extras');
      S.order0.forEach((man, k) => {
        const pu = u.players[S.ids[man]];
        eq(pu.runs_mean, I.runs[man], `${side} batter ${k} runs`); eq(pu.balls_mean, I.bf[man], `${side} batter ${k} balls`);
        eq(pu.p_out, I.out[man] ? 1 : 0, `${side} batter ${k} out`); eq(pu.p_bat, I.batted[man], `${side} batter ${k} batted`);
        eq(pu.fours_mean, I.f4[man], `${side} batter ${k} fours`); eq(pu.sixes_mean, I.s6[man], `${side} batter ${k} sixes`);
      });
      S.ids.forEach((id, man) => {
        const pu = u.players[id];
        if (!pu || pu.overs_mean === undefined) return eq(0, J.bBalls[man], `${side} ${id} should not have bowled`);
        eq(Math.round(pu.overs_mean * 6), J.bBalls[man], `${side} ${id} balls bowled`); eq(pu.conceded_mean, J.bRuns[man], `${side} ${id} conceded`); eq(pu.wkts_mean, J.bWk[man], `${side} ${id} wickets`);
      });
    }
    eq(up.p_win_A, m.result.winner === 'A' ? 1 : 0, 'winner'); eq(up.p_tie, m.result.tie ? 1 : 0, 'tie');
    if (m.result.tie) { ties++; assert.equal(m.innings.length, 4, 'a tie is settled by one super over'); }
    n++;
  }
  assert.ok(n > 350, 'matches played');
  assert.ok(ties >= 2, `the sample has to reach the super over (had ${ties})`);
});

function intlParity(fmt, N, want) {
  const { raw, P } = load(fmt), UP = CricketSim.prepare(raw), pr = new Float64Array(NC);
  const seen = {};
  let n = 0;
  for (let seed = 1; seed <= N; seed++) {
    const s = intlSides(fmt, seed);
    if (!s) continue;
    const opts = intlOpts(fmt, seed, s), dg = CricketSim.simMatchRaw(UP, s.A, s.B, opts).diag;
    const m = new Match(P, setupOf(s, opts)).start();
    m.log = true;
    let i = 0;
    while (!m.done) {
      const I = m.cur, row = dg.balls[i], at = `seed ${seed}, ball ${i}`;
      assert.ok(row, `${at}: the game played on past the published match`);
      const before = [I.inn, I.o, I.stk, I.nst, m.sides[I.fld].plan.men.indexOf(I.bowler), I.legal];
      m.probs(null, null, pr);
      const ev = m.ball();
      assert.deepEqual(before.concat([ev.cls, ev.batr, ev.runs, ev.gone]), [row[0], row[1], row[2], row[3], row[4], row[5], row[6], row[7], row[8], row[20]], at);
      for (let c = 0; c < NC; c++) assert.ok(Math.abs(row[9 + c] - pr[c]) < 1e-12, `${at}: chance of outcome ${c}: published ${row[9 + c]}, game ${pr[c]}`);
      assert.ok(Math.abs(ev.p.reduce((a, b) => a + b, 0) - 1) < 1e-9 && ev.u >= 0 && ev.u < 1, `${at}: the logged draw`);
      i++;
    }
    assert.equal(i, dg.balls.length, `seed ${seed}: balls bowled`);
    const mt = dg.match[0], mine = m.result.winner || (m.result.by === 'tie' ? 'tie' : 'draw');
    assert.equal(mine, ['A', 'B', 'draw', 'tie'][mt[2]], `seed ${seed}: result`);
    assert.equal(m.fo ? 1 : 0, mt[3], `seed ${seed}: follow-on`);
    if (fmt === 'test') { assert.equal(m.avail, mt[0], `seed ${seed}: overs available`); assert.equal(m.balls, mt[1], `seed ${seed}: match clock`); }
    assert.equal(m.innings.length, dg.inn.length, `seed ${seed}: innings`);
    dg.inn.forEach((r, k) => {
      const I = m.innings[k];
      assert.deepEqual([I.bat === 'A' ? 1 : 0, I.score, I.wk, I.legal, I.end, I.target === null ? -1 : I.target, I.lead0, I.b0],
        [r[1], r[2], r[3], r[4], ['allout', 'declared', 'target', 'time', 'overs'][r[5]], r[6], r[7], r[8]], `seed ${seed}: innings ${k + 1}`);
      seen[I.end] = 1;
    });
    seen[mine] = 1; if (m.result.by === 'innings') seen.innings = 1; if (m.fo) seen.followOn = 1;
    n++;
  }
  for (const k of want) assert.ok(seen[k], `the sample has to include: ${k}`);
  return n;
}
test('ODI: the same match as the published simulator at every ball', () => { assert.ok(intlParity('odi', 70, ['overs', 'target', 'allout', 'A', 'B']) > 50); });
test('Test: the same match as the published simulator at every ball', () => { assert.ok(intlParity('test', 64, ['allout', 'declared', 'target', 'time', 'draw', 'innings', 'followOn', 'A', 'B']) > 50); });

// ------------------------------------------------------------------ the explanation is the engine's own sum
test('the terms shown for a ball add up to the log-odds the engine plays', () => {
  const lg = new Float64Array(NC), pr = new Float64Array(NC);
  let checked = 0;
  for (const fmt of ['t20', 'odi', 'test']) {
    const { P } = load(fmt);
    for (let seed = 3; seed <= 8; seed++) {
      const s = fmt === 't20' ? t20Sides(seed) : intlSides(fmt, seed);
      if (!s) continue;
      const opts = fmt === 't20' ? { seed, batFirst: 'A', venue: load('t20').game.venues[seed].id, conditions: { pitch: 'slow_low', dew: 'heavy' } } : intlOpts(fmt, seed, s);
      const m = new Match(P, setupOf(s, opts)).start();
      let i = 0;
      while (!m.done) {
        if (i % (fmt === 'test' ? 7 : 3) === 0) {
          const I = m.cur, ex = explain(m);
          m.logits(I, I.stk, I.bowler, I.ovAdd, lg); m.probs(null, null, pr);
          for (let c = 0; c < NC; c++) {
            assert.ok(Math.abs(ex.logits[c] - lg[c]) < 1e-9, `${fmt} seed ${seed} ball ${i} outcome ${c}: terms ${ex.logits[c]}, engine ${lg[c]}`);
            assert.ok(Math.abs(ex.probs[c] - pr[c]) < 1e-12);
          }
          assert.equal(ex.terms.every((t) => t.v[5] === 0), true, 'every term is measured against a dot ball');
          assert.ok(Math.abs(ex.groups.reduce((a, g) => a + g.v[10], 0) - (I.step >= 14 || I.free ? ex.groups.reduce((a, g) => a + g.v[10], 0) : lg[10])) < 1e-9);
          // a what-if: the other batter, and another bowler of the fielding side
          const F = m.sides[I.fld], alt = F.plan.men.find((x) => x !== I.bowler);
          const ex2 = explain(m, I.nst, alt), p2 = m.probs(I.nst, alt);
          for (let c = 0; c < NC; c++) assert.ok(Math.abs(ex2.probs[c] - p2[c]) < 1e-12, `${fmt} seed ${seed} ball ${i}: what-if`);
          checked++;
        }
        m.ball(); i++;
      }
    }
  }
  assert.ok(checked > 500);
});

// ------------------------------------------------------------------ a saved match carries on as if it had never stopped
test('a match saved mid-way and loaded again plays the same balls', () => {
  for (const fmt of ['t20', 'odi', 'test']) {
    const { P } = load(fmt);
    for (let seed = 11; seed <= 16; seed++) {
      const s = fmt === 't20' ? t20Sides(seed) : intlSides(fmt, seed);
      if (!s) continue;
      const opts = fmt === 't20' ? { seed, batFirst: 'B', venue: null } : intlOpts(fmt, seed, s);
      const whole = playOut(new Match(P, setupOf(s, opts)).start());
      const total = whole.innings.reduce((a, I) => a + I.legal, 0);
      for (const frac of [0, 0.13, 0.5, 0.91]) {
        let m = new Match(P, setupOf(s, opts)).start(), i = 0;
        const stop = Math.floor(total * frac);
        while (!m.done && i < stop) { m.ball(); i++; }
        m = Match.fromJSON(P, JSON.parse(JSON.stringify(m)));
        playOut(m);
        assert.equal(card(m), card(whole), `${fmt} seed ${seed}, saved after ${stop} balls`);
      }
    }
  }
});

// ------------------------------------------------------------------ a captain who does what the model would is the model
test('choosing what the model would choose gives the model\'s match (bowlers in limited overs, batters everywhere)', () => {
  for (const fmt of ['t20', 'odi', 'test']) {
    const { P } = load(fmt);
    for (let seed = 21; seed <= 26; seed++) {
      const s = fmt === 't20' ? t20Sides(seed, seed % 2 === 0) : intlSides(fmt, seed);
      if (!s) continue;
      const opts = fmt === 't20' ? { seed, batFirst: 'A', venue: null } : intlOpts(fmt, seed, s);
      const auto = playOut(new Match(P, setupOf(s, opts)).start());
      const bowl = fmt === 'test' ? 'auto' : 'manual';
      const m = new Match(P, setupOf(s, opts, { control: { A: { bowl, bat: 'manual' }, B: { bowl, bat: 'manual' } } })).start();
      let g = 0, asked = 0;
      while (!m.done) {
        assert.ok(++g < 80000);
        if (m.need) {
          asked++;
          if (m.need.what === 'bowler') m.chooseBowler(m.bowlerOdds()[0].j);
          else if (m.need.what === 'batter') m.chooseBatter(m.need.options[0]);
          else assert.fail('unexpected decision ' + m.need.what);
        } else m.ball();
      }
      assert.ok(asked > 10);
      assert.equal(card(m), card(auto), `${fmt} seed ${seed}`);
    }
  }
});

// ------------------------------------------------------------------ whatever a captain does, the scorebook stays a scorebook
test('any legal captaincy leaves a consistent scorecard', () => {
  let lcg = 12345;
  const rnd = (n) => { lcg = (Math.imul(lcg, 1103515245) + 12345) >>> 0; return (lcg >>> 8) % n; };
  for (const fmt of ['t20', 'odi', 'test']) {
    const { P } = load(fmt);
    for (let seed = 31; seed <= (fmt === 'test' ? 38 : 42); seed++) {
      const s = fmt === 't20' ? t20Sides(seed) : intlSides(fmt, seed);
      if (!s) continue;
      const opts = fmt === 't20' ? { seed, batFirst: 'A', venue: null } : intlOpts(fmt, seed, s);
      const manual = { bowl: 'manual', bat: 'manual', declare: 'manual', followOn: 'manual' };
      const m = new Match(P, setupOf(s, opts, { control: { A: manual, B: seed % 2 ? manual : {} } })).start();
      m.log = true;
      let g = 0;
      const lastBowler = {};
      while (!m.done) {
        assert.ok(++g < 80000, 'the match did not end');
        const I = m.cur;
        if (m.need) {
          if (m.need.what === 'bowler') {
            const F = m.sides[I.fld], ok = [];
            for (let j = 0; j < F.n; j++) if (!m.bowlerBar(I, j)) ok.push(j);
            assert.ok(ok.length, 'someone can always bowl');
            const j = ok[rnd(ok.length)];
            assert.notEqual(j, I.prev, 'no one bowls two overs running');
            assert.throws(() => m.chooseBowler(I.prev >= 0 ? I.prev : -5));
            m.chooseBowler(j);
          } else if (m.need.what === 'batter') { const o = m.need.options; m.chooseBatter(o[rnd(o.length)]); }
          else if (m.need.what === 'followon') m.chooseFollowOn(rnd(2) === 1);
          else assert.fail(m.need.what);
          continue;
        }
        if (fmt === 'test' && m.canDeclare() && m.ctl[I.bat].declare === 'manual' && I.score > 150 && rnd(400) === 0) { m.declare(); continue; }
        const key = I.k + ':' + I.o;
        if (I.lio === 0 && I.step === 0) { assert.notEqual(lastBowler[I.k], I.bowler, 'consecutive overs'); lastBowler[I.k] = I.bowler; }
        void key;
        m.ball();
      }
      for (const I of m.innings) {
        const S = m.sides[I.bat], F = m.sides[I.fld], sum = (a) => a.reduce((x, y) => x + y, 0);
        assert.equal(sum(I.runs) + I.exW + I.exNb + I.exB, I.score, `${fmt} ${seed}: batters' runs and extras make the total`);
        assert.equal(sum(I.bBalls), I.legal, 'legal balls');
        assert.equal(sum(I.bRuns), I.score - I.exB, 'runs against the bowlers are everything but byes');
        assert.equal(I.out.filter(Boolean).length, I.wk, 'wickets');
        assert.equal(sum(I.bWk), I.out.filter((x) => x === 1).length, 'bowlers\' wickets');
        assert.equal(I.fow.length, I.wk);
        assert.ok(I.wk <= 10 && I.batted.filter(Boolean).length <= S.nb);
        if (P.cap && !I.sup) for (let j = 0; j < F.n; j++) assert.ok(I.bOvers[j] <= P.cap, 'over cap');
        if (!I.sup) assert.equal(sum(I.overs.map((o) => o.r)), I.score, 'the over-by-over log adds up');
        if (I.end === 'allout') assert.equal(I.wk, I.allOut);
      }
      assert.ok(m.result && (m.result.winner || m.result.by === 'draw' || m.result.by === 'tie'));
    }
  }
});

// ------------------------------------------------------------------ forecasts
test('forecasts play copies and leave the match alone', () => {
  for (const fmt of ['t20', 'odi', 'test']) {
    const { P } = load(fmt), seed = 6, s = fmt === 't20' ? t20Sides(seed) : intlSides(fmt, seed);
    const opts = fmt === 't20' ? { seed, batFirst: 'A', venue: null } : intlOpts(fmt, seed, s);
    const manual = { bowl: 'manual', bat: 'manual', declare: 'manual', followOn: 'manual' };
    const m = new Match(P, setupOf(s, opts, { control: { A: manual, B: manual } })).start();
    let g = 0, needsSeen = {};
    while (!m.done && g < (fmt === 'test' ? 700 : 150)) {
      g++;
      if (m.need) {
        needsSeen[m.need.what] = 1;
        const before = JSON.stringify(m), T = newTally();
        for (let i = 0; i < 6; i++) rollOnce(m, 100 + i, i % 2 === 0, T);
        assert.equal(JSON.stringify(m), before, `${fmt}: a forecast changed the match it started from (${m.need.what})`);
        assert.equal(T.n, 6); assert.equal(T.A + T.B + T.draw + T.tie, 6);
        if (m.need.what === 'bowler') m.chooseBowler(m.bowlerOdds()[0].j); else if (m.need.what === 'batter') m.chooseBatter(m.need.options[0]); else m.chooseFollowOn(true);
      } else m.ball();
    }
    assert.ok(needsSeen.bowler);
    const before = JSON.stringify(m), T = newTally(), X = newTally();
    const N = fmt === 'test' ? 60 : 200;
    for (let i = 0; i < N; i++) { rollOnce(m, 7000 + i, false, T); rollOnce(m, 7000 + i, true, X); }
    assert.equal(JSON.stringify(m), before);
    for (const t of [T, X]) {
      const f = summarise(t);
      assert.ok(Math.abs(f.A + f.B + f.draw + f.tie - 1) < 1e-9);
      assert.ok(f.score.lo <= f.score.mid && f.score.mid <= f.score.hi && f.score.lo >= m.cur.score, 'the innings can only grow');
      assert.equal(histogram(f.score.sorted).reduce((a, b) => a + b.n, 0), N);
      assert.ok(f.stk.mid >= m.cur.runs[m.cur.stk]);
    }
    if (fmt === 'test') assert.ok(summarise(T).draw >= 0);
  }
});

test('the forecast runner works through its jobs, the most urgent first, and can be cancelled', async () => {
  const { P } = load('t20'), s = t20Sides(9), m = new Match(P, setupOf(s, { seed: 9, batFirst: 'A', venue: null })).start();
  const got = [];
  const roller = new Roller((msg) => got.push(msg), { slice: 2 });
  roller.add({ id: 'slow', match: m, n: 300, seed: 1, xray: false, prio: 0 });
  roller.add({ id: 'gone', match: m, n: 300, seed: 1, xray: false, prio: 0 });
  roller.add({ id: 'now', match: m, n: 120, seed: 2, xray: true, prio: 5 });
  roller.cancel('gone');
  while (roller.running) await new Promise((r) => setTimeout(r, 5));
  const done = got.filter((x) => x.done).map((x) => x.id);
  assert.deepEqual(done, ['now', 'slow']);
  assert.ok(!got.some((x) => x.id === 'gone'));
  const last = got.filter((x) => x.id === 'slow').pop();
  assert.equal(last.tally.n, 300); assert.equal(summarise(last.tally).n, 300);
  // the same job again gives the same count: a forecast is a function of the state and the seed
  const again = [];
  const r2 = new Roller((msg) => again.push(msg), { slice: 50 });
  r2.add({ id: 'slow', match: m, n: 300, seed: 1, xray: false, prio: 0 });
  while (r2.running) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(again.pop().tally.scores, last.tally.scores);
});

test('a forecast that does not know the day redraws it; one that does keeps it', () => {
  const { P } = load('test'), s = intlSides('test', 4), opts = intlOpts('test', 4, s);
  const m = new Match(P, setupOf(s, { ...opts, overs: undefined })).start();
  for (let i = 0; i < 300; i++) m.ball();
  const f = m.fork(1), sh = JSON.stringify(m.sh), avail = m.avail, er = m.cur.er;
  f.reshock(f.rng);
  assert.equal(JSON.stringify(m.sh), sh); assert.equal(m.avail, avail); assert.equal(m.cur.er, er);
  assert.notEqual(JSON.stringify(f.sh), sh); assert.notEqual(f.cur.er, er);
  assert.ok(f.avail * 6 > f.balls);
  const fixed = new Match(P, setupOf(s, { ...opts, overs: 300 })).start().fork(2);
  fixed.reshock(fixed.rng);
  assert.equal(fixed.avail, 300, 'overs fixed by the player stay fixed');
  void WICKET; void RUNOUT; void WIDE; void NOBALL; void other;
});

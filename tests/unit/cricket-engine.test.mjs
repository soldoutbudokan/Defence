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
import { assemble, rolesFor, groundPlan } from '../../app/js/cricket/data.js';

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
/** CK_PARITY=8 npm test plays eight times as many matches against the published simulators */
const MORE = Math.max(1, Number(process.env.CK_PARITY) || 1);

// ------------------------------------------------------------------ sides for the tests
/** parameters as an older export had them: no captain, no choice of the next man, no swings */
function older(raw) { const o = { ...raw }; delete o.captain; delete o.next; delete o.swings; return o; }
function t20Sides(seed, kind = 'captain') {
  const { game } = load('t20'), teams = game.teams.filter((t) => t.comp === 'IPL');
  const a = teams[seed % teams.length], b = teams[(seed * 7 + 3) % teams.length];
  if (a === b) return null;
  const side = (t) => {
    const L = t.lineups.default, five = L.plan.slice(0, 5).map((x) => x.id), [p, q, r, u, v] = five;
    if (kind === 'schedule') return { name: t.name, order: L.order, plan: L.plan, schedule: [p, q, p, q, r, u, r, u, v, p, v, q, v, r, v, u, p, q, r, u] };
    // an older export's plan: whole overs by phase that fill twenty
    if (kind === 'whole') return { name: t.name, order: L.order, plan: five.map((id, k) => ({ id, pp: [2, 2, 1, 1, 0][k], mid: [1, 1, 2, 2, 3][k], death: 1 })) };
    return { name: t.name, order: L.order, plan: L.plan, ...(L.impact && seed % 2 ? { extra: [L.impact] } : {}) };
  };
  return { A: side(a), B: side(b), ta: a, tb: b };
}
function intlSides(fmt, seed) {
  const { game, D } = load(fmt);
  const ta = game.teams[seed % game.teams.length], tb = game.teams[(seed * 5 + 3) % game.teams.length];
  if (ta === tb) return null;
  const pick = (t) => { const keys = Object.keys(t.lineups), L = t.lineups[keys[seed % keys.length]]; return { name: t.name, order: L.order, plan: L.plan, roles: rolesFor(D, L.order) }; };
  return { A: pick(ta), B: pick(tb), ta, tb };
}
function intlOpts(fmt, seed, s) {
  const { game, raw, D } = load(fmt), venues = game.venues, countries = game.countries.map((c) => c.name);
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
  if (seed % 3 === 0) opts.toss = seed % 2 ? 'bat' : 'bowl';       // what the winner of the toss chose, where it is known
  if (fmt === 'test' && seed % 2 === 0 && host && host !== '_default') {      // the attacks as sides bowl in that part of the world
    for (const k of ['A', 'B']) s[k] = { ...s[k], plan: groundPlan(D, s[k].plan, host, opts.home === k) };
  }
  return opts;
}
const setupOf = (s, opts, extra = {}) => ({ A: s.A, B: s.B, first: opts.batFirst, seed: opts.seed, venue: opts.venue, country: opts.country, home: opts.home, conditions: opts.conditions, overs: opts.overs, env: opts.env,
  toss: opts.toss, ...extra });
function playOut(m, limit = 60000) { let g = 0; while (!m.done) { assert.ok(!m.need, 'a match on the model\'s captaincy asked for a decision'); assert.ok(++g < limit, 'the match did not end'); m.ball(); } return m; }
/** everything a scorecard shows, as one string */
function card(m) {
  return JSON.stringify({ r: m.result, fo: m.fo, balls: m.balls, avail: m.avail,
    inn: m.innings.map((I) => [I.bat, I.score, I.wk, I.legal, I.end, I.exW, I.exNb, I.exB, I.runs, I.bf, I.out, I.outBy, I.bBalls, I.bRuns, I.bWk, I.bMaid, I.fow, I.came]) });
}

// ------------------------------------------------------------------ parity
function t20Parity(raw, P, kind, seeds, wantTies) {
  const { game } = load('t20'), UP = IPLSim.prepare(raw);
  const venues = game.venues.map((v) => v.id), envs = Object.keys(raw.env), pitches = Object.keys(raw.conditions.pitch), dews = Object.keys(raw.conditions.dew);
  let n = 0, ties = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const s = t20Sides(seed, kind === 'captain' && seed % 4 === 0 ? 'schedule' : kind);
    if (!s) continue;
    const opts = { n: 1, seed, batFirst: seed % 2 ? 'A' : 'B', venue: seed % 5 === 0 ? null : (seed % 3 === 0 ? s.ta.home : venues[(seed * 13) % venues.length]), env: seed % 4 === 1 ? envs[seed % envs.length] : undefined,
      conditions: seed % 6 === 0 ? { pitch: pitches[seed % pitches.length], dew: dews[seed % dews.length] } : undefined };
    opts.home = seed % 3 === 0 ? 'A' : (seed % 11 === 0 ? 'B' : null);
    const up = IPLSim.simMatch(UP, s.A, s.B, opts);
    const m = playOut(new Match(P, setupOf(s, opts)).start(), 3000);
    const eq = (a, b, what) => assert.ok(a === b || Math.abs(a - b) < 1e-9, `${kind} seed ${seed}: ${what}: published ${a}, game ${b}`);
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
  assert.ok(ties >= wantTies, `the sample has to reach the super over (had ${ties})`);
  return n;
}
test('T20: the same scorecard as the published simulator, seed for seed', () => {
  const { raw, P } = load('t20');
  assert.ok(P.captain && P.next && P.sw, 'the published T20 model has a captain, a choice of the next man and swings');
  assert.ok(t20Parity(raw, P, 'captain', 480 * MORE, 2) > 400, 'matches played');
});
test('T20: the same with an older export (a fixed plan, the order as listed, no swings)', () => {
  const raw = older(load('t20').raw);
  assert.ok(t20Parity(raw, prepare(raw), 'whole', 90 * MORE, 0) > 70);
});

function intlParity(fmt, raw, N, want) {
  const P = prepare(raw), UP = CricketSim.prepare(raw), pr = new Float64Array(NC);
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
test('ODI: the same match as the published simulator at every ball', () => { assert.ok(intlParity('odi', load('odi').raw, 70 * MORE, ['overs', 'target', 'allout', 'A', 'B']) > 50); });
test('Test: the same match as the published simulator at every ball', () => { assert.ok(intlParity('test', load('test').raw, 64 * MORE, ['allout', 'declared', 'target', 'time', 'draw', 'innings', 'followOn', 'A', 'B']) > 50); });
test('ODI and Test: the same with an older export (a fixed plan or spells by hazard, no swings)', () => {
  assert.ok(intlParity('odi', older(load('odi').raw), 24 * MORE, ['overs', 'target']) > 15);
  assert.ok(intlParity('test', older(load('test').raw), 20 * MORE, ['allout', 'declared']) > 12);
});

// ------------------------------------------------------------------ the explanation is the engine's own sum
test('the terms shown for a ball add up to the log-odds the engine plays', () => {
  const lg = new Float64Array(NC), pr = new Float64Array(NC);
  let checked = 0;
  // every kind of term the published models have has to turn up, so that none is left out of the page without notice
  const WANT = {
    t20: 'base had free_hit last_ball bf ea since mark pair farm chase env env_ph env_spin v_base v_i2 v_spin c_all c_kind c_inn ha fresh sub sub_ph sub_lh spin_ov w_b w_pp w_de w_lh b_b b_pp b_de b_sp d_match d_side d_inn d_short d_bowl d_spell d_bat',
    odi: 'base ipw had free_hit last_ball bf ea since mark pair farm chase env env_ph env_spin v_base v_spin v_late w_aw b_aw fresh sub sub_ph sub_lh spin_ov w_b w_pp w_de w_lh b_b b_pp b_de b_sp d_match d_inn d_short d_bowl d_spell d_bat',
    test: 'base ipw had bf ea since mark pair farm pos setup rr4 tail stumps toss env env_ph env_spin v_base v_spin v_late ha own w_aw b_aw mo spell fresh sub sub_ph sub_lh w_b w_pp w_de w_lh b_b b_pp b_de b_sp d_match d_side d_inn d_stage d_short d_bowl d_wdoubt d_spell d_bat d_bdoubt',
  };
  for (const fmt of ['t20', 'odi', 'test']) {
    const { P } = load(fmt), keys = new Set();
    for (let seed = 3; seed <= 9; seed++) {              // seed 9 puts a side at home whatever the ground
      const s = fmt === 't20' ? t20Sides(seed) : intlSides(fmt, seed);
      if (!s) continue;
      const opts = fmt === 't20' ? { seed, batFirst: 'A', venue: load('t20').game.venues[seed].id, conditions: { pitch: 'slow_low', dew: 'heavy' }, home: seed % 2 ? 'A' : 'B' } : intlOpts(fmt, seed, s);
      const m = new Match(P, setupOf(s, opts)).start();
      let i = 0;
      while (!m.done) {
        if (i % (fmt === 'test' ? 7 : 2) === 0 || m.cur.free || m.cur.legal % 6 === 5) {
          const I = m.cur, ex = explain(m);
          for (const t of ex.terms) { keys.add(t.key); assert.ok(Number.isFinite(t.runs) && Number.isFinite(t.wicket), `${fmt}: what ${t.key} is worth`); }
          for (const t of ex.terms) if (t.group === 'day' && t.key !== 'd_old') assert.ok(t.sd && t.sd.runs >= 0 && t.every, `${fmt}: the usual size of ${t.key}`);
          m.logits(I, I.stk, I.nst, I.bowler, I.ovAdd, lg); m.probs(null, null, pr);
          for (let c = 0; c < NC; c++) {
            assert.ok(Math.abs(ex.logits[c] - lg[c]) < 1e-9, `${fmt} seed ${seed} ball ${i} outcome ${c}: terms ${ex.logits[c]}, engine ${lg[c]}`);
            assert.ok(Math.abs(ex.probs[c] - pr[c]) < 1e-12);
          }
          assert.equal(ex.terms.every((t) => t.v[5] === 0), true, 'every term is measured against a dot ball');
          const dv = m.dayVector(I, I.stk, I.bowler), hid = ex.groups.find((g) => g.group === 'day');
          for (let c = 0; c < NC; c++) assert.ok(Math.abs(dv[c] - (hid ? hid.v[c] : 0)) < 1e-9, `${fmt}: the hidden terms are the day's vector`);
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
    const missing = WANT[fmt].split(' ').filter((k) => !keys.has(k)), extra = [...keys].filter((k) => WANT[fmt].split(' ').indexOf(k) < 0);
    assert.deepEqual(missing, [], `${fmt}: terms that never turned up (others seen: ${extra.join(' ')})`);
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
/** answer a decision the way the model's own captain is about to */
function asModel(m) {
  const n = m.need;
  if (n.what === 'bowler') m.chooseBowler(n.model);
  else if (n.what === 'batter') m.chooseBatter(n.model);
  else if (n.what === 'followon') m.chooseFollowOn(n.model);
  else if (n.what === 'declare') m.declare();           // he is asked only when the model's captain would
  else assert.fail('unexpected decision ' + n.what);
}
test('choosing what the model would choose gives the model\'s match: bowlers, batters, declarations, the follow-on', () => {
  const seen = {};
  for (const fmt of ['t20', 'odi', 'test']) {
    const { P } = load(fmt);
    for (let seed = 21; seed <= (fmt === 'test' ? 21 + 10 * MORE : 26); seed++) {
      const s = fmt === 't20' ? t20Sides(seed, ['captain', 'schedule', 'whole'][seed % 3]) : intlSides(fmt, seed);
      if (!s) continue;
      const opts = fmt === 't20' ? { seed, batFirst: 'A', venue: null } : intlOpts(fmt, seed, s);
      const auto = playOut(new Match(P, setupOf(s, opts)).start());
      const manual = { bowl: 'manual', bat: 'manual', declare: 'manual', followOn: 'manual' };
      const m = new Match(P, setupOf(s, opts, { control: { A: { ...manual }, B: { ...manual } } })).start();
      let g = 0, asked = 0;
      while (!m.done) {
        assert.ok(++g < 80000);
        if (m.need) {
          asked++; seen[m.need.what] = (seen[m.need.what] || 0) + 1;
          if (m.need.what === 'bowler') {
            // the chances shown for the over belong to men who may bowl it, add up to one, and include the man the dice name
            const odds = m.bowlerOdds(), tot = odds.reduce((a, x) => a + x.p, 0);
            assert.ok(Math.abs(tot - 1) < 1e-9, `${fmt}: the captain's chances add up (${tot})`);
            for (const x of odds) assert.equal(m.bowlerBar(m.cur, x.j), '', 'a man with a chance may bowl');
            assert.ok(odds.some((x) => x.j === m.need.model), 'the model\'s man has a chance');
          }
          if (m.need.what === 'batter' && m.need.odds) {
            assert.ok(Math.abs(m.need.odds.reduce((a, x) => a + x.p, 0) - 1) < 1e-9);
            assert.deepEqual(m.need.odds.map((x) => x.m), m.need.options);
          }
          if (m.need.what === 'declare') assert.ok(m.need.p > 0 && m.need.p <= 1);
          asModel(m);
        } else m.ball();
      }
      assert.ok(asked > 10);
      assert.equal(card(m), card(auto), `${fmt} seed ${seed}`);
    }
  }
  assert.ok(seen.bowler && seen.batter && seen.declare, `decisions met: ${JSON.stringify(seen)}`);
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
          else if (m.need.what === 'declare') { if (rnd(2)) m.declare(); else { m.batOn(); assert.ok(!m.need || m.need.what !== 'declare', 'he is asked once an innings'); } }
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
        assert.deepEqual(I.came.slice().sort((a, b) => a - b), I.order.filter((x) => I.batted[x]).sort((a, b) => a - b), 'the men who came in are the men who batted');
        assert.equal(new Set(I.came).size, I.came.length, 'no one comes in twice');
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
        asModel(m);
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
  for (const fmt of ['t20', 'odi', 'test']) {
    const { P } = load(fmt), s = fmt === 't20' ? t20Sides(4) : intlSides(fmt, 4);
    const opts = fmt === 't20' ? { seed: 4, batFirst: 'A', venue: null } : { ...intlOpts(fmt, 4, s), overs: undefined };
    const m = new Match(P, setupOf(s, opts)).start();
    for (let i = 0; i < (fmt === 't20' ? 50 : 300); i++) m.ball();
    const I = m.cur, hidden = (x) => JSON.stringify([x.sw, x.doubt, x.cur.sw, x.cur.shock, x.avail]), day = (x) => Array.from(x.dayVector(x.cur, x.cur.stk, x.cur.bowler));
    const before = hidden(m), dv = day(m), whole = JSON.stringify(m);
    // told the day, a copy carries every hidden draw with it
    const x = m.fork(2);
    assert.equal(hidden(x), before); assert.deepEqual(day(x), dv);
    // not told, it draws all of them again and leaves the match it came from alone
    const f = m.fork(1);
    f.reshock(f.rng);
    assert.equal(JSON.stringify(m), whole, `${fmt}: the match itself is untouched`);
    assert.notEqual(hidden(f), before);
    for (const k of ['match']) assert.notDeepEqual(Array.from(f.sw[k]), Array.from(m.sw[k]), `${fmt}: the match's swing is drawn again`);
    assert.notDeepEqual(Array.from(f.cur.sw.bat.slice(I.stk * NC, I.stk * NC + NC)), Array.from(I.sw.bat.slice(I.stk * NC, I.stk * NC + NC)), 'the striker\'s day');
    assert.notDeepEqual(Array.from(f.cur.sw.bowl.slice(I.bowler * NC, I.bowler * NC + NC)), Array.from(I.sw.bowl.slice(I.bowler * NC, I.bowler * NC + NC)), 'the bowler\'s day');
    assert.notDeepEqual(day(f), dv);
    // the over's sum is laid again from the new draws: the copy's next ball is the copy's own
    const lg = new Float64Array(NC), ov = f.overAdd(f.cur, f.cur.bowler, f.cur.ovClock, f.cur.ovBB, new Float64Array(NC));
    assert.deepEqual(Array.from(f.cur.ovAdd), Array.from(ov));
    void lg;
    if (fmt === 'test') {
      assert.ok(f.avail * 6 > f.balls);
      const fixed = new Match(P, setupOf(s, { ...opts, overs: 300 })).start().fork(2);
      fixed.reshock(fixed.rng);
      assert.equal(fixed.avail, 300, 'overs fixed by the player stay fixed');
    }
  }
  void WICKET; void RUNOUT; void WIDE; void NOBALL; void other;
});

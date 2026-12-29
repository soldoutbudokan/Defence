import { test } from 'node:test';
import assert from 'node:assert/strict';

import { mulberry32 } from '../../app/js/core/rng.js';
import {
  hiLo, runningCount, makeShoe, cardValue, trueCount, decksRemainingFromDiscards,
  handInfo, basicStrategy, chart, CHART, UPS, DEVIATIONS, deviationPlay, deviationIndex,
  dealerBustPct, strategyKey, strategyCells, deviationPool,
  maxRunningCount, drillRunning, drillTrue, drillDeck, drillStrategy, drillDeviation, BENCHMARKS,
} from '../../app/js/core/blackjack.js';
import { makeCalc, hardCompositions, bestAction } from './bj-ev.mjs';

const c = (s) => ({ r: s[0], s: s[1] || 'S' });
const hand = (...xs) => xs.map(c);

// Independent re-implementations used to check the module's answers.
const tagOf = (r) => ('23456'.includes(r) ? 1 : '789'.includes(r) ? 0 : -1);
const sumTags = (cards) => cards.reduce((n, k) => n + tagOf(k.r), 0);
const valOf = (r) => (r === 'A' ? 1 : 'TJQK'.includes(r) ? 10 : Number(r));
const hardSum = (cards) => cards.reduce((n, k) => n + valOf(k.r), 0);
const RULESETS = [];
for (const h17 of [true, false]) for (const das of [true, false]) for (const surrender of [true, false]) RULESETS.push({ h17, das, surrender });

// ---------------------------------------------------------------------------
// 1. Basic strategy verified from first principles (exact 6-deck EV)
// ---------------------------------------------------------------------------

const UP_NUM = { 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, T: 10, A: 1 };
const calcs = { h17: makeCalc({ decks: 6, h17: true }), s17: makeCalc({ decks: 6, h17: false }) };

// Cells where exact 6-deck EV disagrees with the published chart by a razor-thin
// margin. Each entry: {rules: 'h17'|'s17', das, cell, chart, best, evChart, evBest}.
// The test asserts every disagreement is listed here with a gap < 0.005, and that
// every listed cell really does disagree (so the list cannot rot).
//
// It is empty: with frequency-weighted two-card compositions, exact 6-deck EV
// agrees with every one of the 350 cells (x H17/S17 x DAS/NDAS, with and without
// surrender). The thinnest margins are documented in THIN_CELLS below.
const KNOWN_CLOSE = [];

// The closest calls on the chart, with the exact gap between the two best plays
// (best minus runner-up). Asserted to 3 decimals so a change in either the chart
// or the calculator shows up here.
const THIN_CELLS = [
  { rules: 'h17', cell: 'S18v2', best: 'D', next: 'S', gap: 0.003 },
  { rules: 's17', cell: 'S18v2', best: 'S', next: 'D', gap: 0.003 },
  { rules: 'h17', cell: 'S13v5', best: 'D', next: 'H', gap: 0.003 },
  { rules: 's17', cell: 'H12v4', best: 'S', next: 'H', gap: 0.003 },
  { rules: 'h17', cell: 'H15vT', best: 'R', next: 'H', gap: 0.003 },
  { rules: 's17', cell: 'S18vA', best: 'H', next: 'S', gap: 0.005 },
  { rules: 'h17', cell: 'H9v2', best: 'H', next: 'D', gap: 0.007 },
  { rules: 'h17', cell: 'S19v6', best: 'D', next: 'S', gap: 0.010 },
  { rules: 'h17', cell: 'H11vA', best: 'D', next: 'H', gap: 0.012 },
  { rules: 's17', cell: 'H11vA', best: 'H', next: 'D', gap: 0.022 },
];

// A total-dependent chart cannot be right for every card composition. These are
// the only two-card compositions whose own best play differs from the chart cell
// (the chart follows the frequency-weighted average, which the test asserts).
const COMPOSITION_EXCEPTIONS = [
  { rules: 'h17', cell: 'H15vT', cards: '7+8', chart: 'R', best: 'H' },
  { rules: 's17', cell: 'H12v4', cards: '2+10', chart: 'S', best: 'H' },
  { rules: 's17', cell: 'H15vT', cards: '7+8', chart: 'R', best: 'H' },
];

// EVs for a chart cell. Hard totals are averaged over their ace-free non-pair
// two-card compositions weighted by frequency (hard 4 and 20 exist only as pairs
// and are evaluated as that pair without the split option).
function cellEvs(calc, kind, rowKey, up, das) {
  const u = UP_NUM[up];
  if (kind === 'soft') {
    const e = calc.evs(1, Number(rowKey) - 11, u, { das });
    return { avg: { S: e.S, H: e.H, D: e.D, R: e.R }, per: [] };
  }
  if (kind === 'pairs') {
    const v = rowKey === 'A' ? 1 : rowKey === 'T' ? 10 : Number(rowKey);
    return { avg: calc.evs(v, v, u, { das }), per: [] };
  }
  const t = Number(rowKey);
  let comps = hardCompositions(t);
  if (!comps.length) comps = [{ a: t / 2, b: t / 2, w: 1 }];
  const avg = { S: 0, H: 0, D: 0, R: -0.5 };
  const per = [];
  let W = 0;
  for (const { a, b, w } of comps) {
    const e = calc.evs(a, b, u, { das });
    for (const k of 'SHD') avg[k] += w * e[k];
    W += w;
    per.push({ cards: `${a}+${b}`, ev: { S: e.S, H: e.H, D: e.D, R: e.R } });
  }
  for (const k of 'SHD') avg[k] /= W;
  return { avg, per };
}

// What a chart code claims, as a list of [allowed actions, expected best].
function claims(code, das) {
  const ALL = ['S', 'H', 'D', 'P', 'R'];
  const NO_R = ['S', 'H', 'D', 'P'];
  switch (code) {
    case 'H': return [[ALL, 'H'], [['S', 'H'], 'H']];
    case 'S': return [[ALL, 'S'], [['S', 'H'], 'S']];
    case 'D': return [[ALL, 'D'], [['S', 'H'], 'H']];
    case 'Ds': return [[ALL, 'D'], [['S', 'H'], 'S']];
    case 'P': return [[ALL, 'P']];
    case 'Ph': return das ? [[ALL, 'P']] : [[ALL, 'H']];
    case 'Rh': return [[ALL, 'R'], [NO_R, 'H'], [['S', 'H'], 'H']];
    case 'Rs': return [[ALL, 'R'], [NO_R, 'S'], [['S', 'H'], 'S']];
    case 'Rp': return [[ALL, 'R'], [NO_R, 'P']];
    default: throw new Error('unknown code ' + code);
  }
}

const ROWS = {
  hard: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
  soft: [13, 14, 15, 16, 17, 18, 19, 20],
  pairs: ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'],
};
const PREFIX = { hard: 'H', soft: 'S', pairs: 'P' };

for (const rk of ['h17', 's17']) {
  test(`basic strategy chart matches exact 6-deck EV (${rk.toUpperCase()}, DAS and NDAS, with and without surrender)`, () => {
    const calc = calcs[rk];
    const mismatches = [];
    const compExceptions = [];
    let cells = 0;
    for (const das of [true, false]) {
      for (const kind of ['hard', 'soft', 'pairs']) {
        if (!das && kind !== 'pairs') continue; // DAS only affects pair cells
        for (const rowKey of ROWS[kind]) {
          for (const up of UPS) {
            const code = CHART[rk][kind][rowKey][up];
            const cell = `${PREFIX[kind]}${rowKey}v${up}`;
            const { avg, per } = cellEvs(calc, kind, rowKey, up, das);
            cells++;
            for (const [allowed, want] of claims(code, das)) {
              const got = bestAction(avg, allowed);
              if (got !== want) {
                mismatches.push({ rules: rk, das, cell, chart: want, best: got, evChart: avg[want], evBest: avg[got] });
              }
            }
            // Per-composition view of the first decision (all options open).
            const [allowed, want] = claims(code, das)[0];
            for (const p of per) {
              const got = bestAction(p.ev, allowed);
              if (got !== want) compExceptions.push({ rules: rk, cell, cards: p.cards, chart: want, best: got, gap: p.ev[got] - p.ev[want] });
            }
          }
        }
      }
    }
    assert.equal(cells, 16 * 10 + 8 * 10 + 2 * 10 * 10);

    const known = KNOWN_CLOSE.filter((k) => k.rules === rk);
    for (const m of mismatches) {
      const k = known.find((x) => x.cell === m.cell && x.das === m.das && x.chart === m.chart && x.best === m.best);
      assert.ok(k, `chart disagrees with exact EV and is not in KNOWN_CLOSE: ${JSON.stringify(m)}`);
      assert.ok(m.evBest - m.evChart < 0.005, `KNOWN_CLOSE cell is not close: ${JSON.stringify(m)}`);
      assert.ok(Math.abs(k.evChart - m.evChart) < 5e-4 && Math.abs(k.evBest - m.evBest) < 5e-4, `KNOWN_CLOSE numbers are stale: ${JSON.stringify(m)}`);
    }
    for (const k of known) {
      assert.ok(mismatches.some((m) => m.cell === k.cell && m.das === k.das), `KNOWN_CLOSE lists a cell that now agrees: ${JSON.stringify(k)}`);
    }

    const wantExc = COMPOSITION_EXCEPTIONS.filter((e) => e.rules === rk);
    assert.deepEqual(
      compExceptions.map(({ gap, ...rest }) => rest),
      wantExc,
      'composition-dependent exceptions changed',
    );
    for (const e of compExceptions) assert.ok(e.gap < 0.01, `composition exception is not thin: ${JSON.stringify(e)}`);
  });
}

test('the thinnest chart cells have the documented EV margins', () => {
  for (const t of THIN_CELLS) {
    const kind = t.cell[0] === 'H' ? 'hard' : t.cell[0] === 'S' ? 'soft' : 'pairs';
    const [rowKey, up] = t.cell.slice(1).split('v');
    const { avg } = cellEvs(calcs[t.rules], kind, rowKey, up, true);
    assert.equal(bestAction(avg, ['S', 'H', 'D', 'R']), t.best, t.cell);
    const gap = avg[t.best] - avg[t.next];
    assert.ok(gap > 0, t.cell);
    assert.equal(Number(gap.toFixed(3)), t.gap, `${t.rules} ${t.cell} gap ${gap}`);
    for (const k of ['S', 'H', 'D', 'R']) if (k !== t.best) assert.ok(avg[k] <= avg[t.next] + 1e-12, `${t.cell}: ${k} is not behind ${t.next}`);
  }
});

test('EV calculator sanity: dealer distributions and anchor values', () => {
  // Published infinite-deck S17 dealer bust rates; 6 decks must be within ~1 point.
  const published = { 2: 0.3536, 3: 0.3756, 4: 0.4028, 5: 0.4289, 6: 0.4208, 7: 0.2599, 8: 0.2386, 9: 0.2334 };
  for (const [up, p] of Object.entries(published)) {
    const d = calcs.s17.dealerOutcome(Number(up));
    assert.ok(Math.abs(d.reduce((a, b) => a + b, 0) - 1) < 1e-12);
    assert.ok(Math.abs(d[5] - p) < 0.012, `bust v ${up}: ${d[5]}`);
  }
  for (const k of ['h17', 's17']) {
    for (const up of [1, 10]) {
      const d = calcs[k].dealerOutcome(up);
      assert.ok(Math.abs(d.reduce((a, b) => a + b, 0) - 1) < 1e-12);
    }
  }
  // Hitting soft 17 makes the dealer bust more often with a 6 or an ace up.
  assert.ok(calcs.h17.dealerOutcome(6)[5] > calcs.s17.dealerOutcome(6)[5]);
  assert.ok(calcs.h17.dealerOutcome(1)[5] > calcs.s17.dealerOutcome(1)[5]);
  // No soft 17 can arise from a 7-10 up-card once a natural is excluded... except via aces
  // drawn later; up-cards 7-9 are unaffected to 4 decimals.
  for (const up of [7, 8, 9]) assert.ok(Math.abs(calcs.h17.dealerOutcome(up)[5] - calcs.s17.dealerOutcome(up)[5]) < 1e-4);
  // Hand-checkable: doubling is exactly twice a one-card stand; a pat 20 is a big favourite.
  const e = calcs.s17.evs(10, 10, 6);
  assert.ok(e.S > 0.69 && e.S < 0.72, `T,T v 6 stand EV ${e.S}`);
  assert.ok(e.H < -0.8, 'hitting 20 is terrible');
  assert.equal(e.R, -0.5);
  // 16 v T: hit and stand are both worse than surrender, and within 0.01 of each other.
  const s = calcs.s17.evs(10, 6, 10);
  assert.ok(s.H < -0.5 && s.S < -0.5 && s.H > s.S && s.H - s.S < 0.01, JSON.stringify(s));
});

test('dealer bust percentages quoted in explanations match the exact calculation', () => {
  for (const h17 of [true, false]) {
    for (const up of UPS) {
      const exact = calcs[h17 ? 'h17' : 's17'].dealerOutcome(UP_NUM[up])[5] * 100;
      assert.equal(dealerBustPct(up, { h17 }), Math.round(exact), `up ${up} h17=${h17}: ${exact}`);
    }
  }
});

// ---------------------------------------------------------------------------
// Chart shape, rule resolution and basicStrategy()
// ---------------------------------------------------------------------------

test('chart() has every row and column and only valid codes', () => {
  const CODES = new Set(['H', 'S', 'D', 'Ds', 'P', 'Ph', 'Rh', 'Rs', 'Rp']);
  assert.deepEqual(UPS, ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'A']);
  for (const rules of RULESETS) {
    const ch = chart(rules);
    assert.deepEqual(Object.keys(ch.hard).map(Number), [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
    assert.deepEqual(Object.keys(ch.soft).map(Number), [13, 14, 15, 16, 17, 18, 19, 20, 21]);
    assert.deepEqual(Object.keys(ch.pairs).sort(), ['2', '3', '4', '5', '6', '7', '8', '9', 'A', 'T']);
    for (const kind of ['hard', 'soft', 'pairs']) {
      for (const [k, r] of Object.entries(ch[kind])) {
        assert.deepEqual(Object.keys(r), UPS, `${kind} ${k}`);
        for (const code of Object.values(r)) {
          assert.ok(CODES.has(code), code);
          if (!rules.surrender) assert.ok(code[0] !== 'R', `${kind} ${k} has surrender without the rule`);
          if (!rules.das) assert.notEqual(code, 'Ph');
        }
      }
    }
  }
  // Defaults are H17, DAS, late surrender.
  assert.deepEqual(chart(), chart({ h17: true, das: true, surrender: true }));
});

test('chart rows spelled out (H17, DAS, surrender) and the S17 differences', () => {
  const h = chart({ h17: true });
  const s = chart({ h17: false });
  const r = (o) => UPS.map((u) => o[u]).join(' ');
  assert.equal(r(h.hard[8]), 'H H H H H H H H H H');
  assert.equal(r(h.hard[9]), 'H D D D D H H H H H');
  assert.equal(r(h.hard[10]), 'D D D D D D D D H H');
  assert.equal(r(h.hard[11]), 'D D D D D D D D D D');
  assert.equal(r(h.hard[12]), 'H H S S S H H H H H');
  assert.equal(r(h.hard[13]), 'S S S S S H H H H H');
  assert.equal(r(h.hard[14]), 'S S S S S H H H H H');
  assert.equal(r(h.hard[15]), 'S S S S S H H H Rh Rh');
  assert.equal(r(h.hard[16]), 'S S S S S H H Rh Rh Rh');
  assert.equal(r(h.hard[17]), 'S S S S S S S S S Rs');
  assert.equal(r(h.soft[13]), 'H H H D D H H H H H');
  assert.equal(r(h.soft[14]), 'H H H D D H H H H H');
  assert.equal(r(h.soft[15]), 'H H D D D H H H H H');
  assert.equal(r(h.soft[16]), 'H H D D D H H H H H');
  assert.equal(r(h.soft[17]), 'H D D D D H H H H H');
  assert.equal(r(h.soft[18]), 'Ds Ds Ds Ds Ds S S H H H');
  assert.equal(r(h.soft[19]), 'S S S S Ds S S S S S');
  assert.equal(r(h.soft[20]), 'S S S S S S S S S S');
  assert.equal(r(h.pairs.A), 'P P P P P P P P P P');
  assert.equal(r(h.pairs['2']), 'Ph Ph P P P P H H H H');
  assert.equal(r(h.pairs['3']), 'Ph Ph P P P P H H H H');
  assert.equal(r(h.pairs['4']), 'H H H Ph Ph H H H H H');
  assert.equal(r(h.pairs['5']), 'D D D D D D D D H H');
  assert.equal(r(h.pairs['6']), 'Ph P P P P H H H H H');
  assert.equal(r(h.pairs['7']), 'P P P P P P H H H H');
  assert.equal(r(h.pairs['8']), 'P P P P P P P P P Rp');
  assert.equal(r(h.pairs['9']), 'P P P P P S P P S S');
  assert.equal(r(h.pairs.T), 'S S S S S S S S S S');

  // Exactly six cells differ between H17 and S17.
  const diffs = [];
  for (const kind of ['hard', 'soft', 'pairs']) {
    for (const k of Object.keys(h[kind])) for (const u of UPS) if (h[kind][k][u] !== s[kind][k][u]) diffs.push(`${kind}:${k}v${u}:${h[kind][k][u]}>${s[kind][k][u]}`);
  }
  assert.deepEqual(diffs.sort(), [
    'hard:11vA:D>H', 'hard:15vA:Rh>H', 'hard:17vA:Rs>S', 'pairs:8vA:Rp>P', 'soft:18v2:Ds>S', 'soft:19v6:Ds>S',
  ].sort());

  // Rule resolution.
  const nd = chart({ das: false });
  assert.equal(r(nd.pairs['2']), 'H H P P P P H H H H');
  assert.equal(r(nd.pairs['4']), 'H H H H H H H H H H');
  assert.equal(r(nd.pairs['6']), 'H P P P P H H H H H');
  const ns = chart({ surrender: false });
  assert.equal(r(ns.hard[16]), 'S S S S S H H H H H');
  assert.equal(r(ns.hard[15]), 'S S S S S H H H H H');
  assert.equal(r(ns.hard[17]), 'S S S S S S S S S S');
  assert.equal(r(ns.pairs['8']), 'P P P P P P P P P P');
});

test('handInfo', () => {
  assert.deepEqual(handInfo(hand('A', '7')), { total: 18, soft: true, pair: false, blackjack: false });
  assert.deepEqual(handInfo(hand('A', 'K')), { total: 21, soft: true, pair: false, blackjack: true });
  assert.deepEqual(handInfo(hand('A', 'A')), { total: 12, soft: true, pair: true, blackjack: false });
  assert.deepEqual(handInfo(hand('8', '8')), { total: 16, soft: false, pair: true, blackjack: false });
  assert.deepEqual(handInfo(hand('T', 'K')), { total: 20, soft: false, pair: true, blackjack: false });
  assert.deepEqual(handInfo(hand('A', '6', 'T')), { total: 17, soft: false, pair: false, blackjack: false });
  assert.deepEqual(handInfo(hand('A', 'A', '9')), { total: 21, soft: true, pair: false, blackjack: false });
  assert.deepEqual(handInfo(hand('5', '6', 'T')), { total: 21, soft: false, pair: false, blackjack: false });
  assert.deepEqual(handInfo(hand('T', '6', '9')), { total: 25, soft: false, pair: false, blackjack: false });
  assert.deepEqual(handInfo(hand('8', '8', '2')), { total: 18, soft: false, pair: false, blackjack: false });
  assert.equal(cardValue(c('A')), 11);
  for (const r of 'TJQK') assert.equal(cardValue(c(r)), 10);
  assert.equal(cardValue(c('7')), 7);
});

test('basicStrategy: named plays, rule variants and 3+ card hands', () => {
  const bs = (cards, up, rules) => basicStrategy(hand(...cards), up, rules).action;
  // Defaults: H17, DAS, surrender.
  assert.equal(bs(['T', '6'], 'T'), 'R');
  assert.equal(bs(['T', '6'], 'K'), 'R');
  assert.equal(bs(['T', '6'], c('QH')), 'R');
  assert.equal(bs(['T', '6'], 'T', { surrender: false }), 'H');
  assert.equal(bs(['T', '6'], '7'), 'H');
  assert.equal(bs(['9', '7'], '6'), 'S');
  assert.equal(bs(['T', '5'], 'A'), 'R');
  assert.equal(bs(['T', '5'], 'A', { h17: false }), 'H');
  assert.equal(bs(['T', '7'], 'A'), 'R');
  assert.equal(bs(['T', '7'], 'A', { h17: false }), 'S');
  assert.equal(bs(['T', '7'], 'A', { surrender: false }), 'S');
  assert.equal(bs(['T', '2'], '2'), 'H');
  assert.equal(bs(['T', '2'], '3'), 'H');
  assert.equal(bs(['T', '2'], '4'), 'S');
  assert.equal(bs(['6', '5'], 'A'), 'D');
  assert.equal(bs(['6', '5'], 'A', { h17: false }), 'H');
  assert.equal(bs(['5', '4'], '2'), 'H');
  assert.equal(bs(['5', '4'], '3'), 'D');
  assert.equal(bs(['A', '7'], '2'), 'D');
  assert.equal(bs(['A', '7'], '2', { h17: false }), 'S');
  assert.equal(bs(['A', '7'], '9'), 'H');
  assert.equal(bs(['A', '7'], '8'), 'S');
  assert.equal(bs(['A', '8'], '6'), 'D');
  assert.equal(bs(['A', '8'], '6', { h17: false }), 'S');
  assert.equal(bs(['A', '2'], '4'), 'H');
  assert.equal(bs(['A', '2'], '5'), 'D');
  assert.equal(bs(['A', '4'], '4'), 'D');
  assert.equal(bs(['A', '6'], '2'), 'H');
  assert.equal(bs(['A', 'K'], '6'), 'S');
  // Pairs.
  assert.equal(bs(['A', 'A'], 'A'), 'P');
  assert.equal(bs(['8', '8'], 'A'), 'R');
  assert.equal(bs(['8', '8'], 'A', { h17: false }), 'P');
  assert.equal(bs(['8', '8'], 'A', { surrender: false }), 'P');
  assert.equal(bs(['8', '8'], 'T'), 'P');
  assert.equal(bs(['7', '7'], 'T'), 'H'); // hard 14 v T is not a surrender
  assert.equal(bs(['9', '9'], '7'), 'S');
  assert.equal(bs(['9', '9'], '8'), 'P');
  assert.equal(bs(['5', '5'], '9'), 'D');
  assert.equal(bs(['5', '5'], 'T'), 'H');
  assert.equal(bs(['4', '4'], '5'), 'P');
  assert.equal(bs(['4', '4'], '5', { das: false }), 'H');
  assert.equal(bs(['2', '2'], '2'), 'P');
  assert.equal(bs(['2', '2'], '2', { das: false }), 'H');
  assert.equal(bs(['3', '3'], '8'), 'H');
  assert.equal(bs(['6', '6'], '2', { das: false }), 'H');
  assert.equal(bs(['6', '6'], '3', { das: false }), 'P');
  assert.equal(bs(['T', 'K'], '6'), 'S');
  // Three or more cards: no double, no surrender, no split.
  assert.equal(bs(['5', '4', '2'], '6'), 'H'); // 11 would double
  assert.equal(bs(['A', '2', '5'], '5'), 'S'); // soft 18 would double → stand
  assert.equal(bs(['A', '2', '4'], '5'), 'H'); // soft 17 would double → hit
  assert.equal(bs(['A', '2', '6'], '6'), 'S'); // soft 19 v 6 (Ds) → stand
  assert.equal(bs(['T', '4', '2'], 'T'), 'H'); // 16 would surrender → hit
  assert.equal(bs(['T', '5', '2'], 'A'), 'S'); // 17 v A would surrender → stand
  assert.equal(bs(['4', '4', '8'], 'T'), 'H');
  assert.equal(bs(['8', '8', '2'], '9'), 'S'); // not a pair any more
  assert.equal(bs(['A', '6', 'T'], '7'), 'S'); // hard 17
  assert.equal(bs(['A', '5', 'T'], '7'), 'H'); // hard 16
  assert.equal(bs(['7', '7', '7'], '2'), 'S');

  const full = basicStrategy(hand('T', '3'), '6', { h17: false });
  assert.equal(full.action, 'S');
  assert.equal(full.code, 'S');
  assert.equal(full.key, 'H13v6');
  assert.match(full.why, /busts ~42%/);
  assert.match(basicStrategy(hand('T', '3'), '6').why, /busts ~44%/);
  assert.equal(basicStrategy(hand('A', '7'), '3').code, 'Ds');
  assert.equal(basicStrategy(hand('8', '8'), 'A').code, 'Rp');
  assert.equal(basicStrategy(hand('2', '2'), '3').code, 'Ph');
  assert.equal(basicStrategy(hand('2', '2'), '3', { das: false }).code, 'H');
  assert.equal(basicStrategy(hand('T', '6'), 'T').code, 'Rh');
  assert.equal(basicStrategy(hand('T', '6'), 'T', { surrender: false }).code, 'H');
  assert.equal(strategyKey(hand('A', '7'), 'K'), 'S18vT');
  assert.equal(strategyKey(hand('8', '8'), 'A'), 'P8vA');
  assert.equal(strategyKey(hand('Q', 'J'), '5'), 'PTv5');
});

test('basicStrategy agrees with the chart for every cell, with a non-empty reason', () => {
  const act = (code, two, rules) => {
    if (code === 'D') return two ? 'D' : 'H';
    if (code === 'Ds') return two ? 'D' : 'S';
    if (code === 'Ph') return rules.das ? 'P' : 'H';
    if (code[0] === 'R') return two && rules.surrender ? 'R' : { Rh: 'H', Rs: 'S', Rp: 'P' }[code];
    return code;
  };
  const seenWhy = new Set();
  for (const rules of RULESETS) {
    const raw = CHART[rules.h17 ? 'h17' : 's17'];
    for (const up of UPS) {
      for (let t = 5; t <= 19; t++) {
        const a = t <= 11 ? 2 : t - 10;
        const b = t - a;
        if (a === b) continue;
        const cards = hand(a === 10 ? 'T' : String(a), b === 10 ? 'K' : String(b));
        const got = basicStrategy(cards, up, rules);
        assert.equal(got.action, act(raw.hard[t][up], true, rules), `H${t}v${up} ${JSON.stringify(rules)}`);
        assert.ok(got.why.length > 20 && !/undefined|NaN/.test(got.why), got.why);
        seenWhy.add(got.why);
        // Same total as three cards (2 + rest) → hit/stand only.
        if (t >= 7) {
          const rest = t - 2;
          const x = rest <= 11 ? 3 : rest - 10;
          const y = rest - x;
          if (x >= 2 && y >= 2 && y <= 10 && x <= 10) {
            const three = hand('2', x === 10 ? 'T' : String(x), y === 10 ? 'T' : String(y));
            const g3 = basicStrategy(three, up, rules);
            assert.equal(g3.action, act(raw.hard[t][up], false, rules), `3-card H${t}v${up}`);
            assert.ok(!/undefined|NaN/.test(g3.why));
          }
        }
      }
      for (let x = 2; x <= 9; x++) {
        const got = basicStrategy(hand('A', String(x)), up, rules);
        assert.equal(got.action, act(raw.soft[11 + x][up], true, rules), `A${x}v${up}`);
        assert.ok(got.why.length > 20 && !/undefined|NaN/.test(got.why), got.why);
        if (x >= 4) {
          const g3 = basicStrategy(hand('A', '2', String(x - 2)), up, rules);
          assert.equal(g3.action, act(raw.soft[11 + x][up], false, rules), `3-card soft ${11 + x}v${up}`);
          assert.ok(!/undefined|NaN/.test(g3.why));
        }
      }
      for (const rank of ROWS.pairs) {
        const got = basicStrategy(hand(rank, rank), up, rules);
        assert.equal(got.action, act(raw.pairs[rank][up], true, rules), `P${rank}v${up} ${JSON.stringify(rules)}`);
        assert.ok(got.why.length > 20 && !/undefined|NaN/.test(got.why), got.why);
      }
    }
  }
  assert.ok(seenWhy.size > 60);
});

// ---------------------------------------------------------------------------
// 2. Hi-Lo
// ---------------------------------------------------------------------------

test('hiLo tags and running count', () => {
  for (const r of '23456') assert.equal(hiLo(c(r)), 1, r);
  for (const r of '789') assert.equal(hiLo(c(r)), 0, r);
  for (const r of 'TJQKA') assert.equal(hiLo(c(r)), -1, r);
  assert.equal(runningCount([]), 0);
  assert.equal(runningCount(hand('2', '3', '4', '5', '6')), 5);
  assert.equal(runningCount(hand('T', 'J', 'Q', 'K', 'A')), -5);
  assert.equal(runningCount(hand('7', '8', '9')), 0);
  assert.equal(runningCount(hand('2', 'K', '7', '5', 'A', '9', '3', '6', 'T', 'T')), 0);
  assert.equal(runningCount(hand('5', '6', '2', '9', 'K', '4', '3', '8', '2')), 5);
  assert.equal(runningCount(hand('A', 'K', '7', 'Q', '2', 'J', 'T', '8', 'A')), -5);

  const deck = makeShoe(1, mulberry32(1));
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map((k) => k.r + k.s)).size, 52);
  assert.equal(runningCount(deck), 0);
  const shoe = makeShoe(6, mulberry32(2));
  assert.equal(shoe.length, 312);
  assert.equal(runningCount(shoe), 0);
  assert.equal(shoe.filter((k) => k.r === 'A' && k.s === 'S').length, 6);
  assert.equal(shoe.filter((k) => cardValue(k) === 10).length, 96);
  // Shuffled, and deterministic for a seed.
  assert.deepEqual(makeShoe(6, mulberry32(2)), shoe);
  assert.notDeepEqual(makeShoe(1, mulberry32(3)), deck);
});

test('drillDeck: the hidden card tag is minus the answer', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const d = drillDeck(mulberry32(seed));
    assert.equal(d.cards.length, 51);
    assert.equal(d.removed.length, 1);
    assert.equal(d.answer, sumTags(d.cards));
    assert.equal(d.answer, 0 - tagOf(d.removed[0].r));
    assert.equal(new Set([...d.cards, ...d.removed].map((k) => k.r + k.s)).size, 52);
  }
  const answers = new Set();
  for (let seed = 1; seed <= 200; seed++) answers.add(drillDeck(mulberry32(seed)).answer);
  assert.deepEqual([...answers].sort(), [-1, 0, 1]);
  for (let seed = 1; seed <= 50; seed++) {
    const d = drillDeck(mulberry32(seed), 3);
    assert.equal(d.cards.length, 49);
    assert.equal(d.removed.length, 3);
    assert.equal(d.answer, 0 - sumTags(d.removed));
  }
  assert.deepEqual(drillDeck(mulberry32(9)), drillDeck(mulberry32(9)));
  assert.deepEqual(BENCHMARKS, { deckSeconds: { pass: 30, good: 25, expert: 20 } });
});

// ---------------------------------------------------------------------------
// 3. True count
// ---------------------------------------------------------------------------

test('trueCount floors toward minus infinity by default', () => {
  assert.equal(trueCount(-7, 2), -4);
  assert.equal(trueCount(-7, 2, 'floor'), -4);
  assert.equal(trueCount(-7, 2, 'trunc'), -3);
  assert.equal(trueCount(-7, 2, 'round'), -3); // -3.5 rounds half up
  assert.equal(trueCount(7, 2), 3);
  assert.equal(trueCount(7, 2, 'round'), 4);
  assert.equal(trueCount(-1, 4), -1);
  assert.equal(trueCount(-1, 4, 'trunc'), 0);
  assert.ok(Object.is(trueCount(-1, 4, 'trunc'), 0), 'no negative zero');
  assert.ok(Object.is(trueCount(-1, 4, 'round'), 0), 'no negative zero');
  assert.equal(trueCount(0, 3), 0);
  assert.equal(trueCount(12, 3), 4);
  assert.equal(trueCount(-12, 3), -4);
  // Half decks.
  assert.equal(trueCount(7, 3.5), 2);
  assert.equal(trueCount(5, 2.5), 2);
  assert.equal(trueCount(6, 2.5), 2);
  assert.equal(trueCount(-6, 2.5), -3);
  assert.equal(trueCount(3, 0.5), 6);
  assert.equal(trueCount(-3, 0.5), -6);
  assert.equal(trueCount(4, 1.5), 2);
  assert.equal(trueCount(-4, 1.5), -3);
  assert.equal(trueCount(-4, 1.5, 'trunc'), -2);
  assert.equal(trueCount(10, 4.5), 2);
  assert.equal(trueCount(-10, 4.5), -3);
});

test('decksRemainingFromDiscards', () => {
  assert.equal(decksRemainingFromDiscards(6, 0), 6);
  assert.equal(decksRemainingFromDiscards(6, 52), 5);
  assert.equal(decksRemainingFromDiscards(6, 78), 4.5);
  assert.equal(decksRemainingFromDiscards(6, 64), 5); // 4.77 → 5
  assert.equal(decksRemainingFromDiscards(6, 66), 4.5); // 4.73 → 4.5
  assert.equal(decksRemainingFromDiscards(6, 130), 3.5);
  assert.equal(decksRemainingFromDiscards(6, 300), 0.5); // 12 cards left, floor at 0.5
  assert.equal(decksRemainingFromDiscards(6, 312), 0.5);
  assert.equal(decksRemainingFromDiscards(8, 100), 6); // 6.08
  assert.equal(decksRemainingFromDiscards(6, 78, 1), 5); // 4.5 → nearest whole (half up)
  assert.equal(decksRemainingFromDiscards(6, 100, 1), 4); // 4.08
  assert.equal(decksRemainingFromDiscards(6, 91, 0.25), 4.25);
  assert.equal(decksRemainingFromDiscards(2, 52), 1);
});

// ---------------------------------------------------------------------------
// 4. Deviations
// ---------------------------------------------------------------------------

// Written out independently of the module: [id, hand, up, s17 index, h17 index, at/above, below].
const EXPECTED_DEVS = [
  ['insurance', 'Insurance', 'A', 3, 3, 'I', 'N'],
  ['16vT', '16vT', 'T', 0, 0, 'S', 'H'],
  ['15vT', '15vT', 'T', 4, 4, 'S', 'H'],
  ['TTv5', 'T,Tv5', '5', 5, 5, 'P', 'S'],
  ['TTv6', 'T,Tv6', '6', 4, 4, 'P', 'S'],
  ['10vT', '10vT', 'T', 4, 4, 'D', 'H'],
  ['12v3', '12v3', '3', 2, 2, 'S', 'H'],
  ['12v2', '12v2', '2', 3, 3, 'S', 'H'],
  ['11vA', '11vA', 'A', 1, -1, 'D', 'H'],
  ['9v2', '9v2', '2', 1, 1, 'D', 'H'],
  ['10vA', '10vA', 'A', 4, 3, 'D', 'H'],
  ['9v7', '9v7', '7', 3, 3, 'D', 'H'],
  ['16v9', '16v9', '9', 5, 5, 'S', 'H'],
  ['13v2', '13v2', '2', -1, -1, 'S', 'H'],
  ['12v4', '12v4', '4', 0, 0, 'S', 'H'],
  ['12v5', '12v5', '5', -2, -2, 'S', 'H'],
  ['12v6', '12v6', '6', -1, -3, 'S', 'H'],
  ['13v3', '13v3', '3', -2, -2, 'S', 'H'],
  ['sur14vT', '14vT', 'T', 3, 3, 'R', 'H'],
  ['sur15vT', '15vT', 'T', 0, 0, 'R', 'H'],
  ['sur15v9', '15v9', '9', 2, 2, 'R', 'H'],
  ['sur15vA', '15vA', 'A', 1, -1, 'R', 'H'],
];

// A two-card hand for a deviation entry, built without the module's helpers.
function devHand(d) {
  if (d.player.kind === 'insurance') return null;
  if (d.player.kind === 'pair') return hand('T', 'K');
  const t = d.player.total;
  return t > 11 ? hand('T', String(t - 10)) : hand(String(t - 2), '2');
}

test('deviations: every index, both sides, H17 vs S17', () => {
  assert.equal(DEVIATIONS.length, 22);
  assert.equal(DEVIATIONS.filter((d) => d.set === 'I18').length, 18);
  assert.equal(DEVIATIONS.filter((d) => d.set === 'Fab4').length, 4);
  assert.equal(new Set(DEVIATIONS.map((d) => d.id)).size, 22);
  assert.deepEqual(
    DEVIATIONS.map((d) => [d.id, d.hand, d.up, d.index.s17, d.index.h17, d.atOrAbove, d.below]),
    EXPECTED_DEVS,
  );
  for (const d of DEVIATIONS) {
    assert.ok(d.note && d.note.length > 10);
    if (d.player.kind === 'hard') assert.equal(d.hand, `${d.player.total}v${d.up}`);
    for (const h17 of [true, false]) {
      const rules = { h17 };
      const idx = h17 ? d.index.h17 : d.index.s17;
      assert.equal(deviationIndex(d, rules), idx);
      assert.equal(deviationPlay(d, idx, rules), d.atOrAbove, `${d.id} at index`);
      assert.equal(deviationPlay(d, idx + 1, rules), d.atOrAbove);
      assert.equal(deviationPlay(d, idx + 6, rules), d.atOrAbove);
      assert.equal(deviationPlay(d, idx - 1, rules), d.below, `${d.id} below index`);
      assert.equal(deviationPlay(d, idx - 6, rules), d.below);
      // Fractional true counts are floored: idx - 0.25 is below, idx + 0.75 is at.
      assert.equal(deviationPlay(d, idx - 0.25, rules), d.below);
      assert.equal(deviationPlay(d, idx + 0.75, rules), d.atOrAbove);
    }
  }
  // Default rules are H17.
  const byId = Object.fromEntries(DEVIATIONS.map((d) => [d.id, d]));
  assert.equal(deviationPlay(byId['11vA'], 0), 'D');
  assert.equal(deviationPlay(byId['11vA'], 0, { h17: false }), 'H');
  assert.equal(deviationPlay(byId['11vA'], -2), 'H');
  assert.equal(deviationPlay(byId['11vA'], -1), 'D');
  assert.equal(deviationPlay(byId['10vA'], 3), 'D');
  assert.equal(deviationPlay(byId['10vA'], 3, { h17: false }), 'H');
  assert.equal(deviationPlay(byId['12v6'], -2), 'S');
  assert.equal(deviationPlay(byId['12v6'], -2, { h17: false }), 'H');
  assert.equal(deviationPlay(byId['12v6'], -4), 'H');
  assert.equal(deviationPlay(byId.sur15vA, 0), 'R');
  assert.equal(deviationPlay(byId.sur15vA, 0, { h17: false }), 'H');
  assert.equal(deviationPlay(byId.insurance, 2), 'N');
  assert.equal(deviationPlay(byId.insurance, 3), 'I');
  assert.equal(deviationPlay(byId['16vT'], 0), 'S');
  assert.equal(deviationPlay(byId['16vT'], -1), 'H');
  assert.equal(deviationPlay(byId['16v9'], 4), 'H');
  assert.equal(deviationPlay(byId['16v9'], 5), 'S');
  // Only these four entries differ between the rule sets.
  assert.deepEqual(DEVIATIONS.filter((d) => d.index.s17 !== d.index.h17).map((d) => d.id), ['11vA', '10vA', '12v6', 'sur15vA']);
});

test('deviations are consistent with basic strategy', () => {
  // Basic strategy is the play at a neutral count; the single textbook exception
  // is 16 v T, where the index is 0 and the chart (built for the whole range of
  // counts weighted together) says hit.
  for (const h17 of [true, false]) {
    for (const d of DEVIATIONS) {
      const cards = devHand(d);
      if (!cards) continue;
      const rules = { h17, das: true, surrender: d.set === 'Fab4' };
      const basic = basicStrategy(cards, d.up, rules).action;
      assert.ok(basic === d.atOrAbove || basic === d.below, `${d.id}: basic ${basic}`);
      if (d.id === '16vT') assert.equal(basic, 'H');
      else assert.equal(basic, deviationPlay(d, 0, rules), `${d.id} h17=${h17}`);
    }
  }
});

// ---------------------------------------------------------------------------
// 5. Generators
// ---------------------------------------------------------------------------

test('drillRunning: levels, pacing, grouping, answer', () => {
  const sizes = [];
  const speeds = [];
  for (let level = 1; level <= 10; level++) {
    const d = drillRunning(level, mulberry32(level));
    sizes.push(d.cards.length);
    speeds.push(d.msPerCard);
    assert.equal(d.answer, sumTags(d.cards));
    assert.deepEqual(d.groups.flat(), d.cards);
    const size = level >= 5 ? 2 : 1;
    for (const g of d.groups) assert.equal(g.length, size, `level ${level}`);
    assert.equal(new Set(d.cards.map((k) => k.r + k.s)).size, d.cards.length);
    assert.deepEqual(drillRunning(level, mulberry32(level)), d);
  }
  assert.equal(sizes[0], 4);
  assert.equal(sizes[9], 26);
  assert.equal(speeds[0], 1400);
  assert.equal(speeds[9], 350);
  for (let i = 1; i < 10; i++) {
    assert.ok(sizes[i] >= sizes[i - 1], 'more cards each level');
    assert.ok(speeds[i] < speeds[i - 1], 'faster each level');
  }
  assert.deepEqual(sizes, [4, 6, 9, 11, 14, 16, 20, 22, 24, 26]);
  // Out-of-range levels clamp.
  assert.equal(drillRunning(0, mulberry32(1)).cards.length, 4);
  assert.equal(drillRunning(99, mulberry32(1)).cards.length, 26);
  for (let seed = 1; seed <= 300; seed++) {
    const d = drillRunning(1 + (seed % 10), mulberry32(seed));
    assert.equal(d.answer, sumTags(d.cards));
  }
});

test('drillTrue: level structure and independently recomputed answers', () => {
  const seen = { negLow: false, negHigh: false, half: false, quarter: false, earlyHalf: false, inexact: false, eight: false };
  for (let level = 1; level <= 10; level++) {
    for (let seed = 1; seed <= 300; seed++) {
      const d = drillTrue(level, mulberry32(seed * 31 + level));
      assert.deepEqual(drillTrue(level, mulberry32(seed * 31 + level)), d);
      assert.ok(Number.isInteger(d.running));
      assert.ok(Number.isInteger(d.cardsSeen) && d.cardsSeen >= 0 && d.cardsSeen < d.totalDecks * 52);
      // decksRemaining recomputed from the discard count: to the nearest half
      // deck up to level 8, to the nearest quarter deck at levels 9-10.
      const steps = level >= 9 ? 4 : 2;
      assert.equal(d.precision, 1 / steps);
      const exact = (d.totalDecks * 52 - d.cardsSeen) / 52;
      const est = Math.max(0.5, Math.round(exact * steps) / steps);
      assert.equal(d.decksRemaining, est);
      assert.equal(d.decksDealt, d.totalDecks - d.decksRemaining);
      assert.ok(d.decksRemaining >= 0.5 && d.decksRemaining < d.totalDecks, 'some cards have been dealt');
      assert.equal(d.answer, Math.floor(d.running / d.decksRemaining));
      assert.ok(Math.abs(d.answer) <= 12, `absurd true count ${d.answer}`);
      if (level <= 2) assert.equal(d.totalDecks, 2);
      else if (level <= 4) assert.equal(d.totalDecks, 6);
      else assert.ok(d.totalDecks === 6 || d.totalDecks === 8);
      if (level <= 2) assert.ok([0.5, 1, 1.5].includes(d.decksRemaining), 'whole or half decks at levels 1-2');
      else if (level <= 6) assert.ok(Number.isInteger(d.decksRemaining), `whole decks at level ${level}`);
      else if (level <= 8) assert.ok(Number.isInteger(d.decksRemaining * 2), `half decks at level ${level}`);
      else assert.ok(Number.isInteger(d.decksRemaining * 4), `quarter decks at level ${level}`);
      if (level <= 4) {
        assert.ok(Number.isInteger(d.running / d.decksRemaining), 'exact division at low levels');
        assert.ok(Array.isArray(d.options));
        assert.equal(d.options.length, 4);
        assert.equal(new Set(d.options).size, 4);
        assert.ok(d.options.includes(d.answer));
        for (const o of d.options) assert.ok(Number.isInteger(o) && !Object.is(o, -0));
      } else {
        assert.equal(d.options, undefined);
      }
      if (level === 1 || level === 3 || level === 5) assert.ok(d.running >= 0, `no negatives at level ${level}`);
      if (d.running < 0 && level <= 4) seen.negLow = true;
      if (d.running < 0 && level >= 7) seen.negHigh = true;
      if (level >= 7 && !Number.isInteger(d.decksRemaining)) seen.half = true;
      if (!Number.isInteger(d.decksRemaining * 2)) seen.quarter = true;
      if (level <= 2 && d.decksRemaining === 0.5) seen.earlyHalf = true;
      if (level >= 5 && !Number.isInteger(d.running / d.decksRemaining)) seen.inexact = true;
      if (d.totalDecks === 8) seen.eight = true;
    }
  }
  assert.deepEqual(seen, { negLow: true, negHigh: true, half: true, quarter: true, earlyHalf: true, inexact: true, eight: true });
  // At the top levels most questions use a part deck and do not divide evenly;
  // most of the part decks at level 10 are quarters.
  let half = 0;
  let quarter = 0;
  let inexact = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const d = drillTrue(10, mulberry32(seed));
    if (!Number.isInteger(d.decksRemaining)) half++;
    if (!Number.isInteger(d.decksRemaining * 2)) quarter++;
    if (!Number.isInteger(d.running / d.decksRemaining)) inexact++;
  }
  assert.ok(half > 200 && quarter > 200 && inexact > 300, `${half} ${quarter} ${inexact}`);
});

// Can `seen` cards dealt from `decks` decks show running count `rc`? Brute
// force over how many low (+1), high (-1) and neutral cards were dealt; this
// shares nothing with maxRunningCount.
function reachable(decks, seen, rc) {
  for (let low = 0; low <= 20 * decks; low++) {
    const high = low - rc;
    const neutral = seen - low - high;
    if (high >= 0 && high <= 20 * decks && neutral >= 0 && neutral <= 12 * decks) return true;
  }
  return false;
}

test('maxRunningCount agrees with brute force', () => {
  for (const decks of [1, 2, 6, 8]) {
    for (let seen = 0; seen <= decks * 52; seen++) {
      const max = maxRunningCount(decks, seen);
      assert.ok(reachable(decks, seen, max) && reachable(decks, seen, -max), `${decks} ${seen}`);
      assert.ok(!reachable(decks, seen, max + 1) && !reachable(decks, seen, -max - 1), `${decks} ${seen}`);
    }
  }
  assert.equal(maxRunningCount(2, 0), 0); // a full shoe can only be at zero
  assert.equal(maxRunningCount(2, 104), 0); // so can an empty one
  assert.equal(maxRunningCount(6, 10), 10);
  assert.equal(maxRunningCount(6, 200), 112);
  assert.equal(maxRunningCount(6, 150), 120);
});

test('drillTrue: 20,000 drills at every level are physically possible, key recomputed', () => {
  for (let level = 1; level <= 10; level++) {
    const rng = mulberry32(9000 + level);
    let nonZero = 0;
    for (let k = 0; k < 20000; k++) {
      const d = drillTrue(level, rng);
      const where = `level ${level} #${k} ${JSON.stringify(d)}`;
      const shoe = d.totalDecks * 52;
      // Cards have been dealt, and some are left.
      assert.ok(Number.isInteger(d.cardsSeen) && d.cardsSeen >= 1 && d.cardsSeen < shoe, where);
      assert.ok(d.decksRemaining < d.totalDecks, `decks left must be less than the shoe: ${where}`);
      assert.ok(d.decksRemaining >= 0.5, where);
      // The discard tray shown matches the decks left: within half an
      // estimation step of each other (13 cards for halves, 6.5 for quarters).
      const step = level >= 9 ? 0.25 : 0.5;
      assert.equal(d.precision, step, where);
      assert.ok(Number.isInteger(d.decksRemaining / step), where);
      const trayDecks = d.cardsSeen / 52;
      assert.ok(Math.abs(trayDecks - (d.totalDecks - d.decksRemaining)) <= step / 2, `tray does not match: ${where}`);
      assert.equal(d.decksDealt + d.decksRemaining, d.totalDecks, where);
      // The discard implied by the running count fits in the tray: |RC| needs
      // at least |RC| cards dealt, and they must exist in the shoe.
      assert.ok(Number.isInteger(d.running), where);
      assert.ok(Math.abs(d.running) <= d.cardsSeen, `more count than cards dealt: ${where}`);
      assert.ok(Math.abs(d.running) <= 20 * d.totalDecks, where);
      assert.ok(Math.abs(d.running) <= shoe - d.cardsSeen, `rest of the shoe cannot balance it: ${where}`);
      assert.ok(reachable(d.totalDecks, d.cardsSeen, d.running), `unreachable: ${where}`);
      // And it is a count a player would meet, not a one-in-a-million shoe.
      const sd = Math.sqrt((d.cardsSeen * (40 / 52) * (shoe - d.cardsSeen)) / (shoe - 1));
      assert.ok(Math.abs(d.running) <= 2.5 * sd + 1, `implausible: ${where}`);
      // Key: running / decks left, floored toward minus infinity, never -0.
      let key = Math.floor(d.running / d.decksRemaining);
      if (key === 0) key = 0;
      assert.ok(Object.is(d.answer, key), where);
      assert.ok(Math.abs(d.answer) <= 12, where);
      // Level shape.
      if (level <= 4) {
        assert.ok(Number.isInteger(d.running / d.decksRemaining), `easy division: ${where}`);
        assert.ok(d.options.includes(d.answer) && new Set(d.options).size === 4, where);
      }
      if (level === 1 || level === 3 || level === 5) assert.ok(d.running >= 0, where);
      if (d.running !== 0) nonZero++;
    }
    assert.ok(nonZero > 15000, `level ${level}: mostly non-zero counts (${nonZero})`);
  }
});

// Independent answer for a strategy drill: look the hand up in chart(rules).
function expectedFromChart(player, up, rules) {
  const ch = chart(rules);
  const u = 'TJQK'.includes(up.r) ? 'T' : up.r;
  const [a, b] = player;
  const va = valOf(a.r);
  const vb = valOf(b.r);
  let kind;
  let rowKey;
  if (va === vb) { kind = 'pairs'; rowKey = va === 1 ? 'A' : va === 10 ? 'T' : String(va); }
  else if (va === 1 || vb === 1) { kind = 'soft'; rowKey = va + vb + 10; }
  else { kind = 'hard'; rowKey = va + vb; }
  const code = ch[kind][rowKey][u];
  const action = { D: 'D', Ds: 'D', Ph: 'P', Rh: 'R', Rs: 'R', Rp: 'R' }[code] || code;
  const key = `${{ hard: 'H', soft: 'S', pairs: 'P' }[kind]}${rowKey}v${u}`;
  return { kind, code, action, key };
}

test('drillStrategy: level gating, answers, determinism', () => {
  for (const rules of [{ h17: true, das: true, surrender: true }, { h17: false, das: false, surrender: false }, { h17: false, das: true, surrender: true }]) {
    const kindsByLevel = {};
    for (let level = 1; level <= 10; level++) {
      const kinds = new Set();
      const actions = new Set();
      for (let seed = 1; seed <= 400; seed++) {
        const d = drillStrategy(level, mulberry32(seed * 17 + level), rules);
        assert.deepEqual(drillStrategy(level, mulberry32(seed * 17 + level), rules), d);
        assert.equal(d.player.length, 2);
        for (const k of [...d.player, d.up]) {
          assert.ok('A23456789TJQK'.includes(k.r) && k.r.length === 1 && 'SHDC'.includes(k.s));
        }
        const want = expectedFromChart(d.player, d.up, rules);
        assert.equal(d.answer, want.action, `${d.key} level ${level}`);
        assert.equal(d.code, want.code);
        assert.equal(d.key, want.key);
        assert.ok(typeof d.why === 'string' && d.why.length > 20);
        assert.ok(!(valOf(d.player[0].r) + valOf(d.player[1].r) === 11 && want.kind === 'soft'), 'never deals a blackjack');
        kinds.add(want.kind);
        actions.add(d.answer);
        if (level < 7) {
          assert.notEqual(want.kind, 'pairs', `pair at level ${level}`);
          assert.notEqual(d.answer, 'R', `surrender at level ${level}`);
          assert.notEqual(d.answer, 'P');
        }
        if (level < 4) assert.equal(want.kind, 'hard', `non-hard hand at level ${level}`);
        if (!rules.surrender) assert.notEqual(d.answer, 'R');
      }
      kindsByLevel[level] = [...kinds].sort().join(',');
      if (level >= 7) {
        assert.ok(actions.has('P'));
        assert.equal(actions.has('R'), rules.surrender);
      }
      assert.ok(actions.has('H') && actions.has('S') && actions.has('D'));
    }
    assert.equal(kindsByLevel[1], 'hard');
    assert.equal(kindsByLevel[3], 'hard');
    assert.equal(kindsByLevel[4], 'hard,soft');
    assert.equal(kindsByLevel[6], 'hard,soft');
    assert.equal(kindsByLevel[7], 'hard,pairs,soft');
    assert.equal(kindsByLevel[10], 'hard,pairs,soft');
  }
});

test('drillStrategy: harder cells are served more as the level rises, and weights re-serve cells', () => {
  const share = (level, pred, weights) => {
    let n = 0;
    for (let seed = 1; seed <= 3000; seed++) if (pred(drillStrategy(level, mulberry32(seed), undefined, weights))) n++;
    return n / 3000;
  };
  const tricky = (d) => ['H12v2', 'H12v3', 'H12v4', 'H9v2', 'H16v7', 'H10vT', 'H10vA', 'H11vA', 'H13v2'].includes(d.key);
  assert.ok(share(3, tricky) > share(1, tricky) * 1.3, `${share(1, tricky)} → ${share(3, tricky)}`);
  // 16 v T (a surrender cell under default rules) only appears from level 7.
  assert.equal(share(6, (d) => d.key === 'H16vT'), 0);
  assert.ok(share(7, (d) => d.key === 'H16vT') > 0);
  // With surrender off it is an ordinary hit cell and appears early.
  let early = 0;
  for (let seed = 1; seed <= 3000; seed++) if (drillStrategy(2, mulberry32(seed), { surrender: false }).key === 'H16vT') early++;
  assert.ok(early > 0);

  const base = share(8, (d) => d.key === 'S18v9');
  const boosted = share(8, (d) => d.key === 'S18v9', { S18v9: 50 });
  assert.ok(boosted > base * 10 && boosted > 0.1, `${base} → ${boosted}`);
  assert.equal(share(8, (d) => d.key === 'S18v9', { S18v9: 0 }), 0);
  // Weights for cells outside the level are ignored rather than served.
  assert.equal(share(2, (d) => d.key === 'P8vA', { P8vA: 1000 }), 0);

  // Cell list: keys unique, positive weights, codes match the chart.
  for (const level of [1, 4, 7, 10]) {
    const cells = strategyCells(level, undefined);
    assert.equal(new Set(cells.map((x) => x.key)).size, cells.length);
    for (const x of cells) assert.ok(x.weight > 0);
  }
  assert.equal(strategyCells(10).length, 150 + 80 + 100);
  assert.equal(strategyCells(1, { surrender: false }).length, 150);
  assert.equal(strategyCells(1).length, 150 - 6); // six hard surrender cells held back (H17)
  assert.equal(strategyCells(1, { h17: false }).length, 150 - 4);
});

test('drillDeviation: both sides of every index, answers recomputed', () => {
  for (const rules of [{ h17: true, das: true, surrender: true }, { h17: false, das: true, surrender: true }, { h17: true, das: true, surrender: false }]) {
    const sides = new Map();
    for (let level = 1; level <= 10; level++) {
      const ids = new Set();
      for (let seed = 1; seed <= 500; seed++) {
        const d = drillDeviation(level, mulberry32(seed * 13 + level), rules);
        assert.deepEqual(drillDeviation(level, mulberry32(seed * 13 + level), rules), d);
        const row = EXPECTED_DEVS.find((e) => e[0] === d.dev.id);
        assert.ok(row, d.dev.id);
        const idx = rules.h17 ? row[4] : row[3];
        assert.equal(d.index, idx);
        assert.ok(Number.isInteger(d.tc) && Math.abs(d.tc - idx) <= 3, `tc ${d.tc} v index ${idx}`);
        assert.equal(d.answer, d.tc >= idx ? row[5] : row[6]);
        assert.equal((d.up.r === 'A' ? 'A' : 'TJQK'.includes(d.up.r) ? 'T' : d.up.r), row[2]);
        if (d.dev.id === 'insurance') {
          assert.equal(d.player, null);
          assert.equal(d.basic, 'N');
        } else {
          // A stand-or-hit question the table would answer with surrender is dealt as three cards.
          const twoCards = [{ r: 'T', s: 'S' }, { r: String(d.dev.player.total - 10), s: 'S' }];
          const sur = d.dev.set === 'I18' && d.dev.player.kind === 'hard' && d.dev.player.total > 12 && expectedFromChart(twoCards, d.up, rules).action === 'R';
          assert.equal(d.player.length, sur ? 3 : 2, d.dev.id);
          assert.ok(!d.player.some((k) => k.r === 'A'), 'hard hands only');
          if (d.dev.player.kind === 'pair') assert.ok(d.player.every((k) => valOf(k.r) === 10));
          else {
            assert.equal(hardSum(d.player), d.dev.player.total);
            if (d.player.length === 2) assert.notEqual(valOf(d.player[0].r), valOf(d.player[1].r), 'not a pair');
          }
          const fab = d.dev.set === 'Fab4';
          assert.equal(d.surrenderAllowed, rules.surrender && d.player.length === 2);
          if (fab) assert.equal(d.surrenderAllowed, true);
          assert.equal(d.basic, expectedFromChart(d.player.length === 2 ? d.player : twoCards, d.up, { ...rules, surrender: d.surrenderAllowed }).action);
        }
        assert.equal(d.isDeviation, d.answer !== d.basic);
        if (d.dev.set === 'Fab4') assert.ok(level >= 7 && rules.surrender);
        ids.add(d.dev.id);
        const k = d.dev.id;
        if (!sides.has(k)) sides.set(k, new Set());
        sides.get(k).add(d.tc >= idx ? 'above' : 'below');
        sides.get(k).add(d.isDeviation ? 'dev' : 'basic');
      }
      assert.equal(ids.size, deviationPool(level, rules).length, `level ${level} serves its whole pool`);
    }
    assert.equal(sides.size, rules.surrender ? 22 : 18);
    for (const [id, s] of sides) assert.deepEqual([...s].sort(), ['above', 'basic', 'below', 'dev'], id);
  }
  assert.deepEqual(deviationPool(1).map((d) => d.id), ['insurance', '16vT', '15vT']);
  assert.equal(deviationPool(6).length, 13);
  assert.equal(deviationPool(7).length, 15 + 4);
  assert.equal(deviationPool(9).length, 22);
  assert.equal(deviationPool(10, { surrender: false }).length, 18);
});

test('one hand at one count has one right answer, whichever drill asks', () => {
  const rules = { h17: true, das: true, surrender: true };
  const said = new Map();
  for (let level = 1; level <= 10; level++) for (let seed = 1; seed <= 1500; seed++) {
    const d = drillDeviation(level, mulberry32(seed * 31 + level), rules);
    if (!d.player) continue;
    const k = `${d.player.length} cards, ${d.dev.hand}, ${d.tc}`;
    if (said.has(k)) assert.equal(said.get(k), d.answer, k); else said.set(k, d.answer);
    if (!d.isDeviation) assert.equal(d.answer, basicStrategy(d.player, d.up, rules).action, k);
  }
});

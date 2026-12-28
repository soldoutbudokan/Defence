import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '../../app/js/core/rng.js';
import * as mod from '../../app/js/core/games.js';

const { GAMES, GAME_ORDER, describeLevel } = mod;
const N = 500;
const levelFor = (i) => 1 + (i % 10);
const rounds = (id, opts, n = N) =>
  Array.from({ length: n }, (_, i) => {
    const level = levelFor(i);
    return { i, level, round: GAMES[id].generate(level, mulberry32(1000 + i), opts) };
  });
const isPlain = (v) => assert.deepEqual(JSON.parse(JSON.stringify(v)), v);
const uniq = (arr) => new Set(arr.map((v) => JSON.stringify(v))).size === arr.length;
const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
const byLevel = (items, f) => {
  const out = [];
  for (let l = 1; l <= 10; l++) out.push(avg(items.filter((x) => x.level === l).map(f)));
  return out;
};
const nonDecreasing = (arr, slack = 0) => arr.every((v, i) => i === 0 || v >= arr[i - 1] - slack);
const num = (s) => Number(String(s).replace(/\u2212/g, '-').replace(/[+$,]/g, ''));

// ------------------------------------------------------------ registry

test('registry: shape, order, describeLevel', () => {
  assert.deepEqual(GAME_ORDER.slice().sort(), Object.keys(GAMES).sort());
  assert.equal(GAME_ORDER.length, 7);
  for (const id of GAME_ORDER) {
    const g = GAMES[id];
    assert.equal(g.id, id);
    assert.equal(mod[id], g, `named export ${id}`);
    for (const k of ['name', 'blurb', 'skill']) assert.ok(typeof g[k] === 'string' && g[k].length > 2);
    assert.equal(typeof g.generate, 'function');
    assert.equal(typeof g.check, 'function');
    for (let l = 1; l <= 10; l += 0.5) {
      const d = describeLevel(id, l);
      assert.ok(typeof d === 'string' && d.length > 3 && d.length < 60, `${id} L${l}: ${d}`);
    }
  }
  assert.equal(describeLevel('nope', 3), '');
});

test('determinism, serialisable data, out-of-range and fractional levels', () => {
  for (const id of GAME_ORDER) {
    for (let i = 0; i < 120; i++) {
      const level = [0, 1, 2.5, 4.25, 6.75, 9.5, 10, 14, -3, NaN][i % 10];
      const a = GAMES[id].generate(level, mulberry32(i));
      const b = GAMES[id].generate(level, mulberry32(i));
      assert.deepEqual(a, b);
      assert.equal(a.kind, id);
      isPlain(a);
    }
    const diff = new Set();
    for (let i = 0; i < 30; i++) diff.add(JSON.stringify(GAMES[id].generate(5, mulberry32(i))));
    assert.ok(diff.size > 20, `${id} varies with seed`);
  }
});

test('mode option forces the mode', () => {
  for (const id of GAME_ORDER) {
    for (const m of GAMES[id].modes) {
      for (let i = 0; i < 20; i++) {
        const r = GAMES[id].generate(levelFor(i), mulberry32(i), { mode: m });
        assert.equal(id === 'odds' ? r.type : r.mode, m);
      }
    }
  }
});

// ------------------------------------------------------------ math

// Independent tiny evaluator: + − × ÷ with precedence and parentheses.
function evalExpr(text) {
  const tokens = text.match(/\d+(?:\.\d+)?|[+\u2212\u00d7\u00f7()]/g);
  assert.equal(tokens.join(''), text.replace(/\s+/g, ''), `unparsed characters in "${text}"`);
  let p = 0;
  const atom = () => {
    if (tokens[p] === '(') {
      p++;
      const v = sum();
      assert.equal(tokens[p++], ')');
      return v;
    }
    return Number(tokens[p++]);
  };
  const product = () => {
    let v = atom();
    while (tokens[p] === '\u00d7' || tokens[p] === '\u00f7') v = tokens[p++] === '\u00d7' ? v * atom() : v / atom();
    return v;
  };
  const sum = () => {
    let v = product();
    while (tokens[p] === '+' || tokens[p] === '\u2212') v = tokens[p++] === '+' ? v + product() : v - product();
    return v;
  };
  const v = sum();
  assert.equal(p, tokens.length);
  return v;
}

function evalMath(text) {
  let m;
  if ((m = text.match(/^(\d+)% of (\d+)$/))) return { v: (m[1] / 100) * m[2], exact: true };
  if ((m = text.match(/^(\d+)\u00b2$/))) return { v: m[1] * m[1], exact: true };
  if ((m = text.match(/^(\d+)\/(\d+) as a percent( \(to 1 d\.p\.\))?$/))) return { v: (m[1] / m[2]) * 100, exact: !m[3] };
  return { v: evalExpr(text), exact: true };
}

test('evaluator sanity (the test oracle itself)', () => {
  assert.equal(evalExpr('12 \u00d7 7 \u2212 38'), 46);
  assert.equal(evalExpr('(45 + 27) \u00d7 3'), 216);
  assert.equal(evalExpr('144 \u00f7 12 + 13 \u00d7 4'), 64);
  assert.equal(evalExpr('10 \u2212 4 \u2212 3'), 3);
});

test('math: answers, shapes, level rules', () => {
  const all = rounds('math');
  const modes = new Set();
  for (const { level, round: r } of all) {
    assert.deepEqual(Object.keys(r).sort(), ['answer', 'input', 'kind', 'mode', 'text', 'timeLimitMs']);
    assert.equal(r.input, 'number');
    assert.ok(r.timeLimitMs >= 5000 && r.timeLimitMs <= 25000);
    modes.add(r.mode);
    const { v, exact } = evalMath(r.text);
    if (exact) assert.ok(Math.abs(v - r.answer) < 1e-9, `${r.text} = ${v}, got ${r.answer}`);
    else assert.ok(Math.abs(v - r.answer) <= 0.05 + 1e-9 && Math.abs(v - r.answer) > 1e-6, `${r.text} ~ ${v}, got ${r.answer}`);
    assert.ok(Math.abs(r.answer * 10 - Math.round(r.answer * 10)) < 1e-9, `one decimal at most: ${r.answer}`);
    if (level < 4) assert.ok(r.answer >= 0, `no negatives below L4: ${r.text}`);
    const operands = r.text.match(/\d+/g).map(Number);
    if (level === 1) assert.ok(operands.every((o) => o <= 9) && /^\d [+\u2212] \d$/.test(r.text), r.text);
    if (level === 3) assert.ok(operands.every((o) => o >= 10 && o <= 99) && /^\d+ [+\u2212] \d+$/.test(r.text), r.text);
    if (level === 5) assert.ok(/\u00d7|\u00f7/.test(r.text), r.text);
    if (r.mode === 'square') assert.ok(operands[0] <= 35);
    assert.equal(GAMES.math.check(r, r.answer).ok, true);
    assert.equal(GAMES.math.check(r, String(r.answer).replace('-', '\u2212')).ok, true);
    assert.equal(GAMES.math.check(r, r.answer + 1).ok, false);
    assert.equal(GAMES.math.check(r, '').ok, false);
    assert.equal(GAMES.math.check(r, r.answer).correct, r.answer);
  }
  for (const m of ['add', 'sub', 'mul', 'div', 'pct', 'square', 'frac', 'chain']) assert.ok(modes.has(m), `mode ${m} seen`);
  assert.ok(all.some((x) => x.round.answer < 0), 'negatives appear at higher levels');
  assert.ok(all.some((x) => /1 d\.p\./.test(x.round.text)), 'rounding is stated');
  const size = byLevel(all, (x) => x.round.text.length);
  assert.ok(size[9] > size[0] + 3);
  assert.ok(nonDecreasing(byLevel(all, (x) => x.round.timeLimitMs)));
});

// ------------------------------------------------------------ odds

const imp = (o) => (o < 0 ? -o / (-o + 100) : 100 / (o + 100));
const dec = (o) => (o < 0 ? 1 - 100 / o : 1 + o / 100);
const AM = /[+\u2212]\d+/g;

// Recompute the exact (unrounded) answer from the question text alone.
function oddsTruth(r) {
  const t = r.text;
  let m;
  switch (r.type) {
    case 'am2prob':
      m = t.match(/^American ([+\u2212]\d+) \u2192 implied %\?$/);
      return { exact: imp(num(m[1])) * 100, slack: 0.5, unit: '%' };
    case 'dec2prob':
      m = t.match(/^Decimal (\d+\.\d\d) \u2192 implied %\?$/);
      return { exact: 100 / Number(m[1]), slack: 0.5, unit: '%' };
    case 'prob2dec':
      m = t.match(/^(\d+)% \u2192 fair decimal odds\?$/);
      return { exact: 100 / m[1], slack: 0.005, unit: 'x' };
    case 'prob2am': {
      m = t.match(/^(\d+)% \u2192 fair American odds\?$/);
      const p = m[1] / 100;
      return { exact: p > 0.5 ? (-100 * p) / (1 - p) : (100 * (1 - p)) / p, slack: 0.5, unit: 'odds' };
    }
    case 'ev': {
      m = t.match(/^Stake \$(\d+) at ([+\u2212]\d+), true win prob (\d+)%: EV\?$/);
      const [stake, o, p] = [Number(m[1]), num(m[2]), m[3] / 100];
      return { exact: p * stake * (dec(o) - 1) - (1 - p) * stake, slack: 0.005, unit: '$' };
    }
    case 'devig': {
      m = t.match(/^([+\u2212]\d+) \/ ([+\u2212]\d+) \u2192 fair % (\(each side\)|for the favourite)$/);
      const [a, b] = [imp(num(m[1])), imp(num(m[2]))];
      assert.ok(a + b > 1, 'market has a vig');
      if (m[3] === '(each side)') assert.equal(a, b);
      else assert.ok(Math.abs(a - b) > 0.004, 'favourite is identifiable');
      return { exact: (100 * Math.max(a, b)) / (a + b), slack: 0.05, unit: '%' };
    }
    case 'kelly': {
      m = t.match(/^p = (0\.\d\d) at (even money|decimal (\d+\.\d\d)|[+\u2212]\d+) \u2192 Kelly %\?$/);
      const p = Number(m[1]);
      const b = m[2] === 'even money' ? 1 : m[3] ? Number(m[3]) - 1 : dec(num(m[2])) - 1;
      const f = (p * (b + 1) - 1) / b; // equivalent form of (bp − q) / b
      assert.ok(f > 0, 'Kelly bets have an edge');
      return { exact: f * 100, slack: 0.05, unit: '%' };
    }
    case 'parlay': {
      m = t.match(/^Parlay (.+) \u2192 decimal odds\?$/);
      const legs = m[1].includes('\u00d7') ? m[1].split(' \u00d7 ').map(Number) : m[1].match(AM).map((s) => dec(num(s)));
      assert.ok(legs.length >= 2 && legs.every((d) => d > 1));
      return { exact: legs.reduce((a, d) => a * d, 1), slack: 0.005, unit: 'x' };
    }
    default:
      assert.fail(`unknown odds type ${r.type}`);
  }
}

test('odds: recomputed answers, options, tolerance, explain', () => {
  const all = rounds('odds');
  const types = new Set();
  for (const { level, round: r } of all) {
    types.add(r.type);
    assert.equal(r.kind, 'odds');
    for (const k of ['text', 'explain', 'unit', 'input']) assert.equal(typeof r[k], 'string');
    const truth = oddsTruth(r);
    assert.equal(r.unit, truth.unit);
    assert.ok(['%', '$', 'x', 'odds'].includes(r.unit));
    assert.ok(Math.abs(r.answer - truth.exact) <= truth.slack + 1e-9, `${r.text}: ${r.answer} vs ${truth.exact}`);
    // explain shows a worked formula ending in the answer's digits
    assert.ok(r.explain.includes('='), r.explain);
    const shown = String(Math.abs(r.answer).toFixed(r.unit === '%' && Number.isInteger(r.answer) ? 0 : r.unit === 'odds' ? 0 : r.unit === '%' ? 1 : 2));
    assert.ok(r.explain.includes(shown), `explain "${r.explain}" shows ${shown}`);
    const firstNumber = r.text.match(/\d+(?:\.\d+)?/)[0];
    assert.ok(r.explain.includes(firstNumber) || r.explain.includes(String(Number(firstNumber) / 100)) || r.type === 'devig' || r.type === 'kelly', `explain plugs in numbers: ${r.explain}`);

    const check = GAMES.odds.check;
    if (level <= 4) {
      assert.equal(r.input, 'choice');
      assert.equal(r.tolerance, 0);
      assert.equal(r.options.length, 4);
      assert.ok(uniq(r.options));
      assert.equal(r.options.filter((o) => o === r.answer).length, 1);
      const minGap = r.unit === '%' ? 2.5 : r.unit === 'odds' ? 10 : r.unit === 'x' ? 0.1 : 2;
      for (const o of r.options) {
        assert.equal(check(r, o).ok, o === r.answer);
        if (o !== r.answer) assert.ok(Math.abs(o - truth.exact) >= minGap - truth.slack - 1e-9, `distractor ${o} too close to ${truth.exact}`);
        if (r.unit === '%') assert.ok(o > 0 && o < 100);
        if (r.unit === 'x') assert.ok(o > 1);
      }
    } else {
      assert.equal(r.input, 'number');
      assert.equal(r.options, undefined);
      assert.ok(r.tolerance > 0);
      if (r.type === 'am2prob' || r.type === 'dec2prob') assert.equal(r.tolerance, 1);
      assert.ok(r.tolerance <= Math.max(r.unit === 'odds' ? 5 : r.unit === '$' ? 2.5 : 1, Math.abs(r.answer) * 0.035), `tolerance ${r.tolerance} for ${r.answer}`);
      assert.equal(check(r, r.answer).ok, true);
      assert.equal(check(r, r.answer + r.tolerance).ok, true, 'upper tolerance edge');
      assert.equal(check(r, r.answer - r.tolerance).ok, true, 'lower tolerance edge');
      assert.equal(check(r, r.answer + r.tolerance * 1.02 + 0.011).ok, false);
      assert.equal(check(r, r.answer - r.tolerance * 1.02 - 0.011).ok, false);
      assert.equal(check(r, String(r.answer)).ok, true);
    }
    assert.equal(check(r, 'abc').ok, false);
    assert.equal(check(r, undefined).ok, false);
    assert.equal(check(r, r.answer).correct, r.answer);
    assert.equal(check(r, r.answer).detail, r.explain);
  }
  for (const t of GAMES.odds.modes) assert.ok(types.has(t), `type ${t} seen`);
  assert.equal(GAMES.odds.modes.length, 8);
});

test('odds: the examples from the brief', () => {
  const find = (type, pred) => {
    for (let s = 0; s < 4000; s++) {
      for (const level of [2, 4, 6]) {
        const r = GAMES.odds.generate(level, mulberry32(s), { mode: type });
        if (pred(r)) return r;
      }
    }
    assert.fail(`no ${type} example found`);
  };
  assert.equal(find('am2prob', (r) => r.text.includes('\u2212150 ')).answer, 60);
  assert.equal(find('ev', (r) => r.text.startsWith('Stake $100 at +200, true win prob 50%')).answer, 50);
  assert.equal(find('devig', (r) => r.text.startsWith('\u2212110 / \u2212110')).answer, 50);
  assert.equal(find('kelly', (r) => r.text.startsWith('p = 0.55 at even money')).answer, 10);
  assert.equal(find('kelly', (r) => r.text.startsWith('p = 0.40 at +200')).answer, 10);
  assert.equal(find('prob2am', (r) => r.text.startsWith('60%')).answer, -150);
  const dv = find('devig', (r) => r.text.startsWith('\u2212130 / +110'));
  assert.equal(dv.answer, 54.3);
});

// ------------------------------------------------------------ estimate

test('estimate: dots, bar, calc', () => {
  const check = GAMES.estimate.check;
  const tol = [];
  for (const mode of ['dots', 'bar', 'calc']) {
    const all = rounds('estimate', { mode });
    for (const { level, round: r } of all) {
      assert.equal(r.kind, 'estimate');
      assert.equal(r.mode, mode);
      const expectTol = 25 + ((8 - 25) * (level - 1)) / 9;
      assert.ok(Math.abs(r.tolerancePct - expectTol) < 0.06, `tolerance ${r.tolerancePct} at L${level}`);
      tol.push({ level, t: r.tolerancePct });
      if (mode === 'dots') {
        assert.equal(r.dots.length, r.n);
        assert.equal(r.answer, r.n);
        const lo = Math.round(8 + (52 * (level - 1)) / 9);
        const hi = Math.round(15 + (105 * (level - 1)) / 9);
        assert.ok(r.n >= lo && r.n <= hi, `n=${r.n} at L${level}`);
        assert.ok(r.showMs >= 1000 && r.showMs <= 2500);
        assert.ok(r.minDist >= 0.03, `minDist ${r.minDist}`);
        for (let a = 0; a < r.n; a++) {
          const d = r.dots[a];
          assert.ok(d.x >= 0.04 && d.x <= 0.96 && d.y >= 0.04 && d.y <= 0.96);
          for (let b = a + 1; b < r.n; b++) {
            assert.ok(Math.hypot(d.x - r.dots[b].x, d.y - r.dots[b].y) >= r.minDist - 1e-9, 'dots overlap');
          }
        }
      } else if (mode === 'bar') {
        assert.ok(r.fraction >= 0.1 && r.fraction <= 0.95);
        assert.ok(Math.abs(r.fraction * 100 - r.answer) < 1e-9);
        assert.ok(Number.isInteger(r.answer));
      } else {
        const m = r.text.match(/^(\d+) \u00d7 (\d+) \u2248 \?$/);
        assert.ok(m, r.text);
        assert.equal(r.answer, Number(m[1]) * Number(m[2]));
        assert.ok(Number(m[1]) % 10 !== 0 || Number(m[1]) < 10);
      }
      // relative-error tolerance edges
      const edge = (r.answer * r.tolerancePct) / 100;
      assert.equal(check(r, r.answer).ok, true);
      assert.equal(check(r, r.answer + edge * 0.999).ok, true);
      assert.equal(check(r, r.answer - edge * 0.999).ok, true);
      assert.equal(check(r, r.answer + edge * 1.01 + 1e-6).ok, false);
      assert.equal(check(r, r.answer - edge * 1.01 - 1e-6).ok, false);
      assert.equal(check(r, 'x').ok, false);
      assert.equal(check(r, r.answer).correct, r.answer);
    }
    if (mode === 'dots') {
      const n = byLevel(all, (x) => x.round.n);
      assert.ok(nonDecreasing(n) && n[0] < 16 && n[9] > 60, `dot counts rise: ${n}`);
    }
    if (mode === 'calc') {
      const mag = byLevel(all, (x) => Math.log10(x.round.answer));
      assert.ok(nonDecreasing(mag, 0.3) && mag[9] > mag[0] + 2);
    }
  }
  const t = byLevel(tol, (x) => -x.t);
  assert.ok(nonDecreasing(t) && t[0] === -25 && t[9] === -8);
  const r = GAMES.estimate.generate(1, mulberry32(1), { mode: 'calc' });
  assert.equal(check(r, r.answer * 1.2).errorPct, 20);
});

// ------------------------------------------------------------ memory

test('memory: digit span', () => {
  const check = GAMES.memory.check;
  const all = rounds('memory', { mode: 'digits' });
  for (const { level, round: r } of all) {
    assert.equal(r.kind, 'memory');
    assert.equal(r.mode, 'digits');
    const span = 4 + Math.round(((level - 1) * 6) / 9);
    assert.equal(r.seq.length, r.reverse ? span - 2 : span);
    if (level < 6) assert.equal(r.reverse, false);
    assert.equal(typeof r.reverse, 'boolean');
    assert.ok(r.showMsPer >= 600 && r.showMsPer <= 1100);
    const s = r.seq;
    for (let i = 0; i < s.length; i++) {
      assert.ok(Number.isInteger(s[i]) && s[i] >= 0 && s[i] <= 9);
      if (i >= 1) assert.notEqual(s[i], s[i - 1], 'immediate repeat');
      if (i >= 2) {
        const [d1, d2] = [s[i] - s[i - 1], s[i - 1] - s[i - 2]];
        assert.ok(!(d1 === d2 && Math.abs(d1) <= 1), `run in ${s}`);
      }
    }
    const want = r.reverse ? s.slice().reverse() : s;
    assert.equal(check(r, want).ok, true);
    assert.equal(check(r, want.join('')).ok, true);
    assert.deepEqual(check(r, want).correct, want);
    assert.equal(check(r, s.slice().reverse()).ok, !!r.reverse || s.join() === s.slice().reverse().join());
    assert.equal(check(r, want.slice(0, -1)).ok, false);
    const wrong = want.slice();
    wrong[0] = (wrong[0] + 1) % 10;
    assert.equal(check(r, wrong).ok, false);
    assert.equal(check(r, null).ok, false);
  }
  const len = byLevel(all.filter((x) => !x.round.reverse), (x) => x.round.seq.length);
  assert.ok(nonDecreasing(len) && len[0] === 4 && len[9] === 10, `forward span ${len}`);
  assert.ok(all.some((x) => x.round.reverse) && all.some((x) => x.level >= 6 && !x.round.reverse));
});

test('memory: grid recall', () => {
  const check = GAMES.memory.check;
  const all = rounds('memory', { mode: 'grid' });
  for (const { level, round: r } of all) {
    assert.equal(r.mode, 'grid');
    assert.equal(r.size, level <= 3 ? 3 : level <= 7 ? 4 : 5);
    assert.equal(r.cells.length, 3 + Math.round(((level - 1) * 5) / 9));
    assert.ok(uniq(r.cells));
    assert.ok(r.cells.every((c) => Number.isInteger(c) && c >= 0 && c < r.size * r.size));
    assert.equal(typeof r.ordered, 'boolean');
    if (level < 3) assert.equal(r.ordered, false);
    assert.equal(check(r, r.cells).ok, true);
    const rev = r.cells.slice().reverse();
    assert.equal(check(r, rev).ok, !r.ordered);
    assert.equal(check(r, r.cells.slice(1)).ok, false);
    const other = Array.from({ length: r.size * r.size }, (_, i) => i).find((c) => !r.cells.includes(c));
    assert.equal(check(r, [other, ...r.cells.slice(1)]).ok, false);
    assert.equal(check(r, [r.cells[1], ...r.cells.slice(1)]).ok, false, 'duplicates rejected');
  }
  const cells = byLevel(all, (x) => x.round.cells.length);
  assert.ok(nonDecreasing(cells) && cells[0] === 3 && cells[9] === 8);
  assert.ok(nonDecreasing(byLevel(all, (x) => x.round.size)));
  assert.ok(all.some((x) => x.round.ordered) && all.some((x) => !x.round.ordered));
});

// ------------------------------------------------------------ logic: sequences

const PR = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71];
const applyOp = (op, v) => {
  const n = Number(op.slice(1));
  return op[0] === '+' ? v + n : op[0] === '\u2212' ? v - n : op[0] === '\u00d7' ? v * n : op[0] === '\u00f7' ? v / n : NaN;
};
const OP = '[+\u2212\u00d7\u00f7]\\d+';

// Does the full sequence (shown terms + answer) obey the stated rule?
function followsRule(rule, full) {
  let m;
  const every = (f) => full.every((v, i) => f(v, i));
  if ((m = rule.match(new RegExp(`^(${OP})$`)))) return every((v, i) => i === 0 || applyOp(m[1], full[i - 1]) === v);
  if ((m = rule.match(new RegExp(`^alternate (${OP}), (${OP})$`)))) return every((v, i) => i === 0 || applyOp(m[1 + ((i - 1) % 2)], full[i - 1]) === v);
  if ((m = rule.match(/^differences (grow|shrink) by (\d+) each step$/))) {
    const dd = (m[1] === 'grow' ? 1 : -1) * m[2];
    return every((v, i) => i < 2 || v - 2 * full[i - 1] + full[i - 2] === dd);
  }
  if ((m = rule.match(/^n\u00b2(?: ([+\u2212]) (\d+))?$/))) {
    const c = m[1] ? (m[1] === '+' ? 1 : -1) * m[2] : 0;
    const k = Math.sqrt(full[0] - c);
    return Number.isInteger(k) && k >= 1 && every((v, i) => v === (k + i) ** 2 + c);
  }
  if (rule === 'n\u00b3') {
    const k = Math.round(Math.cbrt(full[0]));
    return every((v, i) => v === (k + i) ** 3);
  }
  if (rule === 'primes') {
    const k = PR.indexOf(full[0]);
    return k >= 0 && every((v, i) => v === PR[k + i]);
  }
  if (rule === 'each term = sum of the previous two') return every((v, i) => i < 2 || v === full[i - 1] + full[i - 2]);
  if ((m = rule.match(/^\u00d7(\d+) ([+\u2212]) (\d+)$/))) {
    const c = (m[2] === '+' ? 1 : -1) * m[3];
    return every((v, i) => i === 0 || v === full[i - 1] * m[1] + c);
  }
  if ((m = rule.match(new RegExp(`^interleaved: (${OP}) \\| (${OP})$`)))) return every((v, i) => i < 2 || applyOp(m[1 + (i % 2)], full[i - 2]) === v);
  assert.fail(`unknown rule format: ${rule}`);
}

// Independent mini rule-fitter: alternative simple rules a distractor might satisfy.
function altFits(full) {
  const d = full.slice(1).map((v, i) => v - full[i]);
  const dd = d.slice(1).map((v, i) => v - d[i]);
  const names = [];
  if (d.every((v) => v === d[0])) names.push('arithmetic');
  if (full.every((v) => v !== 0) && full.every((v, i) => i === 0 || v * full[0] === full[i - 1] * full[1]) && full[0] !== full[1]) names.push('geometric');
  if (dd.length >= 3 && dd.every((v) => v === dd[0])) names.push('second-order');
  if (full.length >= 5 && full.every((v, i) => i < 2 || v === full[i - 1] + full[i - 2])) names.push('fibonacci');
  if (d.length >= 5 && d.every((v, i) => i < 2 || v === d[i - 2])) names.push('alternating differences');
  if (full.length >= 5 && PR.indexOf(full[0]) >= 0 && full.every((v, i) => v === PR[PR.indexOf(full[0]) + i])) names.push('primes');
  if (full.length >= 5 && d[0] !== 0) {
    const r = d[1] / d[0];
    if (Number.isInteger(r) && Math.abs(r) >= 2 && d.every((v, i) => i === 0 || v === d[i - 1] * r)) names.push('affine');
  }
  return names;
}

test('rule oracle sanity', () => {
  assert.equal(followsRule('\u00d73', [2, 6, 18, 54, 162]), true);
  assert.equal(followsRule('\u00d73', [2, 6, 18, 54, 160]), false);
  assert.equal(followsRule('alternate +3, \u00d72', [1, 4, 8, 11, 22]), true);
  assert.equal(followsRule('interleaved: +1 | \u22122', [5, 20, 6, 18, 7, 16, 8]), true);
  assert.equal(followsRule('differences grow by 2 each step', [1, 2, 5, 10, 17]), true);
  assert.equal(followsRule('n\u00b2 \u2212 1', [3, 8, 15, 24]), true);
  assert.deepEqual(altFits([2, 3, 5, 8, 12]), ['second-order']);
  // 2,3,5,8 is ambiguous (Fibonacci-like -> 13, growing differences -> 12)
  const nexts = new Set(mod.fitRules([2, 3, 5, 8]).map((f) => f.next));
  assert.ok(nexts.has(12) && nexts.has(13));
  assert.deepEqual([...new Set(mod.fitRules([2, 6, 18, 54]).map((f) => f.next))], [162]);
});

test('logic: sequences have one defensible rule', () => {
  const check = GAMES.logic.check;
  const all = rounds('logic', { mode: 'sequence' }, 1000);
  const families = new Set();
  for (const { level, round: r } of all) {
    families.add(r.family);
    assert.equal(r.kind, 'logic');
    assert.equal(r.mode, 'sequence');
    assert.ok(r.seq.length >= 4 && r.seq.length <= 7);
    assert.ok([...r.seq, ...r.options].every(Number.isInteger));
    assert.equal(r.options.length, 4);
    assert.ok(uniq(r.options));
    assert.equal(r.options.filter((o) => o === r.answer).length, 1);
    assert.ok(followsRule(r.rule, [...r.seq, r.answer]), `${r.seq} -> ${r.answer} under "${r.rule}"`);
    assert.ok(altFits([...r.seq, r.answer]).length > 0 || level >= 6, 'low levels use a basic rule');
    for (const o of r.options) {
      if (o === r.answer) continue;
      assert.equal(followsRule(r.rule, [...r.seq, o]), false);
      assert.deepEqual(altFits([...r.seq, o]), [], `distractor ${o} also fits a rule after ${r.seq}`);
      assert.equal(check(r, o).ok, false);
    }
    // the module's own fitter agrees on a single continuation
    const fits = mod.fitRules(r.seq);
    assert.ok(fits.length > 0 && fits.every((f) => f.next === r.answer));
    if (level < 4) assert.ok([...r.seq, ...r.options].every((v) => v >= 0));
    assert.ok(!r.options.some((o) => o !== r.answer && o === r.seq[r.seq.length - 1]), 'last shown term is not a distractor');
    if (level === 1) assert.match(r.rule, /^\+\d$/);
    assert.equal(check(r, r.answer).ok, true);
    assert.equal(check(r, r.answer).correct, r.answer);
  }
  for (const f of ['arith', 'geom', 'altDiff', 'second', 'altOps', 'squares', 'primes', 'fib', 'cubes', 'affine', 'interleaved']) {
    assert.ok(families.has(f), `family ${f} seen`);
  }
  const len = byLevel(all, (x) => x.round.seq.length);
  assert.ok(len[9] > len[0]);
});

// ------------------------------------------------------------ logic: ordering

const COMP = {
  taller: 1, shorter: -1, older: 1, younger: -1, faster: 1, slower: -1, heavier: 1, lighter: -1,
};
const SUPER = { tallest: 'most', shortest: 'least', oldest: 'most', youngest: 'least', fastest: 'most', slowest: 'least', heaviest: 'most', lightest: 'least' };

function perms(arr) {
  if (arr.length <= 1) return [arr];
  return arr.flatMap((x, i) => perms([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [x, ...p]));
}

// Brute force: every entity that could be the answer given only the text.
function orderAnswers(r) {
  const names = r.options;
  const rel = r.premises.map((p) => {
    let m = p.match(/^(\w+) is (\w+) than (\w+)$/);
    if (m) {
      assert.ok(COMP[m[2]], `comparative ${m[2]}`);
      return COMP[m[2]] > 0 ? [m[1], m[3]] : [m[3], m[1]];
    }
    m = p.match(/^(\w+) is not as (tall|old|fast|heavy) as (\w+)$/);
    assert.ok(m, `premise format: ${p}`);
    return [m[3], m[1]];
  });
  for (const [a, b] of rel) assert.ok(names.includes(a) && names.includes(b) && a !== b);
  let m;
  let pos;
  const n = names.length;
  if ((m = r.question.match(/^Who is (second )?(\w+)\?$/))) {
    const kind = SUPER[m[2]];
    assert.ok(kind, r.question);
    pos = kind === 'most' ? (m[1] ? 1 : 0) : m[1] ? n - 2 : n - 1;
  } else {
    assert.equal(r.question, 'Who is in the middle?');
    assert.equal(n % 2, 1);
    pos = (n - 1) / 2;
  }
  const found = new Set();
  let consistent = 0;
  for (const p of perms(names)) {
    if (rel.every(([hi, lo]) => p.indexOf(hi) < p.indexOf(lo))) {
      found.add(p[pos]);
      consistent++;
    }
  }
  return { found, consistent, premiseCount: rel.length };
}

test('logic: ordering puzzles are uniquely determined', () => {
  const check = GAMES.logic.check;
  const all = rounds('logic', { mode: 'order' });
  let notAs = 0;
  let partial = 0;
  for (const { level, round: r } of all) {
    assert.equal(r.mode, 'order');
    const n = level <= 4 ? 3 : level <= 7 ? 4 : 5;
    assert.equal(r.options.length, n);
    assert.ok(uniq(r.options));
    assert.equal(r.options.filter((o) => o === r.answer).length, 1);
    const { found, consistent, premiseCount } = orderAnswers(r);
    assert.ok(consistent >= 1, 'premises are consistent');
    assert.deepEqual([...found], [r.answer], `${r.premises.join('; ')} | ${r.question}`);
    assert.ok(premiseCount >= n - 1 && premiseCount <= n + 1);
    assert.ok(uniq(r.premises));
    if (r.premises.some((p) => p.includes('not as'))) {
      notAs++;
      assert.ok(level >= 4);
    }
    if (consistent > 1) partial++;
    if (level === 1) assert.ok(r.premises.every((p) => / than /.test(p)));
    for (const o of r.options) assert.equal(check(r, o).ok, o === r.answer);
    assert.equal(check(r, r.answer).correct, r.answer);
    assert.ok(r.explain.includes(r.answer));
  }
  assert.ok(notAs > 30, 'mixed relations appear');
  assert.ok(partial > 10, 'some puzzles need only a partial order');
  const words = byLevel(all, (x) => x.round.premises.join(' ').length);
  assert.ok(words[9] > words[0]);
});

// ------------------------------------------------------------ reflex

test('reflex: go/no-go parameters', () => {
  const all = rounds('reflex', { mode: 'gonogo' });
  for (const { level, round: r } of all) {
    assert.equal(r.kind, 'reflex');
    assert.equal(r.mode, 'gonogo');
    const n = r.trials.length;
    assert.ok(n >= 6 && n <= 10);
    const noGo = r.trials.filter((t) => !t.go).length;
    assert.ok(noGo >= 1 && noGo / n >= 0.2 && noGo / n <= 0.34, `${noGo}/${n} no-go`);
    assert.equal(r.trials[0].go, true);
    for (const t of r.trials) {
      assert.equal(typeof t.go, 'boolean');
      assert.ok(Number.isInteger(t.delayMs) && t.delayMs >= 700 && t.delayMs <= 2200);
    }
    assert.equal(r.targetMs, Math.round(520 - (220 * (level - 1)) / 9));
  }
  const share = avg(all.map((x) => x.round.trials.filter((t) => !t.go).length / x.round.trials.length));
  assert.ok(Math.abs(share - 0.25) < 0.04, `no-go share ${share}`);
  const target = byLevel(all, (x) => -x.round.targetMs);
  assert.ok(nonDecreasing(target) && target[0] === -520 && target[9] === -300);
  const delays = all.flatMap((x) => x.round.trials.map((t) => t.delayMs));
  assert.ok(Math.min(...delays) < 800 && Math.max(...delays) > 2100);
});

test('reflex: stroop parameters', () => {
  const colors = ['red', 'blue', 'green', 'yellow'];
  const all = rounds('reflex', { mode: 'stroop' });
  for (const { level, round: r } of all) {
    assert.equal(r.mode, 'stroop');
    assert.equal(r.trials.length, 5);
    for (const t of r.trials) {
      assert.deepEqual(t.options, colors);
      assert.ok(colors.includes(t.ink));
      assert.ok(colors.includes(t.word.toLowerCase()) && t.word === t.word.toUpperCase());
      assert.equal(t.answer, t.ink);
      assert.equal(t.options.filter((o) => o === t.answer).length, 1);
    }
    assert.ok(Math.abs(r.perTrialMs - (2500 - (1400 * (level - 1)) / 9)) <= 5);
    assert.ok(r.targetMs < r.perTrialMs && r.targetMs >= 800);
  }
  const clash = byLevel(all, (x) => x.round.trials.filter((t) => t.word.toLowerCase() !== t.ink).length);
  assert.ok(nonDecreasing(clash) && clash[0] === 1 && clash[9] === 5, `incongruent ${clash}`);
  const per = byLevel(all, (x) => -x.round.perTrialMs);
  assert.ok(nonDecreasing(per) && per[0] === -2500 && per[9] === -1100);
});

test('reflex: check needs 80% accuracy and a fast enough median', () => {
  const check = GAMES.reflex.check;
  const go = { kind: 'reflex', mode: 'gonogo', targetMs: 400, trials: [true, true, false, true, true, false, true, true, true, true].map((g) => ({ go: g, delayMs: 1000 })) };
  const res = (ms, bad = []) => go.trials.map((t, i) => ({ ok: !bad.includes(i), ms: t.go ? ms : null }));
  let c = check(go, res(400));
  assert.equal(c.ok, true);
  assert.equal(c.medianMs, 400);
  assert.equal(typeof c.correct, 'string');
  assert.match(c.detail, /10\/10/);
  assert.equal(check(go, res(401)).ok, false, 'median just over target');
  assert.equal(check(go, res(300, [0, 1])).ok, true, 'exactly 80%');
  assert.equal(check(go, res(300, [0, 1, 2])).ok, false, '70%');
  assert.equal(check(go, res(300).slice(0, 7)).ok, false, 'missing trials count as wrong');
  assert.equal(check(go, []).ok, false);
  assert.equal(check(go, undefined).medianMs, null);
  // median over correct go responses only: slow errors and no-go entries are ignored
  const mixed = res(350);
  mixed[0] = { ok: false, ms: 5000 };
  mixed[2] = { ok: true, ms: 9999 };
  mixed[3] = { ok: true, ms: 100 };
  mixed[4] = { ok: true, ms: 900 };
  assert.equal(check(go, mixed).medianMs, 350);
  const st = GAMES.reflex.generate(5, mulberry32(3), { mode: 'stroop' });
  const fast = st.trials.map(() => ({ ok: true, ms: st.targetMs }));
  assert.equal(check(st, fast).ok, true);
  assert.equal(check(st, fast.map((r, i) => ({ ...r, ok: i !== 0 }))).ok, true, '4/5 = 80%');
  assert.equal(check(st, fast.map((r, i) => ({ ...r, ok: i > 1 }))).ok, false, '3/5');
  assert.equal(check(st, fast.map((r) => ({ ...r, ms: st.targetMs + 1 }))).ok, false);
  const even = { kind: 'reflex', mode: 'stroop', targetMs: 500, trials: [1, 2, 3, 4] };
  assert.equal(check(even, [100, 200, 400, 900].map((ms) => ({ ok: true, ms }))).medianMs, 300);
});

// ------------------------------------------------------------ strategy

const xor = (piles) => piles.reduce((a, p) => a ^ p, 0);
const afterMove = (piles, m) => piles.map((p, i) => (i === m.pile ? p - m.take : p));

// Independent game-tree solver (normal play) to confirm the nim-sum theory on small positions.
const memo = new Map();
function wins(piles) {
  const key = piles.slice().sort().join(',');
  if (memo.has(key)) return memo.get(key);
  let w = false;
  for (let i = 0; i < piles.length && !w; i++) {
    for (let t = 1; t <= piles[i] && !w; t++) {
      if (!wins(afterMove(piles, { pile: i, take: t }))) w = true;
    }
  }
  memo.set(key, w);
  return w;
}

test('strategy: nim has exactly one winning option', () => {
  const check = GAMES.strategy.check;
  const all = rounds('strategy', { mode: 'nim' });
  for (const { i, level, round: r } of all) {
    assert.equal(r.kind, 'strategy');
    assert.equal(r.mode, 'nim');
    assert.equal(r.misere, false);
    assert.equal(r.piles.length, level <= 3 ? 2 : level <= 7 ? 3 : 4);
    assert.ok(r.piles.every((p) => Number.isInteger(p) && p >= 1 && p <= 9));
    assert.notEqual(xor(r.piles), 0, 'position is winning');
    assert.equal(r.options.length, 4);
    assert.ok(uniq(r.options));
    let winners = 0;
    for (const o of r.options) {
      assert.deepEqual(Object.keys(o).sort(), ['pile', 'take']);
      assert.ok(o.pile >= 0 && o.pile < r.piles.length && o.take >= 1 && o.take <= r.piles[o.pile], 'legal move');
      const win = xor(afterMove(r.piles, o)) === 0;
      if (win) winners++;
      assert.equal(win, o.pile === r.answer.pile && o.take === r.answer.take);
      assert.equal(check(r, o).ok, win);
      assert.equal(check(r, r.options.indexOf(o)).ok, win);
      if (i < 150) assert.equal(!wins(afterMove(r.piles, o)), win, 'game-tree solver agrees');
    }
    assert.equal(winners, 1);
    assert.equal(mod.nimWinningMoves(r.piles).length, 1, 'unique winning move overall');
    assert.equal(check(r, { pile: 9, take: 1 }).ok, false);
    assert.equal(check(r, { pile: 0, take: 0 }).ok, false);
    assert.equal(check(r, null).ok, false);
    assert.deepEqual(check(r, r.answer).correct, r.answer);
    const left = afterMove(r.piles, r.answer).filter(Boolean);
    assert.ok(r.explain.startsWith(!left.length ? 'That takes the last one.' : left.length === 2 ? `That leaves ${left[0]} and ${left[1]}.` : `That leaves ${left.join(', ')}.`), r.explain);
    assert.doesNotMatch(r.explain, /nim-sum|\u2295|pile \d/i, 'plain words, and no pile numbers beside the lettered piles');
  }
  const stones = byLevel(all, (x) => x.round.piles.length);
  assert.ok(nonDecreasing(stones));
});

function evFromLabel(label) {
  let m = label.match(/^(\d+)% to win \$(\d+)$/);
  if (m) return (m[1] * m[2]) / 100;
  m = label.match(/^(\d+)% win \$(\d+), (\d+)% lose \$(\d+)$/);
  assert.ok(m, `label format: ${label}`);
  assert.equal(Number(m[1]) + Number(m[3]), 100);
  return (m[1] * m[2] - m[3] * m[4]) / 100;
}

test('strategy: expected-value choice', () => {
  const check = GAMES.strategy.check;
  const all = rounds('strategy', { mode: 'ev' }, 1000);
  let lossLegs = 0;
  for (const { level, round: r } of all) {
    assert.equal(r.mode, 'ev');
    assert.ok(r.options.length === 2 || r.options.length === 3);
    assert.equal(r.text, r.options.length === 2 ? 'Pick the better bet' : 'Pick the best bet');
    assert.ok(uniq(r.options.map((o) => o.label)));
    for (const o of r.options) {
      assert.ok(Math.abs(evFromLabel(o.label) - o.ev) < 1e-9, `${o.label} -> ${o.ev}`);
      if (o.label.includes('lose')) {
        lossLegs++;
        assert.ok(level >= 4);
      }
    }
    const evs = r.options.map((o) => evFromLabel(o.label));
    const sorted = evs.slice().sort((a, b) => b - a);
    assert.equal(evs.indexOf(sorted[0]), r.answer);
    assert.ok(sorted[0] > 0);
    const gap = (sorted[0] - sorted[1]) / sorted[0];
    assert.ok(gap >= 0.04 - 1e-9, `gap ${gap}`);
    r.gap = gap;
    r.options.forEach((_, idx) => assert.equal(check(r, idx).ok, idx === r.answer));
    assert.equal(check(r, null).ok, false);
    assert.equal(check(r, r.answer).correct, r.answer);
    assert.ok(r.explain.includes(`option ${r.answer + 1}`) && r.explain.includes('='));
  }
  assert.ok(lossLegs > 40, `loss-leg bets appear (${lossLegs})`);
  const gaps = byLevel(all, (x) => x.round.gap);
  assert.ok(gaps[0] > 0.25 && gaps[9] < 0.12, `gaps ${gaps.map((g) => g.toFixed(2))}`);
  assert.ok(nonDecreasing(gaps.map((g) => -g), 0.02), `gaps shrink: ${gaps.map((g) => g.toFixed(2))}`);
  assert.ok(all.some((x) => x.round.options.length === 3));
});

test('default mode rotation covers every mode of every game', () => {
  for (const id of GAME_ORDER) {
    const seen = new Set();
    for (let i = 0; i < 300; i++) {
      const r = GAMES[id].generate(levelFor(i), mulberry32(i * 7 + 1));
      seen.add(id === 'odds' ? r.type : r.mode);
    }
    for (const m of GAMES[id].modes) assert.ok(seen.has(m), `${id}: mode ${m} appears by default`);
  }
});

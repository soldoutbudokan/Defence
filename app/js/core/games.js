// Pure-logic generators for the quick "brain game" drills. No DOM here: every
// game exposes generate(level, rng[, {mode}]) -> plain serialisable round data
// and check(round, input) -> {ok, correct, detail?}. `level` is a continuous
// difficulty in [1, 10]; fractional levels blend the two neighbouring tiers.

import { randInt, pick, shuffle } from './rng.js';

// ---------------------------------------------------------------- helpers

const MINUS = '\u2212'; // "−" (typographic minus used in all display text)
const TIMES = '\u00d7'; // "×"
const DIVIDE = '\u00f7'; // "÷"

export const clampLevel = (level) => {
  const l = Number(level);
  return Number.isFinite(l) ? Math.min(10, Math.max(1, l)) : 1;
};
const lerp = (level, a, b) => a + ((b - a) * (clampLevel(level) - 1)) / 9;
const roundN = (x, n) => {
  const f = 10 ** n;
  return Math.round(x * f) / f + 0; // "+ 0" normalises -0
};

// Integer tier 1..10. A fractional level picks the upper tier with probability
// equal to its fractional part, so difficulty rises smoothly between tiers.
function tierOf(level, rng) {
  const l = clampLevel(level);
  const base = Math.floor(l);
  const r = rng();
  return Math.min(10, base + (r < l - base ? 1 : 0));
}

// Lenient numeric parse for typed answers ("−150", "$12.50", "37%", "3.2x").
export function toNumber(input) {
  if (typeof input === 'number') return input;
  if (typeof input !== 'string') return NaN;
  const s = input.trim().replace(/\u2212/g, '-').replace(/[,$%x\s]/gi, '');
  return s === '' ? NaN : Number(s);
}

// Four numeric options containing `answer` exactly once; every other option is
// at least `gap` away from the answer and from each other.
function makeOptions(rng, answer, cands, { gap = 1, dec = 0, lo = -Infinity, hi = Infinity, exclude = [] } = {}) {
  const opts = [answer];
  const fits = (v) =>
    Number.isFinite(v) && v >= lo && v <= hi && !exclude.includes(v) && opts.every((o) => Math.abs(o - v) >= gap - 1e-9);
  for (const c of shuffle(rng, cands)) {
    if (opts.length >= 4) break;
    const v = roundN(c, dec);
    if (fits(v)) opts.push(v);
  }
  for (let k = 1; opts.length < 4 && k < 400; k++) {
    for (const sign of shuffle(rng, [1, -1])) {
      if (opts.length >= 4) break;
      const v = roundN(answer + sign * k * gap, dec);
      if (fits(v)) opts.push(v);
    }
  }
  return shuffle(rng, opts);
}

const numEq = (a, b) => Number.isFinite(a) && Math.abs(a - b) <= 1e-9;

// ---------------------------------------------------------------- 1. math

function mathRound(tier, rng) {
  const addSub = (a, b, allowNeg) => {
    if (rng() < 0.5) return { mode: 'add', text: `${a} + ${b}`, answer: a + b };
    if (!allowNeg && a < b) [a, b] = [b, a];
    return { mode: 'sub', text: `${a} ${MINUS} ${b}`, answer: a - b };
  };
  const mul = (a, b) => ({ mode: 'mul', text: `${a} ${TIMES} ${b}`, answer: a * b });
  const div = (d, q) => ({ mode: 'div', text: `${d * q} ${DIVIDE} ${d}`, answer: q });
  const pct = (p, n) => ({ mode: 'pct', text: `${p}% of ${n}`, answer: roundN((p * n) / 100, 1) });
  const square = (n) => ({ mode: 'square', text: `${n}\u00b2`, answer: n * n });
  const frac = (dens) => {
    const b = pick(rng, dens);
    let a = randInt(rng, 1, b - 1);
    const gcd = (x, y) => (y ? gcd(y, x % y) : x);
    while (gcd(a, b) !== 1) a = randInt(rng, 1, b - 1);
    const exact = (1000 * a) % b === 0;
    return {
      mode: 'frac',
      text: `${a}/${b} as a percent${exact ? '' : ' (to 1 d.p.)'}`,
      answer: roundN((100 * a) / b, 1),
    };
  };

  switch (tier) {
    case 1:
      return addSub(randInt(rng, 1, 9), randInt(rng, 1, 9), false);
    case 2:
      return addSub(randInt(rng, 11, 49), randInt(rng, 2, 9), false);
    case 3:
      return addSub(randInt(rng, 11, 89), randInt(rng, 11, 89), false);
    case 4: {
      if (rng() < 0.45) {
        const a = randInt(rng, 11, 79);
        const b = randInt(rng, a + 2, 99);
        return { mode: 'sub', text: `${a} ${MINUS} ${b}`, answer: a - b };
      }
      const [a, b, c] = [randInt(rng, 11, 79), randInt(rng, 11, 79), randInt(rng, 11, 79)];
      return rng() < 0.5
        ? { mode: 'chain', text: `${a} + ${b} ${MINUS} ${c}`, answer: a + b - c }
        : { mode: 'chain', text: `${a} ${MINUS} ${b} + ${c}`, answer: a - b + c };
    }
    case 5:
      return rng() < 0.6
        ? mul(randInt(rng, 12, 49), randInt(rng, 3, 9))
        : div(randInt(rng, 3, 9), randInt(rng, 12, 49));
    case 6: {
      const r = rng();
      if (r < 0.4) return mul(randInt(rng, 34, 99), randInt(rng, 6, 9));
      if (r < 0.7) return div(randInt(rng, 11, 19), randInt(rng, 6, 25));
      return addSub(randInt(rng, 101, 899), randInt(rng, 101, 899), true);
    }
    case 7: {
      if (rng() < 0.5) return pct(pick(rng, [5, 10, 15, 20, 25, 30, 40, 50, 60, 75]), 20 * randInt(rng, 2, 30));
      return mul(10 * randInt(rng, 2, 9) + pick(rng, [-1, 1]), randInt(rng, 11, 19));
    }
    case 8: {
      if (rng() < 0.5) {
        return pct(pick(rng, [3, 7, 12, 16, 35, 45, 55, 65, 85, 95, 120, 150]), 10 * randInt(rng, 4, 90));
      }
      let b = randInt(rng, 21, 49);
      if (b % 10 === 0) b += 1;
      return mul(10 * randInt(rng, 2, 9) + pick(rng, [-2, -1, 1, 2]), b);
    }
    case 9: {
      const r = rng();
      if (r < 0.3) return square(randInt(rng, 11, 25));
      if (r < 0.55) return frac([4, 5, 8, 20, 25]);
      const form = randInt(rng, 0, 2);
      if (form === 0) {
        const [a, b, c] = [randInt(rng, 11, 19), randInt(rng, 3, 9), randInt(rng, 11, 99)];
        return { mode: 'chain', text: `${a} ${TIMES} ${b} ${MINUS} ${c}`, answer: a * b - c };
      }
      if (form === 1) {
        const [a, b, c] = [randInt(rng, 11, 49), randInt(rng, 11, 49), randInt(rng, 3, 9)];
        return { mode: 'chain', text: `(${a} + ${b}) ${TIMES} ${c}`, answer: (a + b) * c };
      }
      const [a, b, c, d] = [randInt(rng, 11, 15), randInt(rng, 3, 9), randInt(rng, 3, 9), randInt(rng, 3, 9)];
      return { mode: 'chain', text: `${a} ${TIMES} ${b} + ${c} ${TIMES} ${d}`, answer: a * b + c * d };
    }
    default: {
      const r = rng();
      if (r < 0.3) return square(randInt(rng, 21, 35));
      if (r < 0.55) return frac([3, 6, 7, 9, 11, 12]);
      const form = randInt(rng, 0, 3);
      if (form === 0) {
        const [c, q, b] = [randInt(rng, 3, 9), randInt(rng, 7, 25), randInt(rng, 11, 99)];
        const a = c * q + b;
        return { mode: 'chain', text: `(${a} ${MINUS} ${b}) ${DIVIDE} ${c}`, answer: q };
      }
      if (form === 1) {
        const [c, k, b] = [randInt(rng, 2, 9), randInt(rng, 3, 12), randInt(rng, 11, 19)];
        return { mode: 'chain', text: `${c * k} ${TIMES} ${b} ${DIVIDE} ${c}`, answer: k * b };
      }
      if (form === 2) {
        const [d, q, c, e] = [randInt(rng, 3, 12), randInt(rng, 6, 19), randInt(rng, 12, 19), randInt(rng, 3, 9)];
        return { mode: 'chain', text: `${d * q} ${DIVIDE} ${d} + ${c} ${TIMES} ${e}`, answer: q + c * e };
      }
      const [a, b, c, d] = [randInt(rng, 12, 29), randInt(rng, 3, 9), randInt(rng, 12, 29), randInt(rng, 3, 9)];
      return { mode: 'chain', text: `${a} ${TIMES} ${b} ${MINUS} ${c} ${TIMES} ${d}`, answer: a * b - c * d };
    }
  }
}

function generateMath(level, rng) {
  const tier = tierOf(level, rng);
  const { mode, text, answer } = mathRound(tier, rng);
  return {
    kind: 'math',
    mode,
    text,
    answer,
    input: 'number',
    timeLimitMs: Math.round(lerp(level, 8000, 20000) / 100) * 100,
  };
}

function checkMath(round, input) {
  return { ok: numEq(toNumber(input), round.answer), correct: round.answer };
}

// ---------------------------------------------------------------- 2. odds

export const impliedFromAmerican = (o) => (o < 0 ? -o / (-o + 100) : 100 / (o + 100));
export const decimalFromAmerican = (o) => (o < 0 ? 1 + 100 / -o : 1 + o / 100);
const fmtAm = (o) => (o < 0 ? `${MINUS}${-o}` : `+${o}`);
const fmtUsd = (v) => (v < 0 ? `${MINUS}$${(-v).toFixed(2)}` : `$${v.toFixed(2)}`);

const NICE_AM = [-400, -300, -200, -150, 100, 150, 200, 300, 400];
const MID_AM = [
  -400, -350, -300, -250, -225, -200, -180, -175, -160, -150, -140, -130, -125, -120, -110,
  100, 110, 120, 125, 130, 140, 150, 160, 175, 180, 200, 225, 250, 300, 350, 400,
];

function pickAmerican(tier, rng) {
  if (tier <= 2) return pick(rng, NICE_AM);
  if (tier <= 4) return pick(rng, MID_AM);
  const mag = 5 * randInt(rng, 20, 60 + 12 * (tier - 5));
  return rng() < 0.5 && mag !== 100 ? -mag : mag;
}

const ODDS_TYPES = {
  1: ['am2prob', 'dec2prob'],
  2: ['am2prob', 'dec2prob', 'prob2dec'],
  3: ['am2prob', 'dec2prob', 'prob2dec', 'prob2am', 'parlay'],
  4: ['am2prob', 'prob2am', 'parlay', 'ev', 'devig', 'kelly'],
  5: ['am2prob', 'prob2am', 'dec2prob', 'prob2dec', 'ev', 'devig'],
  6: ['am2prob', 'prob2am', 'ev', 'devig', 'kelly', 'parlay'],
  7: ['am2prob', 'prob2am', 'ev', 'devig', 'kelly', 'parlay'],
  8: ['prob2am', 'ev', 'devig', 'kelly', 'parlay'],
  9: ['prob2am', 'ev', 'devig', 'kelly', 'parlay'],
  10: ['prob2am', 'ev', 'devig', 'kelly', 'parlay'],
};

const ODDS_BUILDERS = {
  am2prob(tier, rng) {
    const o = pickAmerican(tier, rng);
    const imp = impliedFromAmerican(o);
    const answer = Math.round(imp * 100);
    const m = Math.abs(o);
    return {
      text: `American ${fmtAm(o)} ${'\u2192'} implied %?`,
      answer,
      unit: '%',
      tolerance: 1,
      explain:
        o < 0
          ? `${m} / (${m} + 100) = ${imp.toFixed(3)} ${'\u2192'} ${answer}%`
          : `100 / (${m} + 100) = ${imp.toFixed(3)} ${'\u2192'} ${answer}%`,
      cands: [100 - answer, 10000 / m, m / 10, answer / 2],
      opt: { gap: 3, lo: 1, hi: 99 },
    };
  },
  dec2prob(tier, rng) {
    const d =
      tier <= 2
        ? pick(rng, [1.25, 1.5, 1.6, 2, 2.5, 4, 5, 8, 10])
        : tier <= 4
          ? randInt(rng, 11, 50) / 10
          : randInt(rng, 105, 600) / 100;
    const answer = Math.round(100 / d);
    return {
      text: `Decimal ${d.toFixed(2)} ${'\u2192'} implied %?`,
      answer,
      unit: '%',
      tolerance: 1,
      explain: `1 / ${d.toFixed(2)} = ${(1 / d).toFixed(3)} ${'\u2192'} ${answer}%`,
      cands: [100 - answer, 100 / (d + 1), d * 10, 100 / (d - 0.5)],
      opt: { gap: 3, lo: 1, hi: 99 },
    };
  },
  prob2dec(tier, rng) {
    const p = tier <= 4 ? pick(rng, [10, 20, 25, 40, 50, 80]) : randInt(rng, 8, 90);
    const answer = roundN(100 / p, 2);
    return {
      text: `${p}% ${'\u2192'} fair decimal odds?`,
      answer,
      unit: 'x',
      tolerance: roundN(Math.max(0.02, answer * 0.02), 2),
      explain: `1 / ${(p / 100).toFixed(2)} = ${answer.toFixed(2)}`,
      cands: [100 / (100 - p), 1 + p / 100, (100 - p) / p, 100 / p + 1, p / 10],
      opt: { gap: roundN(Math.max(0.1, answer * 0.06), 2), dec: 2, lo: 1.01 },
    };
  },
  prob2am(tier, rng) {
    let p = tier <= 4 ? pick(rng, [20, 25, 40, 60, 75, 80]) : randInt(rng, 15, 85);
    if (p === 50) p = 52;
    const answer = p > 50 ? -Math.round((100 * p) / (100 - p)) : Math.round((100 * (100 - p)) / p);
    return {
      text: `${p}% ${'\u2192'} fair American odds?`,
      answer,
      unit: 'odds',
      tolerance: Math.max(5, Math.round(Math.abs(answer) * 0.03)),
      explain:
        p > 50
          ? `${MINUS}100 ${TIMES} ${p} / (100 ${MINUS} ${p}) = ${fmtAm(answer)}`
          : `+100 ${TIMES} (100 ${MINUS} ${p}) / ${p} = ${fmtAm(answer)}`,
      cands: [
        -answer,
        p > 50 ? Math.round((100 * (100 - p)) / p) : -Math.round((100 * p) / (100 - p)),
        p > 50 ? -Math.round((100 * (100 - p)) / p) - 100 : Math.round((100 * p) / (100 - p)) + 100,
        answer < 0 ? answer - 50 : answer + 50,
      ],
      opt: { gap: Math.max(10, Math.round(Math.abs(answer) * 0.08)) },
    };
  },
  ev(tier, rng) {
    let stake;
    let o;
    let p;
    if (tier <= 4) {
      stake = 100;
      o = pick(rng, [100, 150, 200, 300, -200]);
      p = 5 * randInt(rng, 4, 16);
    } else {
      stake = tier <= 6 ? pick(rng, [50, 100, 200]) : pick(rng, [20, 25, 40, 50, 60, 75, 80, 110, 150, 250]);
      o = pickAmerican(tier, rng);
      const imp = Math.round(impliedFromAmerican(o) * 100);
      p = Math.min(95, Math.max(5, imp + randInt(rng, -8, 10)));
    }
    const profit = stake * (decimalFromAmerican(o) - 1);
    const answer = roundN((p * profit - (100 - p) * stake) / 100, 2);
    const q = 100 - p;
    return {
      text: `Stake $${stake} at ${fmtAm(o)}, true win prob ${p}%: EV?`,
      answer,
      unit: '$',
      tolerance: roundN(Math.max(0.5, stake * 0.01), 2),
      explain: `EV = ${(p / 100).toFixed(2)} ${TIMES} $${profit.toFixed(2)} ${MINUS} ${(q / 100).toFixed(2)} ${TIMES} $${stake} = ${fmtUsd(answer)}`,
      cands: [(p * profit) / 100, (p * profit) / 100 - stake, -answer, (p * (profit + stake)) / 100, answer * 2],
      opt: { gap: roundN(Math.max(2, Math.abs(answer) * 0.12), 2), dec: 2 },
    };
  },
  devig(tier, rng) {
    let fav = -130;
    let dog = 110;
    let symmetric = tier <= 4 && rng() < 0.35;
    if (symmetric) {
      fav = dog = pick(rng, [-105, -110, -115, -120]);
    } else {
      for (let i = 0; i < 40; i++) {
        const f = tier <= 4 ? pick(rng, [-120, -130, -140, -150, -175, -200]) : -5 * randInt(rng, 23, 50 + 6 * (tier - 5));
        const impDogTarget = 1 + randInt(rng, 30, 60) / 1000 - impliedFromAmerican(f);
        const raw =
          impDogTarget >= 0.5
            ? -(100 * impDogTarget) / (1 - impDogTarget)
            : (100 * (1 - impDogTarget)) / impDogTarget;
        const d = 5 * Math.round(raw / 5);
        if (Math.abs(d) < 100 || d === -100) continue;
        const [pf, pd] = [impliedFromAmerican(f), impliedFromAmerican(d)];
        if (pf > pd + 0.005 && pf + pd > 1.005) {
          fav = f;
          dog = d;
          break;
        }
      }
    }
    const [pf, pd] = [impliedFromAmerican(fav), impliedFromAmerican(dog)];
    const answer = roundN((100 * pf) / (pf + pd), 1);
    const favFirst = tier < 6 || rng() < 0.5;
    const [a, b] = favFirst ? [fav, dog] : [dog, fav];
    const [sf, sd] = [(pf * 100).toFixed(2), (pd * 100).toFixed(2)];
    return {
      text: `${fmtAm(a)} / ${fmtAm(b)} ${'\u2192'} fair % ${symmetric ? '(each side)' : 'for the favourite'}`,
      answer,
      unit: '%',
      tolerance: tier >= 8 ? 0.5 : 1,
      explain: `Implied ${sf}% and ${sd}%; ${sf} / (${sf} + ${sd}) = ${answer.toFixed(1)}%`,
      cands: [pf * 100, 100 - answer, pd * 100, pf * 100 - (pf + pd - 1) * 100],
      opt: { gap: 2.5, dec: 1, lo: 1, hi: 99 },
    };
  },
  kelly(tier, rng) {
    let dec = 2;
    let label = 'even money';
    let pi;
    if (tier <= 4) {
      pi = pick(rng, [55, 60, 65, 70, 75]);
    } else {
      const r = rng();
      if (tier >= 7 && r < 0.3) {
        dec = pick(rng, [1.8, 1.91, 2.2, 2.75, 3.5]);
        label = `decimal ${dec.toFixed(2)}`;
      } else if (r < 0.85) {
        const o = pick(rng, tier >= 7 ? [-200, -150, -120, -110, 110, 120, 150, 200, 250, 300] : [110, 120, 150, 200, 250, 300]);
        dec = decimalFromAmerican(o);
        label = fmtAm(o);
      }
      pi = Math.min(95, Math.floor(100 / dec) + randInt(rng, 2, 10));
    }
    const b = dec - 1;
    const p = pi / 100;
    const q = (100 - pi) / 100;
    const f = (b * p - q) / b;
    const answer = roundN(f * 100, 1);
    return {
      text: `p = ${p.toFixed(2)} at ${label} ${'\u2192'} Kelly %?`,
      answer,
      unit: '%',
      tolerance: tier >= 8 ? 0.5 : 1,
      explain: `b = ${b.toFixed(2)}; f = (b${'\u00b7'}p ${MINUS} q) / b = (${b.toFixed(2)} ${TIMES} ${p.toFixed(2)} ${MINUS} ${q.toFixed(2)}) / ${b.toFixed(2)} = ${f.toFixed(3)} ${'\u2192'} ${answer.toFixed(1)}%`,
      cands: [pi, (b * p - q) * 100 + 5, pi - 50, answer / 2, answer * 2],
      opt: { gap: 2.5, dec: 1, lo: 0.5, hi: 99 },
    };
  },
  parlay(tier, rng) {
    const legs = tier >= 9 ? 3 : 2;
    let decs;
    let text;
    let explain;
    if (tier <= 6) {
      decs = [];
      for (let i = 0; i < legs; i++) {
        decs.push(tier <= 4 ? pick(rng, [1.2, 1.5, 1.8, 2, 2.5, 3, 4]) : randInt(rng, 12, 35) / 10);
      }
      const shown = decs.map((d) => d.toFixed(2)).join(` ${TIMES} `);
      text = `Parlay ${shown} ${'\u2192'} decimal odds?`;
      explain = shown;
    } else {
      const odds = [];
      for (let i = 0; i < legs; i++) odds.push(pick(rng, MID_AM.filter((o) => Math.abs(o) <= 250)));
      decs = odds.map(decimalFromAmerican);
      text = `Parlay ${odds.map(fmtAm).join(' & ')} ${'\u2192'} decimal odds?`;
      explain = `${odds.map((o, i) => `${fmtAm(o)} ${'\u2192'} ${decs[i].toFixed(3)}`).join(', ')}; ${decs.map((d) => d.toFixed(3)).join(` ${TIMES} `)}`;
    }
    const product = decs.reduce((a, d) => a * d, 1);
    const answer = roundN(product, 2);
    const sum = decs.reduce((a, d) => a + d, 0);
    return {
      text,
      answer,
      unit: 'x',
      tolerance: roundN(Math.max(0.05, answer * 0.02), 2),
      explain: `${explain} = ${answer.toFixed(2)}`,
      cands: [sum, sum - 1, product - 1, product + 1, decs.reduce((a, d) => a * (d - 1), 1) + 1],
      opt: { gap: roundN(Math.max(0.15, answer * 0.06), 2), dec: 2, lo: 1.01 },
    };
  },
};

function generateOdds(level, rng, { mode } = {}) {
  const tier = tierOf(level, rng);
  const type = mode && ODDS_BUILDERS[mode] ? mode : pick(rng, ODDS_TYPES[tier]);
  const b = ODDS_BUILDERS[type](tier, rng);
  const round = {
    kind: 'odds',
    type,
    text: b.text,
    answer: b.answer,
    tolerance: b.tolerance,
    unit: b.unit,
    input: 'number',
    explain: b.explain,
  };
  if (tier <= 4) {
    round.input = 'choice';
    round.tolerance = 0;
    round.options = makeOptions(rng, b.answer, b.cands, b.opt);
  }
  return round;
}

function checkOdds(round, input) {
  const v = toNumber(input);
  let ok = Number.isFinite(v) && Math.abs(v - round.answer) <= round.tolerance + 1e-9;
  // "+100" and "−100" are the same price.
  if (!ok && round.type === 'prob2am' && Number.isFinite(v)) {
    const norm = (x) => (x === -100 ? 100 : x);
    ok = Math.abs(norm(v) - norm(round.answer)) <= round.tolerance + 1e-9 && Math.sign(v) === Math.sign(round.answer);
  }
  return { ok, correct: round.answer, detail: round.explain };
}

// ---------------------------------------------------------------- 3. estimate

function scatterDots(rng, n) {
  const margin = 0.05;
  let minDist = Math.min(0.13, 0.62 / Math.sqrt(n));
  for (;;) {
    const dots = [];
    let tries = 0;
    while (dots.length < n && tries < n * 400) {
      tries++;
      const x = roundN(margin + rng() * (1 - 2 * margin), 4);
      const y = roundN(margin + rng() * (1 - 2 * margin), 4);
      if (dots.every((d) => Math.hypot(d.x - x, d.y - y) >= minDist)) dots.push({ x, y });
    }
    if (dots.length === n) return { dots, minDist: Math.floor(minDist * 1e4) / 1e4 };
    minDist *= 0.9;
  }
}

const ESTIMATE_MODES = ['dots', 'bar', 'calc'];

function generateEstimate(level, rng, { mode } = {}) {
  const tier = tierOf(level, rng);
  const m = ESTIMATE_MODES.includes(mode) ? mode : pick(rng, ESTIMATE_MODES);
  const tolerancePct = roundN(lerp(level, 25, 8), 1);
  if (m === 'dots') {
    const n = randInt(rng, Math.round(lerp(level, 8, 60)), Math.round(lerp(level, 15, 120)));
    const { dots, minDist } = scatterDots(rng, n);
    return {
      kind: 'estimate',
      mode: 'dots',
      dots,
      n,
      minDist,
      showMs: Math.round(lerp(level, 2000, 1200) / 50) * 50,
      answer: n,
      tolerancePct,
      input: 'number',
    };
  }
  if (m === 'bar') {
    const pctValue = tier <= 2 ? 5 * randInt(rng, 3, 19) : randInt(rng, 12, 95);
    return {
      kind: 'estimate',
      mode: 'bar',
      fraction: pctValue / 100,
      answer: pctValue,
      tolerancePct,
      input: 'number',
    };
  }
  const digits = [[2, 1], [2, 1], [2, 2], [2, 2], [3, 2], [3, 2], [3, 3], [3, 3], [4, 3], [4, 3]][tier - 1];
  const operand = (d) => {
    let v = randInt(rng, d === 1 ? 3 : 10 ** (d - 1) + 1, 10 ** d - 1);
    if (d > 1 && v % 10 === 0) v += randInt(rng, 1, 9);
    return v;
  };
  const a = operand(digits[0]);
  const b = operand(digits[1]);
  return {
    kind: 'estimate',
    mode: 'calc',
    text: `${a} ${TIMES} ${b} \u2248 ?`,
    answer: a * b,
    tolerancePct,
    input: 'number',
  };
}

function checkEstimate(round, input) {
  const v = toNumber(input);
  const rel = Number.isFinite(v) ? Math.abs(v - round.answer) / Math.abs(round.answer) : Infinity;
  const ok = rel <= round.tolerancePct / 100 + 1e-9;
  return {
    ok,
    correct: round.answer,
    detail: Number.isFinite(rel)
      ? `off by ${(rel * 100).toFixed(1)}% (allowed ${round.tolerancePct}%)`
      : 'no answer',
    errorPct: Number.isFinite(rel) ? roundN(rel * 100, 1) : null,
  };
}

// ---------------------------------------------------------------- 4. memory

function digitSequence(rng, len) {
  for (;;) {
    const seq = [];
    while (seq.length < len) {
      const n = seq.length;
      const okDigit = (d) => {
        if (n >= 1 && d === seq[n - 1]) return false; // immediate repeat
        if (n >= 2 && d - seq[n - 1] === seq[n - 1] - seq[n - 2] && Math.abs(d - seq[n - 1]) <= 2) return false; // runs 1-2-3, 2-4-6
        if (n >= 2 && d === seq[n - 2]) return false; // A-B-A echo
        if (seq.filter((x) => x === d).length >= 2) return false;
        return true;
      };
      const choices = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter(okDigit);
      if (!choices.length) break;
      seq.push(pick(rng, choices));
    }
    if (seq.length === len) return seq;
  }
}

const MEMORY_MODES = ['digits', 'grid'];

function generateMemory(level, rng, { mode } = {}) {
  const tier = tierOf(level, rng);
  const m = MEMORY_MODES.includes(mode) ? mode : pick(rng, MEMORY_MODES);
  const coin = rng();
  if (m === 'digits') {
    // Forward span 4 (L1) .. 10 (L10). From L6 half the rounds are reverse
    // recall, two digits shorter so the step up in difficulty stays smooth.
    const span = 4 + Math.round(((tier - 1) * 6) / 9);
    const reverse = tier >= 6 && coin < 0.5;
    return {
      kind: 'memory',
      mode: 'digits',
      seq: digitSequence(rng, reverse ? span - 2 : span),
      showMsPer: Math.round(lerp(level, 1000, 700) / 10) * 10,
      reverse,
      input: 'digits',
    };
  }
  const size = tier <= 3 ? 3 : tier <= 7 ? 4 : 5;
  const count = 3 + Math.round(((tier - 1) * 5) / 9);
  const ordered = tier >= 3 && coin < lerp(tier, 0.4, 0.9);
  const all = Array.from({ length: size * size }, (_, i) => i);
  return {
    kind: 'memory',
    mode: 'grid',
    size,
    cells: shuffle(rng, all).slice(0, count),
    showMsPer: Math.round(lerp(level, 900, 500) / 10) * 10,
    ordered,
    input: 'cells',
  };
}

function checkMemory(round, input) {
  let got = input;
  if (typeof got === 'string') got = got.replace(/\D/g, '').split('').map(Number);
  if (!Array.isArray(got)) got = [];
  got = got.map(Number);
  if (round.mode === 'digits') {
    const want = round.reverse ? round.seq.slice().reverse() : round.seq.slice();
    const ok = got.length === want.length && want.every((d, i) => d === got[i]);
    return { ok, correct: want, detail: round.reverse ? 'reverse order' : 'same order' };
  }
  const want = round.cells.slice();
  let ok = got.length === want.length;
  if (ok && round.ordered) ok = want.every((c, i) => c === got[i]);
  if (ok && !round.ordered) ok = new Set(got).size === got.length && got.every((c) => want.includes(c));
  return { ok, correct: want, detail: round.ordered ? 'same order' : 'any order' };
}

// ---------------------------------------------------------------- 5. logic

const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97, 101, 103, 107, 109, 113];

const diffs = (s) => s.slice(1).map((v, i) => v - s[i]);

function fitPoly(s, order) {
  if (s.length < order + 2) return null;
  const levels = [s];
  for (let k = 0; k < order; k++) levels.push(diffs(levels[k]));
  const top = levels[order];
  if (!top.every((v) => v === top[0])) return null;
  return levels.reduce((sum, l) => sum + l[l.length - 1], 0);
}

function fitGeometric(s) {
  if (s.length < 3 || s.some((v) => v === 0) || s[0] === s[1]) return null;
  for (let i = 2; i < s.length; i++) if (s[i] * s[0] !== s[i - 1] * s[1]) return null;
  const next = (s[s.length - 1] * s[1]) / s[0];
  return Number.isInteger(next) ? next : null;
}

function fitFib(s) {
  if (s.length < 4) return null;
  for (let i = 2; i < s.length; i++) if (s[i] !== s[i - 1] + s[i - 2]) return null;
  return s[s.length - 1] + s[s.length - 2];
}

function fitAffine(s) {
  if (s.length < 4 || s[1] === s[0]) return null;
  const r = (s[2] - s[1]) / (s[1] - s[0]);
  if (!Number.isInteger(r) || Math.abs(r) < 2 || Math.abs(r) > 10) return null;
  const c = s[1] - r * s[0];
  for (let i = 1; i < s.length; i++) if (s[i] !== r * s[i - 1] + c) return null;
  return r * s[s.length - 1] + c;
}

function fitAltDiff(s) {
  if (s.length < 5) return null;
  const d = diffs(s);
  for (let i = 2; i < d.length; i++) if (d[i] !== d[i - 2]) return null;
  return s[s.length - 1] + d[d.length - 2];
}

function fitAltRatio(s) {
  if (s.length < 5 || s.some((v) => v === 0)) return null;
  for (let i = 2; i + 1 < s.length; i++) if (s[i + 1] * s[i - 2] !== s[i] * s[i - 1]) return null;
  const n = s.length;
  const next = (s[n - 1] * s[n - 2]) / s[n - 3];
  return Number.isInteger(next) ? next : null;
}

// Alternating "+a" and "×b" steps, either one first.
function fitAltOps(s) {
  if (s.length < 5) return [];
  const out = [];
  for (const addFirst of [true, false]) {
    const ai = addFirst ? 0 : 1; // index of the first "+a" step
    const mi = addFirst ? 1 : 0; // index of the first "×b" step
    if (s[mi] === 0) continue;
    const a = s[ai + 1] - s[ai];
    const b = s[mi + 1] / s[mi];
    if (a === 0 || !Number.isInteger(b) || Math.abs(b) < 2) continue;
    const step = (v, i) => ((i % 2 === 0) === addFirst ? v + a : v * b);
    let ok = true;
    for (let i = 0; i + 1 < s.length; i++) if (step(s[i], i) !== s[i + 1]) ok = false;
    if (ok) out.push(step(s[s.length - 1], s.length - 1));
  }
  return out;
}

function fitInterleaved(s) {
  if (s.length < 6) return [];
  const subs = [s.filter((_, i) => i % 2 === 0), s.filter((_, i) => i % 2 === 1)];
  const simple = (t) => [fitPoly(t, 1), fitGeometric(t)].filter((v) => v !== null);
  const fits = subs.map(simple);
  if (!fits[0].length || !fits[1].length) return [];
  return fits[s.length % 2];
}

function fitPrimes(s) {
  if (s.length < 4) return null;
  const k = PRIMES.indexOf(s[0]);
  if (k < 0 || k + s.length >= PRIMES.length) return null;
  for (let i = 0; i < s.length; i++) if (PRIMES[k + i] !== s[i]) return null;
  return PRIMES[k + s.length];
}

function fitCubes(s) {
  if (s.length < 4) return null;
  const k = Math.round(Math.cbrt(s[0]));
  for (let i = 0; i < s.length; i++) if ((k + i) ** 3 !== s[i]) return null;
  return (k + s.length) ** 3;
}

// Every "simple rule" that explains the shown terms, with the next term each
// one predicts. A sequence round is only used when all of these agree.
export function fitRules(seq) {
  const out = [];
  const add = (rule, next) => {
    if (next !== null && next !== undefined) out.push({ rule, next });
  };
  add('arithmetic', fitPoly(seq, 1));
  add('second-order', fitPoly(seq, 2));
  add('third-order', fitPoly(seq, 3));
  add('geometric', fitGeometric(seq));
  add('fibonacci', fitFib(seq));
  add('affine', fitAffine(seq));
  add('alternating-differences', fitAltDiff(seq));
  add('alternating-ratios', fitAltRatio(seq));
  for (const n of fitAltOps(seq)) add('alternating-ops', n);
  for (const n of fitInterleaved(seq)) add('interleaved', n);
  add('primes', fitPrimes(seq));
  add('cubes', fitCubes(seq));
  return out;
}

const fmtStep = (d) => (d < 0 ? `${MINUS}${-d}` : `+${d}`);

const SEQ_FAMILIES = {
  arith(tier, rng) {
    const len = tier <= 2 ? 4 : 5;
    let d = tier <= 1 ? randInt(rng, 2, 5) : tier === 2 ? randInt(rng, 3, 9) : tier === 3 ? randInt(rng, 6, 15) : randInt(rng, 7, 25);
    let start = tier <= 1 ? randInt(rng, 1, 9) : randInt(rng, 1, 10 * tier);
    if (tier >= 2 && rng() < 0.35) {
      start = tier >= 4 ? randInt(rng, 10, 80) : d * (len + 1) + randInt(rng, 1, 30);
      d = -d;
    }
    const all = Array.from({ length: len + 1 }, (_, i) => start + i * d);
    return { all, rule: fmtStep(d), cands: [all[len] + d, all[len] - d, all[len - 1] * 2] };
  },
  geom(tier, rng) {
    const r = tier <= 3 ? randInt(rng, 2, 3) : randInt(rng, 2, 5);
    const len = r >= 4 ? 4 : tier <= 3 ? 4 : 5;
    const start = randInt(rng, 1, tier <= 3 ? 4 : 7);
    const all = Array.from({ length: len + 1 }, (_, i) => start * r ** i);
    if (tier >= 4 && rng() < 0.3) {
      all.reverse();
      return { all, rule: `${DIVIDE}${r}`, cands: [all[len - 1] - (all[len - 2] - all[len - 1]), all[len] - 1] };
    }
    return { all, rule: `${TIMES}${r}`, cands: [all[len - 1] + (all[len - 1] - all[len - 2]), all[len - 1] * (r + 1), all[len - 1] * (r - 1) + 1] };
  },
  altDiff(tier, rng) {
    const a = randInt(rng, 2, 9);
    let b = randInt(rng, 1, 9);
    if (b === a) b += 1;
    const steps = [a, rng() < 0.6 ? -b : b];
    const all = [randInt(rng, 1, 20)];
    for (let i = 0; i < 6; i++) all.push(all[i] + steps[i % 2]);
    return { all, rule: `alternate ${fmtStep(steps[0])}, ${fmtStep(steps[1])}`, cands: [all[5] + steps[1], all[5] + steps[0] + steps[1]] };
  },
  second(tier, rng) {
    let d = tier >= 9 ? randInt(rng, -5, 10) : randInt(rng, 1, 5);
    let dd = tier >= 9 ? randInt(rng, 2, 7) : randInt(rng, 1, 4);
    if (tier >= 9 && rng() < 0.3) {
      dd = -dd;
      d = randInt(rng, 12, 30);
    }
    const all = [randInt(rng, 1, tier >= 9 ? 40 : 10)];
    for (let i = 0; i < 5; i++) all.push(all[i] + d + i * dd);
    return {
      all,
      rule: `differences ${dd > 0 ? 'grow' : 'shrink'} by ${Math.abs(dd)} each step`,
      cands: [all[4] + (all[4] - all[3]), all[5] + dd, all[5] - dd],
    };
  },
  altOps(tier, rng) {
    let a = tier >= 9 ? randInt(rng, -3, 6) : randInt(rng, 1, 5);
    if (a === 0) a = 4;
    const b = randInt(rng, 2, 3);
    const addFirst = rng() < 0.5;
    const all = [randInt(rng, 1, 4)];
    for (let i = 0; i < 6; i++) all.push((i % 2 === 0) === addFirst ? all[i] + a : all[i] * b);
    const ops = addFirst ? [fmtStep(a), `${TIMES}${b}`] : [`${TIMES}${b}`, fmtStep(a)];
    return { all, rule: `alternate ${ops[0]}, ${ops[1]}`, cands: [all[5] + a, all[5] * b, all[5] + (all[5] - all[4])] };
  },
  squares(tier, rng) {
    const k = randInt(rng, 1, 8);
    const c = rng() < 0.45 ? pick(rng, [-3, -2, -1, 1, 2, 3]) : 0;
    const all = Array.from({ length: 6 }, (_, i) => (k + i) ** 2 + c);
    return {
      all,
      rule: c === 0 ? 'n\u00b2' : `n\u00b2 ${c < 0 ? MINUS : '+'} ${Math.abs(c)}`,
      cands: [all[4] + (all[4] - all[3]), all[5] + 2, all[5] - 2, all[5] + 1],
    };
  },
  primes(tier, rng) {
    const k = randInt(rng, 0, 7);
    const all = PRIMES.slice(k, k + 6);
    return { all, rule: 'primes', cands: [all[5] + 2, all[5] - 2, all[4] + 2, all[4] + 4, all[4] + 6, all[4] + 1] };
  },
  fib(tier, rng) {
    const len = rng() < 0.5 ? 5 : 6;
    const a = tier >= 10 ? randInt(rng, -6, 12) : randInt(rng, 1, 6);
    const b = tier >= 10 ? randInt(rng, 3, 15) : randInt(rng, 1, 9);
    const all = [a, b];
    while (all.length < len + 1) all.push(all[all.length - 1] + all[all.length - 2]);
    return {
      all,
      rule: 'each term = sum of the previous two',
      cands: [all[len - 1] * 2, all[len - 1] + (all[len - 1] - all[len - 2]) + 1, all[len] + all[0]],
    };
  },
  cubes(tier, rng) {
    const k = randInt(rng, 1, 4);
    const all = Array.from({ length: 5 }, (_, i) => (k + i) ** 3);
    return { all, rule: 'n\u00b3', cands: [(k + 4) ** 2 * 4, all[3] + (all[3] - all[2]), all[4] + 1, all[4] - (k + 4)] };
  },
  affine(tier, rng) {
    const r = tier >= 10 ? randInt(rng, 2, 4) : randInt(rng, 2, 3);
    const mag = randInt(rng, 1, tier >= 10 ? 9 : 5);
    const c = rng() < 0.5 ? mag : -mag;
    let start = randInt(rng, 1, 6);
    if (start * (r - 1) + c === 0) start += 1; // avoid the fixed point (constant sequence)
    const all = [start];
    for (let i = 0; i < 5; i++) all.push(all[i] * r + c);
    return {
      all,
      rule: `${TIMES}${r} ${c < 0 ? MINUS : '+'} ${mag}`,
      cands: [all[4] * r, all[4] * r - c, all[4] + (all[4] - all[3])],
    };
  },
  interleaved(tier, rng) {
    const len = rng() < 0.5 ? 6 : 7;
    const nz = (lo, hi) => {
      const v = randInt(rng, lo, hi);
      return v === 0 ? hi : v;
    };
    const da = nz(-6, 9);
    let db = nz(-6, 9);
    if (db === da) db = da + 2 === 0 ? 3 : da + 2;
    const geo = tier >= 10 && rng() < 0.4 ? randInt(rng, 2, 3) : 0;
    const A = [randInt(rng, 1, 30)];
    const B = [randInt(rng, geo ? 1 : 1, geo ? 5 : 30)];
    for (let i = 0; i < 4; i++) {
      A.push(A[i] + da);
      B.push(geo ? B[i] * geo : B[i] + db);
    }
    const all = [];
    for (let i = 0; i <= len; i++) all.push(i % 2 === 0 ? A[i / 2] : B[(i - 1) / 2]);
    return {
      all,
      rule: `interleaved: ${fmtStep(da)} | ${geo ? `${TIMES}${geo}` : fmtStep(db)}`,
      cands: [all[len - 1] + (len % 2 === 0 ? da : db), all[len - 1] + (all[len - 1] - all[len - 2]), all[len - 2] + (len % 2 === 0 ? db : da)],
    };
  },
};

const SEQ_POOL = {
  1: ['arith'],
  2: ['arith'],
  3: ['arith', 'geom'],
  4: ['arith', 'geom'],
  5: ['altDiff', 'second', 'geom'],
  6: ['second', 'altOps', 'altDiff'],
  7: ['squares', 'primes', 'fib', 'altOps'],
  8: ['affine', 'fib', 'cubes', 'squares'],
  9: ['interleaved', 'affine', 'second', 'altOps'],
  10: ['interleaved', 'affine', 'second', 'altOps', 'fib'],
};

function sequenceRound(tier, rng) {
  for (let attempt = 0; attempt < 200; attempt++) {
    // After many rejections fall back to a plain arithmetic rule, which every
    // fitter that matches it agrees with.
    const family = attempt < 150 ? pick(rng, SEQ_POOL[tier]) : 'arith';
    const { all, rule, cands } = SEQ_FAMILIES[family](tier, rng);
    const seq = all.slice(0, -1);
    const answer = all[all.length - 1];
    if (all.some((v) => !Number.isInteger(v) || Math.abs(v) > 9999)) continue;
    if (tier < 4 && all.some((v) => v < 0)) continue;
    const fits = fitRules(seq);
    if (!fits.length || fits.some((f) => f.next !== answer)) continue; // ambiguous or unexplained
    const last = seq[seq.length - 1];
    const lastDiff = last - seq[seq.length - 2];
    const generic = [last + lastDiff, answer + 1, answer - 1, answer + 2, answer - 2, 2 * answer - last];
    if (Math.abs(answer) >= 40) generic.push(answer + 10, answer - 10);
    const pool = [...cands, ...shuffle(rng, generic).slice(0, 3)].filter((c) => c !== last);
    const options = makeOptions(rng, answer, pool, { gap: 1, lo: tier < 4 ? 0 : -Infinity, exclude: [last] });
    // Belt and braces: no distractor may be the continuation of any simple rule.
    if (options.some((o) => o !== answer && fits.some((f) => f.next === o))) continue;
    return { kind: 'logic', mode: 'sequence', family, seq, options, answer, rule, input: 'choice' };
  }
  /* c8 ignore next */
  throw new Error('sequence generation failed');
}

const NAMES = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jon', 'Kit', 'Lou', 'Max', 'Nia'];
const DIMENSIONS = [
  { adj: 'tall', more: 'taller', less: 'shorter', most: 'tallest', least: 'shortest' },
  { adj: 'old', more: 'older', less: 'younger', most: 'oldest', least: 'youngest' },
  { adj: 'fast', more: 'faster', less: 'slower', most: 'fastest', least: 'slowest' },
  { adj: 'heavy', more: 'heavier', less: 'lighter', most: 'heaviest', least: 'lightest' },
];

function permutations(n) {
  const out = [];
  const go = (cur, used) => {
    if (cur.length === n) return void out.push(cur.slice());
    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      used[i] = true;
      cur.push(i);
      go(cur, used);
      cur.pop();
      used[i] = false;
    }
  };
  go([], []);
  return out;
}

// pairs: [hi, lo] entity indices ("hi ranks above lo"). Returns the set of
// entities that can sit at rank `pos` (0 = most) plus the number of orders
// consistent with the premises.
function solveOrder(n, pairs, pos) {
  const at = new Set();
  let count = 0;
  for (const perm of permutations(n)) {
    const rank = [];
    perm.forEach((entity, r) => (rank[entity] = r));
    if (pairs.every(([h, l]) => rank[h] < rank[l])) {
      at.add(perm[pos]);
      count++;
    }
  }
  return { at, count };
}

function orderRound(tier, rng) {
  const n = tier <= 4 ? 3 : tier <= 7 ? 4 : 5;
  const dim = pick(rng, DIMENSIONS);
  const names = shuffle(rng, NAMES).slice(0, n); // names[0] ranks highest
  const kinds = tier <= 2 ? ['most', 'least'] : n === 3 ? ['most', 'least', 'middle'] : n === 4 ? ['most', 'least', 'second-most', 'second-least'] : ['most', 'least', 'second-most', 'second-least', 'middle'];
  const kind = pick(rng, kinds);
  const pos = { most: 0, least: n - 1, 'second-most': 1, 'second-least': n - 2, middle: (n - 1) / 2 }[kind];
  const question = {
    most: `Who is ${dim.most}?`,
    least: `Who is ${dim.least}?`,
    'second-most': `Who is second ${dim.most}?`,
    'second-least': `Who is second ${dim.least}?`,
    middle: 'Who is in the middle?',
  }[kind];

  let pairs = Array.from({ length: n - 1 }, (_, i) => [i, i + 1]);
  if (tier >= 5) {
    const allPairs = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) allPairs.push([i, j]);
    for (let attempt = 0; attempt < 40; attempt++) {
      let cand = shuffle(rng, allPairs).slice(0, n + randInt(rng, -1, 1));
      if (solveOrder(n, cand, pos).at.size !== 1) continue;
      // Drop premises that are not needed, so nothing is given away for free.
      for (let i = cand.length - 1; i >= 0; i--) {
        const without = cand.filter((_, j) => j !== i);
        if (solveOrder(n, without, pos).at.size === 1) cand = without;
      }
      pairs = cand;
      break;
    }
  }
  if (tier >= 2) pairs = shuffle(rng, pairs);
  const forms = tier <= 1 ? [0] : tier <= 3 ? [0, 1] : [0, 1, 2];
  const premises = pairs.map(([h, l]) => {
    const form = pick(rng, forms);
    if (form === 0) return `${names[h]} is ${dim.more} than ${names[l]}`;
    if (form === 1) return `${names[l]} is ${dim.less} than ${names[h]}`;
    return `${names[l]} is not as ${dim.adj} as ${names[h]}`;
  });
  const { at, count } = solveOrder(n, pairs, pos);
  /* c8 ignore next */
  if (at.size !== 1 || !at.has(pos)) throw new Error('order puzzle not uniquely determined');
  return {
    kind: 'logic',
    mode: 'order',
    premises,
    question,
    options: shuffle(rng, names),
    answer: names[pos],
    explain: `${count === 1 ? 'Order' : 'One consistent order'} (${dim.most} first): ${names.join(' > ')}`,
    input: 'choice',
  };
}

const LOGIC_MODES = ['sequence', 'order'];

function generateLogic(level, rng, { mode } = {}) {
  const tier = tierOf(level, rng);
  const m = LOGIC_MODES.includes(mode) ? mode : pick(rng, LOGIC_MODES);
  return m === 'sequence' ? sequenceRound(tier, rng) : orderRound(tier, rng);
}

function checkLogic(round, input) {
  if (round.mode === 'sequence') {
    return { ok: numEq(toNumber(input), round.answer), correct: round.answer, detail: `Rule: ${round.rule}` };
  }
  return { ok: String(input).trim() === round.answer, correct: round.answer, detail: round.explain };
}

// ---------------------------------------------------------------- 6. reflex

export const STROOP_COLORS = ['red', 'blue', 'green', 'yellow'];
const REFLEX_MODES = ['gonogo', 'stroop'];

function generateReflex(level, rng, { mode } = {}) {
  const m = REFLEX_MODES.includes(mode) ? mode : pick(rng, REFLEX_MODES);
  if (m === 'gonogo') {
    const n = randInt(rng, 6, 10);
    const noGo = Math.max(1, Math.round(n * 0.25));
    // First trial is always "go" so the player is never punished for starting.
    const rest = shuffle(rng, Array.from({ length: n - 1 }, (_, i) => i >= noGo));
    return {
      kind: 'reflex',
      mode: 'gonogo',
      trials: [true, ...rest].map((go) => ({ go, delayMs: randInt(rng, 700, 2200) })),
      targetMs: Math.round(lerp(level, 520, 300)),
    };
  }
  const total = 5;
  const incongruent = Math.min(total, Math.max(1, Math.round(lerp(level, 1, 5))));
  const flags = shuffle(rng, Array.from({ length: total }, (_, i) => i < incongruent));
  const perTrialMs = Math.round(lerp(level, 2500, 1100) / 10) * 10;
  return {
    kind: 'reflex',
    mode: 'stroop',
    trials: flags.map((clash) => {
      const word = pick(rng, STROOP_COLORS);
      const ink = clash ? pick(rng, STROOP_COLORS.filter((c) => c !== word)) : word;
      return { word: word.toUpperCase(), ink, options: STROOP_COLORS.slice(), answer: ink };
    }),
    perTrialMs,
    targetMs: Math.round(perTrialMs * 0.75),
  };
}

function median(values) {
  if (!values.length) return null;
  const s = values.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// results: [{ok, ms}] aligned with round.trials. For go/no-go a correctly
// withheld no-go trial is {ok: true, ms: null}. Median is over correct
// responses that have a time (go trials only for go/no-go).
function checkReflex(round, results) {
  const res = Array.isArray(results) ? results : [];
  const n = round.trials.length;
  let right = 0;
  const times = [];
  for (let i = 0; i < n; i++) {
    const r = res[i];
    if (!r || !r.ok) continue;
    right++;
    const timed = round.mode !== 'gonogo' || round.trials[i].go;
    if (timed && Number.isFinite(r.ms)) times.push(r.ms);
  }
  const medianMs = median(times);
  const accurate = right / n >= 0.8 - 1e-9;
  const ok = accurate && medianMs !== null && medianMs <= round.targetMs;
  return {
    ok,
    correct: `at least 80% correct, median ${'\u2264'} ${round.targetMs} ms`,
    detail: `${right}/${n} correct, median ${medianMs === null ? 'n/a' : `${Math.round(medianMs)} ms`}`,
    medianMs,
  };
}

// ---------------------------------------------------------------- 7. strategy

const xorAll = (piles) => piles.reduce((a, p) => a ^ p, 0);

// Every move that leaves nim-sum 0 (normal play: last stone wins).
export function nimWinningMoves(piles) {
  const x = xorAll(piles);
  const out = [];
  if (x === 0) return out;
  piles.forEach((p, pile) => {
    const target = p ^ x;
    if (target < p) out.push({ pile, take: p - target });
  });
  return out;
}

// Why the position left behind is lost for whoever must move from it.
function nimWhy(left) {
  if (!left.length) return 'That takes the last one.';
  if (left.length === 2) return `That leaves ${left[0]} and ${left[1]}. Now copy every move in the other pile and you take the last one.`;
  const bits = (n) => [4, 2, 1].filter((b) => n & b).join('+') || '0';
  const big = left.some((n) => n > 7);
  return `That leaves ${left.join(', ')}. ${big ? 'Split each pile into 8s, 4s, 2s and 1s' : `Split into 4s, 2s and 1s: ${left.map(bits).join(' | ')}`}; each size now comes in pairs, so you can always answer.`;
}

function nimRound(tier, rng) {
  const count = tier <= 3 ? 2 : tier <= 7 ? 3 : 4;
  const max = { 1: 5, 2: 7, 3: 9, 4: 5, 5: 6, 6: 7, 7: 9, 8: 6, 9: 8, 10: 9 }[tier];
  let piles = [3, 4, 5].slice(0, count === 2 ? 2 : 3);
  for (let attempt = 0; attempt < 400; attempt++) {
    const cand = Array.from({ length: count }, () => randInt(rng, count === 2 ? 2 : 1, max));
    if (cand.reduce((a, p) => a + p, 0) < 6) continue;
    if (nimWinningMoves(cand).length === 1) {
      piles = cand;
      break;
    }
  }
  const answer = nimWinningMoves(piles)[0];
  const options = [answer];
  const tryAdd = (m) => {
    if (options.length >= 4 || !m) return;
    if (m.pile < 0 || m.pile >= piles.length || m.take < 1 || m.take > piles[m.pile]) return;
    if (options.some((o) => o.pile === m.pile && o.take === m.take)) return;
    const after = piles.slice();
    after[m.pile] -= m.take;
    if (xorAll(after) === 0) return; // never offer a second winning move
    options.push(m);
  };
  const biggest = piles.indexOf(Math.max(...piles));
  const tempting = shuffle(rng, [
    { pile: answer.pile, take: answer.take + 1 },
    { pile: answer.pile, take: answer.take - 1 },
    { pile: biggest, take: piles[biggest] },
    { pile: (answer.pile + 1) % piles.length, take: answer.take },
    { pile: (answer.pile + 1) % piles.length, take: 1 },
  ]);
  for (let i = 0; i < 2; i++) tryAdd(tempting[i]);
  for (let guard = 0; options.length < 4 && guard < 500; guard++) {
    const pile = randInt(rng, 0, piles.length - 1);
    tryAdd({ pile, take: randInt(rng, 1, piles[pile]) });
  }
  const p = piles[answer.pile];
  return {
    kind: 'strategy',
    mode: 'nim',
    piles,
    misere: false,
    options: shuffle(rng, options),
    answer,
    explain: nimWhy(piles.map((n, i) => (i === answer.pile ? p - answer.take : n)).filter(Boolean)),
    input: 'choice',
  };
}

function evRound(level, tier, rng) {
  const count = tier >= 6 && rng() < 0.6 ? 3 : 2;
  const gMin = lerp(level, 0.25, 0.04);
  const gMax = lerp(level, 0.6, 0.12);
  const step = tier >= 6 ? 5 : 10;
  const toStep = (v) => Math.max(step, step * Math.round(v / step));
  let bets = null;
  for (let attempt = 0; attempt < 400 && !bets; attempt++) {
    const base = randInt(rng, 15, 60);
    const cand = [];
    for (let i = 0; i < count; i++) {
      const target = base * (1 + (rng() * 2 - 1) * gMax);
      const p = 5 * randInt(rng, 2, 18);
      if (tier >= 4 && p >= 40 && rng() < 0.35) {
        const lose = 10 * randInt(rng, 1, 8);
        const win = toStep((100 * target + (100 - p) * lose) / p);
        cand.push({ p, win, lose, cents: p * win - (100 - p) * lose });
      } else {
        const win = toStep((100 * target) / p);
        cand.push({ p, win, lose: 0, cents: p * win });
      }
    }
    if (new Set(cand.map((b) => b.p)).size !== count) continue;
    const sorted = cand.map((b) => b.cents).sort((a, b) => b - a);
    if (sorted[0] <= 0) continue;
    const gap = (sorted[0] - sorted[1]) / sorted[0];
    const relaxed = attempt >= 300;
    if (gap < Math.max(0.04, relaxed ? 0.04 : gMin) || (!relaxed && gap > gMax)) continue;
    bets = cand;
  }
  if (!bets) {
    bets = [
      { p: 60, win: 50, lose: 0, cents: 3000 },
      { p: 25, win: 100, lose: 0, cents: 2500 },
    ];
  }
  const options = bets.map((b) => ({
    label: b.lose ? `${b.p}% win $${b.win}, ${100 - b.p}% lose $${b.lose}` : `${b.p}% to win $${b.win}`,
    ev: b.cents / 100,
  }));
  const answer = options.reduce((best, o, i) => (o.ev > options[best].ev ? i : best), 0);
  const working = bets.map((b, i) => {
    const pw = (b.p / 100).toFixed(2);
    const lhs = b.lose ? `${pw} ${TIMES} $${b.win} ${MINUS} ${((100 - b.p) / 100).toFixed(2)} ${TIMES} $${b.lose}` : `${pw} ${TIMES} $${b.win}`;
    return `${lhs} = ${fmtUsd(options[i].ev)}`;
  });
  return {
    kind: 'strategy',
    mode: 'ev',
    text: count === 2 ? 'Pick the better bet' : 'Pick the best bet',
    options,
    answer,
    explain: `${working.join('; ')} ${'\u2192'} option ${answer + 1}`,
    input: 'choice',
  };
}

const STRATEGY_MODES = ['nim', 'ev'];

function generateStrategy(level, rng, { mode } = {}) {
  const tier = tierOf(level, rng);
  const m = STRATEGY_MODES.includes(mode) ? mode : pick(rng, STRATEGY_MODES);
  return m === 'nim' ? nimRound(tier, rng) : evRound(level, tier, rng);
}

// nim input: {pile, take} or an index into round.options. ev input: option index.
function checkStrategy(round, input) {
  if (round.mode === 'nim') {
    const move = typeof input === 'number' ? round.options[input] : input;
    let ok = false;
    if (move && Number.isInteger(move.pile) && Number.isInteger(move.take)) {
      const p = round.piles[move.pile];
      if (p !== undefined && move.take >= 1 && move.take <= p) {
        const after = round.piles.slice();
        after[move.pile] -= move.take;
        ok = xorAll(after) === 0;
      }
    }
    return { ok, correct: round.answer, detail: round.explain };
  }
  return { ok: Number(input) === round.answer && input !== null && input !== '', correct: round.answer, detail: round.explain };
}

// ---------------------------------------------------------------- registry

export const math = {
  id: 'math',
  name: 'Mental Math',
  blurb: 'Arithmetic in your head, against the clock.',
  skill: 'calculation',
  modes: [],
  generate: generateMath,
  check: checkMath,
};
export const odds = {
  id: 'odds',
  name: 'Odds & Edges',
  blurb: 'Implied probability, EV, vig and Kelly at speed.',
  skill: 'probability',
  modes: Object.keys(ODDS_BUILDERS),
  generate: generateOdds,
  check: checkOdds,
};
export const estimate = {
  id: 'estimate',
  name: 'Estimate',
  blurb: 'Close enough, fast: dots, proportions and products.',
  skill: 'estimation',
  modes: ESTIMATE_MODES,
  generate: generateEstimate,
  check: checkEstimate,
};
export const memory = {
  id: 'memory',
  name: 'Memory Span',
  blurb: 'Hold digits and grid positions in working memory.',
  skill: 'working memory',
  modes: MEMORY_MODES,
  generate: generateMemory,
  check: checkMemory,
};
export const logic = {
  id: 'logic',
  name: 'Logic',
  blurb: 'Find the rule, or deduce the order.',
  skill: 'reasoning',
  modes: LOGIC_MODES,
  generate: generateLogic,
  check: checkLogic,
};
export const reflex = {
  id: 'reflex',
  name: 'Reflex',
  blurb: 'React fast, but only when you should.',
  skill: 'reaction and inhibition',
  modes: REFLEX_MODES,
  generate: generateReflex,
  check: checkReflex,
};
export const strategy = {
  id: 'strategy',
  name: 'Best Move',
  blurb: 'Tiny games with one provably best choice.',
  skill: 'decision making',
  modes: STRATEGY_MODES,
  generate: generateStrategy,
  check: checkStrategy,
};

export const GAMES = { math, odds, estimate, memory, logic, reflex, strategy };
export const GAME_ORDER = ['math', 'odds', 'estimate', 'memory', 'logic', 'reflex', 'strategy'];

const LEVEL_TEXT = {
  math: [
    'single-digit + / \u2212',
    '2-digit \u00b1 1-digit',
    '2-digit + / \u2212',
    'negatives, three terms',
    '2-digit \u00d7 1-digit, division',
    'bigger \u00d7 and \u00f7, 3-digit \u00b1',
    'percentages, \u00d7 near round numbers',
    'harder percentages, 2-digit \u00d7 2-digit',
    'chains, squares to 25\u00b2, fractions',
    'chains, squares to 35\u00b2, fraction \u2192 %',
  ],
  odds: [
    'odds \u2192 implied % (choices)',
    'odds \u2194 probability (choices)',
    'conversions, simple parlays (choices)',
    'EV, vig, Kelly (choices)',
    'typed conversions, EV, vig',
    'typed EV, vig, Kelly, parlays',
    'awkward prices, American parlays',
    'tight tolerance, juiced lines',
    '3-leg parlays, odd stakes',
    '3-leg parlays, long prices',
  ],
  estimate: (l) => `within ${roundN(lerp(l, 25, 8), 0)}%`,
  memory: [
    '4 digits / 3 cells',
    '5 digits / 4 cells',
    '5 digits / 4 cells in order',
    '6 digits / 5 cells on 4\u00d74',
    '7 digits / 5 cells',
    '7 digits or 5 reversed / 6 cells',
    '8 digits or 6 reversed / 6 cells',
    '9 digits or 7 reversed / 7 cells on 5\u00d75',
    '9 digits or 7 reversed / 7 cells',
    '10 digits or 8 reversed / 8 cells',
  ],
  logic: [
    'simple steps / 3 people',
    'bigger steps / shuffled clues',
    'doubling and tripling / mixed wording',
    'negatives, \u00d7 and \u00f7 / "not as"',
    'alternating and growing steps / 4 people',
    'alternating + and \u00d7 / 4 people',
    'squares, primes, Fibonacci / 4 people',
    '\u00d7r + c, cubes / 5 people',
    'interleaved rules / 5 people',
    'interleaved and mixed rules / 5 people',
  ],
  reflex: (l) => `react in ${Math.round(lerp(l, 520, 300) / 10) * 10} ms, or name the ink`,
  strategy: [
    'Nim with 2 piles, easy bets',
    'Nim with 2 piles, easy bets',
    'Nim with 2 piles, clear bets',
    'Nim with 3 piles, bets that can lose',
    'Nim with 3 piles, closer bets',
    'Nim with 3 piles, three bets',
    'Nim with 3 piles, close bets',
    'Nim with 4 piles, close bets',
    'Nim with 4 piles, very close bets',
    'Nim with 4 piles, very close bets',
  ],
};

export function describeLevel(id, level) {
  const entry = LEVEL_TEXT[id];
  if (!entry) return '';
  const l = clampLevel(level);
  return typeof entry === 'function' ? entry(l) : entry[Math.round(l) - 1];
}

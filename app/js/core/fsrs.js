// FSRS-5 spaced-repetition scheduler, long-term mode.
//
// A dependency-free port of ts-fsrs 4.7.1 configured with
//   enable_fuzz: false, enable_short_term: false,
//   request_retention: 0.9, maximum_interval: 36500
// and its default weights. The rounding (toFixed(8)) and the UTC calendar-day
// elapsed-time rule are kept exactly, so results match ts-fsrs digit for digit
// (tests/unit/fsrs.test.mjs checks this against the real package).
//
// Card shape: {s, d, reps, lapses, state, last, due} (+ ivl, elapsed after a
// review). `last` and `due` are epoch milliseconds. In long-term mode ts-fsrs
// only ever produces the states New (0) and Review (2); a lapse shows up as
// `lapses` going up, not as a Relearning state.

export const RATING = Object.freeze({ again: 1, hard: 2, good: 3, easy: 4 });
export const STATE = Object.freeze({ new: 0, learning: 1, review: 2, relearning: 3 });

const DAY_MS = 86400000;
const DECAY = -0.5;
const FACTOR = 19 / 81;
const S_MIN = 0.01;
const S_MAX = 36500;
const DEFAULT_RETENTION = 0.9;
const MAX_INTERVAL = 36500;

export const WEIGHTS = Object.freeze([
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575,
  0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655,
  0.6621,
]);
const W = WEIGHTS;

const fix8 = (x) => +x.toFixed(8);
const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);

function intervalModifier(retention) {
  if (!(retention > 0 && retention <= 1)) {
    throw new Error('Requested retention rate should be in the range (0,1]');
  }
  return fix8((Math.pow(retention, 1 / DECAY) - 1) / FACTOR);
}

function forgettingCurve(elapsedDays, stability) {
  return fix8(Math.pow(1 + (FACTOR * elapsedDays) / stability, DECAY));
}

const initStability = (g) => Math.max(W[g - 1], 0.1);
const constrainDifficulty = (d) => Math.min(Math.max(fix8(d), 1), 10);
const initDifficulty = (g) => constrainDifficulty(W[4] - Math.exp((g - 1) * W[5]) + 1);

function nextDifficulty(d, g) {
  const delta = -W[6] * (g - 3);
  const damped = d + fix8((delta * (10 - d)) / 9);
  const reverted = fix8(W[7] * initDifficulty(4) + (1 - W[7]) * damped);
  return constrainDifficulty(reverted);
}

function recallStability(d, s, r, g) {
  const hard = g === 2 ? W[15] : 1;
  const easy = g === 4 ? W[16] : 1;
  return fix8(
    clamp(
      s *
        (1 +
          Math.exp(W[8]) *
            (11 - d) *
            Math.pow(s, -W[9]) *
            (Math.exp((1 - r) * W[10]) - 1) *
            hard *
            easy),
      S_MIN,
      S_MAX,
    ),
  );
}

function forgetStability(d, s, r) {
  return fix8(
    clamp(
      W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]),
      S_MIN,
      S_MAX,
    ),
  );
}

// Whole UTC calendar days between two instants (ts-fsrs dateDiffInDays).
function utcDayDiff(fromMs, toMs) {
  const a = new Date(fromMs);
  const b = new Date(toMs);
  const ua = Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate());
  const ub = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate());
  return Math.floor((ub - ua) / DAY_MS);
}

function checkRating(rating) {
  if (rating !== 1 && rating !== 2 && rating !== 3 && rating !== 4) {
    throw new Error(`Invalid rating: ${rating}`);
  }
}

// Memory state and interval for all four ratings at once. The intervals are
// not independent: ts-fsrs forces again <= hard < good < easy.
function outcomes(card, nowMs, opts) {
  const mod = intervalModifier((opts && opts.retention) || DEFAULT_RETENTION);
  const isNew = !card || card.state === STATE.new || !(card.s > 0);
  const out = {};
  let elapsed = 0;

  if (isNew) {
    for (let g = 1; g <= 4; g++) out[g] = { s: initStability(g), d: initDifficulty(g) };
  } else {
    elapsed = card.last ? Math.max(0, utcDayDiff(card.last, nowMs)) : 0;
    const { s, d } = card;
    const r = forgettingCurve(elapsed, s);
    out[1] = { s: clamp(s, S_MIN, forgetStability(d, s, r)), d: nextDifficulty(d, 1) };
    for (let g = 2; g <= 4; g++) out[g] = { s: recallStability(d, s, r, g), d: nextDifficulty(d, g) };
  }

  const ivl = (s) => Math.min(Math.max(1, Math.round(s * mod)), MAX_INTERVAL);
  let again = ivl(out[1].s);
  let hard = ivl(out[2].s);
  let good = ivl(out[3].s);
  let easy = ivl(out[4].s);
  again = Math.min(again, hard);
  hard = Math.max(hard, again + 1);
  good = Math.max(good, hard + 1);
  easy = Math.max(easy, good + 1);
  out[1].ivl = again;
  out[2].ivl = hard;
  out[3].ivl = good;
  out[4].ivl = easy;
  return { out, elapsed, isNew };
}

export function newCard() {
  return { s: 0, d: 0, reps: 0, lapses: 0, state: 0, last: 0, due: 0 };
}

export function review(card, rating, nowMs, opts) {
  checkRating(rating);
  const { out, elapsed, isNew } = outcomes(card, nowMs, opts);
  const o = out[rating];
  const prev = card || newCard();
  return {
    ...prev,
    s: o.s,
    d: o.d,
    reps: (prev.reps || 0) + 1,
    lapses: (prev.lapses || 0) + (!isNew && rating === 1 ? 1 : 0),
    state: STATE.review,
    last: nowMs,
    due: nowMs + o.ivl * DAY_MS,
    ivl: o.ivl,
    elapsed,
  };
}

// Probability of recall right now, on a continuous time scale (fractional
// days), unrounded. New cards report 1.
export function retrievability(card, nowMs) {
  if (!card || card.state === STATE.new || !(card.s > 0)) return 1;
  const days = Math.max(0, (nowMs - card.last) / DAY_MS);
  return Math.pow(1 + (FACTOR * days) / card.s, DECAY);
}

export function preview(card, nowMs, opts) {
  const { out } = outcomes(card, nowMs, opts);
  return { 1: out[1].ivl, 2: out[2].ivl, 3: out[3].ivl, 4: out[4].ivl };
}

export function isDue(card, nowMs) {
  return !card || card.state === STATE.new || card.due <= nowMs;
}

const trim1 = (x) => String(Math.round(x * 10) / 10);

export function fmtInterval(days) {
  if (!(days > 0)) return '0m';
  const minutes = days * 1440;
  if (minutes < 59.5) return `${Math.max(1, Math.round(minutes))}m`;
  if (days * 24 < 23.5) return `${Math.round(days * 24)}h`;
  if (days < 30.5) return `${Math.round(days)}d`;
  if (days < 365) return `${Math.min(12, Math.round(days / 30))}mo`;
  return `${trim1(days / 365)}y`;
}

// Rebuild a card from a review log: [{t: epochMs, rating: 1..4}], ascending.
export function replay(history, opts) {
  let card = newCard();
  for (const h of history || []) card = review(card, h.rating, h.t, opts);
  return card;
}

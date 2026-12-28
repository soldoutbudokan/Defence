import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fsrs, createEmptyCard } from 'ts-fsrs';
import { mulberry32, randInt } from '../../app/js/core/rng.js';
import {
  RATING, newCard, review, retrievability, preview, isDue, fmtInterval, replay,
} from '../../app/js/core/fsrs.js';

const DAY = 86400000;
const T0 = Date.UTC(2025, 0, 15, 9, 30);

const makeRef = (retention = 0.9) =>
  fsrs({ enable_fuzz: false, enable_short_term: false, request_retention: retention, maximum_interval: 36500 });

function randomSequence(rng) {
  const n = randInt(rng, 1, 12);
  const seq = [];
  let t = T0 + Math.floor(rng() * DAY);
  for (let i = 0; i < n; i++) {
    // Millisecond-resolution gaps so that UTC day boundaries are exercised,
    // including same-day repeats (gap 0).
    if (i > 0) t += rng() < 0.1 ? Math.floor(rng() * 3600000) : Math.floor(rng() * 200 * DAY);
    seq.push({ t, rating: randInt(rng, 1, 4) });
  }
  return seq;
}

function compareSequence(seq, retention) {
  const ref = makeRef(retention);
  const opts = retention ? { retention } : undefined;
  let theirs = createEmptyCard(new Date(seq[0].t));
  let ours = newCard();
  for (const [i, { t, rating }] of seq.entries()) {
    const label = `step ${i} of ${JSON.stringify(seq)}`;
    const pv = preview(ours, t, opts);
    const all = ref.repeat(theirs, new Date(t));
    for (const g of [1, 2, 3, 4]) assert.equal(pv[g], all[g].card.scheduled_days, `preview ${g}, ${label}`);

    theirs = ref.next(theirs, new Date(t), rating).card;
    const before = JSON.stringify(ours);
    const next = review(ours, rating, t, opts);
    assert.equal(JSON.stringify(ours), before, 'input card must not be mutated');
    ours = next;

    assert.ok(Math.abs(ours.s - theirs.stability) < 1e-6, `stability ${ours.s} vs ${theirs.stability}, ${label}`);
    assert.ok(Math.abs(ours.d - theirs.difficulty) < 1e-6, `difficulty ${ours.d} vs ${theirs.difficulty}, ${label}`);
    assert.equal(ours.ivl, theirs.scheduled_days, `interval, ${label}`);
    assert.equal(ours.elapsed, theirs.elapsed_days, `elapsed, ${label}`);
    assert.equal(ours.due, theirs.due.getTime(), `due, ${label}`);
    assert.equal(ours.last, theirs.last_review.getTime());
    assert.equal(ours.reps, theirs.reps);
    assert.equal(ours.lapses, theirs.lapses, `lapses, ${label}`);
    assert.equal(ours.state, theirs.state);
    assert.ok(Number.isInteger(ours.ivl) && ours.ivl >= 1);
  }
  return ours;
}

test('matches ts-fsrs on 500 random review sequences', () => {
  const rng = mulberry32(20250115);
  let reviews = 0;
  for (let i = 0; i < 500; i++) {
    const seq = randomSequence(rng);
    reviews += seq.length;
    const end = compareSequence(seq);
    assert.deepEqual(replay(seq), end);
  }
  assert.ok(reviews > 2000);
});

test('matches ts-fsrs with a custom retention', () => {
  const rng = mulberry32(77);
  for (const retention of [0.8, 0.85, 0.95]) {
    for (let i = 0; i < 60; i++) compareSequence(randomSequence(rng), retention);
  }
});

test('first review: exact stability, difficulty and intervals', () => {
  assert.deepEqual(RATING, { again: 1, hard: 2, good: 3, easy: 4 });
  assert.deepEqual(newCard(), { s: 0, d: 0, reps: 0, lapses: 0, state: 0, last: 0, due: 0 });
  assert.deepEqual(preview(newCard(), T0), { 1: 1, 2: 2, 3: 3, 4: 16 });

  const good = review(newCard(), RATING.good, T0);
  assert.deepEqual(good, {
    s: 3.173, d: 5.28243442, reps: 1, lapses: 0, state: 2, last: T0, due: T0 + 3 * DAY, ivl: 3, elapsed: 0,
  });
  const again = review(newCard(), RATING.again, T0);
  assert.equal(again.s, 0.40255);
  assert.equal(again.d, 7.1949);
  assert.equal(again.ivl, 1);
  assert.equal(again.lapses, 0);
  const easy = review(newCard(), RATING.easy, T0);
  assert.equal(easy.s, 15.69105);
  assert.equal(easy.d, 3.22450159);
  assert.equal(easy.ivl, 16);
});

test('a lapse shrinks stability, raises difficulty and counts', () => {
  const a = review(newCard(), RATING.good, T0);
  const b = review(a, RATING.good, T0 + 3 * DAY);
  assert.equal(b.elapsed, 3);
  assert.ok(b.s > a.s);
  assert.ok(b.ivl > a.ivl);
  const c = review(b, RATING.again, b.due);
  assert.equal(c.lapses, 1);
  assert.equal(c.reps, 3);
  assert.ok(c.s < b.s);
  assert.ok(c.d > b.d);
  assert.ok(c.ivl < b.ivl);
});

test('elapsed uses UTC calendar days, as ts-fsrs does', () => {
  const late = Date.UTC(2025, 2, 1, 23, 59);
  const a = review(newCard(), RATING.good, late);
  assert.equal(review(a, RATING.good, late + 2 * 60000).elapsed, 1); // crosses midnight
  const early = Date.UTC(2025, 2, 1, 0, 1);
  const b = review(newCard(), RATING.good, early);
  assert.equal(review(b, RATING.good, early + 23 * 3600000).elapsed, 0); // same UTC day
});

test('lower retention gives longer intervals', () => {
  const a = review(newCard(), RATING.easy, T0);
  assert.equal(review(newCard(), RATING.easy, T0, { retention: 0.8 }).ivl, 38);
  assert.ok(review(newCard(), RATING.easy, T0, { retention: 0.95 }).ivl < a.ivl);
  assert.throws(() => review(newCard(), RATING.good, T0, { retention: 1.5 }), /retention/);
});

test('retrievability', () => {
  assert.equal(retrievability(newCard(), T0), 1);
  const c = review(newCard(), RATING.good, T0);
  assert.equal(retrievability(c, T0), 1);
  // By definition R = 0.9 when elapsed time equals stability.
  assert.ok(Math.abs(retrievability(c, T0 + c.s * DAY) - 0.9) < 1e-12);
  assert.ok(retrievability(c, T0 + 100 * DAY) < 0.5);
  assert.ok(retrievability(c, T0 + 100 * DAY) > 0);
  assert.equal(retrievability(c, T0 - DAY), 1);
});

test('isDue', () => {
  assert.equal(isDue(newCard(), T0), true);
  const c = review(newCard(), RATING.good, T0);
  assert.equal(isDue(c, T0), false);
  assert.equal(isDue(c, c.due - 1), false);
  assert.equal(isDue(c, c.due), true);
});

test('rejects invalid ratings', () => {
  for (const bad of [0, 5, 2.5, '3', undefined]) {
    assert.throws(() => review(newCard(), bad, T0), /Invalid rating/);
  }
});

test('replay of an empty history is a new card', () => {
  assert.deepEqual(replay([]), newCard());
  assert.deepEqual(replay(undefined), newCard());
});

test('fmtInterval', () => {
  const cases = [
    [0, '0m'], [10 / 1440, '10m'], [1 / 1440, '1m'], [0.5, '12h'], [1 / 24, '1h'],
    [1, '1d'], [12, '12d'], [30, '30d'], [31, '1mo'], [90, '3mo'], [364, '12mo'],
    [365, '1y'], [438, '1.2y'], [3650, '10y'],
  ];
  for (const [days, want] of cases) assert.equal(fmtInterval(days), want, `fmtInterval(${days})`);
});

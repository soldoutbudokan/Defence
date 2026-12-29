import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../../app/js/core/adaptive.js';
import * as L from '../../app/js/core/lockin.js';
import * as P from '../../app/js/core/prefs.js';
import * as D from '../../app/js/core/deck.js';
import { mulberry32 } from '../../app/js/core/rng.js';
import { weekOf, addDays, dayKey } from '../../app/js/core/dates.js';

test('staircase settles near the target accuracy', () => {
  // A simulated player whose chance of being right falls with difficulty.
  for (const ability of [3, 5.5, 8]) {
    const rng = mulberry32(ability * 100);
    let s = A.newSkill(1);
    let right = 0, n = 0;
    for (let i = 0; i < 4000; i++) {
      const p = 1 / (1 + Math.exp(1.6 * (s.skill - ability)));
      const ok = rng() < p;
      s = A.update(s, ok).state;
      if (i >= 1000) { n++; right += ok ? 1 : 0; }
    }
    const acc = right / n;
    assert.ok(acc > 0.79 && acc < 0.87, `ability ${ability}: accuracy ${acc.toFixed(3)} outside 0.79..0.87`);
  }
});

test('staircase step sizes: one miss undoes about five hits', () => {
  const s0 = { ...A.newSkill(5), n: 400, right: 330 };
  const up = A.update(s0, true).state.skill - 5;
  const down = 5 - A.update(s0, false).state.skill;
  assert.ok(Math.abs(down / up - A.TARGET / (1 - A.TARGET)) < 1e-9);
  assert.equal(A.update({ ...A.newSkill(10) }, true).state.skill, 10);
  assert.equal(A.update({ ...A.newSkill(1) }, false).state.skill, 1);
});

test('a strong player gets to their level quickly, and is not left on easy questions', () => {
  for (const [ability, within, most] of [[5, 12, 0.92], [8, 22, 0.95]]) {
    let reach = 0, next = 0; const R = 200;
    for (let r = 0; r < R; r++) {
      const rng = mulberry32(r * 31 + ability); let s = A.newSkill(3), hit = 0;
      for (let i = 0; i < 80; i++) {
        const ok = rng() < 1 / (1 + Math.exp(1.6 * (s.skill - ability - 1)));
        s = A.update(s, ok).state;
        if (!hit && s.skill >= ability - 0.8) hit = i + 1;
        if (i >= 20) next += ok;
      }
      reach += hit || 80;
    }
    assert.ok(reach / R < within, `ability ${ability}: ${reach / R} answers to get there`);
    assert.ok(next / R / 60 > 0.78 && next / R / 60 < most, `ability ${ability}: ${next / R / 60}`);
  }
  assert.ok(3 - A.update(A.newSkill(3), false).state.skill <= 0.75 + 1e-9, 'one early miss is not two levels');
});

test('unlike kinds of question under one skill each find their own level', () => {
  // Good at picking an answer, poor at typing one: both should end near the target.
  const able = { pick: 8, type: 3 }, tally = { pick: [0, 0], type: [0, 0] };
  const rng = mulberry32(9); let s = A.newSkill(4);
  for (let i = 0; i < 3000; i++) {
    const part = i % 2 ? 'pick' : 'type';
    const ok = rng() < 1 / (1 + Math.exp(1.6 * (A.partSkill(s, part) - able[part])));
    s = A.update(s, ok, undefined, part).state;
    if (i > 600) { tally[part][0] += ok; tally[part][1] += 1; }
  }
  for (const [k, [r, n]] of Object.entries(tally)) assert.ok(r / n > 0.78 && r / n < 0.88, `${k}: ${r / n}`);
  assert.ok(Math.abs(s.skill - (s.parts.pick.skill + s.parts.type.skill) / 2) < 1e-9, 'the level shown is their average');
});

test('streaks, personal bests, player level', () => {
  let s = A.newSkill(3);
  for (let i = 0; i < 5; i++) s = A.update(s, true).state;
  assert.equal(s.streak, 5);
  s = A.update(s, false).state;
  assert.equal(s.streak, 0);
  assert.equal(s.bestStreak, 5);
  assert.equal(A.recordBest(s, 'deck', 31, true), 'first');
  assert.equal(A.recordBest(s, 'deck', 35, true), false);
  assert.equal(A.recordBest(s, 'deck', 28, true), 'beat');
  assert.equal(s.best.deck, 28);
  assert.deepEqual(A.playerLevel(0), { level: 1, into: 0, need: 120, frac: 0 });
  assert.equal(A.playerLevel(120).level, 2);
  assert.equal(A.playerLevel(120 + 144).level, 3);
});

const T0 = new Date(2026, 11, 28, 9, 0, 0).getTime();
const min = 60000;
function run(day, from, minutes) {
  let d = day, t = from;
  for (let i = 0; i < minutes * 60; i++) { t += 1000; d = L.tick(d, t, 1000); }
  return [d, t];
}

test('lock in: visit limit, escalating ignores, shrinking grace', () => {
  const limits = { visitMin: 10, dayMin: 40, harshness: 'firm' };
  let d = L.arrive(null, T0), t = T0;
  assert.equal(d.visits, 1);
  [d, t] = run(d, t, 9);
  assert.equal(L.status(d, limits).locked, false);
  assert.equal(L.status(d, limits).warn, true);
  [d, t] = run(d, t, 1);
  let st = L.status(d, limits);
  assert.equal(st.locked, true);
  assert.equal(st.reason, 'visit');
  assert.equal(st.graceMin, 2);
  assert.equal(st.holdMs, 3000);
  assert.equal(st.mustType, false);
  const first = L.lockCopy(d, limits).title;
  d = L.ignore(d, limits);
  assert.equal(L.status(d, limits).locked, false);
  [d, t] = run(d, t, 2);
  st = L.status(d, limits);
  assert.equal(st.locked, true);
  assert.equal(st.graceMin, 1, 'second ignore buys less');
  assert.equal(st.holdMs, 5000, 'and costs a longer hold');
  assert.notEqual(L.lockCopy(d, limits).title, first, 'copy gets blunter');
  d = L.ignore(d, limits);
  [d, t] = run(d, t, 1);
  assert.equal(L.status(d, limits).mustType, true, 'third time needs typing');
});

test('lock in: leaving for 3 minutes does not reset the visit; 20 does', () => {
  const limits = { visitMin: 10, dayMin: 40, harshness: 'firm' };
  let d = L.arrive(null, T0), t = T0;
  [d, t] = run(d, t, 10);
  d = L.arrive(d, t + 3 * min);
  assert.equal(d.visits, 1);
  assert.equal(L.status(d, limits).locked, true);
  d = L.arrive(d, t + 23 * min);
  assert.equal(d.visits, 2);
  assert.equal(L.status(d, limits).locked, false);
});

test('lock in: the day budget is shared by every visit', () => {
  const limits = { visitMin: 10, dayMin: 40, harshness: 'firm' };
  let d = L.arrive(null, T0), t = T0;
  for (let v = 0; v < 4; v++) {
    [d, t] = run(d, t, 9.9);
    t += 30 * min;
    d = L.arrive(d, t);
  }
  assert.equal(L.status(d, limits).locked, false);
  [d, t] = run(d, t, 0.4);
  const st = L.status(d, limits);
  assert.equal(st.locked, true);
  assert.equal(st.reason, 'day');
  assert.equal(st.mustType, true);
  // Brutal: no way past the day limit at all.
  assert.equal(L.status(d, { ...limits, harshness: 'brutal' }).canIgnore, false);
  assert.deepEqual(L.ignore(d, { ...limits, harshness: 'brutal' }), d);
});

test('lock in: idle and background time is capped, new day resets', () => {
  let d = L.arrive(null, T0);
  d = L.tick(d, T0 + 600000, 600000);
  assert.equal(d.activeMs, L.MAX_TICK_MS);
  const tomorrow = L.arrive(d, T0 + 24 * 60 * min);
  assert.equal(tomorrow.activeMs, 0);
  assert.equal(tomorrow.visits, 1);
  assert.notEqual(tomorrow.date, d.date);
});

const card = (id, o = {}) => ({ id, url: 'https://example.com/' + id, topic: 'ai', sourceType: 'blog', score: 0.7, addedAt: 1, ...o });

test('ratings reorder the feed and hold back proven slop', () => {
  const ratings = [];
  for (let i = 0; i < 6; i++) ratings.push({ id: 's' + i, r: 'slop', f: P.featuresOf(card('x', { url: 'https://hypesite.com/a', topic: 'crypto' })) });
  for (let i = 0; i < 6; i++) ratings.push({ id: 'a' + i, r: 'alpha', f: P.featuresOf(card('y', { url: 'https://arxiv.org/abs/1', topic: 'ai', sourceType: 'paper' })) });
  const m = P.buildModel(ratings);
  const good = card('g', { url: 'https://arxiv.org/abs/2', sourceType: 'paper' });
  const bad = card('b', { url: 'https://hypesite.com/b', topic: 'crypto' });
  const neutral = card('n', { url: 'https://other.org/n', topic: 'health' });
  assert.ok(P.predict(m, good) > P.predict(m, neutral));
  assert.ok(P.predict(m, neutral) > P.predict(m, bad));
  const r = P.rank(m, [bad, neutral, good]);
  assert.deepEqual(r.shown.map((c) => c.id), ['g', 'n']);
  assert.equal(r.held.length, 1);
  assert.equal(r.held[0].card.id, 'b');
  // With no ratings nothing is held back and the curator's score decides.
  const r0 = P.rank(P.buildModel([]), [card('lo', { score: 0.5 }), card('hi', { score: 0.9 })]);
  assert.deepEqual(r0.shown.map((c) => c.id), ['hi', 'lo']);
  const sum = P.summarize(m);
  assert.ok(sum.likes.some((x) => x.f === 'src:arxiv.org'));
  assert.ok(sum.dislikes.some((x) => x.f === 'src:hypesite.com'));
});

test('one slop rating is not enough to hold a source back', () => {
  const m = P.buildModel([{ id: '1', r: 'slop', f: ['src:example.com', 'topic:ai'] }]);
  assert.equal(P.heldBack(m, card('z')), null);
});

test('account alpha rates', () => {
  const s = P.accountStats([
    { r: 'alpha', f: ['acct:karpathy'] }, { r: 'slop', f: ['acct:karpathy'] },
    { r: 'alpha', f: ['acct:karpathy'] }, { r: 'skip', f: ['acct:simonw'] }, { r: 'alpha', f: ['topic:ai'] },
  ]);
  assert.equal(s.karpathy.shown, 3);
  assert.ok(Math.abs(s.karpathy.rate - 2 / 3) < 1e-9);
  assert.equal(s.simonw.rate, 0);
  assert.equal(P.featuresOf({ account: '@Karpathy', url: 'https://x.com/karpathy/status/1' }).includes('acct:karpathy'), true);
});

test('deck is finite, interleaves drills, facts most, and repeats no other drill in a window', () => {
  const now = 1_800_000_000_000;
  const feed = Array.from({ length: 14 }, (_, i) => card('c' + i));
  const d = D.buildDeck({ feed, now, drills: {}, done: {}, srsDue: 5, gameId: 'math' });
  assert.equal(d.feedCount, D.MAX_FEED);
  assert.equal(d.overflow, 4);
  assert.deepEqual(d.slots.map((s) => s.type), ['feed', 'feed', 'srs', 'feed', 'feed', 'french', 'feed', 'feed', 'srs', 'feed', 'feed', 'count', 'feed', 'feed', 'game']);
  const types = (o) => D.buildDeck({ feed, now, drills: {}, done: {}, srsDue: 471, ...o }).slots.map((s) => s.type).filter((t) => t !== 'feed');
  assert.deepEqual(types({}), ['srs', 'french', 'srs', 'count', 'srs'], 'with plenty due, facts take every other drill slot');
  assert.deepEqual(types({ done: { srs: 2 } }), ['srs', 'french', 'count', 'game'], 'three sets a window, not more');
  assert.deepEqual(types({ done: { srs: 3 } }), ['french', 'count', 'game']);
  assert.equal(D.buildDeck({ feed, now, done: { srs: 1 }, srsDue: 471 }).slots.find((s) => s.type === 'srs').key, D.buildDeck({ feed, now, srsDue: 475 }).slots.filter((s) => s.type === 'srs')[1].key, 'a set keeps its key when the one before it is finished');
  assert.equal(new Set(d.slots.map((s) => s.key)).size, d.slots.length);
  // Ten cards a window, however large the backlog: the rest wait.
  const later = D.buildDeck({ feed, now, drills: {}, done: {}, srsDue: 5, shownThisWindow: 7 });
  assert.equal(later.feedCount, 3);
  assert.equal(later.overflow, 11);
  assert.deepEqual(later.slots.map((s) => s.type), ['feed', 'feed', 'srs', 'feed', 'french'], 'one drill per two cards, rounded up');
  assert.equal(D.buildDeck({ feed, now, shownThisWindow: 10 }).slots.length, 0);
  // Nothing new means nothing to do: no drill round on a timer...
  const empty = D.buildDeck({ feed: [], now, drills: {}, done: {}, srsDue: 5 });
  assert.equal(empty.slots.length, 0, 'an empty refresh offers no drills');
  // ...except the day's first warm-up.
  const warm = D.buildDeck({ feed: [], now, drills: { french: false }, done: {}, srsDue: 0, gameId: 'odds', warmup: true });
  assert.deepEqual(warm.slots.map((s) => s.type), ['count', 'game']);
  // A single card still brings one drill, facts first, and otherwise the drill rotates.
  assert.deepEqual(D.buildDeck({ feed: feed.slice(0, 1), now, srsDue: 5 }).slots.map((s) => s.type), ['feed', 'srs']);
  assert.deepEqual(D.buildDeck({ feed: feed.slice(0, 1), now, srsDue: 5, rotate: 2 }).slots.map((s) => s.type), ['feed', 'srs']);
  assert.deepEqual(D.buildDeck({ feed: feed.slice(0, 1), now, srsDue: 0, rotate: 2 }).slots.map((s) => s.type), ['feed', 'game']);
  assert.equal(D.nextWindowAt(now) - now <= D.WINDOW_MS, true);
  assert.equal(D.windowId(D.nextWindowAt(now)), D.windowId(now) + 1);
});

test('week helper is Monday-based', () => {
  const w = weekOf('2026-12-30');
  assert.equal(w[0], '2026-12-28');
  assert.equal(w[6], '2027-01-03');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(dayKey(new Date(2026, 0, 5, 23, 59).getTime()), '2026-01-05');
});

test('prefs: your slop marks outrank the curator score, but only on narrow, repeated evidence', () => {
  const mk = (r, f) => ({ r, f });
  const c = (domain, score = 0.9) => ({ id: domain, url: `https://${domain}/a`, domain, topic: 'ai', sourceType: 'blog', score });
  const five = [...Array(5)].map(() => mk('slop', ['src:hype.example', 'topic:ai', 'type:blog']));
  const liked = [...Array(5)].map(() => mk('alpha', ['src:solid.example', 'topic:ai', 'type:blog']));
  const m = P.buildModel([...five, ...liked]);
  assert.equal(P.heldBack(m, c('hype.example', 0.95))?.because, 'src:hype.example', 'held even at a top score');
  assert.equal(P.heldBack(m, c('solid.example')), null);
  assert.equal(P.heldBack(m, c('unknown.example')), null, 'an unrated source is not punished for its topic');
  // Three slops are not enough; one alpha in five rescues a source.
  assert.equal(P.heldBack(P.buildModel(five.slice(0, 3)), c('hype.example')), null);
  assert.equal(P.heldBack(P.buildModel([...five.slice(0, 4), mk('alpha', ['src:hype.example'])]), c('hype.example')), null);
  // A whole topic needs far more evidence than a source.
  const topicOnly = [...Array(6)].map((_, i) => mk('slop', ['src:s' + i + '.example', 'topic:ai']));
  assert.equal(P.heldBack(P.buildModel(topicOnly), c('fresh.example')), null);
  // Ranking: liked source above unknown above nothing.
  const r = P.rank(m, [c('unknown.example', 0.8), c('solid.example', 0.8), c('hype.example', 0.8)]);
  assert.deepEqual(r.shown.map((x) => x.id), ['solid.example', 'unknown.example']);
});

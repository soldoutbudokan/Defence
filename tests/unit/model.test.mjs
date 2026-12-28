// The app's model and store, run against a stub of the browser's storage.
import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
const listeners = [];
globalThis.window = {
  localStorage: { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; } },
  addEventListener: (t, fn) => { if (t === 'storage') listeners.push(fn); },
};
globalThis.sessionStorage = { getItem: () => null, setItem: () => {} };

const store = await import('../../app/js/core/store.js');
const model = await import('../../app/js/core/model.js');
const L = await import('../../app/js/core/lockin.js');
const { MAX_FEED, WINDOW_MS, windowId } = await import('../../app/js/core/deck.js');
await store.start();

const NOW = Date.now();
const card = (id, over = {}) => ({ id, title: 'Title ' + id, point: 'p', why: 'w', url: `https://site-${id}.example/post`, domain: `site-${id}.example`, topic: 'ai', sourceType: 'blog', score: 0.8, addedAt: NOW - 60000, ...over });
const put = (c) => store.set('cards/' + c.id, c, { force: true });
const reset = () => {
  for (const col of ['cards', 'ratings', 'days', 'state', 'meta']) for (const [id] of store.list(col)) store.set(col + '/' + id, {}, { force: true }) && mem.delete('defence:v1:' + col + '/' + id);
  for (const col of ['cards', 'ratings', 'days', 'state', 'meta']) for (const [id] of store.list(col)) store.remove(col + '/' + id);
  model.saveProfile({ onboarded: true, srs: { on: false }, french: { on: false }, count: { on: false }, games: { on: false } });
};
const shownIds = () => model.unseenFeed().shown.map((c) => c.id);

test('feed: queued, stale, rated and muted cards are not shown', () => {
  reset();
  put(card('now'));
  put(card('queued', { addedAt: NOW + 5 * 60000 }));
  put(card('stale', { addedAt: NOW - model.MAX_AGE_MS - 1000 }));
  put(card('muted', { account: 'loud' }));
  model.saveProfile({ accounts: [{ handle: 'loud', muted: true }] });
  assert.deepEqual(shownIds(), ['now']);
  assert.deepEqual(model.queued(), [NOW + 5 * 60000]);
  assert.equal(model.nextRefreshAt(), NOW + 5 * 60000, 'the end card counts down to the queued card');
  model.rateCard(card('now'), 'alpha');
  assert.deepEqual(shownIds(), []);
});

test('feed: one story under three links is shown once, and never again once rated', () => {
  reset();
  put(card('a', { url: 'https://blog.example/post/', score: 0.7 }));
  put(card('b', { url: 'https://www.blog.example/post/index.html?utm_source=x', score: 0.9 }));
  put(card('c', { url: 'https://BLOG.example/Post#comments', score: 0.8 }));
  put(card('p1', { url: 'https://arxiv.org/abs/2401.12345v2' }));
  put(card('p2', { url: 'https://huggingface.co/papers/2401.12345' }));
  put(card('other', { url: 'https://blog.example/another-post' }));
  const ids = shownIds();
  assert.equal(ids.filter((i) => ['a', 'b', 'c'].includes(i)).length, 1);
  assert.ok(ids.includes('b'), 'the best-scored copy is the one kept');
  assert.equal(ids.filter((i) => ['p1', 'p2'].includes(i)).length, 1);
  assert.ok(ids.includes('other'));
  model.rateCard(model.unseenFeed().shown.find((c) => c.id === 'b'), 'slop');
  assert.equal(shownIds().filter((i) => ['a', 'b', 'c'].includes(i)).length, 0, 'the other copies do not come back');
  assert.notEqual(model.storyKey({ url: 'https://news.ycombinator.com/item?id=1' }), model.storyKey({ url: 'https://news.ycombinator.com/item?id=2' }));
});

test('rating: a second rating of the same card changes nothing', () => {
  reset();
  const c = card('x'); put(c);
  model.rateCard(c, 'alpha');
  model.rateCard(c, 'slop');
  assert.equal(store.get('ratings/x').r, 'alpha');
  const d = model.today();
  assert.equal(d.alpha, 1); assert.equal(d.slop, 0); assert.equal(d.feedSeen, 1);
  model.unrate('x');
  assert.equal(model.today().alpha, 0);
  assert.equal(model.today().feedSeen, 0);
  assert.deepEqual(shownIds(), ['x']);
});

test('deck: ten cards per 20-minute window; the rest are held, not offered as "more"', () => {
  reset();
  for (let i = 0; i < 25; i++) put(card('k' + String(i).padStart(2, '0')));
  let deck = model.currentDeck();
  assert.equal(deck.feedCount, MAX_FEED);
  for (const s of deck.slots) model.rateCard(s.card, 'skip');
  deck = model.currentDeck();
  assert.equal(deck.feedCount, 0, 'no second helping in the same window');
  assert.equal(deck.slots.length, 0);
  assert.equal(model.heldOver(), 15);
  assert.equal(windowId(model.nextRefreshAt()), windowId(Date.now()) + 1, 'held cards come at the next 20-minute mark');
  assert.ok(model.nextRefreshAt() - Date.now() <= WINDOW_MS);
});

test('deck: with nothing new there are no drills after the day\'s warm-up', () => {
  reset();
  model.saveProfile({ french: { on: true }, games: { on: true } });
  assert.deepEqual(model.currentDeck().slots.map((s) => s.type), ['french', 'game'], 'first visit of the day: warm-up');
  model.answer('french', true);
  assert.equal(model.currentDeck().slots.length, 2, 'a warm-up abandoned halfway is still waiting');
  model.markDrillDone('french');
  assert.equal(model.currentDeck().slots.length, 0, 'once a drill is finished, an empty refresh is empty');
  put(card('n1'));
  assert.deepEqual(model.currentDeck().slots.map((s) => s.type), ['feed', 'game'], 'a new card brings one drill, and not the same one again');
});

test('time: two devices add up; the same device does not count twice', () => {
  let a = L.tick(L.newDay('2026-03-10'), 1000, 5000, 'phone');
  a = L.tick(a, 6000, 5000, 'phone');
  let b = L.tick(L.newDay('2026-03-10'), 1000, 4000, 'laptop');
  assert.equal(a.activeMs, 10000);
  // Simulate the store merge through a storage event from "another tab".
  reset();
  store.set('days/2026-03-10', a);
  listeners.forEach((fn) => fn({ key: 'defence:v1:days/2026-03-10', newValue: JSON.stringify(b) }));
  const m = store.get('days/2026-03-10');
  assert.equal(m.activeMs, 14000, 'phone 10 s + laptop 4 s');
  listeners.forEach((fn) => fn({ key: 'defence:v1:days/2026-03-10', newValue: JSON.stringify(a) }));
  assert.equal(store.get('days/2026-03-10').activeMs, 14000, 'hearing the same record again adds nothing');
  // An old-format record (no per-device slices) keeps its minutes.
  const old = { ...L.newDay('2026-03-11'), activeMs: 60000 };
  assert.equal(L.tick(old, new Date(2026, 2, 11, 12).getTime(), 5000, 'phone').activeMs, 65000);
});

test('another tab\'s rating reaches this tab', () => {
  reset();
  put(card('t1'));
  listeners.forEach((fn) => fn({ key: 'defence:v1:ratings/t1', newValue: JSON.stringify({ r: 'alpha', at: NOW, url: 'https://site-t1.example/post', _u: NOW }) }));
  assert.deepEqual(shownIds(), []);
});

test('lock: no setting gives a one-tap dismiss, and every setting ends the visit', () => {
  for (const harshness of ['gentle', 'firm', 'brutal']) {
    const limits = { visitMin: 10, dayMin: 400, harshness };
    let d = { ...L.newDay('2026-03-10'), visits: 1, activeMs: 10 * 60000, visitMs: 10 * 60000 };
    let st = L.status(d, limits);
    assert.equal(st.locked, true);
    assert.ok(st.holdMs >= 2000, harshness + ' first hold is at least 2 s');
    let ignores = 0, lastGrace = Infinity, lastHold = 0; const titles = new Set();
    while (st.canIgnore && ignores < 50) {
      titles.add(L.lockCopy(d, limits).title);
      assert.ok(st.graceMin <= lastGrace, 'each ignore buys no more than the last');
      assert.ok(st.holdMs >= lastHold, 'each ignore costs no less than the last');
      lastGrace = st.graceMin; lastHold = st.holdMs;
      d = L.ignore(d, limits); ignores++;
      d = { ...d, activeMs: d.graceUntil, visitMs: d.visitMs + st.graceMin * 60000 };
      st = L.status(d, limits);
      assert.equal(st.locked, true);
    }
    assert.ok(ignores <= 6, harshness + ' hard-stops the visit (after ' + ignores + ')');
    assert.equal(titles.size, ignores, harshness + ': the wording changes every time');
    assert.equal(L.ignore(d, limits), d, 'no further extension');
    assert.match(L.lockCopy(d, limits).body, /15 minutes away/);
  }
  assert.match(JSON.stringify(['gentle', 'firm', 'brutal'].map((h) => L.lockCopy({ ...L.newDay('x'), visitMs: 6e5, activeMs: 6e5 }, { visitMin: 10, dayMin: 400, harshness: h }))), /[Ll]ock in/);
});

test('accounts: handles from links, and reserved paths are not handles', () => {
  assert.equal(model.cleanHandle('https://x.com/paulg/status/123'), 'paulg');
  assert.equal(model.cleanHandle('x.com/paulg'), 'paulg');
  assert.equal(model.cleanHandle('mobile.twitter.com/sama?s=20'), 'sama');
  assert.equal(model.cleanHandle('@karpathy'), 'karpathy');
  assert.equal(model.validHandle(model.cleanHandle('https://twitter.com/i/lists/123')), false);
  assert.equal(model.validHandle(model.cleanHandle('https://x.com/home')), false);
  assert.equal(model.validHandle('has space'), false);
});

test('overruling a typed answer re-scores that one answer', () => {
  reset();
  const first = model.answer('french', false);
  const down = model.skill('french').skill;
  model.overrule('french', first.before);
  assert.ok(model.skill('french').skill > down);
  const d = model.today();
  assert.equal(d.french, 1); assert.equal(d.frenchRight, 1);
});

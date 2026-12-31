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

test('counts from two devices add up, by kind, and hearing a copy twice adds nothing', () => {
  reset();
  const key = model.today().date;
  for (let i = 0; i < 3; i++) model.logIntercept('ios');
  model.answer('french', true);
  const phone = JSON.parse(JSON.stringify(store.get('days/' + key)));
  // The laptop's record of the same day, made without having seen the phone's.
  let lap = L.newDay(key);
  const step = (patch) => { lap = L.countByDevice(lap, { ...lap, ...patch }, 'laptop'); };
  step({ intercepts: 1, interceptFrom: { 'x-home': 1 } });
  step({ intercepts: 2, interceptFrom: { 'x-home': 2 }, french: 2, frenchRight: 1 });
  const hear = (d) => listeners.forEach((fn) => fn({ key: 'defence:v1:days/' + key, newValue: JSON.stringify(d) }));
  hear(lap); hear(lap); hear(phone);
  const d = store.get('days/' + key);
  assert.equal(d.intercepts, 5);
  assert.deepEqual(d.interceptFrom, { ios: 3, 'x-home': 2 });
  assert.equal(d.french, 3); assert.equal(d.frenchRight, 2);
  model.logIntercept('ios');
  assert.equal(model.today().intercepts, 6, 'and it keeps counting from there');
  hear(lap);
  assert.equal(model.today().intercepts, 6);
});

test('topics decide what is shown; an account you follow is shown whatever it is about', () => {
  reset();
  model.saveProfile({ topics: ['science'] });
  put(card('off', { topic: 'markets' })); put(card('on', { topic: 'science' })); put(card('acc', { topic: 'markets', account: 'someone' }));
  assert.deepEqual(shownIds().sort(), ['acc', 'on']);
  model.saveProfile({ topics: ['science', 'markets'] });
  assert.ok(shownIds().includes('off'));
  model.saveProfile({ topics: ['ai'] });
});

test('what comes next is said only when it is known', () => {
  reset();
  assert.equal(model.nextUp(), null);
  const m = (o) => store.set('meta/feed', { lastRunAt: NOW - 3600e3, ...o }, { force: true });
  m({ nextRunAt: NOW + 72 * 60000 });
  assert.deepEqual(model.nextUp(NOW), { at: NOW + 72 * 60000, kind: 'look' });
  assert.equal(model.nextRefreshAt(NOW), NOW + 72 * 60000, 'the agent\'s own time, not the next 20-minute mark');
  m({ nextRunAt: NOW - 5 * 60000 });
  assert.equal(model.nextUp(NOW).kind, 'looking');
  m({ nextRunAt: NOW - 50 * 60000 });
  assert.equal(model.nextUp(NOW).kind, 'late');
});

test('counting: a solid stage opens the next one, a shaky one does not', () => {
  reset();
  model.saveProfile({ count: { on: true, unlocked: 1 } });
  for (let i = 0; i < 11; i++) { model.answer('count:running', true); assert.equal(model.unlockNextStage('running'), null, `${i + 1} answers are not enough`); }
  model.answer('count:running', true);
  assert.equal(model.unlockNextStage('running').id, 'true');
  assert.equal(model.profile().count.unlocked, 2);
  assert.equal(model.unlockNextStage('running'), null, 'only the newest stage opens another');
  for (let i = 0; i < 20; i++) model.answer('count:true', i % 2 === 0);
  assert.equal(model.unlockNextStage('true'), null);
});

test('streak: a freeze covers one missed day, and two missed days break it', () => {
  reset();
  const real = Date.now; const day = (n) => { Date.now = () => new Date(2027, 0, n, 12).getTime(); };
  try {
    for (let n = 1; n <= 7; n++) { day(n); model.answer('french', true); }
    assert.deepEqual([model.streakStatus().n, model.streakStatus().freezes], [7, 1]);
    day(9);
    assert.equal(model.answer('french', true).streakEvent.event, 'frozen');
    assert.deepEqual([model.streakStatus().n, model.streakStatus().freezes], [8, 0]);
    day(11);
    assert.equal(model.answer('french', true).streakEvent.event, 'restarted');
    assert.equal(model.streakStatus().n, 1);
  } finally { Date.now = real; }
});

test('a fact graded Again comes back sooner than one graded Good', () => {
  reset();
  model.importFacts([{ id: 'f1', front: 'a', back: 'b', kind: 'basic' }, { id: 'f2', front: 'c', back: 'd', kind: 'basic' }]);
  const get = (id) => model.facts().find((f) => f.id === id);
  model.reviewFact(get('f1'), 1); model.reviewFact(get('f2'), 3);
  assert.ok(get('f1').srs.due < get('f2').srs.due);
  assert.equal(model.today().srsRight, 1);
  model.deleteAllFacts();
});

test('a missed strategy hand is dealt more often until it is known', async () => {
  reset();
  const B = await import('../../app/js/core/blackjack.js'); const { mulberry32 } = await import('../../app/js/core/rng.js');
  const share = () => { let n = 0; const rng = mulberry32(3); for (let i = 0; i < 4000; i++) n += B.drillStrategy(3, rng, {}, model.progress().weakBj).key === 'H12v4'; return n; };
  const before = share();
  model.noteWeak('weakBj', 'H12v4', false); model.noteWeak('weakBj', 'H12v4', false);
  assert.ok(share() > 2 * before);
  for (let i = 0; i < 4; i++) model.noteWeak('weakBj', 'H12v4', true);
  assert.equal(model.progress().weakBj.H12v4, undefined);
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

test('counts: an undo sticks even when another tab still holds the old total', () => {
  reset();
  put(card('u1')); put(card('u2'));
  model.rateCard(card('u1'), 'alpha'); model.rateCard(card('u2'), 'slop');
  let d = model.today();
  assert.deepEqual([d.feedSeen, d.alpha, d.slop], [2, 1, 1]);
  model.unrate('u1');
  // The other tab writes back its older, larger totals.
  const key = 'defence:v1:days/' + d.date;
  listeners.forEach((fn) => fn({ key, newValue: JSON.stringify({ ...d, feedSeen: 2, alpha: 1 }) }));
  model.recount();
  d = model.today();
  assert.deepEqual([d.feedSeen, d.alpha, d.slop], [1, 0, 1], 'the counts follow the ratings that exist');
  assert.equal(model.rateCard(card('u2'), 'alpha'), false, 'rating an already-rated card reports that nothing happened');
});

test('limits: can be tightened any time, loosened only on a clean day', () => {
  reset();
  model.saveProfile({ limits: { visitMin: 10, dayMin: 40, harshness: 'brutal' } });
  assert.equal(model.setLimits({ visitMin: 12 }), true, 'nothing hit yet: fine');
  assert.equal(model.setLimits({ visitMin: 10 }), true);
  let d = model.today(); d.visits = 1; d.visitMs = 10 * 60000; d.activeMs = 10 * 60000; d.lastSeen = Date.now();
  model.saveDay(d);
  assert.equal(model.lockStatus().locked, true);
  model.ignoreLock();
  assert.equal(model.lockStatus().inGrace, true);
  assert.equal(model.setLimits({ visitMin: 20 }), false, 'not during the grace minute');
  assert.equal(model.setLimits({ harshness: 'gentle' }), false);
  assert.equal(model.setLimits({ dayMin: 60 }), false);
  assert.equal(model.profile().limits.visitMin, 10);
  assert.equal(model.setLimits({ visitMin: 5 }), true, 'tightening is always allowed');
});

test('lock: the "visit is over" line only appears when there is no way to stay', () => {
  for (const harshness of ['gentle', 'firm', 'brutal']) {
    const limits = { visitMin: 10, dayMin: 400, harshness };
    // A fresh visit later in a day with many earlier ignores.
    const day = { ...L.newDay('2026-01-05'), visits: 3, visitMs: 10 * 60000, activeMs: 60 * 60000, ignores: 9, visitIgnores: 0 };
    const st = L.status(day, limits);
    assert.equal(st.canIgnore, true);
    assert.doesNotMatch(L.lockCopy(day, limits).body, /visit is over|opens again|Come back after/i, harshness);
    assert.doesNotMatch(L.lockCopy(day, limits).title, /Visit over|Done\. Out|Get out/i, harshness);
  }
});

test('lock: looking at a locked page does not push back when it reopens', () => {
  const t0 = Date.UTC(2026, 0, 5, 12);
  let d = L.arrive(null, t0);
  d = L.tick(d, t0 + 1000, 1000);
  const last = d.lastSeen;
  d = L.arrive(d, t0 + 10 * 60000);            // peeks after 10 minutes
  assert.equal(d.newVisit, false);
  assert.equal(d.lastSeen, last, 'the peek is not use');
  d = L.arrive(d, t0 + 16 * 60000);            // 16 minutes after last use
  assert.equal(d.newVisit, true, 'so the visit still ends 15 minutes after the last real use');
});

test('one clock per device: a second tab does not also count', () => {
  const t = Date.now();
  assert.equal(store.holdsClock(t), true);
  mem.set('defence:clock', JSON.stringify({ id: 'another-tab', t: t + 500 }));
  assert.equal(store.holdsClock(t + 1000), false, 'another tab ticked half a second ago');
  assert.equal(store.holdsClock(t + 4000), true, 'it went quiet, so this tab takes over');
});

test('facts: decks take turns, new ones come among the reviews, thirty new a day', () => {
  reset();
  const many = (n, c) => Array.from({ length: n }, (_, i) => ({ id: `${c}${i}`, front: `${c} q${i}`, back: 'a', kind: 'basic', context: c }));
  model.importFacts([...many(200, 'Blackjack'), ...many(20, 'Elections'), ...many(20, 'Orwell')]);
  const due = model.dueFacts();
  assert.equal(due.length, 30);
  assert.deepEqual(due.slice(0, 6).map((f) => f.c), ['Blackjack', 'Elections', 'Orwell', 'Blackjack', 'Elections', 'Orwell']);
  assert.equal(due.filter((f) => f.c === 'Blackjack').length, 10);
  for (const f of due.slice(0, 5)) model.reviewFact(f, 3, Date.now() - 40 * 864e5);
  const later = model.dueFacts();
  assert.deepEqual(later.slice(0, 5).map((f) => !!f.srs.reps), [true, true, true, false, true]);
  assert.equal(later.filter((f) => !f.srs.reps).length, 25);
  model.markDrillDone('srs'); model.markDrillDone('srs'); model.unmarkDrill('srs');
  assert.deepEqual(Object.values(model.today().drillSlots).map((w) => w.srs), [1], 'undoing one skipped set leaves the finished one');
  model.deleteAllFacts();
});

test('a paused subject stops coming up, keeps its schedule, and returns when resumed', () => {
  reset();
  for (const [id] of store.list('srsFacts')) store.remove('srsFacts/' + id);
  const srs = { reps: 2, lapses: 0, due: Date.now() - 1000, s: 3, d: 5, last: Date.now() - 1e8 };
  store.set('srsFacts/p0', { facts: { r: { f: 'a', b: 'b', k: 'basic', c: 'History › Rome' }, n: { f: 'c', b: 'd', k: 'basic', c: 'History › Greece' }, o: { f: 'e', b: 'f', k: 'basic', c: 'History of art' } } });
  store.set('srsState/p0', { st: { r: srs } });
  const ids = () => model.dueFacts().map((f) => f.id).sort();
  assert.deepEqual(ids(), ['n', 'o', 'r']);
  model.pauseSubject('History', true); model.pauseSubject('History', true);
  assert.deepEqual(ids(), ['o'], 'both decks stop, new and due; a subject that only starts alike does not');
  assert.deepEqual(model.profile().srs.paused, ['History']);
  assert.deepEqual(store.get('srsState/p0').st.r, srs);
  assert.equal(model.factCount(), 3);
  model.pauseSubject('History', false);
  assert.deepEqual(ids(), ['n', 'o', 'r']);
});

test('a deleted fact is gone everywhere, stays gone through a re-import, and can be put back with its schedule', () => {
  reset(); model.deleteAllFacts();
  const cards = [{ id: 'x1', front: 'a', back: 'b', kind: 'basic' }, { id: 'x2', front: 'c', back: 'd', kind: 'basic' }];
  model.importFacts(cards);
  const get = (id) => model.facts().find((f) => f.id === id);
  model.reviewFact(get('x1'), 3);
  const srs = get('x1').srs;
  model.deleteFact(get('x1'));
  assert.deepEqual(model.facts().map((f) => f.id), ['x2']);
  assert.equal(model.factCount(), 1);
  assert.deepEqual(model.deletedFacts().map((f) => f.id), ['x1']);
  model.reviewFact(get('x2'), 3);
  assert.equal(model.importFacts([...cards, { id: 'other', front: 'A', back: 'B', kind: 'basic' }, { id: 'x3', front: 'e', back: 'f', kind: 'basic' }]).added, 1, 'only the one never seen');
  assert.equal(get('x1'), undefined, 'neither a review nor an import undoes it');
  model.restoreFact(model.deletedFacts()[0]);
  assert.deepEqual(get('x1').srs, srs);
  assert.equal(model.deletedFacts().length, 0);
  model.deleteAllFacts();
});

test('deleting on one device and reviewing on another both hold; the later of delete and restore wins', () => {
  const s = { last: 5, reps: 1 };
  const phone = { st: {}, cut: { a: 100, b: 100 }, _u: 1 }, laptop = { st: { a: s }, cut: { b: -200 }, _u: 2 };
  for (const m of [store.mergeSrs(phone, laptop), store.mergeSrs(laptop, phone)]) { assert.deepEqual(m.cut, { a: 100, b: -200 }); assert.deepEqual(m.st, { a: s }); }
  assert.equal('cut' in store.mergeSrs({ st: {}, _u: 1 }, { st: {}, _u: 2 }), false);
});

test('the account list takes as many as one read gets through, and the two agree', async () => {
  const { MAX_ACCOUNTS, validHandles } = await import('../../pipeline/x/assemble.mjs');
  assert.equal(model.MAX_ACCOUNTS, MAX_ACCOUNTS);
  model.saveProfile({ accounts: Array.from({ length: MAX_ACCOUNTS - 1 }, (_, i) => ({ handle: `acc_${i}`, muted: false })) });
  assert.deepEqual(model.addAccount('@dragonflyjonez'), { ok: true });
  assert.match(model.addAccount('one_more').error, /40 is the most/);
  const list = model.profile().accounts;
  assert.equal(validHandles(list).handles.at(-1), 'dragonflyjonez', 'the last one is read too');
});

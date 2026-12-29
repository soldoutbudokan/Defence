// End-to-end checks in a real browser. Run: npm run e2e [-- name-filter]
// Each test opens a fresh browser context with its own storage and clock.
import assert from 'node:assert/strict';
import * as H from './helpers.mjs';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const T0 = new Date('2026-03-10T14:03:00').getTime();           // a Tuesday afternoon, local time
const MIN = 60000;
const plain = { onboarded: true, srs: { on: false }, french: { on: false }, count: { on: false }, games: { on: false }, _u: 1 };
const feedOnly = (n, base = T0) => ({ 'state/profile': plain, ...H.fixtureCards(n, base) });

// Simulates someone actively using the page for `min` minutes of fake time.
async function use(page, min) {
  for (let i = 0; i < min * 2; i++) { await page.mouse.move(40 + (i % 5), 300); await page.clock.runFor(30000); }
}
const ratings = (page) => page.evaluate(() => Object.fromEntries(window.__defenceStore.list('ratings').map(([k, v]) => [k, v.r])));
const day = (page) => page.evaluate(() => { const l = window.__defenceStore.list('days'); l.sort((a, b) => (a[0] < b[0] ? 1 : -1)); return l[0]?.[1]; });
const topTitle = (page) => page.locator('.slot.top .feed h2, .slot.top .end h2').first().textContent();
const settle = (page, ms = 450) => page.clock.runFor(ms);

test('first run: defaults get you to a working deck in one tap', async (b) => {
  const { page, errors } = await H.open(b, { seed: H.fixtureCards(3, T0), clock: T0 });
  await page.waitForSelector('.onb');
  await page.getByRole('button', { name: 'Use defaults' }).click();
  await page.waitForSelector('.frame .slot.top');
  const p = await H.state(page, 'state/profile');
  assert.equal(p.onboarded, true);
  assert.equal(await page.locator('.onb').count(), 0);
  assert.deepEqual(errors, []);
});

test('first run: every setup page saves what was chosen', async (b) => {
  const { page } = await H.open(b, { seed: {}, clock: T0 });
  await page.locator('.onb .chip, .onb .tog', { hasText: 'Security' }).first().click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.locator('.onb input').first().fill('@Some_Handle');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.locator('.onb .seg-ctl button', { hasText: 'B1' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.locator('.onb .stepper button').nth(1).click();
  await page.locator('.onb .seg-ctl button', { hasText: /brutal/i }).click();
  await page.locator('#instead').fill('shipping the model');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await page.waitForSelector('.frame');
  const p = await H.state(page, 'state/profile');
  assert.ok(p.topics.includes('security'), 'topic saved');
  assert.ok(p.accounts.some((a) => a.handle === 'Some_Handle'), 'account saved without the @');
  assert.equal(p.french.level, 'B1');
  assert.equal(p.limits.harshness, 'brutal');
  assert.ok(p.limits.visitMin > 10, 'visit limit raised');
  assert.equal(p.instead, 'shipping the model');
});

test('swipes rate cards: right alpha, left slop, up skip', async (b) => {
  const { page, errors } = await H.open(b, { seed: feedOnly(4) , clock: T0 });
  const first = await topTitle(page);
  await H.swipe(page, 'right', { ms: 0 }); await settle(page);
  assert.notEqual(await topTitle(page), first, 'next card is on top');
  await H.swipe(page, 'left', { ms: 0 }); await settle(page);
  await H.swipe(page, 'up', { ms: 0 }); await settle(page);
  assert.deepEqual(await ratings(page), { fx00: 'alpha', fx01: 'slop', fx02: 'skip' });
  const d = await day(page);
  assert.deepEqual([d.alpha, d.slop, d.skipped, d.feedSeen], [1, 1, 1, 3]);
  assert.deepEqual(errors, []);
});

test('a short drag springs back and rates nothing', async (b) => {
  const { page } = await H.open(b, { seed: feedOnly(2), clock: T0 });
  const box = await page.locator('.stage').boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const t = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const x0 = box.x + box.width / 2, y0 = box.y + 250;
  await t('touchStart', x0, y0);
  for (let i = 1; i <= 6; i++) { await t('touchMove', x0 + i * 8, y0); await page.clock.runFor(60); }
  await page.clock.runFor(400);
  await t('touchEnd'); await settle(page, 600);
  assert.deepEqual(await ratings(page), {});
  const tr = await page.locator('.slot.top').evaluate((el) => el.style.transform);
  assert.equal(tr, '', 'the drag offset is cleared');
  assert.match(await topTitle(page), /Small models/, 'same card still on top');
});

test('fast repeated swipes each land on a different card, none lost or doubled', async (b) => {
  const { page } = await H.open(b, { seed: feedOnly(6), clock: T0 });
  for (let i = 0; i < 5; i++) { await H.swipe(page, i % 2 ? 'left' : 'right', { steps: 4, ms: 0 }); await page.clock.runFor(30); }
  await settle(page);
  assert.deepEqual(await ratings(page), { fx00: 'alpha', fx01: 'slop', fx02: 'alpha', fx03: 'slop', fx04: 'alpha' });
  assert.equal(await page.locator('.ghosts > *').count(), 0, 'no stuck exit copies');
});

test('desktop: arrow keys rate, Z undoes, buttons work', async (b) => {
  const { page } = await H.open(b, { device: H.DESKTOP, seed: feedOnly(4), clock: T0 });
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft'); await settle(page);
  assert.deepEqual(await ratings(page), { fx00: 'alpha', fx01: 'slop' });
  await page.keyboard.press('z'); await settle(page);
  assert.deepEqual(await ratings(page), { fx00: 'alpha' });
  const d = await day(page);
  assert.equal(d.slop, 0, 'undo takes the count back too');
  await page.locator('.slot.top').getByRole('button', { name: 'Mark as alpha' }).click(); await settle(page);
  assert.equal((await ratings(page)).fx01, 'alpha');
});

test('the deck ends: caught-up card, no countdown to nothing, and nothing more to swipe', async (b) => {
  const { page } = await H.open(b, { seed: feedOnly(2), clock: T0 });
  await H.swipe(page, 'right', { ms: 0 }); await settle(page);
  await H.swipe(page, 'right', { ms: 0 }); await settle(page);
  const end = page.locator('.slot.top .end');
  await end.waitFor();
  assert.match(await end.locator('h2').textContent(), /caught up/i);
  assert.equal(await end.locator('.next .t').count(), 0, 'nothing is queued, so no clock counts down to nothing');
  assert.match(await end.locator('.next').textContent(), /Nothing is waiting/);
  await H.swipe(page, 'up', { ms: 0 }); await settle(page);
  assert.equal(await end.count(), 1, 'still the end card');
  assert.equal(Object.keys(await ratings(page)).length, 2);
});

test('reload never shows a rated card again', async (b) => {
  const { page } = await H.open(b, { seed: feedOnly(4), clock: T0 });
  await H.swipe(page, 'right', { ms: 0 }); await settle(page);
  await H.swipe(page, 'left', { ms: 0 }); await settle(page, 900);
  await page.reload(); await page.waitForSelector('.slot.top');
  const titles = [];
  for (let i = 0; i < 2; i++) { titles.push(await topTitle(page)); await H.swipe(page, 'up', { ms: 0 }); await settle(page); }
  assert.ok(!titles.some((t) => /Small models|calibration plot/.test(t)), 'rated cards came back: ' + titles.join(' | '));
  await page.locator('.slot.top .end').waitFor();
});

test('queued cards stay hidden until their 20-minute mark, then are offered once', async (b) => {
  const seed = feedOnly(2);
  const at = T0 + 17 * MIN;                                      // 14:20
  seed['cards/later1'] = { ...seed['cards/fx00'], title: 'Queued card one', url: 'https://example.org/q1', addedAt: at };
  const { page } = await H.open(b, { seed, clock: T0 });
  await H.swipe(page, 'up', { ms: 0 }); await settle(page); await H.swipe(page, 'up', { ms: 0 }); await settle(page);
  const end = page.locator('.slot.top .end');
  await end.waitFor();
  assert.match(await end.locator('.next').textContent(), /1 more card/);
  assert.equal(await page.getByText('Queued card one').count(), 0);
  await page.clock.fastForward(17 * MIN); await page.clock.runFor(2100);
  await page.getByRole('button', { name: /Show 1/ }).click(); await settle(page);
  assert.equal(await topTitle(page), 'Queued card one');
  await H.swipe(page, 'right', { ms: 0 }); await settle(page);
  await page.locator('.slot.top .end').waitFor();
  assert.equal(await page.getByRole('button', { name: /Show/ }).count(), 0, 'nothing further offered');
});

test('an empty refresh says so instead of padding', async (b) => {
  const { page } = await H.open(b, { seed: { 'state/profile': plain, 'meta/feed': { lastRunAt: T0 - 5 * MIN, nextRunAt: T0 + 55 * MIN, lastAdded: 0, lastRejected: 7 } }, clock: T0 });
  const end = page.locator('.slot.top .end');
  await end.waitFor();
  assert.match(await end.textContent(), /found nothing good enough/);
  assert.match(await end.textContent(), /0 added, 7 rejected/);
});

test('lock in: the visit limit locks, holding buys a short extension, and it escalates', async (b) => {
  const { page } = await H.open(b, { seed: feedOnly(3), clock: T0 });
  await use(page, 9);
  assert.equal(await page.locator('.lock').count(), 0, 'not locked at 9 minutes');
  await use(page, 1.5);
  const lock = page.locator('.lock');
  await lock.waitFor();
  const title1 = await lock.locator('h1').textContent();
  assert.equal(await lock.locator('#lock-phrase').count(), 0, 'no typing the first time');
  // A tap is not enough.
  await lock.locator('.hold').dispatchEvent('pointerdown'); await page.clock.runFor(800); await lock.locator('.hold').dispatchEvent('pointerup');
  await page.clock.runFor(1200);
  assert.equal(await lock.count(), 1, 'a short press does not dismiss it');
  await lock.locator('.hold').dispatchEvent('pointerdown'); await page.clock.runFor(3300);
  await page.locator('.lock').waitFor({ state: 'detached' });
  assert.equal((await day(page)).ignores, 1);
  await use(page, 2.5);                                         // grace is 2 minutes
  await lock.waitFor();
  assert.notEqual(await lock.locator('h1').textContent(), title1, 'the wording gets blunter');
  await lock.locator('.hold').dispatchEvent('pointerdown'); await page.clock.runFor(5300);
  await page.locator('.lock').waitFor({ state: 'detached' });
  await use(page, 1.5);
  await lock.waitFor();
  assert.equal(await lock.locator('#lock-phrase').count(), 1, 'third time needs the phrase typed');
  assert.ok(await lock.locator('.hold').isDisabled());
});

test('keyboard: Enter on a focused button presses that button and nothing else', async (b) => {
  const { page } = await H.open(b, { device: H.DESKTOP, seed: feedOnly(3), clock: T0 });
  const pages = []; page.context().on('page', (p) => pages.push(p));
  await page.locator('.slot.top .act.slop').focus();
  await page.keyboard.press('Enter'); await settle(page);
  assert.deepEqual(Object.values(await ratings(page)), ['slop']);
  assert.equal(pages.length, 0, 'the source was not opened as well');
  await page.locator('.slot.top .act.alpha').focus();
  await page.keyboard.press(' '); await settle(page);
  assert.deepEqual(Object.values(await ratings(page)).sort(), ['alpha', 'slop'], 'Space on Alpha is alpha, not a skip');
});

test('lock in: raising the limit is not a way out, and a locked page left open reopens after a real break', async (b) => {
  const { page } = await H.open(b, { seed: feedOnly(3), clock: T0 });
  await use(page, 10.5);
  const lock = page.locator('.lock');
  await lock.waitFor();
  await lock.locator('.hold').dispatchEvent('pointerdown'); await page.clock.runFor(3300);
  await lock.waitFor({ state: 'detached' });
  // In the grace window: Settings will tighten but not loosen.
  await page.locator('nav.tabs').getByRole('button', { name: 'Settings' }).click(); await settle(page);
  const shown = () => page.getByRole('group', { name: 'Minutes per visit' }).locator('output').textContent();
  const before = await shown();
  await page.getByRole('group', { name: 'Minutes per visit' }).getByRole('button', { name: 'More' }).click(); await settle(page);
  assert.equal(await shown(), before, 'the limit did not move');
  assert.match(await page.locator('.view').textContent(), /only be tightened until tomorrow/);
  await use(page, 2.5);
  await lock.waitFor();
  // Left open and visible, untouched: after 15 minutes without use it is a new visit.
  await page.clock.runFor(10 * MIN);
  assert.equal(await lock.count(), 1, 'still locked after 10 minutes');
  await page.clock.runFor(6 * MIN);
  await lock.waitFor({ state: 'detached' });
  assert.equal((await day(page)).visits, 2);
});

test('lock in: time is counted across visits and the day limit survives reloads', async (b) => {
  const seed = { ...feedOnly(3), 'state/profile': { ...plain, limits: { visitMin: 10, dayMin: 20, harshness: 'firm' } } };
  const { page } = await H.open(b, { seed, clock: T0 });
  await use(page, 8);
  // Away for 20 minutes (hidden tab), which starts a new visit.
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.clock.fastForward(20 * MIN); await page.clock.runFor(1100);
  let d = await day(page);
  assert.ok(Math.abs(d.activeMs - 8 * MIN) < 20000, 'time away is not counted: ' + d.activeMs);
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  d = await day(page);
  assert.equal(d.visits, 2);
  await use(page, 8);
  assert.equal(await page.locator('.lock').count(), 0, '16 of 20 minutes, second visit under 10');
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.clock.fastForward(20 * MIN); await page.clock.runFor(1100);
  await page.reload(); await page.waitForSelector('.frame');
  await use(page, 4.5);
  const lock = page.locator('.lock');
  await lock.waitFor();
  assert.match(await lock.textContent(), /tomorrow/, 'this is the day limit');
  await page.reload();
  await page.locator('.lock').waitFor();
});

test('lock in: idle time is not counted, and the next day starts fresh', async (b) => {
  const { page } = await H.open(b, { seed: feedOnly(3), clock: T0 });
  await use(page, 2);
  // Tab open, nobody touching it: every one-second tick runs, none may count
  // past the one-minute idle allowance.
  await page.clock.runFor(5 * MIN);
  const d = await day(page);
  assert.ok(d.activeMs >= 2 * MIN && d.activeMs < 3.2 * MIN, 'idle minutes leaked in: ' + d.activeMs);
  // Hidden tab: even with input events arriving, nothing counts.
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
  for (let i = 0; i < 6; i++) { await page.evaluate(() => window.dispatchEvent(new Event('keydown'))); await page.clock.runFor(20000); }
  assert.ok((await day(page)).activeMs - d.activeMs < 2000, 'a hidden tab counted time');
  await page.evaluate(() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); });
  await page.clock.fastForward(24 * 60 * MIN); await page.clock.runFor(1100);
  await page.mouse.move(50, 50); await page.clock.runFor(3000);
  const d2 = await day(page);
  assert.notEqual(d2.date, d.date);
  assert.ok(d2.activeMs < 10000);
});

test('interception: the marker counts one visit, once', async (b) => {
  const { page } = await H.open(b, { seed: feedOnly(2), hash: '#from-x-home', clock: T0 });
  await page.clock.runFor(500);
  assert.equal((await day(page)).intercepts, 1);
  assert.equal(new URL(page.url()).hash, '', 'marker removed from the address');
  await page.reload(); await page.waitForSelector('.frame'); await page.clock.runFor(500);
  assert.equal((await day(page)).intercepts, 1, 'a reload is not a second interception');
});

test('ratings steer the feed: a source marked slop again and again gets held back', async (b) => {
  const seed = feedOnly(0);
  const mk = (id, domain, i) => ({ title: `Card ${id}`, point: 'A point long enough to be a real point for the card body here.', why: 'A reason that is specific.', url: `https://${domain}/${id}`, domain, sourceType: 'blog', topic: 'ai', score: 0.8, addedAt: T0 - i * 1000 });
  for (let i = 0; i < 5; i++) seed['ratings/old' + i] = { r: 'slop', at: T0 - 86400e3 - i, f: ['src:hype.example', 'topic:ai', 'type:blog'], _u: 1 };
  for (let i = 0; i < 5; i++) seed['ratings/good' + i] = { r: 'alpha', at: T0 - 86400e3 - i, f: ['src:solid.example', 'topic:ai', 'type:blog'], _u: 1 };
  seed['cards/h1'] = mk('h1', 'hype.example', 0);
  seed['cards/s1'] = mk('s1', 'solid.example', 1);
  seed['cards/n1'] = mk('n1', 'new.example', 2);
  const { page } = await H.open(b, { seed, clock: T0 });
  const seen = [];
  for (let i = 0; i < 3; i++) { if (await page.locator('.slot.top .end').count()) break; seen.push(await topTitle(page)); await H.swipe(page, 'up', { ms: 0 }); await settle(page); }
  assert.deepEqual(seen, ['Card s1', 'Card n1'], 'liked source first, slop source withheld');
  assert.match(await page.locator('.slot.top .end').textContent(), /1 card was held back/);
});

test('muting an account removes its cards; unmuting brings them back', async (b) => {
  const seed = feedOnly(3);
  seed['state/profile'] = { ...plain, accounts: [{ handle: 'karpathy', muted: true }] };
  const { page } = await H.open(b, { seed, clock: T0 });
  const titles = [];
  while (!(await page.locator('.slot.top .end').count())) { titles.push(await topTitle(page)); await H.swipe(page, 'up', { ms: 0 }); await settle(page); }
  assert.equal(titles.length, 2);
  assert.ok(!titles.some((t) => /calibration/.test(t)));
});

test('drills: wrong and right answers are scored, levels move, and no drill round comes back on a timer', async (b) => {
  const seed = { 'state/profile': { ...plain, games: { on: true } }, 'state/progress': { xp: 0, lastGame: 'strategy', skills: {}, _u: 1 }, ...H.fixtureCards(2, T0) };
  const { page, errors } = await H.open(b, { seed, clock: T0 });
  await H.swipe(page, 'up', { ms: 0 }); await settle(page); await H.swipe(page, 'up', { ms: 0 }); await settle(page);
  await page.locator('.slot.top .drill').waitFor();
  assert.match(await page.locator('.slot.top .drill-head .name').textContent(), /Mental Math/);
  // Answer every question in the round; get the first one wrong on purpose.
  let n = 0;
  while (await page.locator('.slot.top .numpad').count() && n < 8) {
    const text = await page.locator('.slot.top .drill-body .big').first().textContent();
    const m = text.replace(/\s/g, '').match(/^(-?\d+)([+\-−×x*÷/])(\d+)/);
    assert.ok(m, 'could not read the sum: ' + text);
    const [a, op, c] = [Number(m[1]), m[2], Number(m[3])];
    const right = op === '+' ? a + c : /[-−]/.test(op) ? a - c : /[×x*]/.test(op) ? a * c : a / c;
    const ans = n === 0 ? right + 1 : right;
    await page.keyboard.type(String(ans)); await page.keyboard.press('Enter');
    await page.clock.runFor(300);
    const v = page.locator('.slot.top .verdict');
    await v.waitFor();
    assert.match(await v.getAttribute('class'), n === 0 ? /\bno\b/ : /\bok\b/);
    if (n === 0) assert.ok((await v.textContent()).includes(String(right)), 'the right answer is shown after a miss');
    await page.keyboard.press('Enter'); await page.clock.runFor(500);
    n++;
  }
  assert.ok(n >= 2, 'a round has several questions');
  const d = await day(page);
  assert.equal(d.games, n); assert.equal(d.gamesRight, n - 1);
  const sk = (await H.state(page, 'state/progress')).skills['game:math'];
  assert.equal(sk.n, n); assert.equal(sk.right, n - 1);
  // Finish the summary, reach the end, reload: no second drill in the same 20 minutes.
  for (let i = 0; i < 3 && !(await page.locator('.slot.top .end').count()); i++) { await page.keyboard.press('Enter'); await page.clock.runFor(600); }
  await page.locator('.slot.top .end').waitFor();
  await page.reload(); await page.waitForSelector('.frame');
  await page.locator('.slot.top .end').waitFor();
  // The next 20-minute mark with nothing new brings NO new drill round: an
  // empty refresh is never a reason to stay.
  await page.clock.fastForward(21 * MIN); await page.clock.runFor(1100);
  assert.equal(await page.getByRole('button', { name: /Start drills|Show/ }).count(), 0);
  await page.reload(); await page.waitForSelector('.frame');
  await page.locator('.slot.top .end').waitFor();
  assert.equal(await page.locator('.slot.top .drill').count(), 0);
  assert.match(await page.locator('.slot.top .end').textContent(), /Nothing new/);
  assert.deepEqual(errors, []);
});

test('quitting a drill halfway leaves it waiting, not marked done', async (b) => {
  const seed = { 'state/profile': { ...plain, games: { on: true } }, 'state/progress': { xp: 0, lastGame: 'strategy', skills: {}, _u: 1 } };
  const { page } = await H.open(b, { seed, clock: T0 });
  await page.locator('.slot.top .numpad').waitFor();
  await page.keyboard.type('1'); await page.keyboard.press('Enter'); await page.clock.runFor(400);
  await page.reload(); await page.waitForSelector('.frame');
  await page.locator('.slot.top .drill').waitFor();
});

test('facts: pasted cards import, come up for review, and reschedule', async (b) => {
  const { page, errors } = await H.open(b, { device: H.DESKTOP, seed: { 'state/profile': { ...plain, srs: { on: true } } }, clock: T0 });
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('textarea').fill('Capital of Burkina Faso :: Ouagadougou\nHalf-life of carbon-14 >> about 5,730 years\nThe {{mitochondrion}} makes most of the cell\'s ATP');
  await page.getByRole('button', { name: 'Add pasted cards' }).click();
  await page.clock.runFor(800);
  assert.equal(await page.evaluate(() => window.__defenceStore.list('srsFacts').reduce((n, [, d]) => n + Object.keys(d.facts).length, 0)), 4, '`::` makes a card in each direction, as in RemNote');
  await page.getByRole('button', { name: 'Deck' }).first().click(); await page.clock.runFor(300);
  await page.locator('.slot.top .drill').waitFor();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press(' '); await page.clock.runFor(300);
    await page.keyboard.press('3'); await page.clock.runFor(500);
  }
  const st = await page.evaluate(() => Object.values(window.__defenceStore.list('srsState')[0][1].st));
  assert.equal(st.length, 4);
  assert.ok(st.every((s) => s.due > T0 + 12 * 3600e3 && s.reps === 1), 'a "good" answer is not due again today: ' + JSON.stringify(st.map((s) => [s.reps, Math.round((s.due - T0) / 3600e3)])));
  assert.equal((await day(page)).srs, 4);
  assert.deepEqual(errors, []);
});

test('accounts: add, mute and remove in settings; digest lines link to posts', async (b) => {
  const today = '2026-03-10';
  const seed = { 'state/profile': { ...plain, accounts: [{ handle: 'alice' }, { handle: 'bob' }] },
    ['digests/' + today]: { date: today, generatedAt: T0 - 3600e3, status: 'ok', whatsNew: 'Bob followed up on yesterday with numbers.', clusters: [{ topic: 'Both on the same benchmark result', accounts: ['alice', 'bob'] }],
      accounts: [{ handle: 'alice', read: 9, lines: [{ text: 'Posted a worked example of the method.', url: 'https://x.com/alice/status/123', isNew: true }, { text: 'Bad link line.', url: 'javascript:alert(1)' }] }, { handle: 'bob', read: 4, lines: [] }] } };
  const { page } = await H.open(b, { seed, clock: T0 });
  await page.getByRole('button', { name: 'Accounts' }).first().click();
  const v = page.locator('.view');
  assert.match(await v.textContent(), /2 of them on the same thing/);
  assert.match(await v.textContent(), /Nothing today/);
  assert.equal(await v.locator('a[href="https://x.com/alice/status/123"]').count(), 1);
  assert.equal(await v.locator('a[href^="javascript"]').count(), 0, 'unsafe links are never rendered');
  await v.locator('input').last().fill('carol'); await page.keyboard.press('Enter');
  await v.getByRole('button', { name: /Mute @?alice/i }).click();
  await v.getByRole('button', { name: /Remove @?bob/i }).click();
  const p = await H.state(page, 'state/profile');
  assert.deepEqual(p.accounts.map((a) => [a.handle, !!a.muted]), [['alice', true], ['carol', false]]);
});

test('scoreboard adds up the week from the daily records', async (b) => {
  const seed = { 'state/profile': plain };
  const mk = (date, o) => ({ date, activeMs: 0, visits: 0, intercepts: 0, alpha: 0, slop: 0, skipped: 0, feedSeen: 0, srs: 0, srsRight: 0, french: 0, frenchRight: 0, count: 0, countRight: 0, games: 0, gamesRight: 0, ignores: 0, lastSeen: 0, _u: 1, ...o });
  seed['days/2026-03-09'] = mk('2026-03-09', { activeMs: 21 * MIN, visits: 3, intercepts: 4, alpha: 5, slop: 2, srs: 10, srsRight: 9 });
  seed['days/2026-03-08'] = mk('2026-03-08', { activeMs: 30 * MIN, intercepts: 9, alpha: 9 });    // Sunday: last week
  const { page } = await H.open(b, { seed, clock: T0 });
  await page.getByRole('button', { name: 'Score' }).first().click();
  const v = page.locator('.view');
  assert.equal((await v.locator('.hero-num .v').first().textContent()).trim(), '21');
  const tiles = await v.locator('.tiles2 .panel').allTextContents();
  assert.match(tiles[0], /^4\s*Twitter visits intercepted/);
  assert.match(tiles[1], /^5\s*cards marked alpha/);
  assert.match(tiles[2], /^10\s*facts reviewed/);
  await v.getByRole('button', { name: 'Previous week' }).click();
  assert.equal((await v.locator('.hero-num .v').first().textContent()).trim(), '30');
});

test('layout: nothing overflows sideways at 320, 390 and 1280 wide, in any tab', async (b) => {
  for (const [w, h] of [[320, 568], [390, 844], [1280, 800]]) {
    const { page, ctx } = await H.open(b, { device: { viewport: { width: w, height: h }, hasTouch: w < 900, isMobile: w < 900 }, seed: { ...feedOnly(3), 'state/profile': { ...plain, french: { on: true }, count: { on: true, unlocked: 5 }, games: { on: true } } }, clock: T0 });
    for (const tab of ['Deck', 'Train', 'Cricket', 'Accounts', 'Score', 'Settings']) {
      await page.getByRole('button', { name: tab }).first().click(); await page.clock.runFor(200);
      const over = await page.evaluate(() => { const out = []; const W = document.documentElement.clientWidth; for (const el of document.querySelectorAll('.frame *')) { if (el.closest('.ghosts, .fx')) continue; const r = el.getBoundingClientRect(); if (r.width && (r.right > W + 1 || r.left < -1)) out.push(el.className || el.tagName); } return [document.documentElement.scrollWidth - W, out.slice(0, 4)]; });
      assert.ok(over[0] <= 0 && over[1].length === 0, `${w}px ${tab}: overflow ${JSON.stringify(over)}`);
    }
    // The card's action buttons must be on screen and tappable.
    await page.getByRole('button', { name: 'Deck' }).first().click();
    const btn = await page.locator('.slot.top').getByRole('button', { name: 'Mark as alpha' }).boundingBox();
    assert.ok(btn && btn.y + btn.height <= h && btn.height >= 40, `${w}px: alpha button ${JSON.stringify(btn)}`);
    await ctx.close();
  }
});

test('lock in: the keyboard cannot reach anything behind the lock', async (b) => {
  const seed = feedOnly(3);
  seed['state/profile'] = { ...plain, limits: { visitMin: 1, dayMin: 40, harshness: 'brutal' } };
  const { page } = await H.open(b, { device: H.DESKTOP, seed, clock: T0 });
  await use(page, 1.2);
  await page.locator('.lock').waitFor();
  const before = await H.state(page, 'state/profile');
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const where = await page.evaluate(() => { const a = document.activeElement; return a === document.body || !a ? 'body' : a.closest('.lock') ? 'lock' : 'behind:' + (a.className || a.tagName); });
    assert.ok(where === 'lock' || where === 'body', 'focus escaped the lock to ' + where);
    await page.keyboard.press('Enter');
  }
  for (const k of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'z', '1']) await page.keyboard.press(k);
  await page.clock.runFor(600);
  assert.deepEqual(await ratings(page), {}, 'nothing behind the lock was rated');
  assert.deepEqual((await H.state(page, 'state/profile')).limits, before.limits, 'limits unchanged');
  assert.equal(await page.locator('.lock').count(), 1);
  assert.equal(await page.locator('.behind').evaluate((el) => el.inert), true);
});

test('layout: cards at the length limit keep the source link and buttons clear, on short phones too', async (b) => {
  const long = { title: 'A title that runs right up to the ninety character limit the validator allows, like this one', point: 'Point text that is long. '.repeat(11).trim(), why: 'A reason with detail. '.repeat(8).trim(), sure: { level: 3, note: 'A note on how sure. '.repeat(8).trim() }, url: 'https://example.com/long', domain: 'example.com', sourceType: 'paper', topic: 'ai', score: 0.9, addedAt: T0 - 1000, foundAt: T0, _u: 1 };
  for (const [w, h] of [[390, 844], [390, 664], [375, 667], [320, 568], [1280, 800]]) {
    const { page } = await H.open(b, { device: { ...(w > 900 ? H.DESKTOP : H.IPHONE), viewport: { width: w, height: h } }, seed: { 'state/profile': plain, 'cards/long': long }, clock: T0 });
    const r = await page.evaluate(() => {
      const top = document.querySelector('.slot.top'); const box = (s) => top.querySelector(s).getBoundingClientRect();
      const card = top.getBoundingClientRect(), src = box('.source'), act = box('.actions'), sc = top.querySelector('.feed-scroll'), scb = sc.getBoundingClientRect();
      const hit = (r0) => document.elementFromPoint(r0.left + r0.width / 2, r0.top + r0.height / 2);
      return {
        srcClear: src.bottom <= act.top + 1 && src.top >= scb.bottom - 1 && src.height > 30,
        srcOnTop: !!hit(src)?.closest('.source'),
        actInside: act.bottom <= card.bottom + 1,
        textInside: scb.top >= card.top && scb.height > 120,
        canReachEnd: sc.scrollHeight <= sc.clientHeight + 2 || getComputedStyle(sc).overflowY === 'auto',
        wide: document.documentElement.scrollWidth > innerWidth,
      };
    });
    assert.deepEqual(r, { srcClear: true, srcOnTop: true, actInside: true, textInside: true, canReachEnd: true, wide: false }, `${w}x${h}`);
    await page.context().close();
  }
});

test('layout: after a wrong answer the feedback and Continue are on screen on a small phone', async (b) => {
  for (const [w, h] of [[375, 667], [320, 568]]) {
    const { page } = await H.open(b, { device: { ...H.IPHONE, viewport: { width: w, height: h } }, seed: { 'state/profile': { ...plain, count: { on: true, unlocked: 5, level: 4 } } }, clock: T0 });
    await page.getByRole('button', { name: 'Train' }).first().click();
    await page.locator('.train-tile', { hasText: 'Basic strategy' }).click(); await page.clock.runFor(400);
    let wrong = false;
    for (let k = 0; k < 12 && !wrong; k++) {
      const opts = page.locator('.opt:not([disabled])');
      await opts.nth(k % (await opts.count())).click(); await page.clock.runFor(700);
      wrong = (await page.locator('.verdict.no').count()) > 0;
      if (!wrong) await page.clock.runFor(2500);
    }
    assert.ok(wrong, 'could not produce a wrong answer');
    await page.clock.runFor(800);
    const r = await page.evaluate(() => {
      const paper = document.querySelector('.paper').getBoundingClientRect();
      const inside = (el) => { const q = el.getBoundingClientRect(); return q.top >= paper.top - 1 && q.bottom <= paper.bottom + 1; };
      const c = [...document.querySelectorAll('.paper .btn')].find((x) => /Continue/.test(x.textContent));
      return { cont: !!c && inside(c), verdict: inside(document.querySelector('.verdict')) || document.querySelector('.drill-body').scrollHeight > document.querySelector('.drill-body').clientHeight };
    });
    assert.deepEqual(r, { cont: true, verdict: true }, `${w}x${h}`);
    await page.context().close();
  }
});

test('two tabs share one day: time and ratings do not fork', async (b) => {
  const ctx = await b.newContext(H.IPHONE);
  const mkPage = async () => { const p = await ctx.newPage(); await p.clock.install({ time: T0 }); return p; };
  const p1 = await mkPage();
  await p1.addInitScript((seed) => { if (!localStorage.getItem('defence:v1:state/profile')) for (const [k, v] of Object.entries(seed)) localStorage.setItem('defence:v1:' + k, JSON.stringify(v)); }, feedOnly(3));
  await p1.goto(H.URL); await p1.waitForSelector('.frame');
  await use(p1, 2);
  const p2 = await mkPage();
  await p2.goto(H.URL); await p2.waitForSelector('.frame');
  await p2.bringToFront();
  await use(p2, 2);
  const d2 = await day(p2);
  assert.ok(d2.activeMs >= 3.8 * MIN, 'second tab started from the first tab\'s minutes: ' + d2.activeMs);
  await p2.keyboard.press('ArrowRight'); await p2.clock.runFor(600);
  await p1.bringToFront(); await p1.clock.runFor(1200);
  assert.deepEqual(Object.keys(await ratings(p1)), Object.keys(await ratings(p2)), 'the first tab sees the second tab\'s rating');
  assert.ok((await day(p1)).activeMs >= 3.8 * MIN);
  await ctx.close();
});

test('hostile card text is shown as text and bad links are not links', async (b) => {
  const seed = feedOnly(0);
  seed['cards/evil'] = { title: '<img src=x onerror="window.__pwned=1">Title', point: '<script>window.__pwned=1</script> point text that is long enough to show.', why: '"><b>why</b>', url: 'javascript:window.__pwned=1', domain: 'evil.example', sourceType: 'blog', topic: 'ai', score: 0.9, addedAt: T0 - 1000, sure: { level: 9, note: '<i>n</i>' } };
  const { page, errors } = await H.open(b, { seed, clock: T0 });
  await page.locator('.slot.top .feed').waitFor();
  assert.equal(await page.evaluate(() => window.__pwned), undefined);
  assert.equal(await page.locator('.slot.top img, .slot.top script, .slot.top b:text-is("why")').count(), 0);
  assert.equal(await page.locator('.slot.top a[href^="javascript"]').count(), 0);
  assert.match(await topTitle(page), /<img src=x/);
  assert.deepEqual(errors, []);
});

test('synced store: waits for the saved copy before writing, then round-trips', async (b) => {
  const ctx = await b.newContext(H.IPHONE);
  const page = await ctx.newPage();
  page.setDefaultTimeout(4000);
  await page.clock.install({ time: T0 });
  await page.addInitScript(H.FAKE_CLAUDE, { delay: 1500, docs: { 'state/profile': { ...plain, instead: 'saved on another device', _u: 5 }, ...H.fixtureCards(2, T0) } });
  await page.goto(H.URL);
  await page.clock.runFor(300);
  assert.equal(await page.locator('.onb').count(), 0, 'setup is not shown before the store answers');
  assert.equal(await page.evaluate(() => window.__fakeDb.writes.length), 0);
  await page.clock.runFor(2000);
  await page.waitForSelector('.frame .slot.top');
  assert.equal((await H.state(page, 'state/profile')).instead, 'saved on another device');
  await H.swipe(page, 'right', { ms: 0 }); await page.clock.runFor(4000);
  const w = await page.evaluate(() => window.__fakeDb.writes.map((x) => x.path));
  assert.ok(w.includes('ratings/fx00'), 'rating reached the store: ' + w.join(',') + ' | local ' + JSON.stringify(await ratings(page)) + ' top ' + (await topTitle(page)));
  assert.ok(!w.some((p) => /^(cards|meta|digests)\//.test(p)), 'the app never writes agent-owned data');
  // A card the agent adds while the page is open is offered at the end.
  await H.swipe(page, 'up', { ms: 0 }); await page.clock.runFor(500);
  await page.locator('.slot.top .end').waitFor();
  await page.evaluate((t) => window.__fakeDb.push('cards/new1', { title: 'Arrived live', point: 'A point long enough to be shown on the card body.', why: 'Because it is new.', url: 'https://example.org/n', domain: 'example.org', sourceType: 'blog', topic: 'ai', score: 0.9, addedAt: t }), T0 + 1000);
  await page.clock.runFor(1500);
  await page.getByRole('button', { name: /Show 1/ }).click(); await page.clock.runFor(400);
  assert.equal(await topTitle(page), 'Arrived live');
  await ctx.close();
});

// ------------------------------------------------------------------ cricket
// These run on the real clock: the match engine paces itself with timers and frames, and its forecasts run in a worker.
const ckOpen = async (b, device, extra = {}) => {
  const o = await H.open(b, { device, seed: { ...H.fixtureCards(3), 'state/profile': { ...plain, limits: { visitMin: 600, dayMin: 900 } }, ...extra } });
  o.page.setDefaultTimeout(20000);
  await o.page.locator('.tab:visible', { hasText: 'Cricket' }).first().click();
  await o.page.waitForSelector('.ck-modes');
  return o;
};
const ckStart = async (page, mode, { captain = 0, first = 1 } = {}) => {
  await page.locator('.ck-mode', { hasText: mode }).click();
  await page.waitForSelector('.ck-setup');
  await page.locator('.seg-ctl[aria-label="Which side you captain"] button').nth(captain).click();
  await page.locator('.seg-ctl[aria-label="Toss"] button').nth(first).click();
  await page.locator('.ck-startbar .btn').click();
  await page.waitForSelector('.ckm');
};
const ckSkip = async (page, label) => {
  await page.locator('.ck-go .btn', { hasText: 'Skip' }).click();
  await page.locator('.ck-menu [role="menuitem"]', { hasText: label }).click();
  await page.waitForFunction(() => !document.querySelector('.ck-go .btn.stop'), null, { timeout: 120000 });
};
const sideways = (page) => page.evaluate(() => { const out = []; const W = document.documentElement.clientWidth; for (const el of document.querySelectorAll('.frame *')) { if (el.closest('.ck-bowlers, .ck-pills, .ck-cmp-wrap, .ck-nums-scroll, .ck-lane, svg')) continue; const r = el.getBoundingClientRect(); if (r.width && (r.right > W + 1 || r.left < -1)) out.push(String(el.className || el.tagName)); } return out.slice(0, 5); });

test('cricket: an IPL match plays from the first ball to a result, and is kept', async (b) => {
  const { page, errors } = await ckOpen(b, H.DESKTOP);
  await ckStart(page, 'Indian Premier League', { captain: 0, first: 1 });
  assert.match(await page.locator('.ck-board').textContent(), /0\/0/);
  const odds = await page.locator('.ck-key .p').allTextContents();
  assert.equal(odds.length, 8, 'eight chances are shown for the next ball');
  assert.ok(Math.abs(odds.reduce((s, x) => s + parseFloat(x), 0) - 100) < 1.5, `the chances add up: ${odds.join(' ')}`);
  await page.locator('.ck-go .btn', { hasText: 'Ball' }).click();
  await page.locator('.ck-ball').first().waitFor();
  await page.waitForFunction(() => !document.querySelector('.ck-go .btn.stop'));
  assert.equal(await page.locator('.ck-ball').count(), 1, 'one ball, one line of commentary');
  assert.match(await page.locator('.ck-roll').textContent(), /the draw fell at/);
  await ckSkip(page, 'end of the innings');
  assert.match(await page.locator('.ck-sit').textContent(), /need \d+ from 120 balls/);
  await ckSkip(page, 'end of the match');
  await page.locator('.ck-final').waitFor();
  assert.match(await page.locator('.ck-final').textContent(), /won by|Tied/);
  await page.locator('.ck-tabs button', { hasText: 'Scorecard' }).click();
  assert.ok(await page.locator('.ck-pills button').count() >= 2, 'both innings are in the book');
  await page.locator('.ck-tabs button', { hasText: 'Forecast' }).click();
  await page.locator('.ck-card h3', { hasText: 'How it went' }).waitFor();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('defence:cricket:save')));
  assert.equal(saved.sum.done, true);
  await page.waitForFunction(() => ((window.__defenceStore.get('state/cricket') || {}).recent || []).length === 1);
  await page.reload(); await page.waitForSelector('.frame');
  await page.locator('.tab:visible', { hasText: 'Cricket' }).first().click();
  assert.match(await page.locator('.ck-resume').textContent(), /Last match/);
  assert.deepEqual(errors, []);
});

test('cricket: the captain chooses the bowler, and the odds follow the choice', async (b) => {
  const { page, errors } = await ckOpen(b, H.DESKTOP);
  await ckStart(page, 'Indian Premier League', { captain: 0, first: 2 });       // the other side bats: the first over is ours to give
  await page.locator('.ck-bchip').first().waitFor();
  const before = await page.locator('.ck-key .p').allTextContents();
  const chips = page.locator('.ck-bchip:not(:disabled)');
  const picked = await page.locator('.ck-bchip[aria-checked="true"] .n').textContent();
  for (let i = 0; i < await chips.count(); i++) { if ((await chips.nth(i).getAttribute('aria-checked')) !== 'true') { await chips.nth(i).click(); break; } }
  const now = await page.locator('.ck-bchip[aria-checked="true"] .n').textContent();
  assert.notEqual(now, picked);
  assert.notDeepEqual(await page.locator('.ck-key .p').allTextContents(), before, 'another bowler, other chances');
  await page.locator('.ck-go .btn', { hasText: 'Ball' }).click();
  await page.locator('.ck-ball').first().waitFor();
  assert.ok((await page.locator('.ck-ball').first().textContent()).includes(now.trim()), 'the man picked bowled the ball');
  await page.locator('.ck-tabs button', { hasText: 'Why' }).click();
  await page.locator('.ck-why-row').first().waitFor();
  assert.ok(await page.locator('.ck-why-row').count() >= 6, 'the reasons are listed');
  assert.deepEqual(errors, []);
});

test('cricket: the controls stay put for a single ball, and a second press bowls the next at once', async (b) => {
  const { page, errors } = await ckOpen(b, H.DESKTOP);
  await ckStart(page, 'Indian Premier League', { captain: 0, first: 1 });
  const ball = page.locator('.ck-go .btn', { hasText: 'Ball' });
  await ball.waitFor();
  await page.locator('.ck-speed button').first().click();                    // the slowest show: about a second and a half a ball
  const t0 = Date.now();
  for (let i = 0; i < 6; i++) {
    await ball.click();
    assert.equal(await page.locator('.ck-go .btn.stop').count(), 0, 'no Stop for one ball: the dock does not change');
    await page.waitForTimeout(90);
  }
  await page.waitForFunction(() => document.querySelectorAll('.ck-ball').length >= 5, null, { timeout: 5000 });
  assert.ok(Date.now() - t0 < 5000, 'six presses did not wait for six slow shows');
  // a ball, and the over asked for while it is still on show: the over follows it
  await ball.click();
  await page.locator('.ck-go .btn', { hasText: 'Over' }).click();
  await page.locator('.ck-go .btn.stop').waitFor({ timeout: 4000 });
  await page.locator('.ck-go .btn.stop').waitFor({ state: 'detached', timeout: 30000 });
  assert.ok(await page.locator('.ck-oe').count() >= 1, 'the over was bowled out');
  assert.deepEqual(errors, []);
});

test('cricket: a Test runs to its end with the model captaining both sides', async (b) => {
  const { page, errors } = await ckOpen(b, H.DESKTOP);
  await ckStart(page, 'Test match', { captain: 3, first: 1 });
  await ckSkip(page, 'end of the match');
  await page.locator('.ck-final').waitFor();
  assert.match(await page.locator('.ck-final').textContent(), /won by|drawn|tied/);
  assert.ok(await page.locator('.ck-team').count() === 2);
  assert.deepEqual(errors, []);
});

test('cricket: on a phone the match fits the screen and the controls stay in reach', async (b) => {
  for (const [w, h] of [[320, 568], [390, 844]]) {
    const { page, errors, ctx } = await ckOpen(b, { viewport: { width: w, height: h }, hasTouch: true, isMobile: true });
    await ckStart(page, 'One-Day International', { captain: 0, first: 2 });
    await page.locator('.ck-bchip').first().waitFor();
    assert.deepEqual(await sideways(page), [], `${w}px: nothing runs off the side`);
    const ball = await page.locator('.ck-go .btn', { hasText: 'Ball' }).boundingBox();
    assert.ok(ball && ball.y + ball.height <= h && ball.height >= 40, `${w}px: the Ball button ${JSON.stringify(ball)}`);
    await page.locator('.ck-go .btn', { hasText: 'Over' }).click();
    await page.waitForFunction(() => !document.querySelector('.ck-go .btn.stop') && document.querySelectorAll('.ck-ball').length >= 6, null, { timeout: 30000 });
    for (const t of ['Scorecard', 'Why', 'Forecast']) { await page.locator('.ck-tabs button', { hasText: t }).click(); assert.deepEqual(await sideways(page), [], `${w}px ${t}: nothing runs off the side`); }
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

// ------------------------------------------------------------------ runner
const filter = process.argv[2];
const stop = await H.startServer();
const browser = await H.launch();
let failed = 0;
for (const t of tests) {
  if (filter && !t.name.includes(filter)) continue;
  const before = new Set(browser.contexts());
  const t0 = Date.now();
  try { await t.fn(browser); console.log(`ok   ${t.name} (${Date.now() - t0} ms)`); }
  catch (e) {
    failed++; console.log(`FAIL ${t.name}\n     ${String(e.message).split('\n').join('\n     ')}`);
    try { const c = browser.contexts().find((x) => !before.has(x)); await c?.pages()[0]?.screenshot({ path: `tests/e2e/shots/fail-${t.name.replace(/\W+/g, '-').slice(0, 40)}.png` }); } catch { /* best effort */ }
  }
  for (const c of browser.contexts()) if (!before.has(c)) await c.close();
}
await browser.close(); stop();
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);

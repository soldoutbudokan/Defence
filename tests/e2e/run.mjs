// End-to-end checks in a real browser. Run: npm run e2e [-- name-filter]
// Each test opens a fresh browser context with its own storage and clock.
import assert from 'node:assert/strict';
import * as H from './helpers.mjs';
import * as R from '../../app/js/core/rikken.js';
import { mulberry32 } from '../../app/js/core/rng.js';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const T0 = new Date('2026-03-10T14:03:00').getTime();           // a Tuesday afternoon, local time
const MIN = 60000;
const plain = { onboarded: true, topics: ['ai', 'forecasting', 'software', 'science', 'markets', 'health'], srs: { on: false }, french: { on: false }, count: { on: false }, games: { on: false }, _u: 1 };
const feedOnly = (n, base = T0) => ({ 'state/profile': plain, ...H.fixtureCards(n, base) });

// Simulates someone actively using the page for `min` minutes of fake time.
async function use(page, min) {
  for (let i = 0; i < min * 2; i++) { await page.mouse.move(40 + (i % 5), 300); await page.clock.runFor(30000); }
}
const ratings = (page) => page.evaluate(() => Object.fromEntries(window.__defenceStore.list('ratings').map(([k, v]) => [k, v.r])));
const day = (page) => page.evaluate(() => { const l = window.__defenceStore.list('days'); l.sort((a, b) => (a[0] < b[0] ? 1 : -1)); return l[0]?.[1]; });
const topTitle = (page) => page.locator('.slot.top .feed h2, .slot.top .end h2').first().textContent();
const settle = (page, ms = 450) => page.clock.runFor(ms);

test('light by default on a dark device, and a dark choice is there from the first paint', async (b) => {
  const { page } = await H.open(b, { seed: H.ONBOARDED, device: { ...H.IPHONE, colorScheme: 'dark' } });
  const desk = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--desk').trim());
  assert.equal(await desk(), '#ffffff');
  await page.locator('.tabs .tab').last().click();
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.look === 'dark');
  assert.equal(await desk(), '#0b0d14');
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#0b0d14');
  await page.route('**/main.js', (r) => r.abort());
  await page.reload();
  assert.equal(await desk(), '#0b0d14', 'dark before the app itself has loaded');
});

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

test('swipe down goes back through passed cards and changes no rating by itself', async (b) => {
  const { page } = await H.open(b, { seed: feedOnly(4), clock: T0 });
  const first = await topTitle(page);
  await H.swipe(page, 'down', { ms: 0 }); await settle(page);
  assert.equal(await topTitle(page), first, 'nothing above the first card');
  await H.swipe(page, 'up', { ms: 0 }); await settle(page);
  const second = await topTitle(page);
  assert.notEqual(second, first);
  await H.swipe(page, 'down', { ms: 0 }); await settle(page);
  assert.equal(await topTitle(page), first);
  assert.deepEqual(await ratings(page), { fx00: 'skip' });
  assert.match(await page.locator('.rewound').textContent(), /Skipped just now/);
  await H.swipe(page, 'right', { ms: 0 }); await settle(page);
  assert.equal(await topTitle(page), second);
  await H.swipe(page, 'down', { ms: 0 }); await settle(page);
  assert.equal(await topTitle(page), first, 'a rated card can be seen again too');
  await H.swipe(page, 'up', { ms: 0 }); await settle(page);
  assert.equal(await topTitle(page), second, 'forward is back to where you were');
  assert.equal(await page.locator('.rewound').count(), 0);
  assert.deepEqual(await ratings(page), { fx00: 'alpha' }, 'moving on from it keeps the alpha');
  const d = await day(page); assert.deepEqual([d.alpha, d.skipped, d.feedSeen, d.feedWin.n], [1, 0, 1, 1], 'one card, counted once');
});

test('rewind reaches cards passed on another device, further back than this round', async (b) => {
  const cards = H.fixtureCards(5, T0); const seed = { 'state/profile': plain, ...cards };
  const at = { fx00: T0 - 30 * 3600e3, fx01: T0 - 7200e3, fx02: T0 - 60e3 };
  for (const [id, t] of Object.entries(at)) seed['ratings/' + id] = { r: id === 'fx01' ? 'slop' : 'skip', at: t, f: [], title: cards['cards/' + id].title, url: cards['cards/' + id].url, _u: t };
  seed['ratings/gone'] = { r: 'alpha', at: T0 - 3600e3, f: [], title: 'Card no longer kept', url: 'https://example.com/gone', _u: 1 };
  const DK = '2026-03-09'; seed['days/' + DK] = { date: DK, activeMs: 1, alpha: 0, slop: 0, skipped: 1, feedSeen: 1, _u: 1 };
  const { page, errors } = await H.open(b, { seed, clock: T0 });
  const live = await topTitle(page), t = (id) => cards['cards/' + id].title;
  const back = page.locator('.slot.top .act.rewind');
  await back.click(); await settle(page); assert.equal(await topTitle(page), t('fx02'));
  await back.click(); await settle(page); assert.equal(await topTitle(page), t('fx01'));
  assert.equal(await page.locator('.slot.top .act.slop').getAttribute('aria-pressed'), 'true');
  await back.click(); await settle(page); assert.equal(await topTitle(page), t('fx00'));
  assert.ok(await back.isDisabled(), 'that was the oldest');
  await page.locator('.slot.top .act.alpha').click(); await settle(page);
  assert.equal(await topTitle(page), t('fx01'), 'and on, one card at a time');
  const r = await H.state(page, 'ratings/fx00');
  assert.deepEqual([r.r, r.at], ['alpha', at.fx00], 'keeps its place in time');
  assert.equal((await H.state(page, 'days/' + DK)).alpha, 1, 'counted on the day it was passed');
  await page.getByRole('button', { name: 'Undo' }).click(); await page.clock.runFor(100);
  assert.equal((await H.state(page, 'ratings/fx00')).r, 'skip');
  await page.getByRole('button', { name: /Back to where you were/ }).click(); await settle(page);
  assert.equal(await topTitle(page), live);
  await back.click(); await settle(page); await page.getByRole('button', { name: 'All passed' }).click(); await page.clock.runFor(200);
  assert.deepEqual(await page.locator('.passed b').allTextContents(), [t('fx02'), 'Card no longer kept', t('fx01'), t('fx00')]);
  await page.locator('.passed', { hasText: t('fx00') }).click(); await settle(page);
  assert.equal(await topTitle(page), t('fx00'));
  assert.deepEqual(errors, []);
});

test('the last card, skipped by accident, can be reached from the end; so can a skipped exercise', async (b) => {
  const { page } = await H.open(b, { seed: { 'state/profile': { ...plain, french: { on: true } }, ...H.fixtureCards(1, T0) }, clock: T0 });
  const first = await topTitle(page);
  await H.swipe(page, 'up', { ms: 0 }); await settle(page);
  assert.equal(await page.locator('.slot.top .k-french').count(), 1);
  await H.swipe(page, 'up', { ms: 0 }); await settle(page);
  assert.equal(await page.locator('.slot.top .end').count(), 1);
  await page.getByRole('button', { name: 'Last card' }).click(); await settle(page);
  assert.equal(await page.locator('.slot.top .k-french').count(), 1, 'the exercise is taken up again');
  assert.deepEqual(Object.values((await day(page)).drillSlots), [{}]);
  await H.swipe(page, 'down', { ms: 0 }); await settle(page);
  assert.equal(await topTitle(page), first);
});

test('looking at another tab does not lose your place, and a skip is not a day kept', async (b) => {
  const { page } = await H.open(b, { seed: feedOnly(5), clock: T0 });
  await H.swipe(page, 'up', { ms: 0 }); await settle(page);
  assert.equal(await page.evaluate(() => (window.__defenceStore.get('state/progress')?.streak?.n) || 0), 0, 'passing over a card does not start a streak');
  await H.swipe(page, 'right', { ms: 0 }); await settle(page);
  assert.equal(await page.evaluate(() => window.__defenceStore.get('state/progress').streak.n), 1);
  const here = await topTitle(page), segs = () => page.evaluate(() => [...document.querySelectorAll('.seg')].map((e) => e.className).join('|')), before = await segs();
  await page.getByRole('button', { name: 'Train', exact: true }).first().click(); await page.clock.runFor(300);
  await page.getByRole('button', { name: 'Feed' }).first().click(); await page.clock.runFor(300);
  assert.equal(await topTitle(page), here); assert.equal(await segs(), before);
  await H.swipe(page, 'left', { ms: 0 }); await settle(page);
  assert.notEqual(await topTitle(page), here);
});

test('a card caught on its way back carries on from where it is', async (b) => {
  const { page } = await H.open(b, { seed: { ...feedOnly(3), ...H.fixtureCards(3) } });
  const cdp = await page.context().newCDPSession(page);
  const t = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const x = () => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.slot.top')).transform).m41);
  const slow = () => page.evaluate(() => document.querySelector('.slot.top').getAnimations().forEach((a) => { a.pause(); a.currentTime = 60; }));
  await t('touchStart', 150, 300); for (let i = 1; i <= 8; i++) { await t('touchMove', 150 + i * 13, 300); await page.waitForTimeout(12); }
  await page.waitForTimeout(150); await t('touchMove', 254, 300); await t('touchEnd'); await slow();
  assert.deepEqual(await ratings(page), {}, 'held still, then let go: not a flick');
  const held = await x(); assert.ok(held > 40, 'still well out: ' + held);
  await t('touchStart', 200, 300); await t('touchMove', 212, 300); await page.waitForTimeout(30);
  const now = await x(); assert.ok(Math.abs(now - held) < 12, `jumped from ${held} to ${now}`);
  await t('touchEnd');
});

test('a double tap marks alpha once; one tap does nothing', async (b) => {
  const { page } = await H.open(b, { seed: feedOnly(3), clock: T0 });
  const box = await page.locator('.stage').boundingBox();
  const x = box.x + box.width / 2, y = box.y + 120;
  await page.touchscreen.tap(x, y); await settle(page, 900);
  assert.deepEqual(await ratings(page), {});
  await page.touchscreen.tap(x, y); await page.clock.runFor(120); await page.touchscreen.tap(x, y); await settle(page);
  assert.deepEqual(await ratings(page), { fx00: 'alpha' });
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
  assert.match(await end.locator('.next').textContent(), /New cards appear here when there is something worth showing/);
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
  assert.match(await page.locator('.slot.top .drill-head .name').textContent(), /Mental math/);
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
  await page.getByRole('button', { name: 'Feed' }).first().click(); await page.clock.runFor(300);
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

// ---- each drill, played from what is on the screen and marked by hand
const TAG = (r) => (/^[2-6]$/.test(r) ? 1 : /^[789]$/.test(r) ? 0 : -1);
const DRILLS = { ...plain, count: { on: true, unlocked: 5 }, french: { on: true, level: 'A1' }, games: { on: true }, srs: { on: true } };
async function train(b, tile, extra = {}) {
  const o = await H.open(b, { seed: { 'state/profile': DRILLS, ...extra }, clock: T0 });
  await o.page.getByRole('button', { name: 'Train', exact: true }).first().click();
  await o.page.locator('.train-tile, .node-row', { hasText: tile }).first().click();
  await o.page.locator('.session .drill').waitFor();
  return o;
}
const verdict = async (page) => { await page.clock.runFor(60); return /\bok\b/.test(await page.locator('.verdict').getAttribute('class')) ? 'ok' : 'no'; };
const typeNum = async (page, n) => { await page.keyboard.type(String(n)); await page.keyboard.press('Enter'); };

test('running count: the count of the cards dealt is right, one off is wrong', async (b) => {
  for (const off of [0, 1]) {
    const { page, ctx } = await train(b, 'Running count');
    await page.getByRole('button', { name: /Deal/ }).click();
    let sum = 0, last = '';
    for (let t = 0; t < 400 && !(await page.locator('.numpad').count()); t++) {
      const at = await page.locator('.felt .tag').first().textContent().catch(() => last);
      if (at !== last) { last = at; for (const c of await page.locator('.felt .pc').evaluateAll((xs) => xs.map((x) => x.getAttribute('aria-label')))) sum += TAG(c.split(' of ')[0]); }
      await page.clock.runFor(100);
    }
    await typeNum(page, sum + off);
    assert.equal(await verdict(page), off ? 'no' : 'ok', `counted ${sum}, answered ${sum + off}`);
    await ctx.close();
  }
});

test('article sentence: right and wrong answers are marked, with the source to open', async (b) => {
  const { PRESS, SOURCES } = await import('../../app/js/data/press.js');
  for (const [right, level] of [[true, 'A1'], [false, 'B1'], [false, 'B2'], [false, 'B2']]) {
    const { page, ctx, errors } = await train(b, 'From articles', { 'state/profile': { ...DRILLS, french: { on: true, level } } });
    const shown = await page.locator('.board .read').evaluate((el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('|'));
    const flat = (x) => x.replace(/\u2019/g, "'").replace(/\|/g, '');
    const it = PRESS.find((p) => flat(shown) === p.before + p.after);
    assert.ok(it, shown);
    const word = right ? it.gap : it.wrong[0];
    await page.locator('.opt').filter({ hasText: new RegExp('^\\d' + word.replace("'", '.') + '$') }).click();
    assert.equal(await verdict(page), right ? 'ok' : 'no');
    assert.equal(flat(await page.locator('.board .read').textContent()), it.fr);
    assert.equal(await page.locator('.verdict a').getAttribute('href'), SOURCES[it.src].url);
    await page.clock.runFor(5000);
    assert.equal(await page.locator('.verdict a').count(), 1, 'it waits to be read');
    await new Promise((r) => setTimeout(r, 500));
    if (process.env.SHOT) await page.screenshot({ path: `/tmp/w/press-${right}-${it.id}.png` });
    for (const el of ['.verdict a', '.verdict button', '.board .read', '.opt >> nth=0']) {
      const box = await page.locator(el).first().boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height, `${el} is on the screen`);
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('French tiles: another right sentence passes, a wrong word is named', async (b) => {
  const { SENTENCES } = await import('../../app/js/data/french.js');
  const only = (id) => ({ 'state/progress': { seenFr: SENTENCES.filter((x) => x.level === 'A1' && x.id !== id).map((x) => x.id), weakFr: {}, skills: {}, _u: 1 } });
  const flat = (x) => x.replace(/\u2019/g, "'");
  for (const [id, tiles, want, says, not] of [
    ['a1-025', ["j'aime", 'ce', 'restaurant'], 'ok', /Correct\.\+\d+J'aime ce restaurant\.[^]*Or: J'aime bien ce restaurant\./, /is missing/],
    ['a1-025', ["j'aime", 'cette', 'restaurant'], 'no', /Correct answer:J'aime ce restaurant\.[^]*“cette” is the feminine form\. Here it's “ce”\./, /aimer bien|also right/],
    ['a1-025', ['restaurant', "j'aime", 'ce'], 'no', /also right/, /feminine/],
    ['a1-061', ['le', 'magasin', 'fermé', 'à', 'six', 'heures'], 'no', /“ferme”, not “fermé”/, /Right\./],
  ]) {
    const { page, ctx, errors } = await train(b, 'Build', only(id));
    for (const t of tiles) await page.locator('.pad .tile:not(.ghosted)').filter({ hasText: new RegExp('^' + t.replace("'", '.') + '$') }).first().click();
    await page.getByRole('button', { name: /^Check/ }).click();
    assert.equal(await verdict(page), want, tiles.join(' '));
    const text = flat(await page.locator('.verdict').textContent());
    assert.match(text, says); assert.doesNotMatch(text, not);
    await new Promise((r) => setTimeout(r, 450));
    if (process.env.SHOT) await page.screenshot({ path: `/tmp/w/tiles-${want}-${id}.png` });
    const box = await page.locator('.verdict').boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height + 1, 'the verdict is on the screen');
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('deck countdown: the right count passes inside the time and fails over it', async (b) => {
  for (const [perCard, want] of [[400, 'ok'], [1600, 'no']]) {
    const { page, ctx } = await train(b, 'Deck countdown');
    let sum = 0;
    const n = Number((await page.locator('.felt .tag').first().textContent()).split('/')[1]);
    for (let i = 0; i < n; i++) {
      await page.keyboard.press(' '); await page.clock.runFor(perCard);
      sum += TAG((await page.locator('.felt .pc').getAttribute('aria-label')).split(' of ')[0]);
    }
    await page.keyboard.press(' ');
    await page.locator('.numpad').waitFor();
    await typeNum(page, sum);
    assert.equal(await verdict(page), want, `${n} cards at ${perCard} ms`);
    if (want === 'no') assert.match(await page.locator('.verdict').textContent(), /Right count, but/);
    await ctx.close();
  }
});

test('mental math: running out of time counts as a miss', async (b) => {
  const { page } = await train(b, 'Mental math');
  await page.locator('.numpad').waitFor();
  await page.clock.runFor(60000);
  assert.equal(await verdict(page), 'no');
  assert.equal((await day(page)).gamesRight, 0);
});

test('reflexes: the time shown is the time taken', async (b) => {
  const { page } = await train(b, 'Reflex', { 'state/progress': { xp: 0, skills: {}, _u: 1 } });
  const pad = page.locator('.reflex');
  if (!/green/.test(await pad.textContent())) return;            // the other kind of round
  await pad.click();
  let taps = 0;
  for (let i = 0; i < 600 && !/median|Target/.test(await page.locator('.session').textContent()); i++) {
    if (await page.locator('.reflex.go').count()) { await page.clock.runFor(300); await pad.dispatchEvent('pointerdown'); taps++; }
    await page.clock.runFor(50);
  }
  assert.ok(taps > 0);
  const ms = Number((await page.locator('.session .big').textContent()).match(/(\d+) ms/)?.[1]);
  assert.ok(ms >= 290 && ms <= 420, `tapped after about 300 ms, shown ${ms}`);
});

test('Nim: the piles as labelled on screen are the piles the answer is about', async (b) => {
  let played = 0;
  for (let go = 0; go < 6 && !played; go++) {
    const { page, ctx } = await train(b, 'Best move');
    if (await page.locator('.pile').count()) {
      const piles = Object.fromEntries(await page.locator('.pile').evaluateAll((xs) => xs.map((x) => [x.querySelector('small').textContent, x.querySelectorAll('i').length])));
      const opts = await page.locator('.opts .opt').evaluateAll((xs) => xs.map((x) => x.lastChild.textContent));
      const wins = opts.map((o) => { const [, take, from] = o.match(/(\d+) from (\w)/); const left = { ...piles, [from]: piles[from] - take }; return Object.values(left).reduce((a, n) => a ^ n, 0) === 0; });
      assert.equal(wins.filter(Boolean).length, 1, JSON.stringify({ piles, opts }));
      await page.keyboard.press(String(wins.indexOf(true) + 1));
      assert.equal(await verdict(page), 'ok'); played++;
    }
    await ctx.close();
  }
  assert.ok(played, 'a Nim round came up');
});

test('a strategy miss is remembered, and the question stays on screen beside the answer', async (b) => {
  const { page } = await train(b, 'Basic strategy');
  const n = await page.locator('.moves .opt').count();
  let missed = false;
  for (let i = 0; i < 8 && !missed; i++) {
    await page.keyboard.press(String((i % n) + 1));
    missed = (await verdict(page)) === 'no';
    if (!missed) { await page.clock.runFor(8000); if (!(await page.locator('.moves').count())) break; }
  }
  if (!missed) return;
  assert.equal(Object.keys((await H.state(page, 'state/progress')).weakBj).length, 1);
  await page.clock.runFor(400);
  const hand = await page.locator('.felt .hand').last().boundingBox(), body = await page.locator('.drill-body').boundingBox();
  assert.ok(hand.y >= body.y - 1, 'the hand has not scrolled away');
});

test('after a miss on the number pad the question is still in view', async (b) => {
  const { page } = await train(b, 'Mental math');
  await typeNum(page, 9999); assert.equal(await verdict(page), 'no');
  await page.clock.runFor(500);
  const q = await page.locator('.drill-body .big').first().boundingBox(), body = await page.locator('.drill-body').boundingBox();
  assert.ok(q.y >= body.y - 1);
  assert.equal(await page.locator('.pad.spent').evaluate((e) => e.inert), true, 'the pad is spent, not still taking digits');
});

test('facts: Again repeats the fact in this set and schedules it for tomorrow, and only the first answer is graded', async (b) => {
  const { page } = await H.open(b, { device: H.DESKTOP, seed: { 'state/profile': { ...plain, srs: { on: true } }, 'srsFacts/c000': { facts: { a: { f: 'Q', b: 'A', k: 'basic', c: '' } }, _u: 1 }, 'srsState/c000': { st: {}, _u: 1 } }, clock: T0 });
  await page.locator('.slot.top .drill').waitFor();
  await page.keyboard.press(' '); await page.clock.runFor(200); await page.keyboard.press('1'); await page.clock.runFor(300);
  assert.match(await page.locator('.slot.top .drill-head .sub').textContent(), /Once more/);
  const s1 = (await H.state(page, 'srsState/c000')).st.a;
  assert.ok(s1.due - T0 < 25 * 3600e3, 'due tomorrow, where Good would give three days');
  await page.keyboard.press(' '); await page.clock.runFor(200); await page.keyboard.press('3'); await page.clock.runFor(300);
  assert.deepEqual((await H.state(page, 'srsState/c000')).st.a, s1);
});

test('the end card: new cards get a full-size button however long the list of kept ones', async (b) => {
  const seed = feedOnly(6);
  seed['cards/later'] = { ...seed['cards/fx00'], title: 'Arrives later', url: 'https://example.org/later', addedAt: T0 + 10 * MIN };
  const { page } = await H.open(b, { seed, clock: T0 });
  for (let i = 0; i < 6; i++) { await H.swipe(page, 'right', { ms: 0 }); await settle(page); }
  await page.locator('.slot.top .end').waitFor();
  assert.match(await page.locator('.end').textContent(), /until 1 more card/);
  await page.clock.fastForward(11 * MIN); await page.clock.runFor(1500);
  const btn = page.getByRole('button', { name: 'Show 1' });
  assert.ok((await btn.boundingBox()).height >= 48);
  assert.equal(await page.locator('.end h2').textContent(), 'New cards.');
});

test('a drill skipped by a swipe can be brought back', async (b) => {
  const { page } = await H.open(b, { seed: { 'state/profile': { ...plain, french: { on: true } }, ...H.fixtureCards(1, T0) }, clock: T0 });
  await H.swipe(page, 'right', { ms: 0 }); await settle(page);
  await page.locator('.slot.top .drill').waitFor();
  await H.swipe(page, 'up', { ms: 0 }); await settle(page);
  await page.getByRole('button', { name: 'Undo' }).click(); await settle(page);
  assert.equal(await page.locator('.slot.top .drill').count(), 1);
  assert.equal((await day(page)).drillsDone || 0, 0, 'a skipped round is not a finished one');
});

test('a skipped exercise comes back once at the end, and a second skip ends the round', async (b) => {
  const { page, errors } = await H.open(b, { seed: { 'state/profile': { ...plain, french: { on: true } }, ...H.fixtureCards(4, T0) }, clock: T0 });
  const segs = () => page.locator('.segments .seg').count();
  await H.swipe(page, 'right', { ms: 0 }); await settle(page); await H.swipe(page, 'right', { ms: 0 }); await settle(page);
  const n = await segs();
  await page.locator('.slot.top .skip-btn').click(); await settle(page);
  assert.equal(await segs(), n + 1);
  assert.equal(await page.locator('.slot.top .drill').count(), 0, 'on to the next card');
  await page.getByRole('button', { name: 'Undo' }).click(); await settle(page);
  assert.equal(await segs(), n, 'undo takes the copy away'); assert.equal(await page.locator('.slot.top .drill').count(), 1);
  await page.locator('.slot.top .skip-btn').click(); await settle(page);
  await H.swipe(page, 'right', { ms: 0 }); await settle(page); await H.swipe(page, 'right', { ms: 0 }); await settle(page);
  assert.equal(await page.locator('.slot.top .k-french').count(), 1, 'French is back');
  await page.locator('.slot.top .skip-btn').click(); await settle(page);
  assert.equal(await page.locator('.slot.top .end').count(), 1, 'and the round still ends');
  const d = await day(page);
  assert.equal(d.french || 0, 0); assert.equal(d.drillsDone || 0, 0);
  assert.deepEqual(Object.values(d.drillSlots), [{ french: 1 }], 'counted once for this window');
  assert.deepEqual(errors, []);
});

const twoFacts = { 'srsFacts/c000': { facts: { a: { f: 'Alpha question', b: 'First answer', k: 'basic', c: 'Deck one' }, z: { f: 'Zeta question', b: 'Café answer', k: 'basic', c: 'Deck two' } }, _u: 1 }, 'srsState/c000': { st: {}, _u: 1 } };

test('a skipped fact is not scored, stays due, and returns after a rest', async (b) => {
  const { page } = await H.open(b, { seed: { 'state/profile': { ...plain, srs: { on: true } }, ...twoFacts }, clock: T0 });
  await page.locator('.tab:visible', { hasText: 'Train' }).click(); await page.locator('.train-tile.wide').click();
  await page.locator('.skip-btn').click();
  await page.getByRole('button', { name: /Show answer/ }).click(); await page.locator('.grade.g3').click();
  assert.match(await page.locator('.sum').textContent(), /1 of 1/, 'the skipped one is not in the score');
  const st = await page.evaluate(() => window.__defenceStore.get('srsState/c000').st);
  assert.equal(Object.keys(st).length, 1);
  await page.getByRole('button', { name: /Finish/ }).click();
  assert.match(await page.locator('.train-tile.wide').textContent(), /up to date/);
  await page.clock.fastForward(31 * MIN); await page.clock.runFor(1500);
  assert.match(await page.locator('.train-tile.wide').textContent(), /1 fact due/);
});

test('in Train, Skip passes over one question and an all-skipped round says so', async (b) => {
  const { page } = await H.open(b, { seed: feedOnly(1), clock: T0 });
  await page.locator('.tab:visible', { hasText: 'Train' }).click(); await page.locator('.train-tile', { hasText: 'Mental math' }).click();
  for (let i = 0; i < 4; i++) { await page.locator('.skip-btn').click(); await page.clock.runFor(100); }
  assert.match(await page.locator('.sum').textContent(), /Skipped for now/);
  assert.equal((await day(page)).games || 0, 0);
});

test('every stored fact can be browsed by deck and searched', async (b) => {
  const { page, errors } = await H.open(b, { seed: { 'state/profile': plain, ...twoFacts }, clock: T0 });
  await page.locator('.tab:visible', { hasText: 'Train' }).click(); await page.getByRole('button', { name: 'See all 2 facts' }).click();
  assert.deepEqual(await page.locator('.deck-head b').allTextContents(), ['Deck one', 'Deck two']);
  await page.locator('.deck-head').first().click(); await page.locator('.fact-row button').click();
  assert.match(await page.locator('.fact-row .ans').textContent(), /First answer/);
  await page.locator('.facts-find').fill('cafe zeta');
  assert.deepEqual(await page.locator('.fact-row b').allTextContents(), ['Zeta question']);
  await page.locator('.facts-find').fill('nothing here');
  assert.equal(await page.locator('.fact-row').count(), 0);
  assert.deepEqual(errors, []);
});

test('pausing a subject takes its facts out of the rounds, survives the deck switch and a reload, and can be undone', async (b) => {
  const { page, errors } = await H.open(b, { seed: { 'state/profile': { ...plain, srs: { on: true } }, ...twoFacts }, clock: T0 });
  const list = async () => { await page.locator('.tab:visible', { hasText: 'Train' }).click(); await page.getByRole('button', { name: 'See all 2 facts' }).click(); };
  await list(); await page.getByRole('button', { name: 'Pause Deck one' }).click();
  assert.match(await page.locator('.view .sub').textContent(), /1 not seen yet, 0 scheduled, 1 paused/);
  await page.locator('.tab:visible', { hasText: 'Settings' }).click();
  const sw = page.getByRole('switch', { name: 'Facts in the deck' }); await sw.click(); await sw.click();
  await page.waitForTimeout(100); await page.reload();
  await page.locator('.tab:visible', { hasText: 'Train' }).click();
  assert.match(await page.locator('.train-tile.wide').textContent(), /1 fact due/);
  await page.getByRole('button', { name: 'See all 2 facts' }).click(); await page.getByRole('button', { name: 'Resume Deck one' }).click();
  assert.match(await page.locator('.view .sub').textContent(), /2 not seen yet, 0 scheduled\./);
  assert.deepEqual(errors, []);
});

test('a fact deleted in a round makes way for the next, undo puts it back, and it stays gone after a reload', async (b) => {
  const { page, errors } = await H.open(b, { seed: { 'state/profile': { ...plain, srs: { on: true } }, ...twoFacts }, clock: T0 });
  const q = () => page.locator('.fact .q').textContent();
  await page.locator('.tab:visible', { hasText: 'Train' }).click(); await page.locator('.train-tile.wide').click();
  assert.match(await q(), /Alpha/);
  await page.getByRole('button', { name: /Show answer/ }).click();
  await page.getByRole('button', { name: 'Delete this fact' }).click();
  assert.match(await q(), /Zeta/); assert.equal(await page.locator('.grades').count(), 0, 'the next answer is not given away');
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.match(await q(), /Alpha/); assert.equal(await page.locator('.steps i').count(), 2);
  await page.getByRole('button', { name: 'Delete this fact' }).click(); await page.getByRole('button', { name: 'Delete this fact' }).click();
  assert.match(await page.locator('.sum').textContent(), /Nothing left here/);
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.match(await q(), /Zeta/, 'even the last one comes back');
  await page.waitForTimeout(700); await page.reload();
  await page.locator('.tab:visible', { hasText: 'Train' }).click();
  assert.match(await page.locator('.train-tile.wide').textContent(), /1 fact due.*1 stored/);
  assert.deepEqual(errors, []);
});

test('a fact can be deleted from the list, with undo, and restored later', async (b) => {
  const { page, errors } = await H.open(b, { seed: { 'state/profile': { ...plain, srs: { on: true } }, ...twoFacts }, clock: T0 });
  await page.locator('.tab:visible', { hasText: 'Train' }).click(); await page.getByRole('button', { name: 'See all 2 facts' }).click();
  await page.locator('.facts-find').fill('alpha'); await page.locator('.fact-row button').first().click();
  const del = page.getByRole('button', { name: 'Delete: Alpha question' });
  await del.click(); assert.equal(await page.locator('.fact-row').count(), 0);
  await page.getByRole('button', { name: 'Undo' }).click(); assert.equal(await page.locator('.fact-row').count(), 1);
  if (!(await del.count())) await page.locator('.fact-row button').first().click();
  await del.click(); await page.locator('.facts-find').fill('');
  assert.match(await page.locator('.view .sub').textContent(), /^1 stored/);
  await page.locator('.deck-head', { hasText: 'Deleted' }).click();
  await page.getByRole('button', { name: 'Restore: Alpha question' }).click();
  assert.match(await page.locator('.view .sub').textContent(), /^2 stored/);
  assert.equal(await page.locator('.deck-head', { hasText: 'Deleted' }).count(), 0);
  assert.deepEqual(errors, []);
});

const mathFact = { 'srsFacts/c000': { facts: { a: { f: 'State the area rule: A = πr²', b: 'A = πr², if r > 0.\n\nCosts $5, not $10.', fx: 'State the area rule: \\(A=\\pi r^2\\)', bx: '\\[A=\\pi r^2,\\]if \\(r>0\\).\n\nCosts $5, not $10.', k: 'basic', c: 'Shapes' } }, _u: 1 }, 'srsState/c000': { st: {}, _u: 1 } };

test('equations are typeset in the round and in the list, found by their plain text, and copied as LaTeX', async (b) => {
  const { page, errors } = await H.open(b, { device: H.DESKTOP, seed: { 'state/profile': { ...plain, srs: { on: true } }, ...mathFact }, clock: T0 });
  await page.locator('.tab:visible', { hasText: 'Train' }).click(); await page.locator('.train-tile.wide').first().click();
  await page.locator('.fact .q .katex').waitFor(); await page.locator('button.btn', { hasText: 'Show answer' }).click();
  await page.locator('.fact .a .katex-display').waitFor();
  assert.equal(await page.locator('.fact .a .katex').count(), 2);
  assert.ok(await page.evaluate(() => document.fonts.check('italic bold 1em KaTeX_Math')), 'its own font is there');
  const copied = await page.evaluate(() => {
    const r = document.createRange(); r.selectNodeContents(document.querySelector('.fact .a')); getSelection().removeAllRanges(); getSelection().addRange(r);
    const e = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }); document.querySelector('.fact .a').dispatchEvent(e); return e.clipboardData.getData('text/plain');
  });
  assert.equal(copied, '\n$$A=\\pi r^2,$$\nif $r>0$.\n\nCosts $5, not $10.');
  await page.locator('.icon-btn:visible, .x-btn:visible').first().click();
  await page.getByRole('button', { name: /See all 1 fact|See all/ }).click();
  await page.locator('.facts-find').fill('πr²');
  assert.equal(await page.locator('.fact-row b .katex').count(), 1);
  await page.locator('.fact-row button').click(); assert.equal(await page.locator('.fact-row .ans .katex').count(), 2);
  assert.deepEqual(errors, []);
});

test('if the maths renderer cannot load, the plain text stands and no LaTeX shows', async (b) => {
  const { page } = await H.open(b, { seed: { 'state/profile': { ...plain, srs: { on: true } }, ...mathFact }, clock: T0 });
  await page.route('**/vendor/katex/**', (r) => r.abort()); await page.reload();
  await page.locator('.tab:visible', { hasText: 'Train' }).click(); await page.locator('.train-tile.wide').first().click();
  await page.locator('button.btn', { hasText: 'Show answer' }).click(); await page.waitForTimeout(300);
  assert.equal(await page.locator('.fact .q').textContent(), 'State the area rule: A = πr²');
  assert.doesNotMatch(await page.locator('.fact').textContent(), /\\/);
});

test('card text can be selected with a mouse without moving the card, and the rest still drags', async (b) => {
  const { page } = await H.open(b, { device: H.DESKTOP, seed: feedOnly(3), clock: T0 });
  const r = await page.locator('.slot.top .point').evaluate((el) => { const x = document.createRange(); x.selectNodeContents(el); const c = x.getClientRects()[0]; return { x: c.left, y: c.top + c.height / 2, w: c.width }; });
  await page.mouse.move(r.x + 4, r.y); await page.mouse.down(); await page.mouse.move(r.x + r.w - 6, r.y, { steps: 8 }); await page.mouse.up(); await settle(page);
  assert.ok((await page.evaluate(() => String(getSelection()))).length > 15);
  assert.deepEqual(await ratings(page), {});
  const p = await page.locator('.slot.top .pic').boundingBox();
  await page.mouse.move(p.x + p.width / 2, p.y + 70); await page.mouse.down(); await page.mouse.move(p.x + p.width / 2 + 300, p.y + 70, { steps: 8 }); await page.mouse.up(); await settle(page);
  assert.deepEqual(await ratings(page), { fx00: 'alpha' });
  assert.equal(await page.evaluate(() => String(getSelection())), '', 'dragging selects nothing');
});

test('on a phone, a selection holds the card still, and the copy button copies it', async (b) => {
  const { page } = await H.open(b, { seed: feedOnly(3), clock: T0 });
  await page.locator('.slot.top .point').evaluate((el) => getSelection().selectAllChildren(el));
  await H.swipe(page, 'right', { ms: 0 }); await settle(page);
  const after = await ratings(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('.slot.top .point').evaluate((el) => getSelection().selectAllChildren(el));
  const c = await page.locator('.slot.top .point').boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const t = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: c.y + 12 }] });
  await t('touchStart', c.x + 20); for (let i = 1; i < 10; i++) await t('touchMove', c.x + 20 + i * 25); await t('touchEnd'); await settle(page);
  assert.deepEqual(await ratings(page), after, 'moving the ends of a selection is not a swipe');
  await page.evaluate(() => getSelection().removeAllRanges());
  await page.locator('.slot.top .copy').click(); await page.clock.runFor(50);
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /https:\/\//);
});

const DAY = '2026-03-10';
const digestDoc = (o = {}) => ({ date: DAY, generatedAt: T0 - 3600e3, status: 'ok', whatsNew: 'Bob followed up on yesterday with numbers.', clusters: [{ topic: 'Both on the same benchmark result', accounts: ['alice', 'bob'] }],
  accounts: [{ handle: 'alice', read: 9, lines: [{ text: 'Posted a worked example of the method.', url: 'https://x.com/alice/status/123', isNew: true }, { text: 'Bad link line.', url: 'javascript:alert(1)' }] }, { handle: 'bob', read: 4, lines: [] }], ...o });
const xpost = (id, who, text, o = {}) => ({ kind: 'post', author: who, authorName: who.toUpperCase(), account: who, text, url: `https://x.com/${who}/status/${id}`, at: T0 - 3600e3, capturedAt: T0 - 600e3, ...o });

test('the digest is the first card, links to posts, and is shown once', async (b) => {
  const seed = { 'state/profile': { ...plain, accounts: [{ handle: 'alice' }, { handle: 'bob' }] }, ['digests/' + DAY]: digestDoc(), ...H.fixtureCards(1, T0) };
  const { page, errors } = await H.open(b, { seed, clock: T0 });
  const v = page.locator('.slot.top .digest');
  assert.match(await v.textContent(), /2 of them on the same thing/);
  assert.match(await v.textContent(), /Nothing today from @bob/);
  assert.match(await v.textContent(), /New since yesterdayBob followed up on yesterday with numbers/);
  assert.equal(await v.locator('a[href="https://x.com/alice/status/123"]').count(), 1);
  assert.equal(await v.locator('a[href^="javascript"]').count(), 0, 'unsafe links are never rendered');
  await v.getByRole('button', { name: 'On to the feed' }).click(); await settle(page);
  assert.equal(await page.locator('.slot.top .feed h2').count(), 1);
  await page.reload(); await page.locator('.slot.top .feed').waitFor();
  assert.equal(await page.locator('.digest').count(), 0, 'not shown again');
  await H.swipe(page, 'up', { ms: 0 }); await settle(page);
  await page.locator('.saw summary').click();
  assert.match(await page.locator('.saw').textContent(), /worked example of the method/);
  assert.equal((await day(page)).drillsDone || 0, 0, 'reading the digest is not a drill');
  assert.deepEqual(errors, []);
});

test('every post by a chosen account is in the feed, word for word, whatever the ratings say', async (b) => {
  const seed = { 'state/profile': { ...plain, topics: ['ai'], accounts: [{ handle: 'alice' }, { handle: 'bob' }, { handle: 'mute_me', muted: true }] },
    'posts/x1': xpost(1, 'alice', 'First line.\n\nSecond line <b>not bold</b>', { at: T0 - 1000, link: { url: 'https://example.org/a', domain: 'example.org', title: 'A page' } }),
    'posts/x2': xpost(2, 'alice', 'Older one', { at: T0 - 9000 }), 'posts/x3': xpost(3, 'bob', 'Bob speaks', { at: T0 - 8000, quoted: { author: 'carol', text: 'Quoted words' } }),
    'posts/x4': xpost(4, 'mute_me', 'Muted'), 'posts/x5': xpost(5, 'gone', 'No longer on the list'), 'home/x6': { ...xpost(6, 'dave', 'From the home page'), account: undefined, score: 0.8 } };
  for (let i = 0; i < 6; i++) seed['ratings/old' + i] = { r: 'slop', at: T0 - 5 * 864e5, f: ['acct:alice', 'src:elsewhere.example'], title: 'x', url: 'https://elsewhere.example/' + i };
  const { page, errors } = await H.open(b, { seed, clock: T0 });
  const words = page.locator('.slot.top .post .words');
  const seen = [];
  for (let i = 0; i < 4; i++) { seen.push(await words.textContent()); if (i < 3) { await H.swipe(page, i === 0 ? 'right' : 'up', { ms: 0 }); await settle(page); } }
  assert.deepEqual(seen, ['First line.\n\nSecond line <b>not bold</b>', 'From the home page', 'Bob speaks', 'Older one'], 'one author does not follow itself while another waits');
  const r = await H.state(page, 'ratings/x1');
  assert.deepEqual([r.r, r.f.includes('acct:alice'), r.url], ['alpha', true, 'https://x.com/alice/status/1']);
  await H.swipe(page, 'up', { ms: 0 }); await settle(page);
  assert.equal(await page.locator('.slot.top .end').count(), 1, 'and it still ends');
  assert.deepEqual(errors, []);
});

test('a reply carries the post it answers, and X home posts wait their turn behind the agent and the accounts', async (b) => {
  const seed = { 'state/profile': { ...plain, topics: ['ai'], accounts: [{ handle: 'alice' }] }, ...H.fixtureCards(1, T0),
    'posts/x1': xpost(1, 'alice', 'No, the sample is too small.', { kind: 'reply', replyTo: 'zed', context: [{ author: 'yan', text: 'Is this real?' }, { author: 'zed', text: 'Clearly it works <i>now</i>.' }] }),
    'posts/x2': xpost(2, 'alice', 'Answering a post nobody could see.', { kind: 'reply', replyTo: 'gone', at: T0 - 3700e3 }),
    ...Object.fromEntries([1, 2, 3].map((i) => ['home/x9' + i, { ...xpost('9' + i, 'h' + i, 'Home post ' + i), account: undefined, score: 0.9, about: 'life', tone: 'joke' }])) };
  const { page, errors } = await H.open(b, { seed, clock: T0 });
  const top = page.locator('.slot.top .feed'); const kinds = [];
  for (let i = 0; i < 4; i++) {
    const t = await top.textContent(); kinds.push(/From your X home/.test(t) ? 'home' : /Replying to/.test(t) ? 'reply' : 'agent');
    if (/@zed/.test(t)) { assert.match(t, /Replying to @zed[\s\S]*Is this real\?[\s\S]*Clearly it works <i>now<\/i>[\s\S]*No, the sample is too small/); if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT }); }
    if (/@gone/.test(t)) assert.match(t, /whose post X didn’t show/);
    await H.swipe(page, i === 2 ? 'left' : 'up', { ms: 0 }); await settle(page);
  }
  assert.deepEqual(kinds, ['agent', 'reply', 'home', 'reply']);
  const f = Object.values(await page.evaluate(() => Object.fromEntries(window.__defenceStore.list('ratings')))).find((r) => /Home post/.test(r.title)).f;
  assert.deepEqual(f.slice(0, 2), ['about:life', 'tone:joke'], 'a rating teaches the subject and the tone');
  assert.deepEqual(errors, []);
});

test('accounts: add, mute and remove in settings', async (b) => {
  const { page } = await H.open(b, { seed: { 'state/profile': { ...plain, accounts: [{ handle: 'alice' }, { handle: 'bob' }] } }, clock: T0 });
  await page.getByRole('button', { name: 'Settings' }).first().click();
  const v = page.locator('.view');
  await v.locator('#add-account').fill('carol'); await page.keyboard.press('Enter');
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
  assert.match(tiles[1], /^5\s*Cards marked alpha/);
  assert.match(tiles[2], /^10\s*Facts reviewed/);
  await v.getByRole('button', { name: 'Previous week' }).click();
  assert.equal((await v.locator('.hero-num .v').first().textContent()).trim(), '30');
});

test('layout: nothing overflows sideways at 320, 390 and 1280 wide, in any tab', async (b) => {
  for (const [w, h] of [[320, 568], [390, 844], [1280, 800]]) {
    const { page, ctx } = await H.open(b, { device: { viewport: { width: w, height: h }, hasTouch: w < 900, isMobile: w < 900 }, seed: { ...feedOnly(3), 'state/profile': { ...plain, french: { on: true }, count: { on: true, unlocked: 5 }, games: { on: true } } }, clock: T0 });
    for (const tab of ['Feed', 'Train', 'Cricket', 'Score', 'Settings']) {
      await page.getByRole('button', { name: tab }).first().click(); await page.clock.runFor(200);
      const over = await page.evaluate(() => { const out = []; const W = document.documentElement.clientWidth; for (const el of document.querySelectorAll('.frame *')) { if (el.closest('.ghosts, .fx, .art')) continue; /* a picture is cropped by its card */ const r = el.getBoundingClientRect(); if (r.width && (r.right > W + 1 || r.left < -1)) out.push(el.className || el.tagName); } return [document.documentElement.scrollWidth - W, out.slice(0, 4)]; });
      assert.ok(over[0] <= 0 && over[1].length === 0, `${w}px ${tab}: overflow ${JSON.stringify(over)}`);
    }
    // The card's action buttons must be on screen and tappable.
    await page.getByRole('button', { name: 'Feed' }).first().click();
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
    await page.getByRole('button', { name: 'Train', exact: true }).first().click();
    await page.locator('.train-tile, .node-row', { hasText: 'Basic strategy' }).click(); await page.clock.runFor(400);
    let wrong = false;
    for (let k = 0; k < 12 && !wrong; k++) {
      const opts = page.locator('.opt:not([disabled])');
      await opts.nth(k % (await opts.count())).click(); await page.clock.runFor(700);
      wrong = (await page.locator('.verdict.no').count()) > 0;
      if (!wrong) await page.clock.runFor(7000);     // time to read the reason, then the next hand
    }
    assert.ok(wrong, 'could not produce a wrong answer');
    await page.clock.runFor(800);
    const r = await page.evaluate(() => {
      for (const a of document.getAnimations()) { try { a.finish(); } catch { /* loops */ } }   // the sheet is still sliding in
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

// ------------------------------------------------------------------ Rikken
// A hand well under way, played by the rules with the first legal card each time.
function rikkenAt(tricks, seed = 3) {
  const rng = mulberry32(seed); let g = R.newHand({ rng, dealer: 3 });
  g = R.bid(g, R.BID.rik); g = R.bid(R.bid(R.bid(g, 0), 0), 0); g = R.declare(g, { trump: 0, called: R.callable(g.dealt[0], 0)[0] });
  while (g.won.length < tricks || g.turn !== 0) g = g.phase === 'trick' ? R.sweep(g) : R.play(g, R.legalCards(g)[0]);
  return g;
}
const rikken = async (b, g, extra = {}) => {
  const o = await H.open(b, { seed: { 'state/profile': plain, ...(g ? { 'state/rikken': { g, totals: [0, 0, 0, 0], notes: [], _u: 1 } } : {}), ...extra }, clock: T0 });
  await o.page.locator('.tab:visible', { hasText: 'Train' }).click(); await o.page.locator('.rk-door').click(); await o.page.clock.runFor(300);
  return o;
};
const saved = (page) => H.state(page, 'state/rikken');
// Lets the computer players have their turns; they think in real time, on their own thread.
async function until(page, sel, ms = 20000) {
  for (const t = Date.now(); Date.now() - t < ms;) { if (await page.locator(sel).count()) return; await page.clock.runFor(400); await page.waitForTimeout(60); }
  throw new Error('never saw ' + sel);
}

test('Rikken: the end of a hand is played out, scored, reviewed and counted once', async (b) => {
  const { page, ctx, errors } = await rikken(b, rikkenAt(10));
  for (let i = 0; i < 12 && !(await page.locator('.rk-out').count()); i++) {
    await until(page, '.rk-seat.self.turn, .rk-out'); if (await page.locator('.rk-out').count()) break;
    const before = (await saved(page)).g.hands[0].length;
    await page.locator('.rkc.mine:not(.off)').last().tap(); await page.clock.runFor(50);
    assert.equal((await saved(page)).g.hands[0].length, before - 1, 'one tap, one card');
  }
  await until(page, '.rk-out'); await page.clock.runFor(1500); await page.waitForTimeout(900); await page.clock.runFor(100);
  const s = await saved(page), d = await day(page);
  assert.equal(s.g.phase, 'done'); assert.deepEqual(s.totals, s.g.result.points);
  assert.equal(d.rikken, 1); assert.equal(d.rikkenUp - d.rikkenDown, s.g.result.points[0]);
  assert.equal(d.rikkenChoices, s.notes.length); assert.equal(d.rikkenGood, s.notes.filter((n) => !n.cost).length);
  assert.match(await page.locator('.rk-out .how').textContent(), /You and \w+ (made|missed) Rik/);
  // Leaving and coming back must not count it again.
  await page.getByRole('button', { name: 'Finish' }).click(); await page.locator('.rk-door').click(); await page.clock.runFor(1500);
  assert.equal((await day(page)).rikken, 1);
  await page.getByRole('button', { name: 'Next hand' }).click(); await page.clock.runFor(1200);
  assert.equal((await saved(page)).g.no, s.g.no + 1); assert.deepEqual(errors, []);
  await ctx.close();
});

test('Rikken: a card that may not be played stays put and says why; half a hand is still there after a reload', async (b) => {
  let g; for (let k = 1; ; k++) { g = rikkenAt(1, k); if (g.leader !== 0 && R.legalCards(g).length > 1 && R.legalCards(g).length < g.hands[0].length) break; }
  const { page, ctx } = await rikken(b, g);
  await page.locator('.rkc.mine.off').first().tap({ position: { x: 12, y: 12 } }); await page.clock.runFor(100);
  assert.match(await page.locator('.rk-line').textContent(), /Follow (spades|hearts|clubs|diamonds)/);
  assert.equal((await saved(page)).g.hands[0].length, 12);
  await page.locator('.rkc.mine:not(.off)').first().tap({ position: { x: 12, y: 12 } }); await page.clock.runFor(50);
  const left = (await saved(page)).g.hands[0];
  await page.reload(); await page.waitForSelector('.frame');
  await page.locator('.tab:visible', { hasText: 'Train' }).click(); await page.locator('.rk-door').click(); await page.clock.runFor(200);
  assert.deepEqual((await saved(page)).g.hands[0], left);
  await ctx.close();
});

test('Rikken: the bulb shows a card, and a choice made with its help is not counted as yours', async (b) => {
  let g; for (let k = 1; ; k++) { g = rikkenAt(8, k); if (R.legalCards(g).length > 1) break; }
  const { page, ctx } = await rikken(b, g);
  await page.locator('.rk-hint').click(); await until(page, '.rkc.best');
  assert.match(await page.locator('.rk-line').textContent(), /^Play/);
  await page.locator('.rkc.best').tap({ position: { x: 12, y: 12 } }); await page.waitForTimeout(100); await page.clock.runFor(50);
  assert.equal((await saved(page)).notes.at(-1).hinted, true);
  await ctx.close();
});

test('Rikken: bidding, naming trump and calling a card; play time counts, and a lock stops the table', async (b) => {
  let g; for (let k = 1; ; k++) { g = R.newHand({ rng: mulberry32(k), dealer: 3 }); if (R.callable(g.dealt[0], 0).length > 1) break; }
  const { page, ctx } = await rikken(b, g, { 'state/profile': { ...plain, limits: { visitMin: 5, dayMin: 40, harshness: 'firm' } } });
  await page.locator('.rk-bids .opt', { hasText: 'Solo slim' }).click(); assert.match(await page.locator('.rk-says').textContent(), /every trick.*\+45/);
  await page.getByRole('button', { name: 'Bid Solo slim' }).click();
  await until(page, '.rk-suits');
  await page.locator('.rk-suits .opt').first().click(); await page.locator('.rk-go .btn').click(); await page.clock.runFor(100);
  assert.equal((await saved(page)).g.contract.trump, 0);
  await use(page, 6);
  assert.ok(await page.locator('.lock').count(), 'time at the table is time spent');
  const n = (await saved(page)).g.plays.length; await page.clock.runFor(8000); await page.waitForTimeout(1200); await page.clock.runFor(8000);
  assert.equal((await saved(page)).g.plays.length, n);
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
  await page.locator('.seg-ctl[aria-label="Batting first"] button').nth(first).click();
  await page.locator('.ck-startbar .btn').click();
  await page.waitForSelector('.ckm');
};
const ckSkip = async (page, label) => {
  await page.locator('.ck-go .btn', { hasText: 'Skip' }).click();
  // the menu opens from its own row: just above it, over the button that opened it, and whole on the screen
  const at = await page.evaluate(async () => {
    await Promise.all(document.querySelector('.ck-go .ck-menu').getAnimations().map((a) => a.finished));   // it rises into place
    const r = (q) => { const b = document.querySelector(q).getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
    const skip = [...document.querySelectorAll('.ck-go .btn')].find((el) => el.textContent.trim().startsWith('Skip')).getBoundingClientRect();
    return { menu: r('.ck-go .ck-menu'), row: r('.ck-go'), skip: { l: skip.left, r: skip.right }, w: document.documentElement.clientWidth };
  });
  assert.ok(at.row.t - at.menu.b >= 0 && at.row.t - at.menu.b <= 14 && at.menu.l <= at.skip.l + 1 && at.menu.r >= at.skip.r - 1 && at.menu.l >= 0 && at.menu.r <= at.w && at.menu.t >= 0, `the Skip menu: ${JSON.stringify(at)}`);
  await page.locator('.ck-menu [role="menuitem"]', { hasText: label }).click();
  await page.waitForFunction(() => !document.querySelector('.ck-go .btn.stop'), null, { timeout: 120000 });
};
const sideways = (page) => page.evaluate(() => { const out = []; const W = document.documentElement.clientWidth; for (const el of document.querySelectorAll('.frame *')) { if (el.closest('.ck-pills, .ck-cmp-wrap, .ck-nums-scroll, .ck-lane, svg')) continue; const r = el.getBoundingClientRect(); if (r.width && (r.right > W + 1 || r.left < -1)) out.push(String(el.className || el.tagName)); } return out.slice(0, 5); });

test('cricket: the way in: five formats, a season still to come said to be so, and the IPL\'s own grounds first', async (b) => {
  const { page, errors } = await ckOpen(b, H.DESKTOP);
  // five cards of one shape: a name, what it is, a line about it, what the model has for it
  const cards = await page.locator('.ck-mode').evaluateAll((els) => els.map((el) => ({ w: Math.round(el.getBoundingClientRect().width), t: Math.round(el.getBoundingClientRect().top), parts: [...el.children].map((c) => c.className || c.tagName).join(' '), long: el.querySelector('.long').textContent })));
  assert.equal(cards.length, 5);
  assert.ok(cards.every((c) => c.parts === cards[0].parts && c.long.trim()), JSON.stringify(cards));
  assert.ok(Math.max(...cards.map((c) => c.w)) - Math.min(...cards.map((c) => c.w)) <= 1 && new Set(cards.map((c) => c.t)).size === 1, `five equal cards in a row: ${JSON.stringify(cards.map((c) => [c.w, c.t]))}`);
  assert.equal(new Set(cards.map((c) => c.long)).size, 5);
  await page.locator('.ck-mode', { hasText: 'Indian Premier League' }).click();
  await page.waitForSelector('.ck-setup');
  // the season to come has no level of its own, and the page says whose it plays at
  const level = page.locator('.ck-field', { hasText: 'Level of play' });
  assert.match(await level.locator('select option:checked').textContent(), /^IPL \d{4} \(to come\)$/);
  assert.match(await level.locator('.lab span').textContent(), /^not yet played$/);
  assert.match(await level.locator('.hint').textContent(), /^IPL (\d{4}) has not been played\. The model plays it at the level of IPL \d{4}, the last season in its data/);
  const years = /^IPL (\d{4}) has not been played\. The model plays it at the level of IPL (\d{4})/.exec(await level.locator('.hint').textContent());
  assert.equal(Number(years[1]) - 1, Number(years[2]));
  await level.locator('select').selectOption({ index: 1 });
  assert.match(await level.locator('.lab span').textContent(), /^fitted to that season$/);
  await level.locator('select').selectOption({ index: 0 });
  // a ground's figures say what they are against and how much they rest on
  const hints = await page.locator('.panel', { hasText: 'Ground' }).first().locator('.hint').allTextContents();
  assert.ok(hints.some((t) => /each figure is against the same thing at an average ground/.test(t)) && hints.some((t) => /^It rests on \d+ matches here, and the model publishes no range for it\.$/.test(t)), hints.join(' | '));
  // the grounds: the two sides' own, then the IPL's by IPL matches, then the rest of the world's
  await page.locator('button', { hasText: 'matches in the data' }).first().click();
  const sheet = page.locator('.ck-sheet');
  await sheet.waitFor();
  const groups = await sheet.locator('.ck-group').allTextContents();
  assert.equal(groups.length, 3, groups.join(' | '));
  assert.match(groups[0], /^Home grounds$/);
  assert.match(groups[1], /^The other \d+ grounds the IPL has used, most IPL matches first$/);
  assert.match(groups[2], /^\d+ grounds elsewhere, most matches first$/);
  const rows = await sheet.locator('.ck-opt').evaluateAll((els) => els.map((el) => ({ t: el.querySelector('.t').textContent, d: el.querySelector('.d').textContent })));
  const ipl = rows.map((r) => /(\d+) IPL match(?:es)? of (\d+) in the data/.exec(r.d)).filter(Boolean).map((q) => [Number(q[1]), Number(q[2])]);
  assert.equal(ipl.length, 2 + Number(/\d+/.exec(groups[1])[0]), 'every ground the IPL has used says so');
  assert.ok(ipl.every(([a, n]) => a >= 1 && a <= n));
  const after = ipl.slice(2).map((x) => x[0]);
  assert.deepEqual(after, after.slice().sort((x, y) => y - x), 'most IPL matches first');
  assert.ok(after[0] >= 90, `the busiest IPL ground leads the list: ${rows[2].t} (${after[0]})`);
  assert.ok(rows.every((r) => !/\(|Bharat Ratna|Association-/.test(r.t)), 'ground names carry no bracketed alias or spelt-out association');
  await sheet.locator('input').fill('eden');
  assert.deepEqual(await sheet.locator('.ck-opt .t').allTextContents(), ['Eden Gardens, Kolkata', 'Eden Park, Auckland']);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

test('cricket: an IPL match plays from the first ball to a result, and is kept', async (b) => {
  const { page, errors } = await ckOpen(b, H.DESKTOP);
  await ckStart(page, 'Indian Premier League', { captain: 0, first: 1 });
  assert.match(await page.locator('.ck-board').textContent(), /0\/0/);
  const odds = await page.locator('.ck-key .p').allTextContents();
  assert.equal(odds.length, 8, 'eight chances are shown for the next ball');
  assert.ok(odds.every((t) => /^(<0\.1|\d+\.\d)%$/.test(t)), odds.join(' '));
  assert.ok(Math.abs(odds.reduce((s, x) => s + (x.startsWith('<') ? 0 : parseFloat(x)), 0) - 100) < 0.001, `the chances add up to 100 as written: ${odds.join(' ')}`);
  // the two bands that hold more than one outcome open into them, in figures that add up to the band's own
  await page.locator('.ck-key .more').first().click();
  const split = await page.locator('.ck-split p:not(.n)').evaluateAll((els) => els.map((el) => [...el.querySelectorAll('b')].map((x) => x.textContent)));
  assert.equal(split.length, 2, 'Wicket and Extra are split');
  for (const [band, ...parts] of split) {
    const n = (t) => (t.includes('<') ? 0 : parseFloat(t.replace(/^\D+/, '')));
    assert.ok(Math.abs(parts.reduce((a, t) => a + n(t), 0) - n(band)) < 0.001, `${band} is ${parts.join(' + ')}`);
  }
  assert.match(await page.locator('.ck-split .n').textContent(), /eight bands for the model's eleven outcomes.*second draw.*1 wide in \d+, 1 no-ball in \d+/);
  await page.locator('.ck-key .more').first().click();
  assert.equal(await page.locator('.ck-split').count(), 0);
  await page.locator('.ck-go .btn', { hasText: 'Ball' }).click();
  await page.locator('.ck-ball').first().waitFor();
  await page.waitForFunction(() => !document.querySelector('.ck-go .btn.stop'));
  assert.equal(await page.locator('.ck-ball').count(), 1, 'one ball, one line of commentary');
  // at rest the last ball stays above the next one: in words, and as the strip it was drawn on, so the sentence about
  // the draw sits on the chances the draw was made against
  await page.waitForFunction(() => { const k = document.querySelector('.ck-next-h .k'); return k && k.textContent.trim() !== 'This ball'; });
  if ((await page.locator('.ck-next-h .k').textContent()).trim() === 'Last ball') {
    // a wicket first ball: nobody faces yet, so that ball stays on the strip itself
    assert.match(await page.locator('.ck-flag').textContent(), /OUT|STUMPED/);
    assert.equal(await page.locator('.ck-mini').count(), 0);
  } else {
    await page.locator('.ck-mini').waitFor();
    const said = await page.locator('.ck-roll .lg').evaluate((el) => el.textContent);
    const m = said.match(/the draw fell at ([\d.]+)%, in the (\w+) band \((<?[\d.]+)% wide\)/);
    assert.ok(m, said);
    const bandAt = ['Dot', '1', '2', '3', 'Four', 'Six', 'Wicket', 'Extra'].indexOf(m[2]);
    assert.equal(`${m[3]}%`, odds[bandAt], 'the width the sentence gives is the one that stood under that band before the ball');
    const mini = await page.locator('.ck-mini').evaluate((el) => ({ w: [...el.querySelectorAll('i')].map((x) => parseFloat(x.style.width)), on: [...el.querySelectorAll('i')].findIndex((x) => x.classList.contains('on')), at: parseFloat(el.querySelector('u').style.left) }));
    assert.ok(Math.abs(mini.w.reduce((a, x) => a + x, 0) - 100) < 0.01 && mini.on === bandAt && Math.abs(mini.at - parseFloat(m[1])) < 0.06, JSON.stringify(mini));
    assert.equal(await page.locator('.ck-flag').count(), 0, 'the result\'s tag went with its ball');
    assert.equal(await page.locator('.ck-pin.none').count(), 1);
  }
  await ckSkip(page, 'end of the innings');
  assert.match(await page.locator('.ck-sit').textContent(), /need \d+ from 120 balls/);
  await ckSkip(page, 'end of the match');
  await page.locator('.ck-final').waitFor();
  assert.match(await page.locator('.ck-final').textContent(), /won by|Tied/);
  await page.locator('.ck-tabs button', { hasText: 'Scorecard' }).click();
  assert.ok(await page.locator('.ck-pills button').count() >= 2, 'both innings are in the book');
  assert.equal(await page.locator('.ck-tabs button', { hasText: 'Forecast' }).count(), 0, 'with the match over there is nothing left to forecast');
  await page.locator('.ck-tabs button', { hasText: 'Story' }).click();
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
  const chips = page.locator('button.ck-bchip:not(:disabled)');
  // the men are in the order of the model captain's odds, every one in view, in rows of even length
  const pcts = (await page.locator('button.ck-bchip .pct').allTextContents()).map((t) => (t.includes('<') ? 0 : t.includes('>') ? 100 : parseFloat(t)));
  assert.equal(pcts.reduce((a, x) => a + x, 0), 100, `the odds add up as written: ${pcts.join(' ')}`);
  assert.deepEqual(pcts, pcts.slice().sort((a, c) => c - a), 'likeliest first, before anyone has bowled');
  const tops = await page.locator('button.ck-bchip').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  const perRow = [...new Set(tops)].map((y) => tops.filter((t) => t === y).length);
  assert.ok(perRow.length <= 2 && perRow[0] - perRow[perRow.length - 1] <= 1, `rows of ${perRow.join(' and ')}`);
  assert.equal(await page.locator('.ck-bowlers .ck-mdot').count(), 1, 'one man is the model captain\'s draw');
  assert.match(await page.locator('.ck-ask .q').textContent(), /the model captain's draw this over · % how often he goes to each man here/);
  // nobody has chosen yet, and the board says whose pick the man named is
  assert.match(await page.locator('.ck-next-h .pend').textContent(), /the model's pick so far/);
  const picked = await page.locator('.ck-bchip[aria-checked="true"] .n').textContent();
  for (let i = 0; i < await chips.count(); i++) { if ((await chips.nth(i).getAttribute('aria-checked')) !== 'true') { await chips.nth(i).click(); break; } }
  const now = await page.locator('.ck-bchip[aria-checked="true"] .n').textContent();
  assert.notEqual(now, picked);
  assert.match(await page.locator('.ck-next-h .pend').textContent(), /your pick/);
  assert.notDeepEqual(await page.locator('.ck-key .p').allTextContents(), before, 'another bowler, other chances');
  // the number on a chip is its key
  const third = (await chips.nth(2).locator('.n').textContent()).trim();
  await page.keyboard.press(await chips.nth(2).locator('kbd').textContent());
  assert.equal((await page.locator('.ck-bchip[aria-checked="true"] .n').textContent()).trim(), third);
  await page.keyboard.press(await chips.filter({ hasText: now.trim() }).first().locator('kbd').textContent());
  const dock0 = Math.round((await page.locator('.ckm-dock').boundingBox()).height), dz0 = await page.locator('.ckm').getAttribute('class');
  await page.locator('.ck-go .btn', { hasText: 'Ball' }).click();
  await page.locator('.ck-ball').first().waitFor();
  assert.ok((await page.locator('.ck-ball').first().textContent()).includes(now.trim()), 'the man picked bowled the ball');
  // between choices the attack stays in view, to read: the dock keeps its height and the scoreboard its shape
  await page.waitForFunction(() => !document.querySelector('.ck-go .btn.stop'));
  await page.locator('.ck-ask.idle').waitFor();
  assert.match(await page.locator('.ck-ask.idle .q').textContent(), new RegExp(`Your attack.*${now.trim()} is bowling over 1`));
  assert.equal(await page.locator('.ck-ask.idle button.ck-bchip').count(), 0, 'nothing there to press');
  assert.equal(await page.locator('.ck-ask.idle .ck-bchip.on').count(), 1);
  assert.equal(Math.round((await page.locator('.ckm-dock').boundingBox()).height), dock0, 'the dock is one height through the over');
  assert.equal(await page.locator('.ckm').getAttribute('class'), dz0, 'and the scoreboard keeps its shape');
  await page.locator('.ck-tabs button', { hasText: 'Why' }).click();
  await page.locator('.ck-why-row').first().waitFor();
  assert.ok(await page.locator('.ck-why-row').count() >= 6, 'the reasons are listed');
  assert.deepEqual(errors, []);
});

test('cricket: the controls stay put for a single ball, and a second press bowls the next at once', async (b) => {
  const { page, errors } = await ckOpen(b, H.DESKTOP);
  await ckStart(page, 'Indian Premier League', { captain: 3, first: 1 });       // the model captains both: no wicket stops the over to ask who comes in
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
  await ckStart(page, 'Five-day cricket', { captain: 3, first: 1 });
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
    // every man of the attack is on the screen at once, whole
    const men = await page.locator('button.ck-bchip').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.width), Math.round(r.height)]; }));
    assert.ok(men.length >= 4 && men.every(([l, r, cw, ch]) => l >= 0 && r <= w && cw >= 60 && ch >= 44), `${w}px: ${JSON.stringify(men)}`);
    // on a usual phone no name is cut short, and none is a family name that would not say who
    if (w >= 360) {
      const cut = await page.locator('button.ck-bchip .n').evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent));
      assert.deepEqual(cut, [], `${w}px: names cut short`);
    }
    const names = (await page.locator('button.ck-bchip .n').allTextContents()).map((t) => t.trim());
    assert.ok(names.every((n) => n && !/^(Khan|Singh|Sharma|Ali|Kumar|Ahmed|Yadav|Patel|Shah|Deep|Sundar)$/.test(n)) && new Set(names).size === names.length, names.join(', '));
    // the tabs are in reach, whole, between the title and the dock; the first of them is the match itself
    const box = async (q) => page.locator(q).first().boundingBox();
    const tabs = await box('.ck-tabs'), dock = await box('.ckm-dock'), top = await box('.ckm-top');
    assert.ok(tabs.y >= top.y + top.height - 1 && tabs.y + tabs.height <= dock.y, `${w}px: tabs ${JSON.stringify(tabs)} above the dock at ${dock.y}`);
    assert.equal((await page.locator('.ck-tabs button[aria-selected="true"]').innerText()).trim(), 'Match');
    assert.ok(await page.locator('.ck-board').isVisible());
    await page.locator('.ck-go .btn', { hasText: 'Over' }).click();
    await page.waitForFunction(() => !document.querySelector('.ck-go .btn.stop') && document.querySelectorAll('.ck-ball').length >= 6, null, { timeout: 30000 });
    for (const t of ['Scorecard', 'Why', 'Forecast']) {
      await page.locator('.ck-tabs button', { hasText: t }).click();
      assert.deepEqual(await sideways(page), [], `${w}px ${t}: nothing runs off the side`);
      // the panel takes the screen from its top, and the score moves into the title
      assert.equal(await page.locator('.ck-board').isVisible(), false, `${w}px ${t}: the panel has the screen`);
      const first = await box('.ck-panel > *'), tb = await box('.ck-tabs'), dk = await box('.ckm-dock');
      // (the smallest phone, with the app's own notice up and eight men to choose from, keeps a strip of the panel in view; a usual phone keeps most of it)
      assert.ok(first.y >= tb.y + tb.height - 1 && first.y <= tb.y + tb.height + 14 && dk.y - first.y >= (h < 600 ? 40 : 200), `${w}px ${t}: the panel starts under the tabs at ${Math.round(tb.y + tb.height)} (${Math.round(first.y)}), with room above the dock at ${Math.round(dk.y)}`);
      await page.locator('.ckm-top .where .live').waitFor();
      assert.match((await page.locator('.ckm-top .where .live').innerText()).replace(/\s+/g, ' '), /^[A-Z]+ \d+\/\d+ \(\d+(\.\d)?\)/, `${w}px ${t}: the score is in the title`);
    }
    // a ball bowled from there shows in the title
    const was = (await page.locator('.ckm-top .where .live').innerText()).replace(/\s+/g, ' ');
    await page.locator('.ck-go .btn', { hasText: 'Ball' }).click();
    await page.waitForFunction((t) => { const el = document.querySelector('.ckm-top .where .live'); return el && el.innerText.replace(/\s+/g, ' ') !== t && !document.querySelector('.ck-go .btn.stop'); }, was, { timeout: 15000 });
    await page.locator('.ck-tabs button', { hasText: 'Match' }).click();
    assert.ok(await page.locator('.ck-board').isVisible());
    await page.locator('.ckm-top .where .sub').waitFor();
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('cricket: a wicket falls and the captain sends in the next man, with the model\'s odds beside each', async (b) => {
  const { page, errors } = await ckOpen(b, H.DESKTOP);
  await ckStart(page, 'Indian Premier League', { captain: 0, first: 1 });       // our side bats
  await ckSkip(page, 'next wicket');
  const men = page.locator('.ck-bowlers[aria-label="Next batter"] .ck-bchip');
  await men.first().waitFor();
  assert.ok(await men.count() >= 2, 'more than one man could come in');
  assert.match(await page.locator('.ck-nextin').textContent(), /1 down\. Your call: who comes in\?/);
  // nobody faces yet, so the last ball stays on the strip as it fell: marker, tag and band
  assert.equal((await page.locator('.ck-next-h .k').textContent()).trim(), 'Last ball');
  assert.match(await page.locator('.ck-flag').textContent(), /OUT|STUMPED/);
  assert.equal(await page.locator('.ck-seg.lit').count(), 1);
  assert.equal(await page.locator('.ck-pin:not(.none)').count(), 1);
  assert.equal(await page.locator('.ck-mini').count(), 0);
  const odds = (await page.locator('.ck-bowlers[aria-label="Next batter"] .pct').allTextContents()).map((t) => (t.includes('<') ? 0 : t.includes('>') ? 100 : parseFloat(t)));
  assert.equal(odds.reduce((a, x) => a + x, 0), 100, `the model's odds for the men add up as written: ${odds.join(' ')}`);
  assert.equal(await page.locator('.ck-bowlers[aria-label="Next batter"] .ck-mdot').count(), 1, 'one man is the model captain\'s draw');
  assert.match(await page.locator('.ck-ask .q').textContent(), /the model captain's draw this wicket · % how often he sends each man in here/);
  // send in someone the model's captain did not
  const other = page.locator('.ck-bowlers[aria-label="Next batter"] .ck-bchip:not(:has(.ck-mdot))').first();
  const name = (await other.locator('.n').textContent()).trim();
  await other.click();
  assert.equal(await other.getAttribute('aria-checked'), 'true');
  await page.locator('.ck-go .btn', { hasText: 'Ball' }).click();
  const note = page.locator('.ck-note', { hasText: 'comes in' }).first();
  await note.waitFor();
  assert.match(await note.textContent(), /your call: the model's captain would have sent .+, and sends yours (<1|\d+)% of the time/);
  assert.ok((await note.textContent()).includes(`${name} comes in`) || (await note.locator('span').first().textContent()).includes(name), `${name} is the man who came in`);
  assert.deepEqual(errors, []);
});

// A fresh Test, kept on the device, whose first innings reaches the point where the model's captain would declare.
const ckDeclaringTest = (page) => page.evaluate(async () => {
  const at = (f) => new URL(`js/cricket/${f}`, document.baseURI).href;
  const G = await import(at('game.js')), data = await import(at('data.js'));
  const D = await data.loadFormat('test'), base = G.newConfig(D, 'test');
  for (let i = 0; i < 80; i++) {
    const cfg = { ...base, id: `e2e-${i}`, user: 'A', first: 'A', toss: { how: 'set' }, seed: (5000 + i * 7919) >>> 0 };
    const g = G.Game.create(D, cfg), mk = g.mark('innings');
    for (let n = 0; n < 200000 && !g.tick(mk).stop; n++);
    if (g.need && g.need.what === 'declare') { G.saveGame(G.Game.create(D, cfg)); return { seed: cfg.seed, score: g.match.cur.score, wk: g.match.cur.wk }; }
  }
  return null;
});
const ckCarryOn = async (page) => {
  await page.reload(); await page.waitForSelector('.frame');
  await page.locator('.tab:visible', { hasText: 'Cricket' }).first().click();
  await page.locator('.ck-resume .btn', { hasText: 'Carry on' }).click();
  await page.waitForSelector('.ckm');
};

test('cricket: in a Test a skip stops where the model\'s captain would declare, and the call is the captain\'s', async (b) => {
  const { page, errors } = await ckOpen(b, H.DESKTOP);
  const found = await ckDeclaringTest(page);
  assert.ok(found, 'a Test whose first innings reaches a declaration');
  const at = `${found.score}/${found.wk}`;
  // bat on: he is told once, and the innings goes on to its end without another question
  await ckCarryOn(page);
  await ckSkip(page, 'end of the innings');
  const ask = page.locator('.ck-prompt[aria-label="Declaration"]');
  await ask.waitFor();
  assert.match(await ask.textContent(), /The model's captain would declare here/);
  assert.match(await ask.textContent(), /calls them in (<1|\d+)% of the time/);
  assert.ok((await ask.textContent()).includes(`are ${at}`), `the prompt gives the score, ${at}`);
  assert.equal(await page.locator('.ck-go').count(), 0, 'nothing can be bowled until he answers');
  await ask.locator('.btn', { hasText: 'Bat on' }).click();
  await page.locator('.ck-note', { hasText: `bat on at ${at}` }).waitFor();
  assert.match(await page.locator('.ck-note', { hasText: `bat on at ${at}` }).textContent(), /your call: the model's captain would have declared/);
  await ckSkip(page, 'end of the innings');
  assert.equal(await ask.count(), 0, 'asked once an innings');
  assert.equal(await page.locator('.ck-note', { hasText: /declare at/ }).count(), 0, 'nothing was declared for him');
  // the same match again, and this time he takes the model's advice
  assert.ok(await ckDeclaringTest(page));
  await ckCarryOn(page);
  await ckSkip(page, 'end of the innings');
  await ask.locator('.btn', { hasText: `Declare at ${at}` }).click();
  const dec = page.locator('.ck-note', { hasText: `declare at ${at}` });
  await dec.waitFor();
  assert.match(await dec.textContent(), /your call, and the model's captain's/);
  assert.deepEqual(errors, []);
});

test('cricket: the Why table is a sum that adds up once the hidden draws are shown', async (b) => {
  const { page, errors } = await ckOpen(b, H.DESKTOP);
  await ckStart(page, 'One-Day International', { captain: 3, first: 1 });           // the model captains both: nothing stops to ask
  await page.locator('.ck-go .btn', { hasText: 'Over' }).click();
  await page.waitForFunction(() => !document.querySelector('.ck-go .btn.stop') && document.querySelectorAll('.ck-ball').length >= 6, null, { timeout: 30000 });
  await page.locator('.ck-tabs button', { hasText: 'Why' }).click();
  await page.locator('.ck-why-row').first().waitFor();
  assert.equal(await page.locator('.ck-why-row .ck-locked').count(), 1, 'the hidden draws are one locked row');
  assert.match(await page.locator('.ck-why').locator('xpath=..').textContent(), /With the hidden row counted, the rows add up exactly/);
  await page.locator('.ck-xray').first().click();
  await page.waitForFunction(() => !document.querySelector('.ck-why-row .ck-locked'));
  const led = await page.evaluate(() => {
    const num = (t) => parseFloat(t.replace('−', '-').replace('+', ''));
    const all = [...document.querySelector('.ck-why').children].filter((x) => x.classList.contains('ck-why-row')), rows = all.slice(0, all.findIndex((x) => x.classList.contains('ck-total')) + 1);
    const two = (r, q) => [...r.querySelectorAll(q)].map((x) => num(x.textContent));
    return { start: two(rows[0], '.ck-abs'), total: two(rows[rows.length - 1], '.ck-abs'), mid: rows.slice(1, -1).map((r) => two(r, '.ck-dv .num')), names: rows.map((r) => r.querySelector('.t').textContent) };
  });
  assert.equal(led.names[0], 'Where it starts'); assert.equal(led.names[led.names.length - 1], 'This ball');
  assert.ok(led.mid.length >= 8 && led.mid.every((x) => x.length === 2 && x.every(Number.isFinite)), JSON.stringify(led));
  const runs = led.start[0] + led.mid.reduce((a, x) => a + x[0], 0), wkt = led.start[1] + led.mid.reduce((a, x) => a + x[1], 0);
  // as written: whoever adds the column up gets the figure at its foot
  assert.ok(Math.abs(runs - led.total[0]) < 0.001, `runs: ${led.start[0]} and the rows make ${runs.toFixed(3)}, the ball is ${led.total[0]}`);
  assert.ok(Math.abs(wkt - led.total[1]) < 0.01, `wicket: ${led.start[1]} and the rows make ${wkt.toFixed(2)}, the ball is ${led.total[1]}`);
  assert.match(await page.locator('.ck-card .lede').first().textContent(), /^\d+ of the model's terms apply to this ball/);
  // the hidden draws one by one: shares that come, as written, to the ledger's own row for them
  const day = await page.evaluate(() => {
    const num = (t) => parseFloat(t.replace('−', '-').replace('+', ''));
    const card = [...document.querySelectorAll('.ck-card')].find((c) => c.querySelector('h3') && c.querySelector('h3').textContent === 'The hidden day');
    const rows = [...card.querySelectorAll('.ck-why-row')], two = (r, q) => [...r.querySelectorAll(q)].map((x) => num(x.textContent));
    return { parts: rows.filter((r) => !r.classList.contains('ck-total')).map((r) => two(r, '.ck-dv .num')), total: two(rows.find((r) => r.classList.contains('ck-total')), '.ck-abs'), key: card.querySelectorAll('.ck-legend > *').length };
  });
  const hid = led.mid[led.names.indexOf('The day: hidden draws') - 1];
  assert.ok(day.parts.length >= 5 && day.parts.every((x) => x.length === 2 && x.every(Number.isFinite)), JSON.stringify(day));
  assert.deepEqual(day.total, hid, 'the card and the ledger give the hidden draws one figure');
  assert.ok(Math.abs(day.parts.reduce((a, x) => a + x[0], 0) - hid[0]) < 0.001 && Math.abs(day.parts.reduce((a, x) => a + x[1], 0) - hid[1]) < 0.01, `the draws ${JSON.stringify(day.parts)} come to ${hid}`);
  assert.ok(day.key >= 2, 'the colours have a key');
  // the top of the panel and the scoreboard give the same ball, and the tiles are made of the strip's own figures
  assert.equal(parseFloat(await page.locator('.ck-next-h .exp b').first().textContent()), led.total[0]);
  assert.equal(parseFloat(await page.locator('.ck-next-h .exp .wk b').evaluate((el) => el.textContent)), led.total[1]);
  const key = (await page.locator('.ck-key .p').allTextContents()).map((t) => (t.startsWith('<') ? 0 : parseFloat(t)));
  const tiles = (await page.locator('.ck-facts .ck-fact .v').allTextContents()).slice(0, 3).map(parseFloat);
  assert.equal(tiles[1], key[6], 'the wicket tile is the strip\'s wicket band');
  assert.ok(Math.abs(tiles[2] - (key[4] + key[5])) < 0.001, `four or six ${tiles[2]} is ${key[4]} + ${key[5]}`);
  // an opened row gives every outcome's multiplier, extras too
  await page.locator('button.ck-why-row', { hasText: 'himself' }).first().click();
  assert.deepEqual(await page.locator('.ck-why-more .ck-mx thead th').allTextContents(), ['1', '2', '3', '4', '6', 'Out', 'RO', 'Wd', 'Nb', 'B']);
  const cells = await page.locator('.ck-why-more .ck-mx tbody tr:not(.lab)').first().locator('td').allTextContents();
  assert.ok(cells.length === 10 && cells.every((t) => /^\d+(\.\d\d)?$|^none$/.test(t)), cells.join(' '));
  assert.deepEqual(errors, []);
});

test('cricket: the toss in a Test says what each choice is worth and what captains there do', async (b) => {
  const { page, errors } = await ckOpen(b, H.DESKTOP);
  await page.locator('.ck-mode', { hasText: 'Five-day cricket' }).click();
  await page.waitForSelector('.ck-setup');
  await page.locator('.seg-ctl[aria-label="Which side you captain"] button').nth(2).click();     // both: whoever wins it, the call is ours
  await page.locator('.seg-ctl[aria-label="Batting first"] button').nth(0).click();
  await page.locator('.ck-startbar .btn').click();
  await page.locator('.ck-tossway button').first().waitFor();
  assert.match(await page.locator('.ck-toss').textContent(), /Test captains who win the toss (in [A-Z][A-Za-z ]+|on neutral ground) bat first \d+ times in 100\./);
  // both ways round are played out in full: until then the screen says how far the count has got
  await page.waitForFunction(() => { const t = (document.querySelector('.ck-toss .said') || {}).textContent || ''; return /futures each way/.test(t) && !/Counting/.test(t); }, null, { timeout: 120000 });
  const tiles = await page.locator('.ck-tossway button').evaluateAll((els) => els.map((el) => ({ w: el.querySelector('.w').textContent.replace(/\s+/g, ' ').trim(), d: el.querySelector('.d').textContent.trim(), best: el.classList.contains('best'), tag: el.querySelector('.tag').textContent.trim() })));
  // each choice: the winner's chance, the count's own noise beside it, and the draw
  assert.ok(tiles.length === 2 && tiles.every((t) => /^win (<1|>99|\d+)% ± \d+$/.test(t.w) && /^draw (<1|\d+)%$/.test(t.d)), JSON.stringify(tiles));
  // a choice is marked the better one only where the gap is more than the two counts' noise could make of nothing
  const said = await page.locator('.ck-toss .said').textContent();
  assert.equal(tiles.some((t) => t.best), /first is worth about \d+ points?/.test(said), said);
  assert.equal(tiles.every((t) => !t.best), /cannot tell the two apart/.test(said), said);
  for (const t of tiles) assert.equal(t.tag, t.best ? 'the better call' : '');
  const won = (await page.locator('.ck-toss h2').textContent()).replace(' won the toss', '');
  await page.locator('.ck-tossway button', { hasText: 'Bowl first' }).click();
  await page.waitForSelector('.ckm');
  assert.equal((await page.locator('.ck-note.toss').textContent()).trim(), `${won} won the toss and chose to bowl`);
  // one moment, one figure: the board opens on the count that stood under the choice, and stays on it
  const board = async () => (await page.locator('.ck-win .lab').first().textContent()).replace(/\s+/g, ' ');
  const wonShort = await page.evaluate((name) => [...document.querySelectorAll('.ck-team')].map((el) => ({ nm: el.querySelector('.nm').textContent, short: el.querySelector('.ck-badge, [class*="badge"]')?.textContent || '' })).find((x) => x.nm.startsWith(name)).short, won);
  const want = `${wonShort} ${tiles[1].w.match(/^win (\S+)/)[1]}`, wantDraw = tiles[1].d;
  assert.ok((await board()).includes(want) && (await board()).includes(wantDraw), `${await board()} should carry "${want}" and "${wantDraw}"`);
  await page.waitForTimeout(1500);
  assert.ok((await board()).includes(want), `the board moved off the toss's count: ${await board()}`);
  assert.deepEqual(errors, []);
});

test('cricket: a match kept by an older game, or played on older models, is dropped in words', async (b) => {
  // an older shape of save: gone before the page shows it
  const old = await ckOpen(b, H.DESKTOP);
  await old.page.evaluate(() => localStorage.setItem('defence:cricket:save', JSON.stringify({ v: 1, cfg: { fmt: 't20' }, match: {} })));
  await old.page.reload(); await old.page.waitForSelector('.frame');
  await old.page.locator('.tab:visible', { hasText: 'Cricket' }).first().click();
  await old.page.waitForSelector('.ck-modes');
  assert.equal(await old.page.locator('.ck-resume').count(), 0);
  assert.equal(await old.page.evaluate(() => localStorage.getItem('defence:cricket:save')), null);
  assert.deepEqual(old.errors, []);
  await old.ctx.close();
  // today's shape, from another build of the models: offered, refused when opened, and cleared
  const { page, errors } = await ckOpen(b, H.DESKTOP);
  await ckStart(page, 'Indian Premier League', { captain: 3, first: 1 });
  await page.locator('.ck-go .btn', { hasText: 'Over' }).click();
  await page.waitForFunction(() => !document.querySelector('.ck-go .btn.stop') && document.querySelectorAll('.ck-ball').length >= 6, null, { timeout: 30000 });
  await page.locator('.ck-icon-btn[aria-label="Match options"]').click();
  await page.locator('.ck-menu [role="menuitem"]', { hasText: 'Save and leave' }).click();
  await page.locator('.ck-resume').waitFor();
  await page.evaluate(() => { const j = JSON.parse(localStorage.getItem('defence:cricket:save')); j.build = '2001-01-01T00:00:00Z'; localStorage.setItem('defence:cricket:save', JSON.stringify(j)); });
  await page.locator('.ck-resume .btn', { hasText: 'Carry on' }).click();
  await page.locator('.err[role="alert"]').waitFor();
  assert.match(await page.locator('.err[role="alert"]').textContent(), /cannot be carried on\. It has been cleared\./);
  assert.equal(await page.locator('.ck-resume').count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('defence:cricket:save')), null);
  assert.deepEqual(errors, []);
});

test('cricket: each model\'s report card is on the way in, and one tap from any forecast', async (b) => {
  const { page, errors } = await ckOpen(b, H.DESKTOP);
  const card = page.locator('.ck-report');
  await card.waitFor();
  for (const [name, of] of [['T20', /On \d+ decided matches of \d+ to \d+ that it had not seen, with the toss known/], ['ODI', /On \d+ decided ODIs/], ['Test', /On \d+ decided Tests/]]) {
    await card.locator('.seg-ctl button', { hasText: name }).click();
    assert.match(await card.locator('.lede').textContent(), of);
    assert.match(await card.locator('.lede').textContent(), /It has not been shown to beat the market\./);
    assert.deepEqual((await card.locator('.ck-rc-score .v').allTextContents()).map(Number).slice().sort((x, y) => x - y), (await card.locator('.ck-rc-score .v').allTextContents()).map(Number), `${name}: best first`);
    assert.equal(await card.locator('.ck-rc-score').count(), 4);
    const rows = await card.locator('.ck-rc-frow').count();
    assert.ok(rows >= 3 && await card.locator('.ck-rc-track .won').count() === rows && await card.locator('.ck-rc-track .said').count() === rows, `${name}: a tick and a dot a row`);
    assert.ok(await card.locator('.ck-rc-weak li').count() >= 5);
    // the one score for a ball, and what the note does not test
    assert.match(await card.locator('.ck-rc-ball').textContent(), /^On [\d,]+ deliveries it had not seen, each of the eleven outcomes priced, it loses \d\.\d{4} a ball\. The model it replaced lost \d\.\d{4}: a difference of −0\.\d{4}, with a 95% interval of −0\.\d{4} to −0\.\d{4}\.$/, `${name}: the per-ball score`);
    const text = await card.textContent();
    assert.ok(!/\d-\d+(\.\d+)?%/.test(text) && !/[\s[(]-\d/.test(text), `${name}: ranges take a dash and negatives a true minus`);
    // the rows of the favourites table against the matches above: said where they differ
    const inRows = (await card.locator('.ck-rc-frow span.n:nth-child(2)').allTextContents()).reduce((a, x) => a + Number(x.replace(/,/g, '')), 0), all = Number(/On ([\d,]+) decided/.exec(text)[1].replace(/,/g, ''));
    assert.ok(inRows > 0 && inRows <= all, `${name}: ${inRows} of ${all}`);
    assert.equal(/The rows come to [\d,]+ matches, \d+ fewer than the [\d,]+ above/.test(text), inRows !== all, `${name}: the shortfall is said (${inRows} of ${all})`);
    // the page's own reading of the note's figures, where the note has them, and the note's stray sentence left out of the Test card
    assert.equal(await card.locator('.ck-rc-plain p').count(), name === 'T20' ? 0 : 2, `${name}: in plain words`);
    assert.equal(/Associates play few matches/.test(text), name === 'ODI', `${name}: the caveat about associates`);
  }
  // inside a match the same card is behind the forecast
  await ckStart(page, 'Five-day cricket', { captain: 3, first: 1 });
  await page.locator('.ck-tabs button', { hasText: 'Forecast' }).click();
  await page.locator('.ck-trust .ck-link').click();
  const sheet = page.locator('.ck-sheet');
  await sheet.waitFor();
  assert.match(await sheet.textContent(), /How far to trust the Test model/);
  assert.match(await sheet.locator('.lede').textContent(), /On \d+ decided Tests/);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

test('a browser translating the page leaves the app alone, so no text shows twice', async (b) => {
  const { page, errors } = await H.open(b, { device: H.DESKTOP, seed: feedOnly(3), clock: T0 });
  await page.waitForSelector('.slot.top .feed');
  // What Chrome's translator does: each text node it may touch is swapped for a <font> copy.
  await page.evaluate(() => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walk.nextNode()) if (walk.currentNode.data.trim() && walk.currentNode.parentElement.translate) nodes.push(walk.currentNode);
    for (const n of nodes) { const f = document.createElement('font'); f.textContent = n.data; n.replaceWith(f); }
  });
  await settle(page, 2500);                                    // the app redraws every second
  assert.equal((await page.locator('.rail .tab').first().innerText()).trim(), 'Feed');
  assert.equal(await page.locator('meta[name="google"]').getAttribute('content'), 'notranslate');
  assert.deepEqual(errors, []);
});

// ------------------------------------------------------------------ runner
const filter = process.argv[2];
// E2E_SHARD=2/4 runs every fourth test from the second, so shards can run side by side
// (each with its own E2E_PORT).
const [shard, shards] = (process.env.E2E_SHARD || '1/1').split('/').map(Number);
const stop = await H.startServer();
const browser = await H.launch();
let failed = 0;
for (const [k, t] of tests.entries()) {
  if (k % shards !== shard - 1) continue;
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

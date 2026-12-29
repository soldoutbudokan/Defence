// The built website, as GitHub Pages serves it: under /Defence/, with its content
// security policy and offline copy, against an in-memory GitHub. Run: npm run e2e:site
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { fakeGitHub, TOKEN } from '../lib/fake-github.mjs';
import * as H from './helpers.mjs';

const PORT = Number(process.env.E2E_SITE_PORT || 5198);
const URL_ = `http://localhost:${PORT}/Defence/`;
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function serve() {
  const child = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'pipe', env: { ...process.env, SITE_DIR: 'dist', SITE_BASE: '/Defence' } });
  return new Promise((ok, no) => { child.stdout.once('data', () => ok(child)); child.once('exit', () => no(new Error('site server did not start'))); });
}

async function open(b, { hub, hash = '', device = H.IPHONE, ua } = {}) {
  const ctx = await b.newContext({ ...device, ...(ua ? { userAgent: ua } : {}) });
  const outside = [], errors = [];
  await ctx.route(/^https:\/\//, async (route) => {
    const q = route.request();
    if (!hub || !q.url().startsWith('https://api.github.com/')) { outside.push(q.url()); return route.abort(); }
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'ETag' };
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const h = await q.allHeaders();
    let r;
    try { r = await hub.fetch(q.url(), { method: q.method(), body: q.postData() ?? undefined, headers: { Authorization: h.authorization, ...(h['if-none-match'] ? { 'If-None-Match': h['if-none-match'] } : {}) } }); } catch { return route.abort('internetdisconnected'); }
    return route.fulfill({ status: r.status, headers: { ...cors, ...Object.fromEntries(r.headers) }, body: await r.text() });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(URL_ + hash);
  return { ctx, page, errors, outside };
}
const hubWithCards = () => { const hub = fakeGitHub({ repo: 'me/defence-data' }); hub.put('feed/feed.json', H.fixtureCards(3)); return hub; };
async function connect(page, key = TOKEN) {
  await page.getByRole('button', { name: 'Connect this device' }).click();
  await page.locator('#gh-repo').fill('me/defence-data');
  await page.locator('#gh-key').fill(key);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
}
const title = (page) => page.locator('.slot.top .feed h2').first().textContent();
const until = async (fn, what, ms = 8000) => { const t = Date.now(); while (!(await fn())) { if (Date.now() - t > ms) throw new Error('timed out: ' + what); await new Promise((r) => setTimeout(r, 60)); } };

test('loads under the policy, asks nothing of other sites, and opens offline', async (b) => {
  const { ctx, page, errors, outside } = await open(b);
  await page.getByRole('button', { name: 'Use defaults' }).click();
  await page.locator('.frame').waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await until(() => page.evaluate(async () => { for (const k of await caches.keys()) if ((await (await caches.open(k)).keys()).length > 30) return true; return false; }), 'offline copy stored');
  await ctx.setOffline(true);
  await page.reload();
  await page.locator('.frame').waitFor();
  // The maths renderer and its fonts are in the offline copy and allowed by the policy.
  const root = await page.evaluate(async () => { await (await import(new URL('js/ui/math.js', document.baseURI).href)).loadMath(); await document.fonts.load('1em KaTeX_Size2'); return [document.fonts.check('italic 1em KaTeX_Math'), [...document.fonts].filter((f) => f.status === 'error').length, globalThis.katex.renderToString('\\sqrt{x}').length > 100]; });
  assert.deepEqual(root, [true, 0, true]);
  assert.deepEqual(outside, []); assert.deepEqual(errors, []);
});

test('Rikken plays offline, with its AI running under the policy', async (b) => {
  const { ctx, page, errors, outside } = await open(b);
  await page.getByRole('button', { name: 'Use defaults' }).click();
  await page.locator('.frame').waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await until(() => page.evaluate(async () => { for (const k of await caches.keys()) if ((await (await caches.open(k)).keys()).some((r) => r.url.endsWith('brain.bin'))) return true; return false; }), 'the AI stored', 15000);
  await ctx.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  await page.locator('.rk-door').click();
  // The hint is the AI's own answer, so it only shows if the worker ran the engine offline.
  await page.getByRole('button', { name: 'Show the best bid' }).click({ timeout: 20000 });
  await until(async () => /^(Bid|Pass)/.test(await page.locator('.rk-says').textContent()), 'the AI answered', 15000);
  assert.deepEqual(outside, []); assert.deepEqual(errors, []);
});

test('cricket plays offline: the models, and the worker that forecasts with them, run under the policy', async (b) => {
  const { ctx, page, errors, outside } = await open(b);
  page.setDefaultTimeout(20000);
  await page.getByRole('button', { name: 'Use defaults' }).click();
  await page.locator('.frame').waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await until(() => page.evaluate(async () => { for (const k of await caches.keys()) if ((await (await caches.open(k)).keys()).some((r) => r.url.endsWith('test.params.json'))) return true; return false; }), 'the models stored', 30000);
  await ctx.setOffline(true);
  await page.reload();
  await page.locator('.tab:visible', { hasText: 'Cricket' }).first().click();
  await page.locator('.ck-mode', { hasText: 'Indian Premier League' }).click();
  await page.waitForSelector('.ck-setup');
  await page.locator('.seg-ctl[aria-label="Which side you captain"] button').nth(3).click();
  await page.locator('.seg-ctl[aria-label="Batting first"] button').nth(1).click();
  await page.locator('.ck-startbar .btn').click();
  await page.waitForSelector('.ckm');
  // the win chance on the board comes from the worker: it only shows if the worker played the match out
  await page.locator('.ck-win:not(.wait)').first().waitFor({ timeout: 30000 });
  assert.match(await page.locator('.ck-win:not(.wait)').first().getAttribute('aria-label'), /^Forecast: \w+ \d+%, \w+ \d+%/);
  await page.locator('.ck-go .btn', { hasText: 'Over' }).click();
  await page.waitForFunction(() => !document.querySelector('.ck-go .btn.stop') && document.querySelectorAll('.ck-ball').length >= 6, null, { timeout: 30000 });
  assert.deepEqual(outside, []); assert.deepEqual(errors, []);
});

test('French is spoken from recordings, online and off, and nothing plays the browser voice', async (b) => {
  const { ctx, page, errors, outside } = await open(b);
  const spy = () => {
    window.__heard = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { const el = this; if (!el.spied) { el.spied = true; el.addEventListener('ended', () => { if (el.duration > 0.3) window.__heard.push({ secs: el.duration, rate: el.playbackRate }); }); } return play.call(this); };
    if (window.speechSynthesis) window.speechSynthesis.speak = () => window.__heard.push('browser voice');
  };
  await ctx.addInitScript(spy);
  await page.reload();
  await page.getByRole('button', { name: 'Use defaults' }).click();
  await page.locator('.frame').waitFor();
  const listen = async () => {
    await page.getByRole('button', { name: 'Train', exact: true }).first().click();
    await page.locator('.train-tile, .node-row', { hasText: 'Listening' }).first().click();
    await page.locator('.speak').waitFor();
    await until(() => page.evaluate(() => window.__heard.length > 0), 'the sentence plays by itself', 15000);
    await page.getByRole('button', { name: 'Slower' }).click();
    await until(() => page.evaluate(() => window.__heard.length > 1), 'the slower one plays', 15000);
    const [a, z] = await page.evaluate(() => window.__heard);
    assert.ok(a.secs > 0.5 && a.rate === 1 && z.secs === a.secs && z.rate === 0.75, JSON.stringify([a, z]));
    assert.equal(await page.locator('.board .note').count(), 0);
  };
  await listen();
  const clips = readdirSync('dist/audio/fr').length;
  await until(() => page.evaluate(async (n) => (await (await caches.open('voice-1')).keys()).length === n, clips), 'all clips are saved', 45000);
  // A clip saved from an earlier recording is replaced, not kept.
  const name = readdirSync('dist/audio/fr')[0];
  const size = await page.evaluate(async (n) => {
    const c = await caches.open('voice-1');
    for (const r of await c.keys()) if (r.url.includes(n)) await c.delete(r);
    const old = new URL('audio/fr/' + n, document.baseURI).href;
    await c.put(old, new Response('old')); await c.put(old + '?v=00000000', new Response('old'));
    return (await (await fetch(old)).arrayBuffer()).byteLength;
  }, name);
  assert.equal(size, statSync('dist/audio/fr/' + name).size, 'the new recording is what plays');
  await ctx.setOffline(true);
  await page.reload();
  await page.locator('.frame').waitFor();
  await listen();
  assert.deepEqual(outside, []); assert.deepEqual(errors, []);
});

test('connect during setup: cards arrive, a rating is saved, a second device sees it', async (b) => {
  const hub = hubWithCards();
  const one = await open(b, { hub });
  await connect(one.page);
  await until(() => hub.calls.length > 2, 'the app reads the repository');
  const go = one.page.getByRole('button', { name: 'Use defaults' });
  await go.click();
  await one.page.locator('.slot.top .feed').waitFor();
  const first = await title(one.page);
  await H.swipe(one.page, 'right');
  assert.notEqual(await title(one.page), first);
  // Leaving the app saves at once rather than on the next batch.
  await one.page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await until(() => Object.values(hub.docs('app/ratings.json') || {}).some((r) => r.r === 'alpha'), 'the rating reaches the repository');
  assert.ok(hub.docs('app/state.json')['state/profile'].onboarded);
  assert.ok(!hub.puts.includes('feed/feed.json'), 'the app never writes the agent’s file');

  const two = await open(b, { hub, device: H.DESKTOP });
  await connect(two.page);
  await two.page.locator('.slot.top .feed').waitFor();
  assert.notEqual(await title(two.page), first, 'a card rated on one device is not shown again on the other');
  assert.deepEqual([...one.errors, ...two.errors], []);
});

test('settings say what the X reader is really doing', async (b) => {
  const hub = hubWithCards();
  const { page, errors } = await open(b, { hub });
  await connect(page);
  await page.getByRole('button', { name: 'Use defaults' }).click();
  await page.locator('.slot.top .feed').waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await until(() => hub.docs('app/state.json')?.['state/profile']?.onboarded, 'setup saved');
  const box = page.locator('#reader');
  const cases = [
    [null, /Not reading yet[\s\S]*extension/],
    [{ at: Date.now() - 3600e3, status: 'error', read: 0, total: 9, by: 'browser' }, /got no posts[\s\S]*tries again after[\s\S]*browser is open/],
    [{ at: Date.now() - 3600e3, status: 'blocked', read: 0, total: 9 }, /refuses the reader on GitHub/],
    [{ at: Date.now() - 3600e3, status: 'blocked', read: 0, total: 9, by: 'browser' }, /refused to load/],
    [{ at: Date.now() - 3600e3, status: 'auth', read: 0, total: 9, by: 'browser' }, /asked for a login/],
    [{ at: Date.now() - 60e3, status: 'partial', read: 7, total: 9, by: 'browser' }, /Read 7 of 9 accounts/],
  ];
  for (const [r, words] of cases) {
    if (r) hub.put('scans/status.json', { 'reader/x': r });
    await page.reload();
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await box.waitFor();
    await until(async () => words.test(await box.textContent()), String(words));
  }
  assert.ok(!hub.puts.includes('scans/status.json'));
  assert.deepEqual(errors, []);
});

test('breaking news: turned on by a tap, saved for the checker, shown and opened', async (b) => {
  const hub = hubWithCards();
  const { ctx, page, errors, outside } = await open(b, { hub });
  // A stand-in for the browser's push service, which tests cannot reach.
  const point = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]);
  await ctx.addInitScript((KEY) => {
    window.__DEFENCE_PUSH_KEY__ = KEY;
    // Headless Chromium refuses notifications whatever it is told.
    let answer = localStorage.getItem('asked') || 'default';
    Object.defineProperty(Notification, 'permission', { get: () => answer });
    Notification.requestPermission = async () => { localStorage.setItem('asked', 'granted'); return (answer = 'granted'); };
    let sub = null;
    const make = (o) => { const n = (Number(localStorage.getItem('n')) || 0) + 1; localStorage.setItem('n', n); return { endpoint: 'https://web.push.apple.com/' + n, options: { applicationServerKey: o.applicationServerKey.buffer }, getKey: (k) => new Uint8Array(k === 'auth' ? 16 : 65).fill(9).buffer, unsubscribe: async () => { sub = null; return true; } }; };
    PushManager.prototype.getSubscription = async () => sub;
    PushManager.prototype.subscribe = async (o) => { if (!o.userVisibleOnly || o.applicationServerKey.length !== 65) throw new Error('bad'); return (sub = make(o)); };
  }, point.toString('base64url'));
  await page.reload();
  await connect(page);
  await page.getByRole('button', { name: 'Use defaults' }).click();
  await page.locator('.slot.top .feed').waitFor();
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: 'Turn on alerts' }).click();
  const saved = () => Object.values(hub.docs('app/push.json') || {})[0];
  await until(() => saved()?.on, 'the push address is saved at once', 5000);
  assert.match(saved().endpoint, /^https:\/\/web\.push\.apple\.com\//); assert.equal(saved().p256dh.length, 87);
  await page.getByRole('switch', { name: 'World alerts' }).click();
  await until(() => saved().world === false && saved().sports === true, 'the choice is saved');
  if (process.env.SHOTS) await page.locator('#alerts').screenshot({ path: process.env.SHOTS + '/panel.png' });
  // The browser gives out a new address: the app notices when it is next opened.
  const was = saved().endpoint;
  await page.reload();
  await until(() => saved().endpoint !== was, 'the new address is saved', 30000);
  assert.equal(saved().world, false);

  // What the checker sends, through the real service worker and the real page.
  const { message } = await import('../../alerts/src/push.mjs');
  const m = message(URL_, { title: 'Warriors trade for Anthony Davis, send Draymond Green to Wizards in blockbuster swap', summary: 'Golden State also gives up Kristaps Porzingis, Moses Moody and a first-round pick.', url: 'https://sports.yahoo.com/nba/x.html', kind: 'sports', at: Date.now() });
  const cdp = await ctx.newCDPSession(page);
  const sw = ctx.serviceWorkers()[0];
  await sw.evaluate(() => { self.shown = []; ServiceWorkerRegistration.prototype.showNotification = async (title, o) => { self.shown.push({ title, ...o }); }; });
  const reg = new Promise((r) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => e.registrations[0] && r(e.registrations[0].registrationId)));
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(URL_).origin, registrationId: await reg, data: JSON.stringify(m) });
  await until(() => sw.evaluate(() => self.shown.length === 1), 'the notification is shown');
  const n = await sw.evaluate(() => self.shown[0]);
  assert.match(n.title, /Anthony Davis/); assert.equal(n.data.url, m.notification.navigate);
  await page.evaluate((u) => { location.href = u; }, m.notification.navigate);
  await page.locator('.newsflash').waitFor();
  assert.match(await page.locator('.newsflash h1').textContent(), /Anthony Davis/);
  assert.equal(await page.getByRole('link', { name: 'Read it at Yahoo Sports' }).getAttribute('href'), 'https://sports.yahoo.com/nba/x.html');
  if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: process.env.SHOTS + '/flash.png' }); }
  await page.getByRole('button', { name: 'That’s all I needed' }).click();
  await page.locator('.slot.top .feed').waitFor();
  assert.ok(!page.url().includes('#'));

  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: 'Turn off' }).click();
  await until(() => saved().on === false && !saved().endpoint, 'the address is taken back');
  assert.deepEqual(errors, []); assert.deepEqual(outside, []);
});

test('an unconnected device says so, and the key can be copied from a connected one', async (b) => {
  const hub = hubWithCards();
  const one = await open(b, { hub });
  await one.ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  await one.page.getByRole('button', { name: 'Use defaults' }).click();
  await one.page.locator('.strip').click();
  await one.page.locator('#gh-repo').fill('me/defence-data');
  await one.page.locator('#gh-key').fill(TOKEN);
  await one.page.getByRole('button', { name: 'Connect', exact: true }).click();
  await one.page.locator('h3', { hasText: 'Synced' }).waitFor();
  await one.page.locator('.topbar .syncmark.ok').waitFor();
  await one.page.getByText('Only this device so far').waitFor();
  await one.page.getByRole('button', { name: 'Copy key' }).click();
  await one.page.getByRole('button', { name: 'Copied' }).waitFor();
  assert.equal(await one.page.evaluate(() => navigator.clipboard.readText()), TOKEN);
  await one.page.locator('.tabs .tab').first().click();
  await one.page.locator('.slot.top .feed').waitFor();
  assert.equal(await one.page.locator('.strip').count(), 0);
  await one.page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await until(() => Object.keys(hub.docs('app/state.json')).some((k) => k.startsWith('state/device-')), 'the first device is listed');

  const two = await open(b, { hub, device: H.DESKTOP });
  await connect(two.page);
  await two.page.locator('.rail .syncmark.ok').click();
  await two.page.locator('.device').nth(1).waitFor();
  assert.match(await two.page.locator('.device').nth(1).innerText(), /Used in the last few minutes/);
});

test('a wrong key and a public repository are both refused, in words', async (b) => {
  const { page } = await open(b, { hub: hubWithCards() });
  await connect(page, 'github_pat_' + 'b'.repeat(40));
  assert.match(await page.locator('.connect .err').textContent(), /key/i);
  const open2 = fakeGitHub({ repo: 'me/defence-data', isPrivate: false });
  const p2 = await open(b, { hub: open2 });
  await connect(p2.page);
  assert.match(await p2.page.locator('.connect .err').textContent(), /public/i);
  assert.deepEqual(open2.puts, []);
});

test('a rating made offline is sent after the app is reopened online', async (b) => {
  const hub = hubWithCards();
  const { ctx, page } = await open(b, { hub });
  await connect(page);
  await until(() => hub.calls.length > 2, 'connected');
  await page.getByRole('button', { name: 'Use defaults' }).click();
  await page.locator('.slot.top .feed').waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready);
  hub.fail = 'network';
  await H.swipe(page, 'left');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.waitForTimeout(300);
  assert.ok(!Object.values(hub.docs('app/ratings.json') || {}).some((r) => r.r === 'slop'));
  await page.close();
  hub.fail = null;
  const again = await ctx.newPage();
  await again.goto(URL_);
  await again.locator('.frame').waitFor();
  await until(() => Object.values(hub.docs('app/ratings.json') || {}).some((r) => r.r === 'slop'), 'the offline rating is sent', 40000);
});

test('the Shortcut landing in an unconnected iPhone Safari points at the icon', async (b) => {
  const { page } = await open(b, { hash: '#from-ios', ua: SAFARI });
  await page.locator('.caught').waitFor();
  assert.equal(await page.locator('.onb .chip').count(), 0);
});

const filter = process.argv[2];
const server = await serve();
const browser = await H.launch();
let failed = 0;
for (const t of tests) {
  if (filter && !t.name.includes(filter)) continue;
  const t0 = Date.now();
  try { await t.fn(browser); console.log(`ok   ${t.name} (${Date.now() - t0} ms)`); } catch (e) {
    failed++; console.log(`FAIL ${t.name}\n     ${String(e.stack).split('\n').slice(0, 8).join('\n     ')}`);
    let i = 0; for (const c of browser.contexts()) await c.pages()[0]?.screenshot({ path: `/tmp/site-fail-${i++}.png` }).catch(() => {});
  }
  for (const c of browser.contexts()) await c.close();
}
await browser.close(); server.kill();
process.exit(failed ? 1 : 0);

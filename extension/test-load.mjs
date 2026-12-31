// Loads the extension in a real Chromium and exercises it against stub pages.
// Not part of `npm test`. Needs Playwright with its Chromium, and openssl:
//
//   node extension/test-load.mjs
//
// x.com itself is never contacted: Chromium is told to resolve x.com, twitter.com
// and a look-alike (fox.com) to a local HTTPS server that serves stub pages. So this
// proves the manifest loads, the rules install and the redirects fire in a browser;
// it proves nothing about X's real markup (the stub post page is our own guess at it).
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) {
  try { ({ chromium } = createRequire('/opt/node-tools/')('playwright')); } catch (e2) { console.error('Playwright is not installed: npm i -D playwright && npx playwright install chromium'); process.exit(2); }
}
const EXT = path.dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(path.join(tmpdir(), 'defence-ext-'));
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  [' + detail + ']' : ''}`); };

// Stub "X": a post page shaped like our understanding of X's markup, anything else a plain page.
const postPage = `<!doctype html><title>post</title><body>
<header role="banner"><nav aria-label="Primary">
  <a href="/home" data-testid="AppTabBar_Home_Link" id="nav-home">Home</a>
  <a href="/explore" data-testid="AppTabBar_Explore_Link" id="nav-explore">Explore</a>
  <a href="/notifications" data-testid="AppTabBar_Notifications_Link" id="nav-notif">Notifications</a>
  <a href="/messages" data-testid="AppTabBar_DirectMessage_Link" id="nav-dm">Messages</a></nav></header>
<main><div data-testid="primaryColumn"><div aria-label="Timeline: Conversation"><div id="box" style="position:relative;min-height:5000px">
  <div data-testid="cellInnerDiv" id="post" style="position:absolute;width:100%;transform:translateY(0px)"><article data-testid="tweet" style="display:block;height:300px">The post</article></div>
  <div data-testid="cellInnerDiv" id="reply" style="position:absolute;width:100%;transform:translateY(300px)"><article data-testid="tweet" style="display:block;height:200px">A reply</article></div>
  <div data-testid="cellInnerDiv" id="more-head" style="position:absolute;width:100%;transform:translateY(500px)"><h2 role="heading" aria-level="2"><span>Discover more</span><span>Sourced from across X</span></h2></div>
  <div data-testid="cellInnerDiv" id="more-1" style="position:absolute;width:100%;transform:translateY(560px)"><article data-testid="tweet" style="display:block;height:300px">Bait 1</article></div>
</div></div></div>
<div data-testid="sidebarColumn"><aside aria-label="Relevant people" id="people">Author</aside>
  <section aria-labelledby="t" id="trends"><h2 id="t">What's happening</h2><div data-testid="trend">Trend</div></section>
  <aside aria-label="Who to follow" id="wtf">Who to follow</aside></div></main>
<script>setTimeout(() => { const d = document.createElement('div'); d.dataset.testid = 'cellInnerDiv'; d.id = 'more-2';
  d.style.cssText = 'position:absolute;width:100%;transform:translateY(860px)'; d.innerHTML = '<article data-testid="tweet">Bait 2, added later</article>';
  document.getElementById('box').appendChild(d); }, 400);</script></body>`;
const seen = [];
function xHandler(req, res) {
  seen.push(`${req.headers.host}${req.url}`);
  const p = new URL(req.url, 'https://x').pathname;
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(/\/status\/\d+/.test(p) ? postPage : `<!doctype html><title>stub ${p}</title><h1 id="stub">stub ${p}</h1>`);
}
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=x.com',
  '-keyout', path.join(tmp, 'k.pem'), '-out', path.join(tmp, 'c.pem')], { stdio: 'ignore' });
const xs = https.createServer({ key: readFileSync(path.join(tmp, 'k.pem')), cert: readFileSync(path.join(tmp, 'c.pem')) }, xHandler);
const app = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Defence app</title><h1 id="app">app</h1>'); });
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const XP = await listen(xs), AP = await listen(app);
const APP = `http://localhost:${AP}/`;
const X = (host, p) => `https://${host}:${XP}${p}`;

let ctx, code = 1;
try {
  ctx = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
    channel: 'chromium', headless: true, ignoreHTTPSErrors: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server', '--ignore-certificate-errors',
      '--host-resolver-rules=MAP x.com 127.0.0.1, MAP *.x.com 127.0.0.1, MAP x.com. 127.0.0.1, MAP twitter.com 127.0.0.1, MAP *.twitter.com 127.0.0.1, MAP fox.com 127.0.0.1'],
  });
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });
  const id = new URL(sw.url()).host;
  check('service worker registered', sw.url().endsWith('/background.js'), sw.url());
  console.log('      Chromium ' + ctx.browser()?.version());
  const man = await sw.evaluate(() => chrome.runtime.getManifest());
  check('manifest accepted as MV3', man.manifest_version === 3 && man.version === '1.4.0');

  // Errors and warnings as chrome://extensions reports them.
  const ep = await ctx.newPage();
  await ep.goto('chrome://extensions/');
  const info = await ep.evaluate((eid) => new Promise((r) => chrome.developerPrivate.getExtensionInfo(eid, r)), id).catch((e) => ({ unavailable: String(e) }));
  if (info.unavailable) console.log('SKIP  chrome://extensions error list not readable: ' + info.unavailable);
  else check('no manifest errors or install warnings', !info.manifestErrors.length && !info.installWarnings.length, JSON.stringify([info.manifestErrors, info.installWarnings]));

  // Options page: opened on install; set the app address through the real UI.
  const op = await ctx.newPage();
  await op.goto(`chrome-extension://${id}/options.html`);
  check('nothing is redirected before an app address is set', (await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules())).length === 0);
  await op.fill('#appUrl', 'https://x.com/home'); await op.click('#save');
  check('options refuse an X address as the app address', /not one on X/.test(await op.textContent('#status')));
  await op.fill('#appUrl', APP); await op.click('#save');
  await op.waitForFunction(() => /Saved/.test(document.getElementById('status').textContent));
  await sw.evaluate(async () => { for (let i = 0; i < 50; i++) { if ((await chrome.storage.local.get('dnrActive')).dnrActive) return; await new Promise((r) => setTimeout(r, 100)); } });
  const rules = await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
  check('dynamic network rules installed', rules.length >= 12, rules.length + ' rules');
  const bad = await sw.evaluate(async (rs) => { const out = []; for (const r of rs) { const s = await chrome.declarativeNetRequest.isRegexSupported({ regex: r.condition.regexFilter, isCaseSensitive: false }); if (!s.isSupported) out.push(r.id + ':' + s.reason); } return out; }, rules);
  check('every rule regex is accepted by the browser', bad.length === 0, bad.join(','));
  const fallbackNote = await op.textContent('#engine');
  check('options page reports the fast path as active', fallbackNote === '', fallbackNote);

  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  const go = async (url) => { await page.goto(url, { waitUntil: 'load' }).catch(() => {}); await page.waitForTimeout(250); return page.url(); };
  const counts = () => sw.evaluate(() => chrome.storage.local.get(['count', 'todayCount']));
  const served = (s) => seen.some((x) => x.includes(s));

  // Top-level navigations to feeds: redirected, and X is never even requested.
  for (const [host, p, marker] of [['x.com', '/home', 'home'], ['x.com', '/', 'home'], ['twitter.com', '/explore', 'explore'], ['x.com', '/notifications', 'notifications'],
    ['x.com', '/i/bookmarks', 'other'], ['x.com', '/hashtag/ai', 'explore'], ['mobile.twitter.com', '/Home?lang=en', 'home'], ['pro.x.com', '/', 'home'], ['x.com', '/karpathy', 'other']]) {
    seen.length = 0;
    const at = await go(X(host, p));
    check(`${host}${p} -> app #from-x-${marker}`, at === `${APP}#from-x-${marker}` && seen.length === 0, `${at}; requests to stub X: ${seen.length}`);
    await page.waitForTimeout(3100); // the counter ignores repeats within 3 s in one tab
  }
  const c1 = await counts();
  check('each interception counted once', c1.count === 9 && c1.todayCount === 9, JSON.stringify(c1));

  // Trailing-dot host.
  seen.length = 0;
  const dot = await go(X('x.com.', '/home'));
  check('x.com./home (trailing-dot host) -> app', dot === `${APP}#from-x-home`, `${dot}; requests to stub X: ${seen.length}${seen.length ? ' (fallback path, not the network rule)' : ''}`);
  await page.waitForTimeout(3100);

  // A single post loads; the look-alike host is left alone.
  const post = X('x.com', '/karpathy/status/123');
  check('single post loads', (await go(post)) === post && await page.locator('#post').count() === 1);
  const fox = X('fox.com', '/home');
  check('fox.com/home is left alone', (await go(fox)) === fox && await page.locator('#stub').count() === 1);
  check('allowed pages load: /messages', (await go(X('x.com', '/messages'))) === X('x.com', '/messages'));
  check('allowed pages load: /i/flow/login', (await go(X('x.com', '/i/flow/login'))) === X('x.com', '/i/flow/login'));
  const c2 = await counts();
  check('allowed pages are not counted', c2.count === 10, JSON.stringify(c2));

  // Content script on the stub post page.
  await go(post); await page.waitForTimeout(900);
  const vis = (sel) => page.locator(sel).isVisible();
  check('post page: the post and replies stay visible', await vis('#post') && await vis('#reply') && await vis('#nav-dm') && await vis('#people'));
  check('post page: Home/Explore/Notifications links hidden', !(await vis('#nav-home')) && !(await vis('#nav-explore')) && !(await vis('#nav-notif')));
  check('post page: trends and who-to-follow hidden', !(await vis('#trends')) && !(await vis('#wtf')));
  check('post page: "Discover more" and what follows hidden, incl. cells added later', !(await vis('#more-head')) && !(await vis('#more-1')) && !(await vis('#more-2')));
  const h = await page.evaluate(() => document.getElementById('box').getBoundingClientRect().height);
  check('post page: conversation height capped at the heading', h === 500, h + 'px');
  check('content script raised no page errors', errors.length === 0, errors.join(' | '));

  // In-page (pushState) navigation from the post to /home: no network request, still redirected.
  seen.length = 0;
  await page.evaluate(() => history.pushState({}, '', '/home'));
  await page.waitForURL(`${APP}#from-x-home`, { timeout: 5000 }).catch(() => {});
  check('pushState to /home on a post page -> app', page.url() === `${APP}#from-x-home`, page.url());
  const c3 = await counts();
  check('pushState interception counted once', c3.count === 11, JSON.stringify(c3));
  await page.waitForTimeout(3100);
  await go(post);
  await page.evaluate(() => history.pushState({}, '', '/karpathy/status/456'));
  await page.waitForTimeout(600);
  check('pushState to another post is left alone', page.url() === X('x.com', '/karpathy/status/456'));

  // Options: clean-up switch, profiles, search, pause, master switch.
  const toggle = async (sel, on) => { await op.setChecked(sel, on); await op.waitForTimeout(500); };
  await toggle('#cleanPosts', false);
  await go(post); await page.waitForTimeout(500);
  check('clean-up switch off: post page untouched', await vis('#nav-home') && await vis('#more-1') && await vis('#trends'));
  await toggle('#cleanPosts', true);
  await toggle('#allowProfiles', true);
  check('profiles allowed: /karpathy loads', (await go(X('x.com', '/karpathy'))) === X('x.com', '/karpathy'));
  check('profiles allowed: /i/bookmarks still redirected', (await go(X('x.com', '/i/bookmarks'))) === `${APP}#from-x-other`);
  await toggle('#allowProfiles', false);
  await toggle('#allowSearch', true);
  check('search allowed: /search?q=ai loads', (await go(X('x.com', '/search?q=ai'))) === X('x.com', '/search?q=ai'));
  await toggle('#allowSearch', false);

  await op.click('#pause'); await op.waitForTimeout(600);
  check('pause: network rules removed', (await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules())).length === 0);
  check('pause: /home loads', (await go(X('x.com', '/home'))) === X('x.com', '/home'));
  await go(post);
  await page.evaluate(() => history.pushState({}, '', '/home')); await page.waitForTimeout(800);
  check('pause: pushState to /home is left alone', page.url() === X('x.com', '/home'));
  await go(post); await page.waitForTimeout(500);
  check('pause: post page untouched', await vis('#nav-home') && await vis('#more-1'));
  await sw.evaluate(() => chrome.storage.local.set({ pausedUntil: 0 })); await op.waitForTimeout(600);
  check('pause over: /home redirected again', (await go(X('x.com', '/home'))) === `${APP}#from-x-home`);
  await toggle('#enabled', false);
  check('master switch off: rules removed and /home loads', (await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules())).length === 0 && (await go(X('x.com', '/home'))) === X('x.com', '/home'));
  await toggle('#enabled', true);

  // Fallback: with the network rules gone but the extension on, the navigation handler still redirects.
  await sw.evaluate(async () => { const r = await chrome.declarativeNetRequest.getDynamicRules(); await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: r.map((x) => x.id) }); await chrome.storage.local.set({ dnrActive: false }); });
  await page.waitForTimeout(3100);
  await page.goto(X('x.com', '/explore')).catch(() => {});
  await page.waitForURL(`${APP}#from-x-explore`, { timeout: 5000 }).catch(() => {});
  check('fallback without network rules: /explore -> app', page.url() === `${APP}#from-x-explore`, page.url());

  if (!info.unavailable) {
    const after = await ep.evaluate((eid) => new Promise((r) => chrome.developerPrivate.getExtensionInfo(eid, r)), id);
    check('no runtime errors logged against the extension', after.runtimeErrors.length === 0, JSON.stringify(after.runtimeErrors.map((e) => e.message)));
  }
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  code = failed ? 1 : 0;
} catch (e) {
  console.error('ABORTED: ' + (e && e.stack || e));
} finally {
  if (ctx) await ctx.close().catch(() => {});
  xs.close(); app.close();
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(code);

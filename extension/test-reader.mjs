// Runs the X reader in a real Chromium against a stub X and a stub GitHub: node extension/test-reader.mjs
// Neither x.com nor api.github.com is contacted. The stub pages copy the shape of X's November 2026
// pages as we understand them, so this proves the plumbing, not that the live site still looks so.
// Takes about two minutes, because the reader's pauses are real. Not part of `npm test`.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import https from 'node:https';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { ({ chromium } = createRequire('/opt/node-tools/')('playwright')); }
const tmp = mkdtempSync(path.join(tmpdir(), 'defence-read-'));
// Playwright keeps every tab "visible", but a person's browser never draws a background tab. This copy
// of the extension starts each page the way such a tab is: hidden, and no frame ever arrives.
const EXT = path.join(tmp, 'ext');
cpSync(path.dirname(fileURLToPath(import.meta.url)), EXT, { recursive: true });
writeFileSync(path.join(EXT, 'reader-hook.js'), `if (!window.__defenceHook) { Object.defineProperty(document, 'hidden', { get: () => true }); window.requestAnimationFrame = () => 1; }\n${readFileSync(path.join(EXT, 'reader-hook.js'), 'utf8')}`);
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  [' + detail + ']' : ''}`); };
const NOW = Date.now();
const post = (id, who, text, more = {}) => ({ __typename: 'Tweet', rest_id: id, core: { user_results: { result: { core: { screen_name: who, name: who } } } }, details: { full_text: text, created_at_ms: NOW - 3600000 }, counts: { favorite_count: 5 }, ...more });
const body = (tweets) => ({ data: { user: { timeline: { instructions: [{ __typename: 'TimelineAddEntries', entries: tweets.map((result) => ({ entry_id: `tweet-${result.rest_id}`, content: { __typename: 'TimelineTimelineItem', content: { tweet_results: { result } } } })) }] } } } });
const reply = (id, to) => ({ reply_to_results: { result: post(to, 'alice_a', 'x') } });
const root = post('2071001', 'alice_a', 'A long first part with a real point in it. '.repeat(6));
const second = post('2071002', 'alice_a', 'The second part of the thread.', reply('2071002', '2071001'));
const PAGES = {
  '/home': [post('2070001', 'stranger', 'Something from the home page that is long enough to keep.')],
  '/alice_a': [root], '/alice_a/with_replies': [root, second], '/alice_a/status/2071001': [root, second, post('2071003', 'alice_a', 'And the last part.', reply('2071003', '2071002'))],
  '/bob_b/with_replies': [post('2072005', 'zed', 'What bob answers.'), post('2072006', 'bob_b', 'My answer to zed.', { reply_to_results: { result: { rest_id: '2072005', core: { user_results: { result: { core: { screen_name: 'zed', name: 'z' } } } } } } })],
};
let refuse = false; let older = 0; let homeAsks = 0; let latestAsks = 0; let hidden = null; const visits = [];
// Written into the page by a script that removes itself, as X's streamed pages do.
const embedded = (tweets) => `<script>window.$R=[{next(){}}];$R[0].next({kind:"n",value:${JSON.stringify(JSON.stringify(body(tweets))).replace(/</g, '\\x3C')}});document.currentScript.remove()</script>`;
function x(req, res) {
  const p = new URL(req.url, 'https://x.com').pathname;
  if (p.includes('/HomeLatestTimelineQuery')) { latestAsks++; res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body(Array.from({ length: 50 }, (_, i) => post(`2050${latestAsks}${100 + i}`, 'followed', `Following post ${latestAsks} ${i} that is long enough to be kept.`))))); return; }
  if (p.includes('/HomeTimelineOlder')) { homeAsks++; hidden = req.url.includes('hidden=true'); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body(Array.from({ length: 90 }, (_, i) => post(`2060${homeAsks}${100 + i}`, 'stranger', `Home post ${homeAsks} ${i} that is long enough to be kept.`))))); return; }
  if (p.includes('/UserTweetsOlder')) { older++; res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body(older > 2 ? [] : [post(`205000${older}`, 'alice_a', `An older post, page ${older}, from while the computer was off.`, { details: { full_text: `An older post, page ${older}, from while the computer was off.`, created_at_ms: NOW - older * 40 * 3600000 } })]))); return; }
  if (p.startsWith('/i/api/graphql/')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body([post('2072001', 'bob_b', 'Loaded after the page, by fetch.')]))); return; }
  if (p === '/favicon.ico') { res.writeHead(404); res.end(); return; }
  if (req.headers.host === 'me.github.io') { res.writeHead(200); res.end('app'); return; }
  visits.push(p);
  res.writeHead(refuse ? 403 : 200, { 'content-type': 'text/html' });
  res.end(`<!doctype html><title>stub</title><body><nav><a aria-label="Profile" href="/me">me</a></nav>${PAGES[p]?.length ? embedded(PAGES[p]) : ''}${p === '/home' ? '<div role="tablist"><div role="tab" aria-selected="true">For you</div><div role="tab" aria-selected="false">Following</div><div role="tab">A list</div></div><script>{ let due = false; let op = "HomeTimelineOlder"; const go = () => fetch("/i/api/graphql/abc/" + op + "?v=1&hidden=" + document.hidden); const T = [...document.querySelectorAll("[role=tab]")]; T.forEach((t, k) => t.addEventListener("click", () => { T.forEach((x) => x.setAttribute("aria-selected", String(x === t))); op = k === 1 ? "HomeLatestTimelineQuery" : k === 0 ? "HomeTimelineOlder" : "ListTimeline"; go(); })); addEventListener("scroll", () => { if (due) return; due = true; requestAnimationFrame(() => { due = false; go(); }); }); }</script>' : ''}${p === '/alice_a' ? '<script>addEventListener("scroll", () => fetch("/i/api/graphql/abc/UserTweetsOlder?v=1"))</script>' : ''}${p === '/bob_b' ? '<script>fetch("/i/api/graphql/abc/UserTweets?v=1")</script>' : ''}</body>`);
}
const files = { 'app/state.json': JSON.stringify({ v: 1, docs: { 'state/profile': { accounts: [{ handle: 'alice_a' }, { handle: 'bob_b' }, { handle: 'muted_m', muted: true }] } } }), 'scans/latest.json': '{"old":true}' };
let isPrivate = true; const badKeys = [];
function gh(req, res) {
  let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => {
    const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (!/^Bearer github_pat_/.test(req.headers.authorization || '')) { badKeys.push(req.url); return json(401, {}); }
    const p = decodeURIComponent(new URL(req.url, 'https://a').pathname).replace('/repos/me/defence-data', '');
    if (p === '') return json(200, { private: isPrivate, full_name: 'me/defence-data' });
    const f = p.replace('/contents/', '');
    if (req.method === 'PUT') {
      const b = JSON.parse(raw);
      if (files[f] && b.sha !== `sha-${files[f].length}`) return json(409, {});
      files[f] = Buffer.from(b.content, 'base64').toString(); return json(200, {});
    }
    if (f === 'scans') return json(200, Object.keys(files).filter((k) => k.startsWith('scans/')).map((k) => ({ path: k, sha: `sha-${files[k].length}` })));
    if (!files[f]) return json(404, {});
    res.writeHead(200); res.end(files[f]);
  });
}
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=x.com', '-keyout', `${tmp}/k.pem`, '-out', `${tmp}/c.pem`], { stdio: 'ignore' });
const tls = { key: readFileSync(`${tmp}/k.pem`), cert: readFileSync(`${tmp}/c.pem`) };
const listen = async (h) => { const s = https.createServer(tls, h); await new Promise((r) => s.listen(0, '127.0.0.1', r)); return s; };
const xs = await listen(x), gs = await listen(gh);
let ctx;
try {
  ctx = await chromium.launchPersistentContext(`${tmp}/p`, { channel: 'chromium', headless: true, ignoreHTTPSErrors: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server', '--ignore-certificate-errors',
      `--host-resolver-rules=MAP x.com 127.0.0.1:${xs.address().port}, MAP api.github.com 127.0.0.1:${gs.address().port}, MAP me.github.io 127.0.0.1:${xs.address().port}`] });
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });
  const op = await ctx.newPage();
  const errors = []; op.on('pageerror', (e) => errors.push(String(e)));
  await op.goto(`chrome-extension://${new URL(sw.url()).host}/options.html`);
  await op.fill('#appUrl', 'https://me.github.io/Defence/'); await op.click('#save');
  await op.waitForFunction(() => document.getElementById('repo').value === 'me/defence-data');
  check('the private repository is filled in from the app address', true);
  check('nothing can be read before a key is saved', await op.isDisabled('#readNow') && await op.isDisabled('#readOn'));
  const [login] = await Promise.all([ctx.waitForEvent('page'), op.click('#signIn')]);
  await login.waitForURL('https://x.com/login'); await login.goto('https://x.com/home');
  check('signing in: X’s pages load, no redirect', login.url() === 'https://x.com/home', login.url());
  await login.close(); visits.length = 0;
  await sw.evaluate(() => chrome.storage.local.set({ pausedUntil: 0 }));
  isPrivate = false;
  await op.fill('#key', 'github_pat_' + 'a'.repeat(30)); await op.click('#connect');
  await op.waitForFunction(() => /public/.test(document.getElementById('readerStatus').textContent));
  check('a public repository is refused', await op.isDisabled('#readNow'));
  isPrivate = true; await op.click('#connect');
  await op.waitForFunction(() => /Connected/.test(document.getElementById('readerStatus').textContent));
  check('connecting turns the daily reads on', await op.isChecked('#readOn'));
  check('the key is not in storage that X pages can reach', !JSON.stringify(await sw.evaluate(() => chrome.storage.local.get(null))).includes('github_pat_'));
  check('no read has started by itself', visits.length === 0);
  // As if the computer had been off since four days ago.
  await sw.evaluate((t) => chrome.storage.local.set({ lastRead: { alice_a: t } }), NOW - 96 * 3600000);
  const t0 = Date.now();
  await op.click('#readNow');
  await op.waitForFunction(() => /Reading/.test(document.getElementById('readerStatus').textContent), null, { timeout: 20000 });
  // While it reads, the person's own tab is still sent to Defence.
  const own = await ctx.newPage(); await own.goto('https://x.com/home').catch(() => {});
  check('the person’s own visit to X home still goes to Defence', own.url().includes('#from-x-home'), own.url());
  await own.goto('https://x.com/alice_a/status/2071001').catch(() => {}); await own.waitForTimeout(500);
  const ownVisits = 1;
  await op.waitForFunction(() => /^Read |stopped|not finish/.test(document.getElementById('readerStatus').textContent), null, { timeout: 200000 });
  console.log(`      ${await op.textContent('#readerStatus')} [${Math.round((Date.now() - t0) / 1000)} s]`);
  check('pages visited: home for each tab, both accounts, the thread', visits.length === 7 + ownVisits && visits.includes('/alice_a/status/2071001') && !visits.includes('/muted_m'), visits.join(' '));
  const scan = JSON.parse(files['scans/latest.json']); const posts = JSON.parse(files['scans/posts.json'] || '{"docs":{}}').docs;
  check('the scan is complete and marked as read here', scan.status === 'ok' && scan.auth === 'ok' && scan.source === 'browser', JSON.stringify([scan.status, scan.auth]));
  check('the thread is one entry with three parts', posts['posts/x2071001']?.parts === 3, JSON.stringify(posts['posts/x2071001']));
  check('after four days off it goes back past the first screen', !!posts['posts/x2050001'] && !!posts['posts/x2050002'] && scan.accounts[0].gap === true, `${older} asks`);
  check('a post X loaded by fetch is there too', posts['posts/x2072001']?.text === 'Loaded after the page, by fetch.');
  check('a reply comes with the post it answers', posts['posts/x2072006']?.kind === 'reply' && posts['posts/x2072006'].context?.[0]?.text === 'What bob answers.', JSON.stringify(posts['posts/x2072006']));
  check('250 home page posts are kept for choosing, not shown unasked', scan.home.posts.length === 250 && !posts['posts/x2070001'], `${scan.home.posts.length} posts, ${homeAsks} asks, hidden ${hidden}`);
  const share = (f, who) => scan.home.posts.filter((q) => q.feed === f && q.author === who).length;
  check('half are from For you and half from Following, each labelled by what X returned', share('foryou', 'stranger') === 125 && share('following', 'followed') === 125 && homeAsks <= 3 && latestAsks <= 4, JSON.stringify([share('foryou', 'stranger'), share('following', 'followed'), homeAsks, latestAsks, scan.reader]));
  check('and that was in a hidden tab, where nothing is drawn', hidden === true, String(hidden));
  check('the earlier scan became previous.json', files['scans/previous.json'] === '{"old":true}');
  check('the app’s status file says so', JSON.parse(files['scans/status.json']).docs['reader/x'].by === 'browser' && JSON.parse(files['scans/status.json']).docs['reader/x'].read === 2);
  check('the reader’s tab is closed and its rules are gone', ctx.pages().every((p) => p === op || p === own || !p.url().includes('x.com')) && await sw.evaluate(async () => !(await chrome.scripting.getRegisteredContentScripts()).length && !(await chrome.declarativeNetRequest.getSessionRules()).length));

  refuse = true; visits.length = 0;
  await op.click('#readNow');
  await op.waitForFunction(() => /403/.test(document.getElementById('readerStatus').textContent), null, { timeout: 60000 });
  check('when X refuses, it stops after one page and says so', visits.length === 1 && JSON.parse(files['scans/latest.json']).status === 'blocked', visits.join(' '));
  check('posts already saved survive a refused read', Object.keys(JSON.parse(files['scans/posts.json']).docs).length >= 2);
  await op.click('#readNow');
  await op.waitForFunction(() => /two reads/.test(document.getElementById('readerStatus').textContent), null, { timeout: 10000 });
  check('a third read in a day is declined', visits.length === 1);
  check('every GitHub request carried the key', badKeys.length === 0);
  check('no page errors in the options page', errors.length === 0, errors.join(' | '));
  if (process.env.SHOT) { await op.setViewportSize({ width: 620, height: 900 }); await op.locator('#reader').screenshot({ path: process.env.SHOT }); }
} catch (e) { failed++; console.error('ABORTED: ' + (e && e.stack || e)); } finally {
  if (ctx) await ctx.close().catch(() => {}); xs.close(); gs.close(); rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);

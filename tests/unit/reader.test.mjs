import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SHARED } from '../../tools/build-extension.mjs';
import { createReader, absorb, bothTabs, finish, github, guessRepo, isDue, longestUnread, mayRead, nextAllowed, parseRepo, plan, reachesBack, readPage, save, sinceHours } from '../../extension/reader.js';
import { fillLinks } from '../../pipeline/x/links.mjs';
import { addPages } from '../../pipeline/pages.mjs';
import { assembleAccount, missingContext } from '../../pipeline/x/assemble.mjs';
import { extractPage } from '../../pipeline/x/scan.mjs';

const H = 3600000; const NOW = Date.UTC(2026, 11, 29, 12);
const P = (id, author, hoursAgo, more = {}) => ({ id, author, authorName: author, text: `post ${id}`, createdAt: NOW - hoursAgo * H, conversationId: id, url: `https://x.com/${author}/status/${id}`, urls: [], isReply: false, metrics: {}, ...more });

test('the extension carries exact copies of the shared reader code (npm run ext)', () => {
  for (const f of SHARED) assert.equal(readFileSync(new URL(`../../extension/lib/${f}`, import.meta.url), 'utf8'), readFileSync(new URL(`../../pipeline/${f}`, import.meta.url), 'utf8'), f);
});

test('reads: at most two in 22 hours, one due after eleven, however long the computer was off', () => {
  assert.equal(isDue([], NOW), true);
  assert.equal(isDue([NOW - 10 * H], NOW), false);
  assert.equal(isDue([NOW - 11 * H], NOW), true);
  assert.equal(isDue([NOW - 21 * H, NOW - 11 * H], NOW), false);
  assert.equal(isDue([NOW - 23 * H, NOW - 11 * H], NOW), true);
  assert.equal(isDue([NOW - 90 * H], NOW), true);
  assert.equal(mayRead([NOW - H, NOW - 2 * H], NOW), false);
  assert.equal(nextAllowed([NOW - H, NOW - 2 * H], NOW), NOW + 20 * H);
  assert.equal(nextAllowed([NOW - H], NOW), NOW);
});

test('catching up: back to the last good read, never less than 30 hours or more than 30 days', () => {
  assert.equal(sinceHours(undefined, NOW), 30);
  assert.equal(sinceHours(NOW - 12 * H, NOW), 30);
  assert.equal(sinceHours(NOW - 72 * H, NOW), 73);
  assert.equal(sinceHours(NOW - 900 * H, NOW), 720);
  const since = NOW - 72 * H;
  assert.equal(reachesBack([P('1', 'a', 1), P('2', 'a', 900)], 'a', since), false, 'one old post may be the pinned one');
  assert.equal(reachesBack([P('1', 'a', 1), P('2', 'a', 900), P('3', 'A', 80)], 'a', since), true);
  assert.equal(reachesBack([P('2', 'b', 900), P('3', 'b', 80)], 'a', since), false);
});

test('a page answers with a reason to stop, or none', () => {
  const settled = (o) => readPage([{ kind: 'settled', page: 'https://x.com/a', status: 200, session: true, ...o }], 'posts');
  assert.deepEqual([settled({}).stop, settled({}).session, settled({}).settled], [null, true, true]);
  assert.equal(settled({ status: 403 }).stop, 'blocked');
  assert.equal(settled({ status: 429 }).stop, 'rate-limited');
  assert.equal(settled({ session: false, prompt: true }).stop, 'auth');
  assert.equal(settled({ page: 'https://x.com/i/flow/login' }).stop, 'auth');
  const fetched = (op, kind) => readPage([{ kind: 'fetched', page: 'https://x.com/a', url: `https://x.com/i/api/graphql/x/${op}`, status: 429, text: '' }], kind).stop;
  assert.equal(fetched('UserTweets', 'posts'), 'rate-limited');
  assert.equal(fetched('HomeTimeline', 'posts'), null, 'other requests of the page are not looked at');
  assert.equal(fetched('HomeTimeline', 'home'), 'rate-limited');
});

test('a read: home, two pages an account, then its threads; a partial one keeps what it has', () => {
  const handles = ['alice', 'bob'];
  let run = { startedAt: NOW, handles, steps: plan(handles), i: 0, posts: {}, back: { alice: 100, bob: 30 }, last: { alice: NOW - 99 * H } };
  assert.equal(run.steps.length, 6);
  assert.deepEqual(run.steps.slice(0, 2).map((s) => s.tab), ['foryou', 'following'], 'both home tabs, every read');
  const page = (posts, stop = null) => ({ posts, stop, session: true, settled: true });
  run = absorb(run, run.steps[0], page([P('9', 'zed', 1), P('8', 'Alice', 1)]), NOW);
  run = absorb(run, run.steps[1], page([]), NOW);
  run = absorb(run, run.steps[2], page([P('1', 'alice', 90), P('5', 'alice', 200)]), NOW);
  const next = P('2', 'alice', 89, { isReply: true, inReplyToId: '1', inReplyToUser: 'alice', conversationId: '1' });
  run = absorb(run, run.steps[3], page([P('1', 'alice', 90), next]), NOW);
  assert.equal(run.steps[4].url, 'https://x.com/alice/status/1', 'a thread from before the last 30 hours is still opened when catching up');
  assert.deepEqual(run.done, ['alice'], 'only a fully read account moves its last-read mark');
  run = absorb(run, run.steps[4], page([]), NOW);
  run = absorb(run, run.steps[5], page([], 'rate-limited'), NOW);
  const scan = finish(run, NOW);
  assert.deepEqual([scan.status, scan.auth, scan.source], ['rate-limited', 'ok', 'browser']);
  assert.deepEqual(scan.accounts.map((a) => [a.ok, a.posts.length, a.error]), [[true, 2, undefined], [false, 0, 'rate-limited']]);
  assert.equal(scan.accounts[0].gap, true);
  assert.deepEqual(scan.home.posts.map((p) => p.id), ['9'], 'the chosen accounts are not repeated from the home page');
  assert.equal(finish({ ...run, stop: 'closed' }, NOW).status, 'partial');
});

test('saving goes to a private repository only', async () => {
  const calls = [];
  const server = (priv) => async (url, init) => { calls.push([init.method || 'GET', url]); return { ok: true, status: 200, json: async () => (url.endsWith('/scans') ? [] : { private: priv }), text: async () => '{"docs":{}}' }; };
  const scan = { scannedAt: NOW, source: 'browser', status: 'ok', accounts: [] };
  await assert.rejects(save(github({ repo: 'a/b', key: 'k' }, server(false)), scan, NOW), /public/);
  assert.ok(calls.every(([m]) => m === 'GET'));
  await save(github({ repo: 'a/b', key: 'k' }, server(true)), scan, NOW);
  assert.deepEqual(calls.filter(([m]) => m === 'PUT').map(([, u]) => u.split('/').pop()), ['previous.json', 'posts.json', 'latest.json', 'status.json']);
  assert.ok(calls.every(([, u]) => u.startsWith('https://api.github.com/repos/a/b')));
  assert.equal(parseRepo('https://github.com/me/defence-data.git'), 'me/defence-data');
  assert.equal(parseRepo('nonsense'), null);
  assert.equal(guessRepo('https://me.github.io/Defence/'), 'me/defence-data');
  assert.equal(guessRepo('https://evil.example/me.github.io'), '');
});

test('links are opened once, for the browser’s scans only', async () => {
  const scan = { source: 'browser', accounts: [{ handle: 'a', ok: true, posts: [P('1', 'a', 1, { urls: ['https://example.org/x', 'https://x.com/b/status/2'] })] }, { handle: 'b', ok: false, posts: [] }] };
  const opened = [];
  const out = await fillLinks(scan, { now: NOW, expand: async (url) => { opened.push(url); return { url, canon: url, title: 'T', description: '', text: 'words', flags: [] }; } });
  assert.deepEqual(opened, ['https://example.org/x']);
  assert.equal(out.accounts[0].links[0].title, 'T');
  assert.equal(await fillLinks(out), null);
  assert.equal(await fillLinks({ ...scan, source: undefined }), null);
});

test('pages: words kept for good pages, nothing for refusals, thin pages or flagged candidates', async () => {
  const c = (url, flags = []) => ({ url, title: 't', flags });
  const long = 'word '.repeat(200);
  const pages = { 'https://a.example/1': { title: 'A', text: long, flags: [] }, 'https://a.example/2': { title: 'B', text: 'Accept cookies', flags: [] }, 'https://a.example/3': { title: '', text: '', flags: ['http-error'] } };
  const asked = [];
  const out = await addPages({ generatedAt: 1, candidates: [c('https://a.example/1'), c('https://a.example/2'), c('https://a.example/3'), c('https://a.example/4', ['snippet-injection']), c('https://a.example/5')] },
    { open: async (u) => { asked.push(u); if (!pages[u]) throw new Error('x'); return pages[u]; } });
  assert.deepEqual(out.candidates.map((x) => !!x.page), [true, false, false, false, false]);
  assert.ok(!asked.includes('https://a.example/4'));
  const story = `<title>S</title><body><div>Other headline</div><article><p>${'Real story. '.repeat(300)}</p></article><div>More headlines</div></body>`;
  const p = extractPage(story, { textMax: 5000 });
  assert.ok(p.text.startsWith('Real story') && !p.text.includes('headline') && p.text.length <= 5000 && p.text.length > 3000);
  assert.ok(extractPage(story).text.length <= 1500);
});

test('replies: what they answer is found, chained back, or opened when missing', () => {
  const re = (id, author, to, toUser, more) => P(id, author, 1, { isReply: true, inReplyToId: to, inReplyToUser: toUser, conversationId: '1', ...more });
  const all = [P('1', 'zed', 3), re('2', 'yan', '1', 'zed'), re('3', 'alice', '2', 'yan'), re('4', 'alice', '77', 'gone'), re('5', 'alice', '78', 'new', { context: [{ id: '78', author: 'new', text: 'Sent along', url: '' }] })];
  const acc = assembleAccount('alice', all, { now: NOW, sinceHours: 30 });
  const by = Object.fromEntries(acc.posts.map((p) => [p.id, (p.context || []).map((c) => c.author)]));
  assert.deepEqual(by, { 3: ['zed', 'yan'], 4: [], 5: ['new'] });
  assert.deepEqual(missingContext(all, 'alice').map((p) => p.id), ['4']);
  let run = { startedAt: NOW, handles: ['alice'], steps: plan(['alice']), i: 3, posts: {}, back: { alice: 30 }, last: {} };
  run = absorb(run, run.steps[3], { posts: all, stop: null, session: true }, NOW);
  assert.deepEqual(run.steps.slice(4).map((s) => [s.kind, s.url]), [['context', 'https://x.com/alice/status/4']]);
});

test('a computer that sleeps mid-read finishes every account when it wakes, and reads that page again', async () => {
  let t = 1.8e12, naps = 0; const kv = {}, visited = [], saved = {};
  const get = async (q) => Object.fromEntries(Object.entries(q).map(([k, d]) => [k, k in kv ? kv[k] : d]));
  let reader; const sender = { id: 'me', tab: { id: 7 } };
  const api = { storage: { local: { get, set: async (o) => { Object.assign(kv, structuredClone(o)); } } }, runtime: { id: 'me', getPlatformInfo: async () => ({}) },
    scripting: { registerContentScripts: async () => {}, unregisterContentScripts: async () => {} }, declarativeNetRequest: { updateSessionRules: async () => {} }, alarms: { create() {}, clear() {} },
    tabs: { create: async () => ({ id: 7 }), get: async () => ({}), remove: async () => {}, sendMessage: async () => {},
      update: async (id, { url }) => { visited.push(url.replace('https://x.com/', '')); if (visited.length === 4) naps = 1; reader.onMessage({ type: 'x-page', kind: 'settled', page: url, status: 200, session: true }, sender); } } };
  const gh = () => ({ check: async () => {}, shas: async () => ({}), text: async (p) => (p === 'app/state.json' ? JSON.stringify({ docs: { 'state/profile': { accounts: [{ handle: 'one' }, { handle: 'two' }, { handle: 'three' }] } } }) : null), put: async (p, x) => { saved[p] = JSON.parse(x); } });
  // Three hours pass during the third page: longer than a whole read may take awake.
  const wait = async (ms) => { t += naps ? 3 * 3600e3 : ms; naps = 0; };
  reader = createReader(api, { now: () => t, random: () => 0, wait, keys: { get: async () => ({ repo: 'a/b', key: 'k' }) }, gh });
  assert.equal(await reader.start(), 'started');
  for (let i = 0; i < 5000 && kv.reading !== null; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(visited, ['home', 'home', 'one', 'one/with_replies', 'one/with_replies', 'two', 'two/with_replies', 'three', 'three/with_replies']);
  assert.ok(saved['scans/latest.json'].accounts.every((a) => a.error !== 'not-reached'));
});

test('the home page is visited again between accounts until there are enough posts or nothing new', () => {
  const P = (from, n) => Array.from({ length: n }, (_, i) => ({ id: String(from + i), author: 'x', createdAt: 1.8e12, text: 'A post', urls: [] }));
  const go = (per) => {
    let run = { handles: ['a', 'b', 'c', 'd', 'e'], back: {}, steps: plan(['a', 'b', 'c', 'd', 'e']), i: 0, posts: {} }; const kinds = []; let n = 0;
    while (run.i < run.steps.length) { const s = run.steps[run.i]; kinds.push(s.kind[0]); run = absorb(run, s, { posts: s.kind === 'home' ? P(per === 0 ? 1 : 1000 * n++, 20).map((p) => ({ ...p, feed: s.tab })) : [], session: true }, 1.8e12); }
    return [kinds.join(''), run.posts['home:foryou'].length, run.posts['home:following'].length];
  };
  assert.deepEqual(go(20), ['hhprhhprhhprhhprpr', 80, 80], 'one account in between each time, both tabs each time');
  assert.deepEqual(go(0), ['hhprhhprprprpr', 20, 20], 'the same posts again: no third visit');
});

test('accounts read longest ago come first, and new ones before them', () => {
  assert.deepEqual(longestUnread(['a', 'b', 'c', 'new'], { a: 30, b: 10, c: 20 }), ['new', 'b', 'c', 'a']);
});

test('home posts are sorted into For you and Following by what X returned, not by what was clicked', () => {
  const step = (tab) => ({ kind: 'home', tab }); const P = (id, feed) => ({ id: String(id), author: 'x', text: 'A post', urls: [], ...(feed ? { feed } : {}) });
  const run = { handles: [], steps: [step('foryou'), step('following')], i: 0, posts: {} };
  // The page opened on Following, although For you was wanted first.
  const a = absorb(run, step('foryou'), { posts: [P(1, 'following'), P(2, 'foryou'), P(3)], opened: 'following' }, 1);
  assert.deepEqual([a.posts['home:foryou'].map((p) => p.id), a.posts['home:following'].map((p) => p.id)], [['2'], ['1', '3']]);
  // Following could not be opened: For you's posts are not passed off as its own.
  const b = absorb(run, step('following'), { posts: [P(4, 'foryou'), P(5)], opened: null }, 1);
  assert.deepEqual([b.posts['home:foryou'].length, b.posts['home:following'].length], [2, 0]);
});

test('both home tabs get an equal share, and one fills in for the other', () => {
  const n = (k, from) => Array.from({ length: k }, (_, i) => ({ id: String(from + i) }));
  const split = (y, f) => { const r = bothTabs({ 'home:foryou': n(y, 0), 'home:following': n(f, 1000) }, 100); return [r.filter((p) => p.feed === 'foryou').length, r.filter((p) => p.feed === 'following').length]; };
  assert.deepEqual([split(90, 90), split(90, 20), split(10, 95), split(0, 0)], [[50, 50], [80, 20], [10, 90], [0, 0]]);
  const same = bothTabs({ 'home:foryou': n(3, 0), 'home:following': n(3, 2) }, 100);
  assert.deepEqual([same.length, same.find((p) => p.id === '2').feed], [5, 'following']);
});

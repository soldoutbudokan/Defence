// Reads the chosen X accounts in this browser, signed in as whoever is signed in to X here, and
// saves the posts to the person's private GitHub repository. Off until it is switched on.
//
// It opens one tab in the background, reads about 250 posts of X's home page, then each account's
// posts and replies back to the last read, its threads, and what its replies answer, with pauses in
// between, and closes the tab. At most twice in
// 22 hours, whenever the browser happens to be open: after days off it goes back to each account's
// last successful read, up to 30 days. If X refuses a page, asks for a login or asks it to slow down, it stops and says so.
//
// Posts are strangers' text: parsed as data, cleaned by the shared parser, never run or drawn here.
import { parseTimeline, linkConversations, embeddedResponses } from './lib/x/parse.mjs';
import { GRAPHQL_RE, HOME_RE, accountsFromApp, assembleAccount, isAuthWall, lower, missingContext, ownPosts, recentPosts, selectDetailTargets, statusFile, validHandles } from './lib/x/assemble.mjs';
import { buildPosts } from './lib/x/posts.mjs';

const HOUR = 3600000;
export const SINCE_HOURS = 30;
export const MAX_BACK_HOURS = 30 * 24;
export const HOME_POSTS = 250;
// One visit to the home page seldom shows that many, and each visit shows others: come back between accounts.
const HOME_VISITS = 4; // for each tab
/** The two tabs of X's home page. Every read takes an equal share from each. */
export const TABS = ['foryou', 'following'];
const PER_TAB = HOME_POSTS / TABS.length;
const WORTH_ANOTHER = 8;
// A page is asked for older posts until it reaches the last read or stops giving any; these only guard against a loop.
const MAX_ASKS = { home: 40, posts: 60, replies: 80 };
export const EVERY_MS = 11 * HOUR;
const DAY_MS = 22 * HOUR;
const MAX_READS = 2;
// Time spent reading. A computer that sleeps halfway carries on when it wakes, within the same half day.
const GIVE_UP_MS = 100 * 60000;
const STALE_MS = 10 * HOUR;
const NAP_MS = 45000;
const SCRIPT_IDS = ['defence-reader-hook', 'defence-reader-page'];
const RULE_ID = 1;

// ───────────── when ─────────────

/** May a read start now? `reads` are the start times of earlier ones. */
export function mayRead(reads, now) { return (reads || []).filter((t) => now - t < DAY_MS).length < MAX_READS; }
export function nextAllowed(reads, now) {
  const recent = (reads || []).filter((t) => now - t < DAY_MS).sort((a, b) => a - b);
  return recent.length < MAX_READS ? now : recent[recent.length - MAX_READS] + DAY_MS;
}
export function isDue(reads, now) { const last = Math.max(0, ...(reads || [])); return now - last >= EVERY_MS && mayRead(reads, now); }

/** How far back to look for one account: to its last good read with an hour to spare, at least 30 hours, at most 30 days. */
export function sinceHours(lastRead, now) {
  if (!Number.isFinite(lastRead)) return SINCE_HOURS;
  return Math.min(MAX_BACK_HOURS, Math.max(SINCE_HOURS, Math.ceil((now - lastRead) / HOUR) + 1));
}
/** Do the posts so far reach back to `since`? A pinned old post does not count, so two older ones are asked for. */
export function reachesBack(posts, handle, since) { return ownPosts(posts, handle).filter((p) => (p.retweetedAt || p.createdAt) < since).length >= 2; }

// ───────────── the private repository ─────────────

export function parseRepo(t) { const m = /^(?:https:\/\/github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/.exec(String(t || '').trim()); return m ? `${m[1]}/${m[2]}` : null; }
/** A website at name.github.io most likely keeps its data in name/defence-data. */
export function guessRepo(appUrl) { try { const m = /^([a-z0-9-]+)\.github\.io$/i.exec(new URL(appUrl).hostname); return m ? `${m[1]}/defence-data` : ''; } catch { return ''; } }

function base64(text) {
  const b = new TextEncoder().encode(text); let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function github({ repo, key }, fetchFn = (...a) => fetch(...a)) {
  const call = async (path, init = {}) => {
    let res;
    try {
      res = await fetchFn(`https://api.github.com/repos/${repo}${path}`, { cache: 'no-store', credentials: 'omit', ...init,
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${key}`, ...(init.headers || {}) } });
    } catch { throw new Error('GitHub could not be reached.'); }
    if (res.status === 401) throw new Error('GitHub does not accept this key. It may have expired.');
    if (res.status === 403) throw new Error('This key may not do that. It needs Contents: read and write.');
    return res;
  };
  return {
    async check() {
      const res = await call('');
      if (!res.ok) throw new Error('No such repository, or this key was not given access to it.');
      if ((await res.json()).private !== true) throw new Error('That repository is public. Your posts only go to a private one.');
    },
    async text(path) {
      const res = await call(`/contents/${path}`, { headers: { Accept: 'application/vnd.github.raw+json' } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
      return res.text();
    },
    async shas(dir) {
      const res = await call(`/contents/${dir}`);
      if (res.status === 404) return {};
      if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
      return Object.fromEntries((await res.json()).map((f) => [f.path, f.sha]));
    },
    async put(path, text, sha) {
      const res = await call(`/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message: 'Update data', content: base64(text), ...(sha ? { sha } : {}) }) });
      if (!res.ok) throw new Error(`GitHub answered ${res.status} to a save.`);
    },
  };
}

/** Saves a finished read: the last one becomes previous.json, so the digest can say what is new. */
export async function save(gh, scan, now = Date.now()) {
  await gh.check();
  const [shas, latest, postsText] = [await gh.shas('scans'), await gh.text('scans/latest.json'), await gh.text('scans/posts.json')];
  let before = {};
  try { before = JSON.parse(postsText).docs || {}; } catch { /* the first read */ }
  const put = (name, text) => gh.put(`scans/${name}`, text, shas[`scans/${name}`]);
  if (latest) await put('previous.json', latest);
  await put('posts.json', JSON.stringify({ v: 1, docs: buildPosts(scan, before, now) }, null, 1) + '\n');
  await put('latest.json', JSON.stringify(scan, null, 1) + '\n');
  await put('status.json', JSON.stringify(statusFile(scan)) + '\n');
}

// ───────────── one read ─────────────

/** The pages of a read, before any thread is chosen. */
export function plan(handles) {
  const steps = TABS.map((tab) => ({ kind: 'home', tab, url: 'https://x.com/home' }));
  for (const handle of handles) steps.push({ kind: 'posts', handle, url: `https://x.com/${handle}` }, { kind: 'replies', handle, url: `https://x.com/${handle}/with_replies` });
  return steps;
}

/** New accounts first, then those read longest ago, so a read cut short never misses the same ones twice. */
export const longestUnread = (handles, last) => [...handles].sort((a, b) => (last[a] || 0) - (last[b] || 0));

const GRAPHQL_NAME = /\/graphql\/[^/]+\/(\w+)/;

/** What one page showed: its posts, and the reason to stop if there is one. */
export function readPage(messages, kind) { return collector(kind).add(messages); }
/** The same for a page that is still loading: each message is read once. */
export function collector(kind) {
  const byId = new Map(); let stop = null; let session = false; let settled = false;
  // Which home tab a response belongs to is read from the response, not assumed from what was clicked.
  const feedOf = (json, url) => (kind !== 'home' ? null : /Latest|Following/.test(url) || json?.data?.home?.home_latest_timeline ? 'following' : url ? 'foryou' : null);
  const take = (json, url = '') => { const feed = feedOf(json, url); for (const p of parseTimeline(json)) { const id = kind === 'home' ? `${feed}/${p.id}` : p.id; if (!byId.has(id)) byId.set(id, feed ? { ...p, feed } : p); } };
  const answer = (status) => { if (status === 429) stop = stop || 'rate-limited'; else if (status === 403) stop = stop || 'blocked'; else if (status === 401) stop = stop || 'auth'; };
  const add = (messages) => { for (const m of messages) {
    if (isAuthWall(m.page)) stop = stop || 'auth';
    if (m.kind === 'embedded') for (const json of embeddedResponses(m.text)) take(json);
    else if (m.kind === 'fetched') {
      if (!(kind === 'home' ? HOME_RE : GRAPHQL_RE).test(m.url)) continue;
      if (m.status !== 200) { answer(m.status); continue; }
      try { take(JSON.parse(m.text), GRAPHQL_NAME.exec(m.url)?.[1] || 'Home'); } catch { /* not a whole response */ }
    } else if (m.kind === 'settled') {
      settled = true; session = session || m.session === true; answer(m.status);
      if (m.prompt === true) stop = stop || 'auth';
    }
  }
  return { posts: [...byId.values()], stop, session, settled }; };
  return { add };
}

const homeKey = (tab) => `home:${tab}`;
/** Both tabs' posts, an equal share each; what one tab lacks the other may fill. A post in both counts once, as Following. */
export function bothTabs(posts, max = HOME_POSTS) {
  const [forYou, following] = TABS.map((tab) => (posts[homeKey(tab)] || []).map((p) => ({ ...p, feed: tab })));
  const theirs = new Set(following.map((p) => p.id)); const rest = forYou.filter((p) => !theirs.has(p.id));
  const half = Math.ceil(max / 2); const a = Math.min(following.length, Math.max(half, max - rest.length));
  return [...following.slice(0, a), ...rest.slice(0, max - a)];
}

/** Adds one page's result to the read, and the account's threads worth opening once both its pages are in. */
export function absorb(run, step, page, now) {
  const next = { ...run, i: run.i + 1, session: run.session || page.session, posts: { ...run.posts } };
  const home = step.kind === 'home';
  const key = home ? homeKey(step.tab) : step.handle;
  // A page opens on whichever tab was used last, so a home page can bring posts from both.
  for (const k of home ? TABS.map(homeKey) : [key]) {
    const had = new Map((next.posts[k] || []).map((p) => [p.id, p]));
    for (const p of page.posts) if ((!home || homeKey(p.feed || page.opened || 'foryou') === k) && !had.has(p.id)) had.set(p.id, p);
    next.posts[k] = [...had.values()];
  }
  const have = next.posts[key];
  if (page.stop) { next.stop = page.stop; return next; }
  if (step.kind === 'home') {
    const visits = ((run.homeVisits || {})[step.tab] || 0) + 1;
    next.homeVisits = { ...run.homeVisits, [step.tab]: visits };
    const fresh = have.length - (run.posts[key] || []).length;
    if (have.length < PER_TAB && visits < HOME_VISITS && fresh >= WORTH_ANOTHER) {
      const then = run.steps.findIndex((s, k) => k > run.i && s.kind === 'replies');
      const at = then < 0 ? run.steps.length : then + 1;
      next.steps = [...run.steps.slice(0, at), { ...step }, ...run.steps.slice(at)];
    }
  }
  if (step.kind === 'replies') {
    next.done = [...(run.done || []), step.handle];
    const all = linkConversations(next.posts[key]); const from = now - (run.back?.[step.handle] || SINCE_HOURS) * HOUR;
    const mine = recentPosts(ownPosts(all, step.handle), from);
    const more = selectDetailTargets(mine, step.handle, { max: 2 }).map((t) => ({ kind: 'thread', handle: step.handle, url: `https://x.com/${step.handle}/status/${t.id}` }));
    const opened = new Set(more.map((s) => s.url));
    const byId = new Set(mine.map((p) => p.id));
    for (const p of missingContext(all, step.handle, { max: 200 }).filter((x) => byId.has(x.id)).slice(0, 6)) {
      const url = `https://x.com/${step.handle}/status/${p.id}`;
      if (!opened.has(url)) more.push({ kind: 'context', handle: step.handle, url });
    }
    next.steps = [...run.steps.slice(0, run.i + 1), ...more, ...run.steps.slice(run.i + 1)];
  }
  return next;
}

/** The read in the same form as the GitHub reader's, so everything after it is shared. */
export function finish(run, now) {
  const mine = new Set(run.handles.map(lower));
  const accounts = run.handles.map((handle) => {
    const all = linkConversations(run.posts[handle] || []);
    if (!all.length) {
      const reached = run.steps.slice(0, run.i).some((s) => s.handle === handle);
      return { handle, ok: false, error: reached ? run.stop || 'no-timeline' : 'not-reached', posts: [], threads: [], links: [] };
    }
    const back = run.back?.[handle] || SINCE_HOURS;
    const short = !!run.last?.[handle] && !reachesBack(all, handle, run.last[handle]);
    return { ...assembleAccount(handle, all, { now, sinceHours: back, max: 1000 }), timeline: all.length, ...(short ? { gap: true } : {}) };
  });
  const read = accounts.filter((a) => a.ok).length;
  const status = run.stop && run.stop !== 'closed' ? run.stop : read === accounts.length ? 'ok' : read ? 'partial' : 'error';
  const fresh = Object.fromEntries(TABS.map((tab) => [homeKey(tab), recentPosts(run.posts[homeKey(tab)] || [], now - SINCE_HOURS * HOUR).filter((p) => !mine.has(lower(p.author)))]));
  const home = bothTabs(fresh); const tabs = Object.fromEntries(TABS.map((tab) => [tab, (run.posts[homeKey(tab)] || []).length]));
  return { v: 2, scannedAt: run.startedAt, status, auth: status === 'auth' ? 'logged-out' : run.session ? 'ok' : 'unknown', source: 'browser', ...(run.about ? { reader: { ...run.about, homeVisits: run.homeVisits || {} } } : {}), home: { ok: home.length > 0, tabs, posts: home }, accounts };
}

// ───────────── the key, kept where X's pages cannot reach ─────────────
// Content scripts share chrome.storage.local, so the key is in the extension's own database instead.

function db(mode, f) {
  return new Promise((res, rej) => {
    const o = indexedDB.open('defence-reader', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('kv');
    o.onerror = () => rej(o.error);
    o.onsuccess = () => { const t = o.result.transaction('kv', mode); const r = f(t.objectStore('kv')); t.oncomplete = () => { o.result.close(); res(r.result); }; t.onerror = () => rej(t.error); };
  });
}
export const keyStore = { get: () => db('readonly', (s) => s.get('conf')), set: (c) => db('readwrite', (s) => (c ? s.put(c, 'conf') : s.delete('conf'))) };

// ───────────── the browser ─────────────

export function createReader(api, { now = Date.now, random = Math.random, wait = (ms) => new Promise((r) => setTimeout(r, ms)), keys = keyStore, gh = github, pace = 1 } = {}) {
  const homeSeen = []; let running = false; let inbox = []; let tab = null; let napped = 0;
  const get = async (k, d) => (await api.storage.local.get({ [k]: d }))[k];
  const set = (o) => api.storage.local.set(o);
  const say = (text, state) => set({ readerNote: { text, state, at: now() } });
  // A worker with nothing to do is stopped after 30 seconds; asking the browser something counts as work.
  const pause = async (ms) => { for (let left = ms * pace; left > 0; left -= 5000) { const t = now(); await wait(Math.min(left, 5000)); if (now() - t > NAP_MS) napped += now() - t; await api.runtime.getPlatformInfo(); } };

  async function open() {
    await close();
    const page = { matches: ['https://x.com/*'], runAt: 'document_start', persistAcrossSessions: false };
    await api.scripting.registerContentScripts([{ ...page, id: SCRIPT_IDS[0], js: ['reader-hook.js'], world: 'MAIN' }, { ...page, id: SCRIPT_IDS[1], js: ['reader-page.js'] }]);
    const t = await api.tabs.create({ url: 'about:blank', active: false });
    // The rules that send X's feeds to Defence must not apply to the reader's own tab.
    await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: [RULE_ID], addRules: [{ id: RULE_ID, priority: 10000, action: { type: 'allow' }, condition: { tabIds: [t.id], resourceTypes: ['main_frame'] } }] });
    tab = t.id; return t.id;
  }
  async function close(id) {
    tab = null;
    try { await api.scripting.unregisterContentScripts({ ids: SCRIPT_IDS }); } catch { /* none registered */ }
    try { await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: [RULE_ID] }); } catch { /* none set */ }
    if (id != null) try { await api.tabs.remove(id); } catch { /* already closed */ }
  }
  async function visit(id, step, since) {
    inbox = [];
    const got = collector(step.kind); const read = () => got.add(inbox.splice(0));
    await api.tabs.update(id, { url: step.url });
    const t0 = now(); let page;
    do {
      await pause(1000);
      page = read();
      if (page.stop || (page.settled && page.posts.length)) break;
    } while (now() - t0 < (page.settled ? 20000 : 35000) * pace);
    // The home page opens on the tab used last. Turn to the one wanted, and wait for its posts.
    let opened = null; const ofTab = () => page.posts.filter((p) => (p.feed || opened || 'foryou') === step.tab).length;
    if (step.kind === 'home' && !page.stop) {
      let r = null;
      for (let k = 0; k < 8 && !r?.found; k++) { if (k) await pause(1000); try { r = await api.tabs.sendMessage(id, { type: 'home-tab', tab: step.tab }); } catch { break; } }
      opened = r?.was || null;
      homeSeen.push({ tab: step.tab, ...r });
      for (const t1 = now(); r?.found && !page.stop && !ofTab() && now() - t1 < 20000 * pace;) { await pause(1000); page = read(); }
      // Without the tab there is nothing more to ask for here: scrolling would only bring the other tab's posts.
      if (!ofTab()) { await pause(1500); return { ...read(), opened }; }
    }
    // One screen of posts is not always enough to get back to the last read: ask for more, unhurriedly.
    const enough = () => (step.kind === 'home' ? ofTab() >= PER_TAB : reachesBack(page.posts, step.handle, since));
    for (let k = 0, dry = 0; MAX_ASKS[step.kind] && !page.stop && page.posts.length && k < MAX_ASKS[step.kind] && dry < 3 && !enough(); k++) {
      const n = step.kind === 'home' ? ofTab() : page.posts.length;
      try { const seen = await api.tabs.sendMessage(id, { type: 'older' }); if (step.kind === 'home') homeSeen.push({ tab: step.tab, ...seen, posts: n }); } catch { break; }
      await pause(3000 + random() * 2000);
      page = read();
      dry = (step.kind === 'home' ? ofTab() : page.posts.length) === n ? dry + 1 : 0;
    }
    await pause(1500);
    return { ...read(), opened };
  }

  async function drive() {
    if (running) return;
    running = true;
    let run = await get('reading', null);
    try {
      if (!run) return;
      tab = run.tabId;
      const conf = await keys.get();
      while (run.i < run.steps.length && !run.stop) {
        try { await api.tabs.get(run.tabId); } catch { run = { ...run, stop: 'closed' }; break; }
        if ((run.spent || 0) > GIVE_UP_MS || now() - run.startedAt > STALE_MS) break;
        const step = run.steps[run.i];
        await say(`Reading: page ${run.i + 1} of ${run.steps.length}.`, 'busy');
        let page; const t0 = now(); napped = 0;
        try { page = await visit(run.tabId, step, step.kind === 'posts' || step.kind === 'replies' ? run.startedAt - run.back[step.handle] * HOUR : 0); } catch { run = { ...run, stop: 'closed' }; break; }
        const spent = (run.spent || 0) + Math.max(0, now() - t0 - napped);
        // The computer slept through this page, so what it holds is not to be trusted: once more.
        if (napped && !page.stop && run.again !== run.i) { run = { ...run, spent, again: run.i }; await set({ reading: run }); await pause(8000); continue; }
        run = { ...absorb(run, step, page, now()), spent };
        if (homeSeen.length) run.about = { ...run.about, home: [...(run.about?.home || []), ...homeSeen.splice(0)].slice(-60) };
        await set({ reading: run });
        if (!run.stop && run.i < run.steps.length) await pause(6000 + random() * 8000);
      }
      await close(run.tabId);
      const scan = finish(run, now());
      if (!conf) throw new Error('The key is gone, so the posts could not be saved.');
      await save(gh(conf), scan, now());
      const lastRead = await get('lastRead', {});
      for (const a of scan.accounts) if (a.ok && (run.done || []).includes(a.handle)) lastRead[lower(a.handle)] = run.startedAt;
      await set({ lastRead });
      const gaps = scan.accounts.filter((a) => a.gap).length;
      const read = scan.accounts.filter((a) => a.ok).length;
      const posts = scan.accounts.reduce((n, a) => n + a.posts.length, 0);
      const count = `Read ${read} of ${scan.accounts.length} accounts: ${posts} new or recent posts, and ${scan.home.posts.length} from your X home page (${TABS.map((t) => `${scan.home.posts.filter((p) => p.feed === t).length} ${t === 'following' ? 'Following' : 'For you'}`).join(', ')}).${gaps ? ` ${gaps} posted so much that some older posts may be missing.` : ''}`;
      const why = { auth: 'X asked for a login. Sign in to X in this browser, then try again.', blocked: 'X refused a page (403), so the reader stopped.', 'rate-limited': 'X asked it to slow down, so the reader stopped early.', closed: 'The reader’s tab was closed, so it stopped early.' }[run.stop];
      await say([why, read || !why ? count : ''].filter(Boolean).join(' '), why || !read ? 'warn' : 'ok');
    } catch (e) {
      if (run) await close(run.tabId);
      await say(`The read did not finish: ${String((e && e.message) || e)}`, 'warn');
    } finally {
      await set({ reading: null });
      api.alarms.clear('defence-read-on');
      running = false; inbox = [];
    }
  }

  async function start() {
    if (running || await get('reading', null)) return 'busy';
    const reads = await get('reads', []);
    if (!mayRead(reads, now())) return 'limit';
    const conf = await keys.get();
    if (!conf) return 'no-key';
    let handles;
    try {
      const client = gh(conf);
      await client.check();
      const list = accountsFromApp(JSON.parse(await client.text('app/state.json') || 'null'));
      handles = validHandles(list || []).handles;
    } catch (e) { await say(String((e && e.message) || e), 'warn'); return 'error'; }
    if (!handles.length) { await say('Your account list in Defence is empty, so there is nothing to read.', 'warn'); return 'error'; }
    await set({ reads: [...reads.filter((t) => now() - t < DAY_MS), now()] });
    const tabId = await open();
    const lastRead = await get('lastRead', {});
    const last = Object.fromEntries(handles.filter((h) => lastRead[lower(h)]).map((h) => [h, lastRead[lower(h)]]));
    const back = Object.fromEntries(handles.map((h) => [h, sinceHours(last[h], now())]));
    await set({ reading: { startedAt: now(), tabId, handles, last, back, steps: plan(longestUnread(handles, last)), i: 0, posts: {}, session: false, stop: null, about: { version: api.runtime.getManifest?.().version || '' } } });
    api.alarms.create('defence-read-on', { periodInMinutes: 1 }); // picks the read up again if the worker is stopped
    drive();
    return 'started';
  }
  async function tick() {
    if (await get('reading', null)) { drive(); return; }
    if (await get('readOn', false) && isDue(await get('reads', []), now())) await start();
  }
  const isReaderTab = async (id) => id != null && (tab === id || (await get('reading', null))?.tabId === id);
  function onMessage(m, sender, reply) {
    if (!m || sender.id !== api.runtime.id) return false;
    if (m.type === 'x-reader-tab?') { isReaderTab(sender.tab && sender.tab.id).then(reply); return true; }
    if (m.type === 'x-page') { if (sender.tab && sender.tab.id === tab) inbox.push(m); return false; }
    // Only the extension's own page may start a read.
    if (m.type === 'read-now' && String(sender.url || '').startsWith(api.runtime.getURL(''))) { start().then(reply); return true; }
    return false;
  }
  function listen() {
    api.runtime.onMessage.addListener(onMessage);
    api.alarms.onAlarm.addListener((a) => { if (a.name === 'defence-read' || a.name === 'defence-read-on') tick(); });
    api.alarms.get('defence-read').then((a) => { if (!a) api.alarms.create('defence-read', { delayInMinutes: 1, periodInMinutes: 30 }); });
  }
  return { start, tick, drive, isReaderTab, onMessage, listen };
}

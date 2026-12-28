#!/usr/bin/env node
// X_AUTH_TOKEN=... X_CT0=... node pipeline/x/scan.mjs --accounts accounts.json --out scan.json
//      [--max-accounts 12] [--since-hours 30] [--budget-min 10]
//
// Reads a handful of X accounts the way a logged-in person would: one browser, the burner
// account's two cookies, profile page → replies page → up to three status pages, long pauses.
// It only listens to the GraphQL responses the web app makes anyway. It never logs in with a
// password, never retries in a loop, and stops the whole run at the first sign of an auth wall.
//
// Cookies come from the environment only. stderr carries counts and status words only: no handles,
// no post text, no cookies (the workflow log may be visible to others).
import { createRequire } from 'node:module';
import { lookup as dnsLookup } from 'node:dns/promises';
import net from 'node:net';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { canonicalUrl, domainOf } from '../lib/canon.mjs';
import { cleanText, looksLikeInjection } from '../lib/sanitize.mjs';
import { parseTimeline, threadsOf } from './parse.mjs';

export const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
export const GRAPHQL_RE = /\/i\/api\/graphql\/[^/]+\/(UserTweets|UserTweetsAndReplies|TweetDetail)(?:[/?]|$)/;
export const LINK_UA = 'defence-feed/1.0';
const LINKS_PER_ACCOUNT = 3;
const LINKS_PER_RUN = 20;

// ───────────────────────── pure helpers (unit-tested without a browser) ─────────────────────────

/** Valid, de-duplicated handles (no @), at most `max`. Also returns how many entries were dropped. */
export function validHandles(list, max = 12) {
  const raw = Array.isArray(list) ? list : list && Array.isArray(list.accounts) ? list.accounts : [];
  const out = []; const seen = new Set(); let dropped = 0;
  for (const item of raw) {
    const h = (typeof item === 'string' ? item : item && typeof item.handle === 'string' ? item.handle : '').trim().replace(/^@/, '');
    if (!HANDLE_RE.test(h) || seen.has(h.toLowerCase())) { dropped++; continue; }
    seen.add(h.toLowerCase()); out.push(h);
  }
  const cap = Number.isInteger(max) && max > 0 ? Math.min(max, 40) : 12;
  return { handles: out.slice(0, cap), dropped: dropped + Math.max(0, out.length - cap) };
}

/** True when the page URL is a login / challenge wall. */
export function isAuthWall(url) {
  try {
    const u = new URL(url);
    return /^\/(i\/flow\/(login|signup|consent_flow)|login|account\/access|account\/login_challenge)(\/|$)/.test(u.pathname);
  } catch { return false; }
}

function v4Private(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = p;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2))
    || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)
    || a >= 224;
}

function v6Groups(ip) {
  let s = ip.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4) {
    const p = v4[1].split('.').map(Number);
    s = s.slice(0, -v4[1].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined && tail ? tail.split(':') : [];
  const fill = tail !== undefined ? Array(Math.max(0, 8 - h.length - t.length)).fill('0') : [];
  const g = [...h, ...fill, ...t].map((x) => parseInt(x, 16));
  return g.length === 8 && g.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? g : null;
}

/** True for loopback, private, link-local, CGNAT, multicast, documentation and otherwise non-public addresses. */
export function isPrivateAddress(ip) {
  if (typeof ip !== 'string') return true;
  const bare = ip.replace(/^\[|\]$/g, '');
  const kind = net.isIP(bare.replace(/%.*$/, ''));
  if (kind === 4) return v4Private(bare);
  if (kind !== 6) return true;
  const g = v6Groups(bare);
  if (!g) return true;
  const v4 = `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  if (g.slice(0, 5).every((n) => n === 0) && (g[5] === 0xffff || g[5] === 0)) {
    if (g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;  // :: and ::1
    return v4Private(v4);                                                     // v4-mapped / v4-compatible
  }
  if (g[0] === 0x64 && g[1] === 0xff9b) return v4Private(v4);                 // NAT64
  if (g[0] === 0x2002) return v4Private(`${g[1] >> 8}.${g[1] & 255}.${g[2] >> 8}.${g[2] & 255}`); // 6to4
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00
    || (g[0] === 0x2001 && g[1] === 0x0db8) || (g[0] === 0x2001 && g[1] === 0);
}

/**
 * May we fetch this link from the scanner? https only, default port, no credentials, a public DNS
 * name (no IP literals, no single-label or internal names) that resolves only to public addresses.
 * @returns {Promise<{ok:boolean, reason?:string}>}
 */
export async function checkLinkUrl(url, { lookup = dnsLookup } = {}) {
  let u;
  try { u = new URL(url); } catch { return { ok: false, reason: 'unparsable' }; }
  if (u.protocol !== 'https:') return { ok: false, reason: 'not-https' };
  if (u.username || u.password) return { ok: false, reason: 'credentials' };
  if (u.port && u.port !== '443') return { ok: false, reason: 'port' };
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (net.isIP(host.replace(/^\[|\]$/g, ''))) return { ok: false, reason: 'ip-literal' };
  if (!host.includes('.') || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|example|onion)$/.test(host)) {
    return { ok: false, reason: 'internal-name' };
  }
  let addrs;
  try { addrs = await lookup(host, { all: true }); } catch { return { ok: false, reason: 'dns' }; }
  const list = (Array.isArray(addrs) ? addrs : [addrs]).map((a) => (typeof a === 'string' ? a : a && a.address)).filter(Boolean);
  if (!list.length) return { ok: false, reason: 'dns' };
  if (list.some(isPrivateAddress)) return { ok: false, reason: 'private-address' };
  return { ok: true };
}

/** Title, meta description and the first ~1500 chars of visible text of an HTML page. All sanitised. */
export function extractPage(html) {
  const src = typeof html === 'string' ? html.slice(0, 400000) : '';
  const t = /<title[^>]*>([\s\S]*?)<\/title\s*>/i.exec(src);
  let description = '';
  for (const tag of src.match(/<meta\b[^>]*>/gi) || []) {
    if (!/\b(?:name|property)\s*=\s*["']?(?:description|og:description|twitter:description)["'\s>]/i.test(tag)) continue;
    const c = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (c && (c[1] ?? c[2]).trim()) { description = c[1] ?? c[2]; break; }
  }
  const body = src
    .replace(/<head\b[\s\S]*?<\/head\s*>/gi, ' ')
    .replace(/<(script|style|noscript|template|svg|nav|header|footer|aside|form|iframe|button|select)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const out = { title: cleanText(t ? t[1] : '', 200), description: cleanText(description, 400), text: cleanText(body, 1500), flags: [] };
  const everything = cleanText(src, 60000);
  if (looksLikeInjection(src) || looksLikeInjection(everything) || looksLikeInjection(`${out.title} ${out.description} ${out.text}`)) {
    // Keep the fact that the link exists; drop its words so nothing downstream reads them.
    out.flags.push('injection');
    out.description = ''; out.text = '';
    if (looksLikeInjection(out.title)) out.title = '';
  }
  return out;
}

async function readCapped(res, maxBytes) {
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = []; let size = 0;
    try {
      while (size < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); size += value.byteLength;
      }
    } finally { try { await reader.cancel(); } catch { /* already closed */ } }
    const buf = Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
    return new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(0, maxBytes));
  }
  const text = await res.text();
  return typeof text === 'string' ? text.slice(0, maxBytes) : '';
}

/**
 * Fetches one external link safely (no cookies, no credentials, host re-checked on every redirect)
 * and summarises it. Never throws.
 */
export async function expandLink(url, { fetchImpl = globalThis.fetch, lookup = dnsLookup, timeoutMs = 8000, maxBytes = 300000 } = {}) {
  const result = { url, canon: canonicalUrl(url), title: '', description: '', text: '', flags: [] };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    let current = url;
    for (let hop = 0; hop < 4; hop++) {
      const check = await checkLinkUrl(current, { lookup });
      if (!check.ok) { result.flags.push(`blocked:${check.reason}`); return result; }
      const res = await fetchImpl(current, {
        signal: ctl.signal, redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { 'user-agent': LINK_UA, accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5' },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers && res.headers.get && res.headers.get('location');
        if (!loc) { result.flags.push('bad-redirect'); return result; }
        try { current = new URL(loc, current).href; } catch { result.flags.push('bad-redirect'); return result; }
        continue;
      }
      if (!res.ok) { result.flags.push('http-error'); return result; }
      const type = String((res.headers && res.headers.get && res.headers.get('content-type')) || '').toLowerCase();
      if (type && !/text\/html|application\/xhtml|text\/plain/.test(type)) { result.flags.push('not-html'); return result; }
      const page = extractPage(await readCapped(res, maxBytes));
      const finalCanon = canonicalUrl(current);
      if (finalCanon && finalCanon !== result.canon) result.finalCanon = finalCanon;
      return { ...result, ...page, flags: [...result.flags, ...page.flags] };
    }
    result.flags.push('too-many-redirects');
    return result;
  } catch (e) {
    result.flags.push(e && e.name === 'AbortError' ? 'timeout' : 'fetch-error');
    return result;
  } finally { clearTimeout(timer); }
}

const lower = (s) => String(s || '').toLowerCase();
const when = (p) => (Number.isFinite(p.retweetedAt) ? p.retweetedAt : p.createdAt);

/** Posts by the account (own posts, replies, quotes) plus its reposts. */
export function ownPosts(posts, handle) {
  const me = lower(handle);
  return posts.filter((p) => (p.retweetedBy != null ? lower(p.retweetedBy) === me : lower(p.author) === me));
}

export function recentPosts(posts, sinceMs) {
  return posts.filter((p) => Number.isFinite(when(p)) && when(p) >= sinceMs);
}

/** Up to `max` status ids worth opening: the account's most substantial recent self-threads and link posts. */
export function selectDetailTargets(posts, handle, { max = 3 } = {}) {
  const me = lower(handle);
  const mine = posts.filter((p) => !p.retweetedBy && lower(p.author) === me && /^\d{1,25}$/.test(p.id));
  const byConv = new Map();
  for (const p of mine) {
    if (p.isReply && lower(p.inReplyToUser) !== me) continue; // replies to others are not thread heads
    const key = p.conversationId || p.id;
    if (!byConv.has(key)) byConv.set(key, []);
    byConv.get(key).push(p);
  }
  const scored = [];
  for (const [conversationId, list] of byConv) {
    const head = list.find((p) => p.id === conversationId) || list.slice().sort((a, b) => a.id.length - b.id.length || (a.id < b.id ? -1 : 1))[0];
    const hasLink = list.some((p) => p.urls && p.urls.length);
    const chars = list.reduce((n, p) => n + (p.text ? p.text.length : 0), 0);
    const likes = Math.max(...list.map((p) => (p.metrics && p.metrics.likes) || 0));
    const score = (list.length > 1 ? 3 + Math.min(list.length, 6) : 0) + (hasLink ? 2 : 0) + Math.min(chars / 280, 4) + Math.log10(likes + 1) / 2;
    if (list.length < 2 && !hasLink && chars < 200) continue; // nothing more to learn by opening it
    scored.push({ id: head.id, conversationId, score });
  }
  scored.sort((a, b) => b.score - a.score || (a.id < b.id ? 1 : -1));
  return scored.slice(0, Math.max(0, max)).map(({ id, conversationId }) => ({ id, conversationId }));
}

/** Distinct external https links in the posts (not x.com / twitter.com / t.co), newest posts first. */
export function pickLinks(posts, cap = LINKS_PER_ACCOUNT) {
  const out = []; const seen = new Set();
  const sorted = posts.slice().sort((a, b) => (when(b) || 0) - (when(a) || 0));
  for (const p of sorted) {
    for (const u of [...(p.urls || []), ...((p.quoted && p.quoted.urls) || [])]) {
      const canon = canonicalUrl(u);
      const host = canon && domainOf(canon);
      if (!canon || !host || host === 'x.com' || host === 't.co' || host.endsWith('.x.com') || host.endsWith('.twitter.com')) continue;
      if (seen.has(canon)) continue;
      seen.add(canon); out.push(canon);
      if (out.length >= cap) return out;
    }
  }
  return out;
}

/** Shapes one account's captured posts into the output record. */
export function assembleAccount(handle, allPosts, { now, sinceHours }) {
  const own = ownPosts(allPosts, handle);
  const recent = recentPosts(own, now - sinceHours * 3600000);
  const recentIds = new Set(recent.map((p) => p.id));
  const threads = threadsOf(own, handle).filter((t) => t.posts.some((p) => recentIds.has(p.id)));
  const keep = new Map(recent.map((p) => [p.id, p]));
  for (const t of threads) for (const p of t.posts) keep.set(p.id, p);
  const posts = [...keep.values()].sort((a, b) => (when(b) || 0) - (when(a) || 0)).slice(0, 80);
  const kept = new Set(posts.map((p) => p.id));
  return {
    handle, ok: true, posts,
    threads: threads.map((t) => ({ conversationId: t.conversationId, postIds: t.posts.map((p) => p.id).filter((id) => kept.has(id)) }))
      .filter((t) => t.postIds.length >= 2),
    links: [],
  };
}

// ───────────────────────────────── browser driving ─────────────────────────────────

const realSleep = (t) => new Promise((r) => setTimeout(r, t));

async function waitFor(pred, totalMs, sleep, stepMs = 250) {
  for (let i = 0; i <= totalMs / stepMs; i++) {
    if (pred()) return true;
    await sleep(stepMs);
  }
  return pred();
}

function attachCapture(page, state) {
  page.on('response', (res) => {
    let url; let status;
    try { url = res.url(); status = res.status(); } catch { return; }
    const m = GRAPHQL_RE.exec(url);
    if (!m) return;
    if (status === 401 || status === 403 || status === 429) { state.auth = true; return; }
    if (status !== 200) return;
    const p = Promise.resolve().then(() => res.json()).then((json) => { state.bodies.push({ op: m[1], json }); }).catch(() => {});
    state.pending.push(p);
  });
}

async function visit(page, state, url, { sleep, random, scrolls }) {
  const n0 = state.bodies.length + state.pending.length;
  try { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }); } catch { return state.auth ? 'auth' : 'nav-error'; }
  const walled = () => { try { return isAuthWall(page.url()); } catch { return false; } };
  const got = await waitFor(() => state.auth || walled() || state.pending.length + state.bodies.length > n0, 20000, sleep);
  if (state.auth || walled()) { state.auth = true; return 'auth'; }
  if (!got) return 'no-timeline';
  for (let k = 0; k < scrolls; k++) {
    await sleep(1200 + random() * 1800);
    try { await page.mouse.wheel(0, 1600 + Math.floor(random() * 1400)); } catch { break; }
    if (state.auth || walled()) { state.auth = true; return 'auth'; }
  }
  await sleep(1200 + random() * 1300);
  await Promise.allSettled(state.pending.splice(0));
  return state.auth ? 'auth' : 'ok';
}

/** Scans one account with an already-authenticated page. Returns the account record (+ `auth` when walled). */
export async function scanAccount(page, state, handle, { now, sinceHours, sleep, random, maxDetail = 3 }) {
  if (!HANDLE_RE.test(handle)) return { handle, ok: false, error: 'invalid-handle', posts: [], threads: [], links: [] };
  state.bodies = []; state.pending = [];
  const fail = (error) => ({ handle, ok: false, error, posts: [], threads: [], links: [], auth: error === 'auth' });
  const parseAll = () => {
    const byId = new Map();
    for (const b of state.bodies) for (const p of parseTimeline(b.json)) if (!byId.has(p.id)) byId.set(p.id, p);
    return [...byId.values()];
  };

  const first = await visit(page, state, `https://x.com/${handle}`, { sleep, random, scrolls: 1 + Math.floor(random() * 2) });
  if (first !== 'ok') return fail(first);
  await sleep(2000 + random() * 3000);
  const second = await visit(page, state, `https://x.com/${handle}/with_replies`, { sleep, random, scrolls: 1 + Math.floor(random() * 2) });
  if (second === 'auth') return fail('auth');

  const since = now() - sinceHours * 3600000;
  const targets = selectDetailTargets(recentPosts(ownPosts(parseAll(), handle), since), handle, { max: maxDetail });
  for (const t of targets) {
    await sleep(2500 + random() * 3500);
    const r = await visit(page, state, `https://x.com/${handle}/status/${t.id}`, { sleep, random, scrolls: 1 });
    if (r === 'auth') return fail('auth');
  }
  const acc = assembleAccount(handle, parseAll(), { now: now(), sinceHours });
  if (second !== 'ok') acc.note = 'replies-page-missing';
  return acc;
}

/**
 * Whole run. `launch` returns a Playwright-like browser; it is injectable so the orchestration can
 * be exercised with a fake. Never throws; the outcome is in `status`.
 */
export async function runScan({
  handles, cookies, launch, sinceHours = 30, now = Date.now, sleep = realSleep, random = Math.random,
  log = () => {}, budgetMs = 10 * 60000, expand = expandLink,
}) {
  const started = now();
  const out = { scannedAt: started, status: 'ok', accounts: [] };
  const blank = (handle, error) => ({ handle, ok: false, error, posts: [], threads: [], links: [] });
  let browser;
  try {
    browser = await launch();
    const major = /^(\d+)/.exec(String((browser.version && browser.version()) || ''))?.[1] || '131';
    const context = await browser.newContext({
      userAgent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
      viewport: { width: 1366, height: 900 }, locale: 'en-US', colorScheme: 'light',
    });
    await context.addCookies([
      { name: 'auth_token', value: cookies.authToken, domain: '.x.com', path: '/', httpOnly: true, secure: true, sameSite: 'None' },
      { name: 'ct0', value: cookies.ct0, domain: '.x.com', path: '/', httpOnly: false, secure: true, sameSite: 'Lax' },
    ]);
    const page = await context.newPage();
    const state = { bodies: [], pending: [], auth: false };
    attachCapture(page, state);

    for (let i = 0; i < handles.length; i++) {
      if (out.status === 'auth' || now() - started > budgetMs) {
        if (out.status === 'ok') out.status = 'partial';
        out.accounts.push(blank(handles[i], 'not-reached'));
        continue;
      }
      if (i > 0) await sleep(15000 + random() * 25000);
      let acc;
      try { acc = await scanAccount(page, state, handles[i], { now, sinceHours, sleep, random }); } catch { acc = blank(handles[i], 'error'); }
      if (acc.auth) out.status = 'auth';
      delete acc.auth;
      out.accounts.push(acc);
      log(`account ${i + 1}/${handles.length}: ${acc.ok ? 'ok' : acc.error} posts=${acc.posts.length} threads=${acc.threads.length}`);
    }
  } catch {
    out.status = out.status === 'auth' ? 'auth' : 'error';
    for (const h of handles) if (!out.accounts.some((a) => a.handle === h)) out.accounts.push(blank(h, 'not-reached'));
  } finally {
    try { if (browser) await browser.close(); } catch { /* nothing to do */ }
  }

  // Link expansion happens after the browser is closed, with plain fetch and no cookies.
  let budget = LINKS_PER_RUN; let fetched = 0; let flagged = 0;
  for (const acc of out.accounts) {
    if (!acc.ok || budget <= 0) continue;
    for (const url of pickLinks(acc.posts, Math.min(LINKS_PER_ACCOUNT, budget))) {
      budget--; fetched++;
      let link;
      try { link = await expand(url); } catch { link = { url, canon: canonicalUrl(url), title: '', description: '', text: '', flags: ['fetch-error'] }; }
      if (link.flags.length) flagged++;
      acc.links.push(link);
    }
  }
  if ((out.status === 'ok' || out.status === 'partial') && out.accounts.length && !out.accounts.some((a) => a.ok)) out.status = 'error';
  else if (out.status === 'ok' && out.accounts.some((a) => !a.ok)) out.status = 'partial';
  log(`links: fetched=${fetched} flagged=${flagged}`);
  log(`status: ${out.status}`);
  return out;
}

// ───────────────────────────────────── CLI ─────────────────────────────────────

const USAGE = 'usage: X_AUTH_TOKEN=… X_CT0=… node pipeline/x/scan.mjs --accounts accounts.json --out scan.json [--max-accounts 12] [--since-hours 30] [--budget-min 10]';

export function readCookies(env) {
  const authToken = typeof env.X_AUTH_TOKEN === 'string' ? env.X_AUTH_TOKEN.trim() : '';
  const ct0 = typeof env.X_CT0 === 'string' ? env.X_CT0.trim() : '';
  if (!authToken || !ct0) throw new Error('X_AUTH_TOKEN and X_CT0 must both be set in the environment (the burner account’s auth_token and ct0 cookies)');
  if (!/^[A-Za-z0-9%_.-]{16,512}$/.test(authToken) || !/^[A-Za-z0-9%_.-]{16,512}$/.test(ct0)) {
    throw new Error('X_AUTH_TOKEN or X_CT0 does not look like a cookie value (expected a long token without spaces or quotes)');
  }
  return { authToken, ct0 };
}

async function main() {
  const argv = process.argv.slice(2);
  const args = {};
  let cookies; let handles; let dropped;
  try {
    for (let i = 0; i < argv.length; i += 2) {
      if (!['--accounts', '--out', '--max-accounts', '--since-hours', '--budget-min'].includes(argv[i]) || argv[i + 1] === undefined) throw new Error(USAGE);
      args[argv[i].slice(2)] = argv[i + 1];
    }
    if (!args.accounts || !args.out) throw new Error(USAGE);
    cookies = readCookies(process.env);
    delete process.env.X_AUTH_TOKEN; delete process.env.X_CT0; // the browser process must not inherit them
    let list;
    try { list = JSON.parse(readFileSync(args.accounts, 'utf8')); } catch { throw new Error('cannot read the accounts file as JSON'); }
    ({ handles, dropped } = validHandles(list, Number.parseInt(args['max-accounts'] ?? '12', 10)));
    if (!handles.length) throw new Error('the accounts file has no valid handles');
  } catch (e) {
    process.stderr.write(`scan: ${e.message}\n`);
    process.exitCode = 2;
    return;
  }
  const sinceHours = Math.min(Math.max(Number(args['since-hours'] ?? 30) || 30, 1), 24 * 7);
  const budgetMs = Math.min(Math.max(Number(args['budget-min'] ?? 10) || 10, 1), 60) * 60000;
  const log = (m) => process.stderr.write(`scan: ${m}\n`);
  log(`accounts=${handles.length} skipped=${dropped} since-hours=${sinceHours}`);

  let chromium;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch {
    process.stderr.write('scan: playwright is not installed (npm i playwright@1 --no-save && npx playwright@1 install chromium)\n');
    process.exitCode = 2;
    return;
  }
  const result = await runScan({ handles, cookies, launch: () => chromium.launch({ headless: true }), sinceHours, budgetMs, log });
  mkdirSync(dirname(args.out), { recursive: true });
  const tmp = `${args.out}.tmp`;
  writeFileSync(tmp, JSON.stringify(result, null, 1) + '\n');
  renameSync(tmp, args.out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

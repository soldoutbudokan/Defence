#!/usr/bin/env node
// X_AUTH_TOKEN=... X_CT0=... node pipeline/x/scan.mjs --accounts accounts.json --out scan.json
//      [--max-accounts 12] [--since-hours 30] [--budget-min 10]
//
// Reads a handful of X accounts the way a logged-in person would: one browser, the burner
// account's two cookies, profile page → replies page → up to three status pages, long pauses.
// It only listens to the GraphQL responses the web app makes anyway. It never logs in with a
// password and never retries in a loop.
//
// Output `status`: ok | partial | blocked | auth | rate-limited | error, and `auth`: ok | logged-out | unknown.
//   blocked       X answered 403 for a page: it refuses this machine or browser. The run stops at once.
//   auth          login wall, 401/403, or a logged-out shell (guest-token timeline requests, a login
//                 prompt in the page, or the auth cookie gone). The run stops; the cookies need replacing.
//   rate-limited  X answered 429. The run waits once (Retry-After, 30 s to 5 min), retries that one
//                 account, and stops if it is still limited. The cookies are probably fine.
// `auth: unknown` means no timeline response could be tied to a logged-in session; together with
// zero posts the digest must say so rather than "nothing today".
//
// Cookies come from the environment only. stderr carries counts and status words only: no handles,
// no post text, no cookies (the workflow log may be visible to others).
import { createRequire } from 'node:module';
import { lookup as dnsLookup } from 'node:dns/promises';
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { canonicalUrl, domainOf } from '../lib/canon.mjs';
import { cleanText, looksLikeInjection } from '../lib/sanitize.mjs';
import { buildPosts } from './posts.mjs';
import { parseTimeline, threadsOf, linkConversations, embeddedResponses, shapeOf } from './parse.mjs';

export const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
// Timelines of one account and single posts only: never Home, Search, Bookmarks or Notifications.
export const GRAPHQL_RE = /^https:\/\/(?:x\.com\/i\/api|api\.x\.com)\/graphql\/[^/]+\/((?:User|Profile)\w*(?:Tweets|Posts|Replies|Originals|Timeline)\w*|TweetDetail\w*|TweetResultByRestId\w*)(?:[/?]|$)/;
const HOME_RE = /^https:\/\/(?:x\.com\/i\/api|api\.x\.com)\/graphql\/[^/]+\/(Home\w*Timeline\w*)(?:[/?]|$)/;
const ANY_GRAPHQL_RE = /^https:\/\/(?:x\.com\/i\/api|api\.x\.com)\/graphql\/[^/]+\/([A-Za-z]{1,60})(?:[/?]|$)/;
export const LINK_UA = 'defence-feed/1.0';
const LINKS_PER_ACCOUNT = 3;
const LINKS_PER_RUN = 20;
/** The Playwright release the scan is written against. Keep in step with PLAYWRIGHT_VERSION in data-repo/scan.yml. */
export const PLAYWRIGHT_VERSION = '1.49.1';

// ───────────────────────── pure helpers (unit-tested without a browser) ─────────────────────────

/** The unmuted accounts in the app's own settings file (app/state.json of the private repository), or null. */
export function accountsFromApp(state) {
  const a = state?.docs?.['state/profile']?.accounts;
  return Array.isArray(a) ? a.filter((x) => x && !x.muted) : null;
}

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
    return /^\/(i\/flow\/(login|signup|consent_flow)|i\/jf\/onboarding|login|account\/access|account\/login_challenge)(\/|$)/.test(u.pathname);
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

/**
 * A dns.lookup replacement for the socket itself: the connection is refused unless every address
 * the name resolves to at connect time is public. This closes the gap between checking a name and
 * connecting to it (DNS rebinding), because the check and the connection use the same answer.
 */
export function guardedLookup(lookupImpl = dns.lookup) {
  return (hostname, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'object' && options ? options : {};
    lookupImpl(hostname, { ...opts, all: true }, (err, addrs) => {
      if (err) { cb(err); return; }
      const list = (Array.isArray(addrs) ? addrs : [addrs]).filter((a) => a && typeof a.address === 'string');
      if (!list.length || list.some((a) => isPrivateAddress(a.address))) { cb(Object.assign(new Error('blocked: private address'), { code: 'EPRIVATE' })); return; }
      if (opts.all) cb(null, list); else cb(null, list[0].address, list[0].family);
    });
  };
}

/**
 * Minimal fetch over node:https whose socket resolves through `guardedLookup`. No cookies, no
 * redirects followed (expandLink re-checks each hop itself), body capped at `maxBytes`.
 */
export function pinnedFetch(url, { signal, headers = {}, maxBytes = 400000, lookup = guardedLookup(), rejectUnauthorized = true } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(e); return; }
    if (u.protocol !== 'https:') { reject(new Error('not-https')); return; }
    const req = https.request({ host: u.hostname, servername: u.hostname, port: u.port || 443, path: u.pathname + u.search, method: 'GET', headers, lookup, agent: false, signal, rejectUnauthorized }, (res) => {
      const chunks = []; let size = 0; let done = false;
      const finish = () => {
        if (done) return; done = true;
        const body = Buffer.concat(chunks).subarray(0, maxBytes);
        const status = res.statusCode || 0;
        resolve({ status, ok: status >= 200 && status < 300, headers: { get: (k) => { const v = res.headers[String(k).toLowerCase()]; return Array.isArray(v) ? v[0] : v ?? null; } },
          text: async () => new TextDecoder('utf-8', { fatal: false }).decode(body) });
      };
      if ((res.statusCode || 0) >= 300 && (res.statusCode || 0) < 400) { res.resume(); finish(); return; }
      res.on('data', (c) => { chunks.push(c); size += c.length; if (size >= maxBytes) { finish(); req.destroy(); } });
      res.on('end', finish);
      res.on('error', () => finish());
    });
    req.on('error', (e) => reject(e));
    req.end();
  });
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
 * Fetches one external link safely (no cookies, no credentials, host re-checked on every redirect,
 * and by default through `pinnedFetch`, which re-checks the resolved address at connect time)
 * and summarises it. Never throws.
 */
export async function expandLink(url, { fetchImpl = pinnedFetch, lookup = dnsLookup, timeoutMs = 8000, maxBytes = 300000 } = {}) {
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

function headerOf(obj, name) {
  try {
    const h = obj && typeof obj.headers === 'function' ? obj.headers() : null;
    return h && typeof h === 'object' ? h[name] ?? null : null;
  } catch { return null; }
}

/** Milliseconds to wait after a 429, from Retry-After or x-rate-limit-reset; null when neither is usable. */
export function retryAfterMs(headers, nowMs) {
  const ra = Number(headers && headers['retry-after']);
  if (Number.isFinite(ra) && ra > 0) return ra * 1000;
  const reset = Number(headers && headers['x-rate-limit-reset']);
  if (Number.isFinite(reset) && reset > 0 && Number.isFinite(nowMs)) return Math.max(0, reset * 1000 - nowMs);
  return null;
}

const tally = (o, k) => { if (k in o || Object.keys(o).length < 60) o[k] = (o[k] || 0) + 1; };
const newDiag = () => ({ ops: {}, pages: {}, embedded: 0, unread: 0, challenge: 0, session: 0, articles: 0, shape: [] });

function keepBody(state, op, json) {
  state.bodies.push({ op, json });
  if (!state.diag.shape.length) state.diag.shape = shapeOf(json);
}

function isDocument(res, url) {
  try { return /^https:\/\/x\.com\//.test(url) && res.request().resourceType() === 'document'; } catch { return false; }
}

function attachCapture(page, state, now = Date.now) {
  page.on('response', (res) => {
    let url; let status;
    try { url = res.url(); status = res.status(); } catch { return; }
    const any = ANY_GRAPHQL_RE.exec(url);
    if (any) tally(state.diag.ops, `${any[1]} ${status}`);
    if (isDocument(res, url)) {
      tally(state.diag.pages, String(status));
      if (status === 429) { state.rateLimited = true; return; }
      // X turned the page itself away. That is an answer: the run ends here, and nothing tries to get past it.
      if (status === 403) {
        state.blocked = true;
        if (/challenge/i.test(String(headerOf(res, 'cf-mitigated') || ''))) state.diag.challenge++;
        return;
      }
      if (status !== 200) return;
      // Since November 2026 the first page of posts is written into the HTML instead of being fetched.
      state.docs.push(Promise.resolve().then(() => res.text()).then((html) => {
        const found = embeddedResponses(html);
        state.diag.embedded += found.length;
        for (const json of found) if (parseTimeline(json).length) keepBody(state, 'embedded', json);
      }).catch(() => { state.diag.unread++; }));
      return;
    }
    const m = (state.home ? HOME_RE : GRAPHQL_RE).exec(url);
    if (!m) return;
    if (status === 429) {
      state.rateLimited = true;
      let h = null;
      try { h = typeof res.headers === 'function' ? res.headers() : null; } catch { /* no headers */ }
      state.retryAfterMs = retryAfterMs(h, now());
      return;
    }
    if (status === 401 || status === 403) { state.auth = true; return; }
    if (status !== 200) return;
    // The web app marks its own timeline requests: a session sends x-twitter-auth-type, a guest sends x-guest-token.
    let req = null;
    try { req = typeof res.request === 'function' ? res.request() : null; } catch { /* no request */ }
    if (headerOf(req, 'x-twitter-auth-type')) state.authed = true;
    else if (headerOf(req, 'x-guest-token')) state.guest = true;
    const p = Promise.resolve().then(() => res.json()).then((json) => { keepBody(state, m[1], json); }).catch(() => {});
    state.pending.push(p);
  });
}

// Evaluated in the page. True when the page offers to log in and shows none of the logged-in chrome.
const LOGIN_PROMPT = `(() => {
  const q = (s) => document.querySelector(s);
  const prompt = q('a[href="/login"], a[href^="/i/flow/login"], a[href^="/i/flow/signup"], [data-testid="loginButton"], [data-testid="login"], [data-testid="signupButton"], [data-testid="BottomBar"], a[href^="/i/jf/onboarding"]');
  const session = q('[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="AppTabBar_Profile_Link"], [data-testid="SideNav_NewTweet_Button"], a[href="/compose/post"], nav a[aria-label="Profile"]');
  return !!prompt && !session;
})()`;

// Evaluated in the page: is the account's own menu there, and how many posts are drawn? Counts only.
const PAGE_STATE = `(() => ({
  session: !!document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="AppTabBar_Profile_Link"], nav a[aria-label="Profile"]'),
  articles: document.querySelectorAll('article').length,
}))()`;

async function noteState(page, state) {
  try {
    const s = await page.evaluate(PAGE_STATE);
    if (s && s.session === true) { state.authed = true; state.diag.session++; }
    if (s && Number.isFinite(s.articles)) state.diag.articles += s.articles;
  } catch { /* page gone or navigating */ }
}

/**
 * True when the page is a logged-out shell even though the URL is not a login wall: the timeline
 * came with a guest token and no session request, the page shows a login prompt, or the browser
 * no longer holds the auth cookie. Each probe is skipped when the browser object cannot answer it.
 */
export async function loggedOutShell(page, state) {
  if (state.guest && !state.authed) return true;
  try { if (typeof page.evaluate === 'function' && (await page.evaluate(LOGIN_PROMPT)) === true) return true; } catch { /* page gone or navigating */ }
  try {
    const ctx = typeof page.context === 'function' ? page.context() : null;
    if (ctx && typeof ctx.cookies === 'function') {
      const jar = await ctx.cookies('https://x.com');
      if (Array.isArray(jar) && !jar.some((c) => c && c.name === 'auth_token' && c.value)) return true;
    }
  } catch { /* no cookie access */ }
  return false;
}

async function visit(page, state, url, { sleep, random, scrolls }) {
  const n0 = state.bodies.length + state.pending.length;
  const stop = () => (state.blocked ? 'blocked' : state.rateLimited ? 'rate-limited' : state.auth ? 'auth' : null);
  try { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }); } catch { return stop() || 'nav-error'; }
  const walled = () => { try { return isAuthWall(page.url()); } catch { return false; } };
  const got = await waitFor(() => state.blocked || state.rateLimited || state.auth || walled() || state.pending.length + state.bodies.length > n0, 20000, sleep);
  if (state.blocked) return 'blocked';
  if (state.rateLimited) return 'rate-limited';
  if (state.auth || walled() || await loggedOutShell(page, state)) { state.auth = true; return 'auth'; }
  await noteState(page, state);
  if (!got) return 'no-timeline';
  for (let k = 0; k < scrolls; k++) {
    await sleep(1200 + random() * 1800);
    try { await page.mouse.wheel(0, 1600 + Math.floor(random() * 1400)); } catch { break; }
    if (state.rateLimited) return 'rate-limited';
    if (state.auth || walled()) { state.auth = true; return 'auth'; }
  }
  await sleep(1200 + random() * 1300);
  await Promise.allSettled([...state.pending.splice(0), ...state.docs.splice(0)]);
  return stop() || 'ok';
}

/** The burner's own home page: what X would have shown, for the feed agent to choose from. */
async function scanHome(page, state, { now, sinceHours, sleep, random, own }) {
  Object.assign(state, { bodies: [], pending: [], docs: [], home: true });
  let r;
  try { r = await visit(page, state, 'https://x.com/home', { sleep, random, scrolls: 5 }); } finally { state.home = false; }
  const byId = new Map();
  for (const b of state.bodies) for (const p of parseTimeline(b.json)) if (!byId.has(p.id)) byId.set(p.id, p);
  const mine = new Set(own.map(lower));
  const posts = recentPosts([...byId.values()], now() - sinceHours * 3600000).filter((p) => !mine.has(lower(p.author))).slice(0, 100);
  return { ok: r === 'ok', ...(r === 'ok' ? {} : { error: r }), posts };
}

/** Scans one account with an already-authenticated page. Returns the account record (+ `auth` / `rateLimited` when stopped). */
export async function scanAccount(page, state, handle, { now, sinceHours, sleep, random, maxDetail = 3 }) {
  if (!HANDLE_RE.test(handle)) return { handle, ok: false, error: 'invalid-handle', posts: [], threads: [], links: [] };
  state.bodies = []; state.pending = []; state.docs = [];
  const fail = (error) => ({ handle, ok: false, error, posts: [], threads: [], links: [], auth: error === 'auth', rateLimited: error === 'rate-limited' });
  const parseAll = () => {
    const byId = new Map();
    for (const b of state.bodies) for (const p of parseTimeline(b.json)) if (!byId.has(p.id)) byId.set(p.id, p);
    return linkConversations([...byId.values()]);
  };

  const first = await visit(page, state, `https://x.com/${handle}`, { sleep, random, scrolls: 1 + Math.floor(random() * 2) });
  if (first !== 'ok') return fail(first);
  await sleep(2000 + random() * 3000);
  const second = await visit(page, state, `https://x.com/${handle}/with_replies`, { sleep, random, scrolls: 1 + Math.floor(random() * 2) });
  if (['auth', 'rate-limited', 'blocked'].includes(second)) return fail(second);

  const since = now() - sinceHours * 3600000;
  const targets = selectDetailTargets(recentPosts(ownPosts(parseAll(), handle), since), handle, { max: maxDetail });
  for (const t of targets) {
    await sleep(2500 + random() * 3500);
    const r = await visit(page, state, `https://x.com/${handle}/status/${t.id}`, { sleep, random, scrolls: 1 });
    if (['auth', 'rate-limited', 'blocked'].includes(r)) return fail(r);
  }
  const all = parseAll();
  const acc = assembleAccount(handle, all, { now: now(), sinceHours });
  acc.timeline = all.length; // posts seen at any age: zero everywhere is a sign of a logged-out shell, not of a quiet day
  if (second !== 'ok') acc.note = 'replies-page-missing';
  return acc;
}

/**
 * Whole run. `launch` returns a Playwright-like browser; it is injectable so the orchestration can
 * be exercised with a fake. Never throws; the outcome is in `status`.
 */
export async function runScan({
  handles, cookies, launch, sinceHours = 30, now = Date.now, sleep = realSleep, random = Math.random,
  log = () => {}, budgetMs = 10 * 60000, expand = expandLink, home = false,
}) {
  const started = now();
  const out = { scannedAt: started, status: 'ok', auth: 'unknown', accounts: [] };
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
    const state = { bodies: [], pending: [], docs: [], diag: newDiag(), auth: false, rateLimited: false, retryAfterMs: null, authed: false, guest: false };
    attachCapture(page, state, now);
    out.diag = state.diag; // names and counts only: enough to see what changed when a read comes back empty

    if (home) {
      out.home = await scanHome(page, state, { now, sinceHours, sleep, random, own: handles });
      if (out.home.error === 'auth' || out.home.error === 'blocked') out.status = out.home.error;
      state.rateLimited = false; // the accounts matter more; a limit that still holds shows up there
      log(`home: ${out.home.ok ? 'ok' : out.home.error} posts=${out.home.posts.length}`);
      if (out.status === 'ok') await sleep(8000 + random() * 8000);
    }
    let backedOff = false;
    for (let i = 0; i < handles.length; i++) {
      if (['auth', 'rate-limited', 'blocked'].includes(out.status) || now() - started > budgetMs) {
        if (out.status === 'ok') out.status = 'partial';
        out.accounts.push(blank(handles[i], 'not-reached'));
        continue;
      }
      if (i > 0) await sleep(15000 + random() * 25000);
      const once = async () => {
        try { return await scanAccount(page, state, handles[i], { now, sinceHours, sleep, random }); } catch { return blank(handles[i], 'error'); }
      };
      let acc = await once();
      if (acc.rateLimited) {
        // One patient wait per run, then one more try. Never a loop.
        const wait = Math.min(Math.max(state.retryAfterMs ?? 90000, 30000), 300000);
        if (!backedOff && now() - started + wait <= budgetMs) {
          backedOff = true;
          log(`rate-limited: waiting ${Math.round(wait / 1000)}s, then one retry`);
          await sleep(wait);
          state.rateLimited = false; state.retryAfterMs = null;
          acc = await once();
        }
        if (acc.rateLimited) out.status = 'rate-limited';
      }
      if (acc.auth) out.status = 'auth';
      if (acc.error === 'blocked') out.status = 'blocked';
      delete acc.auth; delete acc.rateLimited;
      out.accounts.push(acc);
      log(`account ${i + 1}/${handles.length}: ${acc.ok ? 'ok' : acc.error} posts=${acc.posts.length} threads=${acc.threads.length}`);
    }
    out.auth = out.status === 'auth' ? 'logged-out' : state.authed ? 'ok' : 'unknown';
  } catch {
    out.status = ['auth', 'blocked'].includes(out.status) ? out.status : 'error';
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
  if (out.status === 'auth') out.auth = 'logged-out';
  if ((out.status === 'ok' || out.status === 'partial') && out.accounts.length && !out.accounts.some((a) => a.ok)) out.status = 'error';
  else if (out.status === 'ok' && out.accounts.some((a) => !a.ok)) out.status = 'partial';
  if (out.diag) log(`embedded=${out.diag.embedded} unread=${out.diag.unread} challenge=${out.diag.challenge} session-pages=${out.diag.session} articles=${out.diag.articles} pages=${JSON.stringify(out.diag.pages)} ops=${JSON.stringify(out.diag.ops)}`);
  log(`links: fetched=${fetched} flagged=${flagged}`);
  log(`status: ${out.status} auth: ${out.auth}`);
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

/** The app's one-line view of a scan: when, how it went, how many accounts were read. No names. */
export function statusFile(scan) {
  const accounts = Array.isArray(scan.accounts) ? scan.accounts : [];
  return { v: 1, docs: { 'reader/x': { at: scan.scannedAt, status: scan.status, read: accounts.filter((a) => a.ok).length, total: accounts.length } } };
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
    ({ handles, dropped } = validHandles(accountsFromApp(list) ?? list, Number.parseInt(args['max-accounts'] ?? '12', 10)));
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
    process.stderr.write(`scan: playwright is not installed (npm i playwright@${PLAYWRIGHT_VERSION} --no-save && npx playwright@${PLAYWRIGHT_VERSION} install chromium)\n`);
    process.exitCode = 2;
    return;
  }
  try {
    const have = createRequire(import.meta.url)('playwright/package.json').version;
    if (have !== PLAYWRIGHT_VERSION) log(`playwright ${have} is installed; this scan is pinned to ${PLAYWRIGHT_VERSION}`);
  } catch { /* version not readable: carry on */ }
  const result = await runScan({ handles, cookies, launch: () => chromium.launch({ headless: true }), sinceHours, budgetMs, log, home: true });
  mkdirSync(dirname(args.out), { recursive: true });
  const save = (path, data) => { writeFileSync(`${path}.tmp`, data); renameSync(`${path}.tmp`, path); };
  save(args.out, JSON.stringify(result, null, 1) + '\n');
  const postsFile = join(dirname(args.out), 'posts.json');
  let before = {};
  try { before = JSON.parse(readFileSync(postsFile, 'utf8')).docs || {}; } catch { /* the first scan */ }
  const docs = buildPosts(result, before);
  save(postsFile, JSON.stringify({ v: 1, docs }, null, 1) + '\n');
  log(`posts for the feed: ${Object.keys(docs).length}`);
  save(join(dirname(args.out), 'status.json'), JSON.stringify(statusFile(result)) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

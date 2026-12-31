// The parts of the X reader that need no machine of their own: which accounts, which responses, and
// how a pile of captured posts becomes one account's record. Used by the scan (Node) and, as an exact
// copy, by the browser extension (extension/lib; `npm run ext` refreshes it).
import { canonicalUrl, domainOf } from '../lib/canon.mjs';
import { contextOf, threadsOf } from './parse.mjs';

export const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
// Timelines of one account and single posts only: never Home, Search, Bookmarks or Notifications.
export const GRAPHQL_RE = /^https:\/\/(?:x\.com\/i\/api|api\.x\.com)\/graphql\/[^/]+\/((?:User|Profile)\w*(?:Tweets|Posts|Replies|Originals|Timeline)\w*|TweetDetail\w*|TweetResultByRestId\w*)(?:[/?]|$)/;
export const HOME_RE = /^https:\/\/(?:x\.com\/i\/api|api\.x\.com)\/graphql\/[^/]+\/(Home\w*Timeline\w*)(?:[/?]|$)/;
export const LINKS_PER_ACCOUNT = 3;

/** The unmuted accounts in the app's own settings file (app/state.json of the private repository), or null. */
export function accountsFromApp(state) {
  const a = state?.docs?.['state/profile']?.accounts;
  return Array.isArray(a) ? a.filter((x) => x && !x.muted) : null;
}

/** The most accounts one read takes on: at about a minute each, 40 still fit in one sitting. */
export const MAX_ACCOUNTS = 40;

/** Valid, de-duplicated handles (no @), at most `max`. Also returns how many entries were dropped. */
export function validHandles(list, max = MAX_ACCOUNTS) {
  const raw = Array.isArray(list) ? list : list && Array.isArray(list.accounts) ? list.accounts : [];
  const out = []; const seen = new Set(); let dropped = 0;
  for (const item of raw) {
    const h = (typeof item === 'string' ? item : item && typeof item.handle === 'string' ? item.handle : '').trim().replace(/^@/, '');
    if (!HANDLE_RE.test(h) || seen.has(h.toLowerCase())) { dropped++; continue; }
    seen.add(h.toLowerCase()); out.push(h);
  }
  const cap = Number.isInteger(max) && max > 0 ? Math.min(max, MAX_ACCOUNTS) : MAX_ACCOUNTS;
  return { handles: out.slice(0, cap), dropped: dropped + Math.max(0, out.length - cap) };
}

/** True when the page URL is a login / challenge wall. */
export function isAuthWall(url) {
  try {
    const u = new URL(url);
    return /^\/(i\/flow\/(login|signup|consent_flow)|i\/jf\/onboarding|login|account\/access|account\/login_challenge)(\/|$)/.test(u.pathname);
  } catch { return false; }
}

export const lower = (s) => String(s || '').toLowerCase();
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

/** Recent replies whose parent was not captured, newest first: worth opening to see what they answer. */
export function missingContext(posts, handle, { max = 6 } = {}) {
  const byId = new Map(posts.map((p) => [p.id, p]));
  return ownPosts(posts, handle).filter((p) => p.isReply && !p.retweetedBy && !contextOf(p, byId).length)
    .sort((a, b) => (when(b) || 0) - (when(a) || 0)).slice(0, max);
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
export function assembleAccount(handle, allPosts, { now, sinceHours, max = 80 }) {
  const byId = new Map(allPosts.map((p) => [p.id, p]));
  const own = ownPosts(allPosts, handle).map((p) => { const context = p.isReply && !p.retweetedBy ? contextOf(p, byId) : []; return context.length ? { ...p, context } : p; });
  const recent = recentPosts(own, now - sinceHours * 3600000);
  const recentIds = new Set(recent.map((p) => p.id));
  const threads = threadsOf(own, handle).filter((t) => t.posts.some((p) => recentIds.has(p.id)));
  const keep = new Map(recent.map((p) => [p.id, p]));
  for (const t of threads) for (const p of t.posts) keep.set(p.id, p);
  const posts = [...keep.values()].sort((a, b) => (when(b) || 0) - (when(a) || 0)).slice(0, max);
  const kept = new Set(posts.map((p) => p.id));
  return {
    handle, ok: true, posts,
    threads: threads.map((t) => ({ conversationId: t.conversationId, postIds: t.posts.map((p) => p.id).filter((id) => kept.has(id)) }))
      .filter((t) => t.postIds.length >= 2),
    links: [],
  };
}

/** The app's one-line view of a scan: when, how it went, how many accounts were read. No names. */
export function statusFile(scan) {
  const accounts = Array.isArray(scan.accounts) ? scan.accounts : [];
  return { v: 1, docs: { 'reader/x': { at: scan.scannedAt, status: scan.status, read: accounts.filter((a) => a.ok).length, total: accounts.length, ...(scan.source === 'browser' ? { by: 'browser' } : {}) } } };
}

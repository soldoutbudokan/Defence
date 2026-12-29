// Turns a scan into what the feed shows from X without anyone choosing: every new post, thread,
// quote, repost and reply by the accounts the person picked, a reply together with what it answers.
// Text comes from strangers: it was sanitised by the parser and the app
// only ever renders it as text.
//
//   scans/posts.json    { v: 1, docs: { "posts/x<id>": {...} } }, written by the scan itself
import { canonicalUrl, domainOf } from '../lib/canon.mjs';
import { looksLikeInjection } from '../lib/sanitize.mjs';

export const KEEP_MS = 72 * 3600000;
const MAX_POSTS = 1500;
const lower = (s) => String(s || '').toLowerCase();
const cut = (s, n) => { const t = String(s || ''); if (t.length <= n) return t; const c = t.slice(0, n - 1); const at = c.lastIndexOf(' '); return `${at > n * 0.7 ? c.slice(0, at) : c}…`; };
const when = (p) => (Number.isFinite(p.retweetedAt) ? p.retweetedAt : p.createdAt);
const HANDLE = /^[A-Za-z0-9_]{1,15}$/;
const isX = (host) => /(^|\.)(x|twitter)\.com$/.test(host || '');

function linkOf(posts, links) {
  for (const p of posts) for (const u of p.urls || []) {
    const canon = canonicalUrl(u); const domain = canon && domainOf(canon);
    if (!canon || !domain || isX(domain) || domain === 't.co') continue;
    const page = (links || []).find((l) => l.canon === canon || l.finalCanon === canon || l.url === canon);
    const title = page && !(page.flags || []).length && page.title && !looksLikeInjection(page.title) ? cut(page.title, 140) : '';
    return { url: canon, domain, ...(title ? { title } : {}) };
  }
  return null;
}
// The link is shown under the text, so its address need not be in it as well.
const withoutUrl = (text, link) => (link ? text.replace(/\s*https:\/\/\S+\s*$/g, '').trim() || text : text);

/** One feed entry from the posts it consists of (one, or a thread in order). */
export function entry(posts, { capturedAt, links = [], kind }) {
  const p = posts[0];
  if (!p || !HANDLE.test(p.author || '') || !/^\d{1,25}$/.test(p.id || '')) return null;
  const link = linkOf(posts, links);
  const text = withoutUrl(posts.map((x) => x.text).filter(Boolean).join('\n\n'), link);
  const q = p.quoted && p.quoted.text ? { author: p.quoted.author || '', text: cut(p.quoted.text, 420) } : null;
  if (!text && !q && !link && !p.media) return null;
  const context = kind === 'reply' ? (p.context || []).filter((c) => c && HANDLE.test(c.author || '') && c.text).slice(-3).map((c) => ({ author: c.author, text: cut(c.text, 420) })) : [];
  return {
    kind: kind || (posts.length > 1 ? 'thread' : q ? 'quote' : 'post'),
    author: p.author, authorName: p.authorName || p.author, text: cut(text, 3600), url: `https://x.com/${p.author}/status/${p.id}`,
    at: when(p) || capturedAt, capturedAt, ...(posts.length > 1 ? { parts: posts.length } : {}),
    ...(kind === 'reply' ? { replyTo: HANDLE.test(p.inReplyToUser || '') ? p.inReplyToUser : '', ...(context.length ? { context } : {}) } : {}),
    ...(q ? { quoted: q } : {}), ...(link ? { link } : {}), ...(p.media ? { media: p.media } : {}),
  };
}

/** Everything the chosen accounts posted, on top of what earlier scans found. */
export function buildPosts(scan, prev = {}, now = Date.now()) {
  const out = {};
  for (const [k, d] of Object.entries(prev || {})) if (/^posts\/x\d{1,25}$/.test(k) && d && now - (d.capturedAt || 0) < KEEP_MS) out[k] = d;
  const put = (id, doc, account) => {
    if (!doc) return;
    const key = `posts/x${id}`;
    // Seen before: keep its place in the queue, but take the longer text (a thread that went on).
    const was = out[key];
    out[key] = { ...doc, account: was?.account || account, capturedAt: was?.capturedAt || doc.capturedAt };
  };
  for (const acc of Array.isArray(scan?.accounts) ? scan.accounts : []) {
    if (!acc?.ok || !HANDLE.test(acc.handle || '')) continue;
    const me = lower(acc.handle);
    const byId = new Map((acc.posts || []).map((p) => [p.id, p]));
    const used = new Set();
    for (const t of acc.threads || []) {
      const parts = (t.postIds || []).map((id) => byId.get(id)).filter(Boolean);
      // A chain under somebody else's post is a conversation, not a thread of their own.
      if (parts.length < 2 || (parts[0].isReply && lower(parts[0].inReplyToUser) !== me)) { continue; }
      for (const p of parts) used.add(p.id);
      put(parts[0].id, entry(parts, { capturedAt: scan.scannedAt, links: acc.links }), acc.handle);
    }
    for (const p of acc.posts || []) {
      if (used.has(p.id)) continue;
      // The extension's first version kept replies without what they answered: not worth a card.
      if (p.isReply && scan.source === 'browser' && !(scan.v >= 2)) continue;
      if (p.retweetedBy) { put(p.id, entry([p], { capturedAt: scan.scannedAt, links: acc.links, kind: 'repost' }), acc.handle); continue; }
      put(p.id, entry([p], { capturedAt: scan.scannedAt, links: acc.links, kind: p.isReply ? 'reply' : undefined }), acc.handle);
    }
  }
  const keep = Object.entries(out).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_POSTS);
  return Object.fromEntries(keep);
}

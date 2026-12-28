// Parser for captured X web GraphQL responses (UserTweets, UserTweetsAndReplies, TweetDetail,
// SearchTimeline). The response shape is undocumented and drifts, so this searches recursively for
// `tweet_results.result` instead of following a fixed path. Every string is sanitised: post text is
// untrusted data and is never interpreted.
import { cleanText } from '../lib/sanitize.mjs';

const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
const ID_RE = /^\d{1,25}$/;
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

const isObj = (v) => v !== null && typeof v === 'object';
const idOf = (v) => (typeof v === 'string' && ID_RE.test(v) ? v : null);
const handleOf = (v) => (typeof v === 'string' && HANDLE_RE.test(v) ? v : null);
const count = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0; };

/** "Wed Oct 10 20:19:24 +0000 2018" → ms, or null. */
export function parseCreatedAt(s) {
  if (typeof s !== 'string') return null;
  const m = /^\w{3} (\w{3}) (\d{1,2}) (\d{2}):(\d{2}):(\d{2}) ([+-]\d{4}) (\d{4})$/.exec(s.trim());
  if (!m || !(m[1].toLowerCase() in MONTHS)) return null;
  const off = (m[6][0] === '-' ? -1 : 1) * (Number(m[6].slice(1, 3)) * 60 + Number(m[6].slice(3)));
  const t = Date.UTC(Number(m[7]), MONTHS[m[1].toLowerCase()], Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])) - off * 60000;
  return Number.isFinite(t) ? t : null;
}

function safeHttps(u) {
  if (typeof u !== 'string' || u.length > 600) return null;
  try { const p = new URL(u); return p.protocol === 'https:' ? p.href : null; } catch { return null; }
}

function isMediaLink(u) {
  try {
    const p = new URL(u);
    const h = p.hostname.toLowerCase().replace(/^(www|mobile)\./, '');
    if (h === 'pic.twitter.com' || h === 'pic.x.com') return true;
    return (h === 'x.com' || h === 'twitter.com') && /\/status\/\d+\/(photo|video)\//.test(p.pathname + '/');
  } catch { return false; }
}

function unwrap(result) {
  let r = result;
  if (isObj(r) && r.__typename === 'TweetWithVisibilityResults') r = r.tweet;
  if (!isObj(r)) return null;
  if (r.__typename === 'TweetTombstone' || r.__typename === 'TweetUnavailable' || r.tombstone) return null;
  if (!isObj(r.legacy) || !idOf(r.rest_id)) return null;
  return r;
}

function userOf(r) {
  const u = r.core?.user_results?.result;
  if (!isObj(u)) return { author: '', authorName: '' };
  return {
    author: handleOf(u.core?.screen_name) || handleOf(u.legacy?.screen_name) || '',
    authorName: cleanText(u.core?.name ?? u.legacy?.name ?? '', 80),
  };
}

/** Parses one `tweet_results.result` object. Returns null for tombstones and anything unrecognised. */
export function parseTweet(result, depth = 0) {
  const r = unwrap(result);
  if (!r) return null;
  const legacy = r.legacy;
  const { author, authorName } = userOf(r);
  const createdAt = parseCreatedAt(legacy.created_at);

  const rt = legacy.retweeted_status_result?.result;
  if (isObj(rt) && depth === 0) {
    const original = parseTweet(rt, 1);
    if (original) return { ...original, isRetweet: true, retweetedBy: author, retweetedAt: createdAt, retweetId: r.rest_id };
  }

  const note = r.note_tweet?.note_tweet_results?.result;
  const isNote = isObj(note) && typeof note.text === 'string' && note.text.length > 0;
  let text = isNote ? note.text : typeof legacy.full_text === 'string' ? legacy.full_text : '';
  const entityUrls = [
    ...(Array.isArray(legacy.entities?.urls) ? legacy.entities.urls : []),
    ...(isNote && Array.isArray(note.entity_set?.urls) ? note.entity_set.urls : []),
  ].filter(isObj);
  const mediaEntities = [
    ...(Array.isArray(legacy.extended_entities?.media) ? legacy.extended_entities.media : []),
    ...(Array.isArray(legacy.entities?.media) ? legacy.entities.media : []),
  ].filter(isObj);

  const urls = [];
  for (const e of entityUrls) {
    const expanded = safeHttps(e.expanded_url);
    if (typeof e.url === 'string' && /^https:\/\/t\.co\/\w+$/.test(e.url)) text = text.split(e.url).join(expanded || '');
    if (expanded && !isMediaLink(expanded) && !urls.includes(expanded)) urls.push(expanded);
  }
  for (const e of mediaEntities) {
    if (typeof e.url === 'string' && /^https:\/\/t\.co\/\w+$/.test(e.url)) text = text.split(e.url).join('');
  }
  text = text.replace(/(\s*https:\/\/t\.co\/\w+)+\s*$/g, '');
  const mediaIds = new Set(mediaEntities.map((e) => e.id_str ?? e.media_key ?? e.url).filter(Boolean));

  const inReplyToId = idOf(legacy.in_reply_to_status_id_str);
  const post = {
    id: r.rest_id,
    url: `https://x.com/${author || 'i'}/status/${r.rest_id}`,
    author,
    authorName,
    text: cleanText(text, isNote ? 4000 : 1200),
    createdAt,
    conversationId: idOf(legacy.conversation_id_str) || r.rest_id,
    inReplyToId,
    inReplyToUser: handleOf(legacy.in_reply_to_screen_name),
    isReply: Boolean(inReplyToId),
    isRetweet: false,
    quoted: null,
    urls: urls.slice(0, 10),
    media: mediaIds.size,
    metrics: {
      likes: count(legacy.favorite_count), reposts: count(legacy.retweet_count),
      replies: count(legacy.reply_count), views: count(r.views?.count),
    },
  };
  if (depth === 0 || depth === 1) {
    const q = r.quoted_status_result?.result;
    if (isObj(q)) {
      const quoted = parseTweet(q, 2);
      if (quoted) { delete quoted.quoted; post.quoted = quoted; }
    }
  }
  return post;
}

function walk(node, visit, depth = 0, budget = { n: 0 }) {
  if (!isObj(node) || depth > 80 || budget.n++ > 400000) return;
  if (Array.isArray(node)) { for (const v of node) walk(v, visit, depth + 1, budget); return; }
  if (visit(node) === false) return;
  for (const k of Object.keys(node)) {
    const v = node[k];
    if (isObj(v)) walk(v, visit, depth + 1, budget);
  }
}

/** All posts in a captured response, de-duplicated by id, in document order. Promoted entries are skipped. */
export function parseTimeline(json) {
  const posts = [];
  const seen = new Set();
  walk(json, (node) => {
    if (node.promotedMetadata) return false;
    if (typeof node.entryId === 'string' && /^promoted/i.test(node.entryId)) return false;
    if (isObj(node.tweet_results)) {
      if (isObj(node.tweet_results.result)) {
        const post = parseTweet(node.tweet_results.result);
        if (post && !seen.has(post.id)) { seen.add(post.id); posts.push(post); }
      }
      return false; // quoted / retweeted posts inside are handled by parseTweet
    }
    return true;
  });
  return posts;
}

const cmpId = (a, b) => (a.length !== b.length ? a.length - b.length : a < b ? -1 : a > b ? 1 : 0);

/**
 * Self-reply chains of `handle`, grouped by conversation and ordered oldest first.
 * A thread needs at least two posts by the account: the root (or the earliest we captured) plus
 * replies to itself. Reposts are ignored.
 * @returns {{ conversationId:string, posts:object[] }[]}
 */
export function threadsOf(posts, handle) {
  const me = String(handle || '').toLowerCase();
  const groups = new Map();
  for (const p of Array.isArray(posts) ? posts : []) {
    if (!p || p.retweetedBy || (p.author || '').toLowerCase() !== me) continue;
    if (p.isReply && (p.inReplyToUser || '').toLowerCase() !== me) continue;
    const key = p.conversationId || p.id;
    if (!groups.has(key)) groups.set(key, new Map());
    groups.get(key).set(p.id, p);
  }
  const threads = [];
  for (const [conversationId, map] of groups) {
    // keep only posts connected to each other through reply links (or the root)
    const chain = [...map.values()].filter((p) => !p.isReply || map.has(p.inReplyToId) || p.inReplyToId === conversationId
      || [...map.values()].some((o) => o.inReplyToId === p.id));
    if (chain.length < 2) continue;
    chain.sort((a, b) => cmpId(a.id, b.id));
    threads.push({ conversationId, posts: chain });
  }
  threads.sort((a, b) => cmpId(b.posts[0].id, a.posts[0].id));
  return threads;
}

/** Value of the bottom pagination cursor, or null. */
export function bottomCursor(json) {
  let found = null;
  walk(json, (node) => {
    if (node.cursorType === 'Bottom' && typeof node.value === 'string' && node.value.length <= 2000) found = node.value;
    else if (typeof node.entryId === 'string' && node.entryId.startsWith('cursor-bottom') && typeof node.content?.value === 'string') {
      found = node.content.value;
    }
    return true;
  });
  return found;
}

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
  if ((!isObj(r.legacy) && !isObj(r.details)) || !idOf(r.rest_id)) return null;
  return r;
}

function userOf(r) {
  const u = (r.core?.user_results ?? r.user_results ?? r.author_results)?.result;
  if (!isObj(u)) return { author: '', authorName: '' };
  return {
    author: handleOf(u.core?.screen_name) || handleOf(u.legacy?.screen_name) || '',
    authorName: cleanText(u.core?.name ?? u.legacy?.name ?? '', 80),
  };
}

/** Post time from the id itself (the first 42 bits are ms since X's epoch); null for ids too short to carry one. */
export function timeOfId(id) {
  if (!idOf(id) || id.length < 15) return null;
  return Number(BigInt(id) >> 22n) + 1288834974657;
}

/**
 * X's November 2026 web client returns posts without a `legacy` block: text and time sit in
 * `details`, counts in `counts`, links in `url_entities`, the parent in `reply_to_results`.
 * This rewrites that shape as the older one, so there is a single reader below it.
 */
function upgrade(r) {
  if (isObj(r.legacy)) return r;
  const d = r.details;
  const c = isObj(r.counts) ? r.counts : {};
  const first = (o, ...keys) => { for (const k of keys) if (o?.[k] != null) return o[k]; return undefined; };
  const parent = r.reply_to_results?.result ?? r.reply_to_results;
  const parentUser = isObj(parent) ? userOf(parent).author : '';
  const media = first(r, 'media_entities2', 'media_entities') ?? first(d, 'media_entities2', 'media_entities');
  const ms = Number(first(d, 'created_at_ms') ?? r.created_at_ms);
  const repost = Object.keys(r).find((k) => /^(retweeted|reposted)_\w*results?$/.test(k));
  return {
    ...r,
    createdMs: Number.isFinite(ms) && ms > 0 ? ms : timeOfId(r.rest_id),
    quoted_status_result: r.quoted_tweet_results ?? r.quoted_status_result,
    views: r.views ?? { count: first(c, 'view_count', 'views_count', 'views') },
    legacy: {
      full_text: d.full_text,
      created_at: d.created_at,
      conversation_id_str: first(d, 'conversation_id_str', 'conversation_id') ?? first(r, 'conversation_id_str', 'conversation_id'),
      in_reply_to_status_id_str: first(d, 'in_reply_to_status_id_str') ?? (isObj(parent) ? parent.rest_id : undefined),
      in_reply_to_screen_name: first(d, 'in_reply_to_screen_name') ?? parentUser,
      retweeted_status_result: repost ? r[repost] : undefined,
      entities: { urls: first(r, 'url_entities') ?? first(d, 'url_entities') },
      extended_entities: { media },
      favorite_count: first(c, 'favorite_count', 'favorites_count', 'favorites', 'like_count', 'likes'),
      retweet_count: first(c, 'retweet_count', 'retweets_count', 'retweets', 'repost_count', 'reposts'),
      reply_count: first(c, 'reply_count', 'replies_count', 'replies'),
    },
  };
}

const saidBefore = (p) => ({ id: p.id, author: p.author, text: p.text.length > 500 ? `${p.text.slice(0, 499)}…` : p.text, url: p.url });

/** What a reply answers, oldest first, up to `max` posts back, from everything captured. */
export function contextOf(post, byId, max = 3) {
  const out = []; const seen = new Set([post.id]);
  for (let p = post; p?.isReply && out.length < max;) {
    const up = byId.get(p.inReplyToId);
    if (!up || seen.has(up.id) || !up.author || !(up.text || up.media)) { if (p.context?.length && !seen.has(p.context.at(-1).id)) out.unshift(...p.context.slice(-(max - out.length))); break; }
    seen.add(up.id); out.unshift(saidBefore({ ...up, text: up.text || '(a picture or video)' })); p = up;
  }
  return out;
}

/** Parses one `tweet_results.result` object. Returns null for tombstones and anything unrecognised. */
export function parseTweet(result, depth = 0) {
  const found = unwrap(result);
  if (!found) return null;
  const r = upgrade(found);
  const legacy = r.legacy;
  const { author, authorName } = userOf(r);
  const createdAt = r.createdMs ?? parseCreatedAt(legacy.created_at);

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

  // A repost whose original could not be read is still not the account's own words.
  const rtOf = depth === 0 ? /^RT @([A-Za-z0-9_]{1,15}): /.exec(text) : null;
  if (rtOf) text = text.slice(rtOf[0].length);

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
  if (rtOf) Object.assign(post, { author: rtOf[1], authorName: '', isRetweet: true, retweetedBy: author, retweetedAt: createdAt, retweetId: r.rest_id });
  // The post this one answers, when X sent its words along.
  const up = depth === 0 && !post.isRetweet ? found.reply_to_results?.result : null;
  if (isObj(up)) {
    const parent = parseTweet(up, 2);
    if (parent && parent.author && parent.text) post.context = [saidBefore(parent)];
  }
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
    if (node.promotedMetadata || node.promoted_metadata) return false;
    const entry = node.entryId ?? node.entry_id;
    if (typeof entry === 'string' && /^promoted/i.test(entry)) return false;
    if (isObj(node.tweet_results)) {
      if (isObj(node.tweet_results.result)) {
        const post = parseTweet(node.tweet_results.result);
        if (post && !seen.has(post.id)) { seen.add(post.id); posts.push(post); }
      }
      return false; // quoted / retweeted posts inside are handled by parseTweet
    }
    return true;
  });
  return linkConversations(posts);
}

/** Where the response names no conversation, a reply belongs to its parent's, as far up as was captured. */
export function linkConversations(posts) {
  const byId = new Map(posts.map((p) => [p.id, p]));
  for (const p of posts) {
    if (!p.isReply || p.conversationId !== p.id) continue;
    let top = p; const seen = new Set();
    while (top.isReply && top.conversationId === top.id && byId.has(top.inReplyToId) && !seen.has(top.id)) { seen.add(top.id); top = byId.get(top.inReplyToId); }
    p.conversationId = top === p ? p.inReplyToId : top.conversationId;
  }
  return posts;
}

/**
 * GraphQL responses that the server streamed inside the page: each is a JSON string in a script,
 * as in `$R[4].next({kind:1,value:"{\\"data\\":…}"})`. The literals are decoded as text, never evaluated.
 */
export function embeddedResponses(html, max = 40) {
  const out = [];
  if (typeof html !== 'string') return out;
  const START = '"{\\"data\\":';
  for (let i = html.indexOf(START); i !== -1 && out.length < max; i = html.indexOf(START, i)) {
    let end = i + 1; // walked by hand: a regular expression runs out of stack on a string this long
    while (end < html.length && html[end] !== '"') end += html[end] === '\\' ? 2 : 1;
    const raw = html.slice(i, end + 1);
    i = end + 1;
    const literal = raw.replace(/\\(x[0-9a-fA-F]{2}|[\s\S])/g, (all, e) => (/^x../.test(e) ? `\\u00${e.slice(1)}` : /["\\/bfnrtu]/.test(e) ? all : e === '0' ? '\\u0000' : e === 'v' ? '\\u000b' : e));
    try { out.push(JSON.parse(JSON.parse(literal))); } catch { /* not a whole response */ }
  }
  return out;
}

/** Field names (never values) of the first post in a response, so a changed shape can be read from the scan file. */
export function shapeOf(json) {
  const names = new Set();
  const keys = (o, path, depth) => {
    for (const k of Object.keys(o)) {
      if (!/^[a-z_][a-z0-9_]{0,40}$/i.test(k) || names.size >= 150) continue;
      names.add(path + k);
      const v = Array.isArray(o[k]) ? o[k][0] : o[k];
      if (isObj(v) && depth < 3) keys(v, `${path}${k}.`, depth + 1);
    }
  };
  walk(json, (node) => {
    if (names.size) return false;
    const r = node.tweet_results?.result;
    if (!isObj(r)) return true;
    keys(r, '', 0);
    return false;
  });
  return [...names];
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
    if ((node.cursorType ?? node.cursor_type) === 'Bottom' && typeof node.value === 'string' && node.value.length <= 2000) found = node.value;
    else if (typeof node.entryId === 'string' && node.entryId.startsWith('cursor-bottom') && typeof node.content?.value === 'string') {
      found = node.content.value;
    }
    return true;
  });
  return found;
}

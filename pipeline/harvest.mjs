#!/usr/bin/env node
// node pipeline/harvest.mjs --brief brief.json --seen seen.json --hours 36 --max 40 > candidates.json
// Gathers candidate links for the feed agent from fixed, known sources. Everything fetched is
// untrusted: it is sanitised, truncated and only ever treated as data. The set of URLs fetched is
// fixed by sources.mjs; nothing in a response can add one.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SOURCES } from './sources.mjs';
import { canonicalUrl, domainOf, sameStorySets, storySet } from './lib/canon.mjs';
import { cleanText, looksLikeInjection } from './lib/sanitize.mjs';
import { baitReasons } from './lib/slop.mjs';
import { parseFeed } from './lib/feed.mjs';

export { parseFeed };
export const USER_AGENT = 'defence-feed/1.0';
const MAX_BODY = 3_000_000;

const PAPER_HOSTS = /(^|\.)(arxiv\.org|biorxiv\.org|medrxiv\.org|ssrn\.com|nber\.org|doi\.org|nature\.com|science\.org|pnas\.org|nejm\.org|thelancet\.com|jamanetwork\.com|bmj\.com|acm\.org|openreview\.net|aclanthology\.org|plos\.org|cell\.com|ieee\.org)$/;
const NEWS_HOSTS = /(^|\.)(reuters\.com|apnews\.com|bbc\.com|bbc\.co\.uk|nytimes\.com|ft\.com|wsj\.com|bloomberg\.com|theguardian\.com|economist\.com|washingtonpost\.com|arstechnica\.com|theverge\.com|techcrunch\.com|statnews\.com|cbc\.ca|cnbc\.com|npr\.org|404media\.co|theregister\.com|wired\.com|quantamagazine\.org)$/;
const VIDEO_HOSTS = /(^|\.)(youtube\.com|vimeo\.com|twitch\.tv)$/;

export function guessSourceType(canon, fallback = 'blog') {
  const host = domainOf(canon) || '';
  if (host === 'x.com') return 'x';
  if (host === 'news.ycombinator.com') return 'hn';
  if (host === 'lobste.rs') return 'thread';
  if (VIDEO_HOSTS.test(host)) return 'video';
  if (host === 'github.com' && /\/releases(\/|$)/.test(canon)) return 'release';
  if (PAPER_HOSTS.test(host) || /\.pdf$/i.test(canon)) return 'paper';
  if (NEWS_HOSTS.test(host)) return 'news';
  return fallback;
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
const hintCache = new Map();
function hintRegex(topic) {
  if (!hintCache.has(topic)) {
    const hints = (SOURCES[topic]?.hn || []).map(escapeRe).sort((a, b) => b.length - a.length);
    hintCache.set(topic, hints.length ? new RegExp(`(?<![a-z0-9])(?:${hints.join('|')})(?![a-z0-9])`, 'g') : null);
  }
  return hintCache.get(topic);
}

/** Best-matching topic id among `topics` by keyword hints, or null. Ties go to the earlier topic. */
export function guessTopic(text, topics) {
  const t = (typeof text === 'string' ? text : '').toLowerCase();
  let best = null; let bestN = 0;
  for (const topic of topics) {
    const re = hintRegex(topic);
    if (!re) continue;
    const n = new Set(t.match(re) || []).size;
    if (n > bestN) { best = topic; bestN = n; }
  }
  return best;
}

async function fetchText(url, { fetchImpl, timeoutMs }) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'application/json, application/atom+xml, application/rss+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.1' },
    });
    if (!res || !res.ok) throw new Error(`http ${res ? res.status : 'no response'}`);
    const text = await res.text();
    if (typeof text !== 'string') throw new Error('no body');
    return text.length > MAX_BODY ? text.slice(0, MAX_BODY) : text;
  } finally { clearTimeout(timer); }
}

function errWord(e) {
  if (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) return 'timeout';
  const msg = cleanText(String((e && e.message) || e), 80);
  return msg || 'error';
}

const ms = (v) => (Number.isFinite(v) && v > 0 ? v : null);

function fromHn(json) {
  if (!json || !Array.isArray(json.hits)) throw new Error('unexpected shape');
  return json.hits.slice(0, 200).map((h) => {
    const id = /^\d{1,12}$/.test(String(h?.objectID ?? '')) ? String(h.objectID) : null;
    const discussion = id ? `https://news.ycombinator.com/item?id=${id}` : null;
    const points = Number.isFinite(h?.points) ? h.points : null;
    return {
      title: h?.title, url: typeof h?.url === 'string' && h.url ? h.url : discussion, discussion,
      points, publishedAt: ms(h?.created_at_i * 1000), snippet: typeof h?.story_text === 'string' ? h.story_text : '',
      via: points != null ? `Hacker News, ${points} points` : 'Hacker News', needsTopic: true, fallbackType: 'blog',
    };
  });
}

function fromLobsters(json) {
  if (!Array.isArray(json)) throw new Error('unexpected shape');
  return json.slice(0, 100).map((s) => {
    const discussion = typeof s?.short_id_url === 'string' ? s.short_id_url : typeof s?.comments_url === 'string' ? s.comments_url : null;
    const points = Number.isFinite(s?.score) ? s.score : null;
    const tags = Array.isArray(s?.tags) ? s.tags.filter((t) => typeof t === 'string').slice(0, 8).join(' ') : '';
    return {
      title: s?.title, url: typeof s?.url === 'string' && s.url ? s.url : discussion, discussion,
      points, publishedAt: ms(Date.parse(s?.created_at)), snippet: typeof s?.description_plain === 'string' ? s.description_plain : '',
      via: points != null ? `Lobsters, ${points} points` : 'Lobsters', needsTopic: true, topicText: tags, fallbackType: 'blog',
    };
  });
}

function fromFeed(xml, src) {
  const { kind, items } = parseFeed(xml);
  if (!kind) throw new Error('not a feed');
  const out = [];
  for (const it of items) {
    let snippet = it.summary;
    if (src.kind === 'arxiv') {
      const ann = /Announce Type:\s*([a-z-]+)/i.exec(snippet);
      if (ann && /^replace/i.test(ann[1])) continue; // revisions of old papers
      snippet = snippet.replace(/^[\s\S]*?Abstract:\s*/i, '');
    }
    out.push({ title: it.title, url: it.link, points: null, publishedAt: it.published, snippet, topics: src.topics, fallbackType: src.type });
  }
  return out;
}

/** The fixed list of sources for a set of topic ids. */
export function buildSources(topics, { now, hours }) {
  const since = Math.floor((now - hours * 3600000) / 1000);
  const list = [
    { name: 'hn:front_page', url: 'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=60', kind: 'json', read: fromHn },
    { name: 'hn:recent', url: `https://hn.algolia.com/api/v1/search_by_date?tags=story&numericFilters=created_at_i>${since},points>40&hitsPerPage=100`, kind: 'json', read: fromHn },
    { name: 'lobsters:hottest', url: 'https://lobste.rs/hottest.json', kind: 'json', read: fromLobsters },
  ];
  const byUrl = new Map();
  for (const topic of topics) {
    const def = SOURCES[topic];
    if (!def) continue;
    for (const cat of def.arxiv || []) {
      const url = `https://rss.arxiv.org/rss/${cat}`;
      if (byUrl.has(url)) byUrl.get(url).topics.push(topic);
      else { const s = { name: `arxiv:${cat}`, url, kind: 'arxiv', type: 'paper', topics: [topic] }; byUrl.set(url, s); list.push(s); }
    }
    for (const feed of def.feeds || []) {
      if (byUrl.has(feed.url)) byUrl.get(feed.url).topics.push(topic);
      else { const s = { name: `feed:${feed.name}`, url: feed.url, kind: 'feed', type: feed.type || 'blog', topics: [topic] }; byUrl.set(feed.url, s); list.push(s); }
    }
  }
  return list;
}

/** Runs tasks grouped by host: at most `perHost` at once per host, optional spacing for some hosts. */
async function runByHost(sources, worker, { perHost = 2, spacing = {}, sleep }) {
  const groups = new Map();
  for (const s of sources) {
    const host = new URL(s.url).hostname;
    if (!groups.has(host)) groups.set(host, []);
    groups.get(host).push(s);
  }
  await Promise.all([...groups].map(async ([host, queue]) => {
    const gap = spacing[host] || 0;
    const lanes = gap ? 1 : Math.min(perHost, queue.length);
    let next = 0;
    await Promise.all(Array.from({ length: lanes }, async () => {
      while (next < queue.length) {
        const i = next++;
        if (gap && i > 0) await sleep(gap);
        await worker(queue[i]);
      }
    }));
  }));
}

/**
 * @param {{ brief:{topics:(string|{id:string})[]}, seen?:{u,t}[], hours?:number, max?:number, now?:number,
 *   fetchImpl?:Function, sleep?:Function, timeoutMs?:number, arxivSpacingMs?:number }} opts
 */
export async function harvest(opts = {}) {
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  const hours = Number.isFinite(opts.hours) && opts.hours > 0 ? Math.min(opts.hours, 24 * 14) : 36;
  const max = Number.isInteger(opts.max) && opts.max > 0 ? Math.min(opts.max, 200) : 40;
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const sleep = opts.sleep || ((t) => new Promise((r) => setTimeout(r, t)));
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 10000;
  const topics = [...new Set((opts.brief && Array.isArray(opts.brief.topics) ? opts.brief.topics : [])
    .map((t) => (typeof t === 'string' ? t : t && t.id)).filter((t) => typeof t === 'string' && Object.hasOwn(SOURCES, t)))];
  const seen = (Array.isArray(opts.seen) ? opts.seen : opts.seen && Array.isArray(opts.seen.items) ? opts.seen.items : [])
    .filter((s) => s && typeof s === 'object');
  const seenUrls = new Set(seen.map((s) => s.u));
  const seenTitles = seen.map((s) => s.t).filter((t) => typeof t === 'string' && t).map(storySet);

  const sources = topics.length ? buildSources(topics, { now, hours }) : [];
  const report = [];
  const raw = [];
  await runByHost(sources, async (src) => {
    const entry = { name: src.name, ok: false, count: 0 };
    report.push(entry);
    try {
      const body = await fetchText(src.url, { fetchImpl, timeoutMs });
      let items;
      if (src.kind === 'json') {
        let json;
        try { json = JSON.parse(body); } catch { throw new Error('not JSON'); }
        items = src.read(json);
      } else items = fromFeed(body, src);
      entry.ok = true;
      entry.count = items.length;
      for (const it of items.slice(0, 120)) raw.push({ ...it, source: src.name });
    } catch (e) { entry.error = errWord(e); }
  }, { perHost: 2, spacing: { 'rss.arxiv.org': Number.isFinite(opts.arxivSpacingMs) ? opts.arxivSpacingMs : 3000 }, sleep });
  report.sort((a, b) => sources.findIndex((s) => s.name === a.name) - sources.findIndex((s) => s.name === b.name));

  const cutoff = now - hours * 3600000;
  const kept = [];
  for (const it of raw) {
    const canon = canonicalUrl(it.url);
    if (!canon) continue;                                                   // https only
    if (!Number.isFinite(it.publishedAt) || it.publishedAt < cutoff || it.publishedAt > now + 3600000) continue;
    const title = cleanText(it.title, 200);
    if (title.length < 4) continue;
    if (looksLikeInjection(typeof it.title === 'string' ? it.title : '') || looksLikeInjection(title)) continue;
    if (baitReasons(title).length) continue;
    const words = storySet(title);
    if (seenUrls.has(canon) || seenTitles.some((t) => sameStorySets(words, t))) continue;
    const flags = [];
    let snippet = cleanText(it.snippet, 300);
    if (looksLikeInjection(typeof it.snippet === 'string' ? it.snippet : '') || looksLikeInjection(snippet)) {
      snippet = ''; flags.push('snippet-injection');
    }
    let topic;
    if (it.needsTopic) topic = guessTopic(`${title} ${it.topicText || ''}`, topics);
    else {
      const own = (it.topics || []).filter((t) => topics.includes(t));
      topic = own.length > 1 ? guessTopic(`${title} ${snippet}`, own) || own[0] : own[0] || null;
    }
    if (!topic) continue;
    const cand = { url: canon, canon, title, source: it.source, sourceType: guessSourceType(canon, it.fallbackType || 'blog'), topic };
    if (it.points != null) cand.points = it.points;
    cand.publishedAt = it.publishedAt;
    cand.snippet = snippet;
    if (it.via) cand.via = cleanText(it.via, 60);
    const disc = it.discussion ? canonicalUrl(it.discussion) : null;
    if (disc && disc !== canon) cand.discussion = disc;
    cand.flags = flags;
    kept.push({ cand, words });
  }

  // Score: points (log-scaled) or recency; then spread within a topic across sources.
  const base = (c) => (c.points != null ? Math.min(1, Math.log10(Math.max(1, c.points) + 1) / 3)
    : 0.75 * Math.max(0, 1 - (now - c.publishedAt) / (hours * 3600000)));
  kept.sort((a, b) => base(b.cand) - base(a.cand) || b.cand.publishedAt - a.cand.publishedAt || (a.cand.canon < b.cand.canon ? -1 : 1));
  const unique = [];
  const keys = new Set();
  for (const k of kept) {
    if (keys.has(k.cand.canon) || unique.some((u) => sameStorySets(u.words, k.words))) continue;
    keys.add(k.cand.canon); unique.push(k);
  }
  const perSource = new Map();
  const ranked = unique.map(({ cand: c }) => {
    const n = perSource.get(c.source) || 0;
    perSource.set(c.source, n + 1);
    return { c, s: base(c) - 0.12 * n };
  }).sort((a, b) => b.s - a.s);
  const lanes = topics.map((t) => ranked.filter((r) => r.c.topic === t).map((r) => r.c));
  const candidates = [];
  for (let i = 0; candidates.length < max && lanes.some((l) => i < l.length); i++) {
    for (const lane of lanes) if (i < lane.length && candidates.length < max) candidates.push(lane[i]);
  }
  return { generatedAt: now, candidates, sources: report };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i]; const v = argv[i + 1];
    if (!['--brief', '--seen', '--hours', '--max'].includes(k) || v === undefined) throw new Error('usage: node pipeline/harvest.mjs --brief brief.json [--seen seen.json] [--hours 36] [--max 40] > candidates.json');
    out[k.slice(2)] = v;
  }
  if (!out.brief) throw new Error('usage: node pipeline/harvest.mjs --brief brief.json [--seen seen.json] [--hours 36] [--max 40] > candidates.json');
  return out;
}

async function main() {
  let brief; let seen = []; let args;
  try {
    args = parseArgs(process.argv.slice(2));
    brief = JSON.parse(readFileSync(args.brief, 'utf8'));
    if (args.seen) seen = JSON.parse(readFileSync(args.seen, 'utf8'));
  } catch (e) {
    process.stderr.write(`harvest: ${e.code ? `cannot read input (${e.code})` : e.message}\n`);
    process.exitCode = 2;
    return;
  }
  let result;
  try {
    result = await harvest({ brief, seen, hours: Number(args.hours ?? 36), max: Number.parseInt(args.max ?? '40', 10) });
  } catch (e) {
    result = { generatedAt: Date.now(), candidates: [], sources: [{ name: 'harvest', ok: false, count: 0, error: errWord(e) }] };
  }
  const okN = result.sources.filter((s) => s.ok).length;
  process.stderr.write(`harvest: ${result.candidates.length} candidates from ${okN}/${result.sources.length} reachable sources\n`);
  process.stdout.write(JSON.stringify(result, null, 1) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

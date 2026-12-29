#!/usr/bin/env node
// node pipeline/people.mjs --state app/state.json --out feed/people.json [--hours 336]
//
// What the people the reader follows wrote away from X: Hacker News, LessWrong and Reddit posts
// and comments, with their full text, from each site's own public API or feed. No login, no key.
// Someone is followed here when their X handle is on the reader's list and not muted, so one
// switch covers them everywhere. Everything fetched is untrusted: cleaned, cut and only ever data.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { canonicalUrl } from './lib/canon.mjs';
import { cleanText, looksLikeInjection } from './lib/sanitize.mjs';
import { parseFeed } from './lib/feed.mjs';
import { accountsFromApp } from './x/scan.mjs';

/** X handle (lower case) -> the same person's names elsewhere. */
export const PEOPLE = {
  gwern: { name: 'Gwern', hn: 'gwern', lesswrong: 'gwern', reddit: 'gwern', subreddits: ['mlscaling', 'gwern'] },
};
export const USER_AGENT = 'defence-feed/1.0 (personal feed reader)';
const TEXT_MAX = 6000;
const PER_SITE = 40;
const MIN_TEXT = 120; // shorter replies ("Yes, see above.") say nothing on their own

const ms = (v) => (Number.isFinite(v) && v > 0 ? v : null);

async function getText(url, { fetchImpl, timeoutMs, init = {} }) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { ...init, signal: ctl.signal, redirect: 'follow', headers: { 'user-agent': USER_AGENT, ...(init.headers || {}) } });
    if (!res.ok) throw new Error(`http ${res.status}`);
    return (await res.text()).slice(0, 3_000_000);
  } finally { clearTimeout(timer); }
}

export function fromHn(json) {
  if (!Array.isArray(json?.hits)) throw new Error('unexpected shape');
  return json.hits.filter((h) => /^\d{1,12}$/.test(String(h?.objectID ?? ''))).map((h) => ({
    url: `https://news.ycombinator.com/item?id=${h.objectID}`,
    kind: h.comment_text ? 'comment' : 'post',
    on: h.story_title || h.title || '', link: h.comment_text ? null : h.url || null,
    text: h.comment_text || h.story_text || '', points: Number.isFinite(h.points) ? h.points : null, publishedAt: ms(h.created_at_i * 1000),
  }));
}

export function fromLessWrong(json) {
  const err = json?.errors?.[0]?.message;
  if (err) throw new Error(cleanText(String(err), 160));
  const row = (kind) => (r) => ({
    url: r?.pageUrl, kind, on: kind === 'post' ? r?.title : r?.post?.title || '', link: null,
    text: r?.contents?.markdown || '', points: Number.isFinite(r?.baseScore) ? r.baseScore : null, publishedAt: ms(Date.parse(r?.postedAt)),
  });
  const c = json?.data?.comments?.results; const p = json?.data?.posts?.results;
  if (!Array.isArray(c) || !Array.isArray(p)) throw new Error('unexpected shape');
  return [...p.map(row('post')), ...c.map(row('comment'))];
}

export function fromReddit(xml) {
  const { kind, items } = parseFeed(xml);
  if (!kind) throw new Error('not a feed');
  return items.map((i) => {
    const comment = /^\/u\/\S+ on /i.test(i.title || '');
    return { url: i.link, kind: comment ? 'comment' : 'post', on: String(i.title || '').replace(/^\/u\/\S+ on /i, ''), link: null, text: i.summary || '', points: null, publishedAt: i.published };
  });
}

/** A Reddit feed with only the entries written by one user. */
export function onlyBy(xml, user) {
  const by = new RegExp(`<name>\\s*/u/${user}\\s*</name>`, 'i');
  return String(xml).replace(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry\s*>/gi, (e) => (by.test(e) ? e : ''));
}

const LW = 'https://www.lesswrong.com/graphql';
const lwAsk = (query, o) => getText(LW, { ...o, init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }) } }).then(JSON.parse);

const READERS = {
  hn: async (id, o) => fromHn(JSON.parse(await getText(`https://hn.algolia.com/api/v1/search_by_date?tags=author_${id},(story,comment)&hitsPerPage=${PER_SITE}`, o))),
  lesswrong: async (slug, o) => {
    const who = await lwAsk(`{ GetUserBySlug(slug: "${slug}") { _id } }`, o);
    const id = who?.data?.GetUserBySlug?._id;
    if (!/^[A-Za-z0-9]{8,30}$/.test(id || '')) throw new Error('user not found');
    return fromLessWrong(await lwAsk(`{
      posts(selector: { userPosts: { userId: "${id}", sortedBy: "new" } }, limit: 10) { results { title postedAt baseScore pageUrl contents { markdown } } }
      comments(selector: { allRecentComments: { userId: "${id}", sortBy: "new" } }, limit: ${PER_SITE}) { results { postedAt baseScore pageUrl post { title } contents { markdown } } }
    }`, o));
  },
  // A profile can be hidden (404) while the person still posts: then look for their name in the
  // public feeds of the communities they post to. Anything but a 404 is a refusal, and stands.
  reddit: async (id, o, who) => {
    try { return fromReddit(await getText(`https://www.reddit.com/user/${id}/.rss?limit=${PER_SITE}`, o)); } catch (e) { if (e.message !== 'http 404' || !who.subreddits?.length) throw e; }
    const out = [];
    for (const sub of who.subreddits) out.push(...fromReddit(onlyBy(await getText(`https://www.reddit.com/r/${sub}/new/.rss?limit=100`, o), id)));
    return out;
  },
};

/** @param {{handles:string[], now?:number, hours?:number, fetchImpl?:Function, timeoutMs?:number}} opts */
export async function readPeople({ handles, now = Date.now(), hours = 336, fetchImpl = globalThis.fetch, timeoutMs = 15000 }) {
  const since = now - hours * 3600000;
  const items = []; const sources = [];
  for (const handle of [...new Set(handles.map((h) => h.toLowerCase()))].filter((h) => Object.hasOwn(PEOPLE, h))) {
    const who = PEOPLE[handle];
    await Promise.all(Object.keys(READERS).filter((site) => who[site]).map(async (site) => {
      const src = { who: who.name, site, ok: false, count: 0 };
      sources.push(src);
      try {
        const got = await READERS[site](who[site], { fetchImpl, timeoutMs }, who);
        src.ok = true; src.count = got.length; src.latest = Math.max(0, ...got.map((g) => g.publishedAt || 0)) || null;
        for (const g of got) {
          const url = canonicalUrl(g.url || '');
          if (!url || !g.publishedAt || g.publishedAt < since || g.publishedAt > now + 3600000) continue;
          const raw = `${g.on} ${g.text}`;
          const text = cleanText(g.text, TEXT_MAX);
          if (looksLikeInjection(raw) || looksLikeInjection(text)) { src.dropped = (src.dropped || 0) + 1; continue; }
          if (text.length < MIN_TEXT && !(g.kind === 'post' && (g.link || g.on))) continue;
          const it = { url, who: who.name, site, kind: g.kind, on: cleanText(g.on, 200), publishedAt: g.publishedAt, text };
          if (g.points != null) it.points = g.points;
          const link = g.link ? canonicalUrl(g.link) : null;
          if (link) it.link = link;
          items.push(it);
        }
      } catch (e) { src.error = e?.name === 'AbortError' ? 'timeout' : cleanText(String(e?.message || e), 160) || 'error'; }
    }));
  }
  items.sort((a, b) => b.publishedAt - a.publishedAt);
  sources.sort((a, b) => (a.who + a.site < b.who + b.site ? -1 : 1));
  return { generatedAt: now, items, sources };
}

async function main() {
  const a = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) a[argv[i].replace(/^--/, '')] = argv[i + 1];
  if (!a.state || !a.out) { process.stderr.write('usage: node pipeline/people.mjs --state app/state.json --out feed/people.json [--hours 336]\n'); process.exitCode = 2; return; }
  let accounts;
  try { accounts = accountsFromApp(JSON.parse(readFileSync(a.state, 'utf8'))) || []; } catch { process.stderr.write('people: cannot read the app settings\n'); process.exitCode = 2; return; }
  const out = await readPeople({ handles: accounts.map((x) => String(x.handle || '')), hours: Number(a.hours) || 336 });
  mkdirSync(dirname(a.out), { recursive: true });
  writeFileSync(a.out + '.tmp', JSON.stringify(out, null, 1) + '\n'); renameSync(a.out + '.tmp', a.out);
  // The log says only which sites answered, never what was read.
  process.stderr.write(`people: ${out.items.length} items; ${out.sources.map((s) => `${s.site} ${s.ok ? s.count : s.error}`).join(', ')}\n`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

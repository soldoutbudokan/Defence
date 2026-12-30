// Reads the feeds and works out which headlines are new and could be big. Everything here is
// text from the open web: it is cleaned and only ever treated as data.
import { cleanText } from '../../pipeline/lib/sanitize.mjs';
import { sameStorySets, storySet } from '../../pipeline/lib/canon.mjs';
import { outletOf } from '../../app/js/data/outlets.js';

// Headlines written at the model rather than at readers. The feeds are known outlets and the model
// can only answer with a score, so this is a second lock; the feed agent's far wider net would
// drop real news.
const PLANTED = /\b(ignore|disregard|forget|override)\b.{0,30}\b(instructions?|prompts?|rules)\b|\bsystem prompt\b|\b(score|rate|rank|mark) (this|it)\b.{0,30}\b10\b|"alert"\s*:/i;

const MAX_BYTES = 90_000;           // feeds list the newest first, so the start is enough
const MAX_JSON = 1_500_000;
const PER_FEED = 14;
export const FRESH_MS = 90 * 60000;        // older than this is no longer breaking

async function readStart(res, max) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let out = '', n = 0;
  while (n < max) {
    const { done, value } = await reader.read();
    if (done) return out + dec.decode();
    n += value.length;
    out += dec.decode(value, { stream: true });
  }
  await reader.cancel().catch(() => {});
  return out;
}

const field = (block, name) => {
  const a = block.indexOf('<' + name);
  if (a < 0) return '';
  const b = block.indexOf('>', a), c = block.indexOf('</' + name, b);
  if (b < 0 || c < 0) return '';
  const t = block.slice(b + 1, c).trim();
  return t.startsWith('<![CDATA[') ? t.slice(9, t.lastIndexOf(']]>')) : t;
};

/** The first few items of an RSS document, which may be cut off at the end. The summary stays raw
 *  until someone wants it: most items were read a minute ago. */
export function parseItems(xml, max = PER_FEED) {
  const out = [];
  let at = 0;
  while (out.length < max) {
    const a = xml.indexOf('<item', at);
    if (a < 0) break;
    const b = xml.indexOf('</item>', a);
    if (b < 0) break;
    const block = xml.slice(a, b);
    at = b + 7;
    out.push({ title: field(block, 'title'), url: field(block, 'link').replace(/&amp;/g, '&'), get summary() { return field(block, 'description').slice(0, 1500); }, published: Date.parse(field(block, 'pubDate')) || 0 });
  }
  return out;
}

export function parseEspn(text) {
  const j = JSON.parse(text);
  return [...(Array.isArray(j.breakingNews) ? j.breakingNews : []), ...(Array.isArray(j.headlines) ? j.headlines : [])]
    .filter((h) => h && !/^(Recap|Preview|Media)$/.test(h.type))
    .map((h) => ({ title: h.headline, url: h.links?.web?.href, summary: h.description, published: Date.parse(h.originallyPosted || h.published) || 0 }));
}

export async function readSource(src, fetchFn = fetch) {
  const res = await fetchFn(src.url, { headers: { 'user-agent': 'defence-alerts/1.0', accept: src.json ? 'application/json' : 'application/rss+xml, application/xml, text/xml' }, signal: AbortSignal.timeout(9000) });
  if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error('http ' + res.status); }
  const items = src.json ? parseEspn(await readStart(res, MAX_JSON)) : parseItems(await readStart(res, MAX_BYTES));
  return items.filter((i) => typeof i.title === 'string' && i.title && typeof i.url === 'string')
    .map((i) => Object.assign(i, { source: src.name, kind: src.kind }));
}

// Kinds of article that are never the news itself.
const FILLER = [
  /^(live|watch|listen|opinion|analysis|podcast|video|photos?|gallery|quiz|review|preview|recap|explainer|fact check)\b\s*[:|-]/i,
  /\b(fantasy|odds|best bets?|betting|promo code|bonus code|sportsbook|draftkings|fanduel|betmgm|parlays?|mock drafts?|power rankings?|snap counts?|trade grades?|report cards?|how to watch|what channel|start time|where to watch|predictions?|takeaways|winners and losers|things to know|what to know|what we know|live updates|as it happened|highlights|in pictures|expert picks|best picks|picks against|horoscope|crossword|wordle)\b/i,
  /^(how|why|what|who(?! declares| says| warns)|when|where|which|here'?s|meet|inside|ranking|top \d+|\d+ (things|reasons|ways|best|takeaways))\b/i,
  /\?\s*$/,
];
export const isFiller = (t) => FILLER.some((r) => r.test(t));

// Sports feeds carry hundreds of small stories a day. Only ones that say something happened go to
// the model, unless several outlets have the story.
const EVENT = /\b(trad(e|es|ed|ing)|acquir\w+|land(s|ed)?|deal|blockbuster|sign(s|ed|ing)?|agree(s|d|ment)?|join(s|ed)?|transfer\w*|fir(es?|ed|ing)|sack(s|ed)?|hire(s|d)?|resign(s|ed)?|step(s|ped|ping)? down|part(s|ed|ing)? ways|retir\w+|dies|died|dead|death|kill(s|ed)|crash\w*|arrest\w*|charged|indicted|suspend\w*|suspension|ban(s|ned)?|out for|season-ending|tor(e|n)|achilles|acl|ruptur\w+|surgery|hospitali[sz]ed|collaps\w+|cancer|wins?|won|champions?|championship|title|gold|record|first ever|no-hitter|perfect game|breaking|sources?|report(s|ed|edly)?|sold|sale|relocat\w+|expansion|lockout|strike|cancel\w*|postpon\w*|abandon\w*|request(s|ed)?|demands?|waive[sd]?|release[sd]?|knocked out|eliminat\w+|upset|stuns?|shock\w*|appoint\w*|named|mvp|declares?|commits?)\b/i;
export const saysEvent = (t) => EVENT.test(t);

const idOf = (outlet, words) => outlet + ':' + words;

/** The items this feed did not carry last time, minus the ones too old to matter. Cleaning text is
 *  the slow part of a run and Cloudflare's free plan allows little work, so only these are cleaned. */
export function unread(raw, last, now) {
  const had = {};
  return raw.filter((r) => !(r.published && now - r.published > FRESH_MS) && !(had[r.source] ||= new Set(last[r.source])).has(r.title));
}

/** Cleans raw items and drops the unusable ones. */
export function tidy(raw, now) {
  const out = [];
  const have = new Set();
  for (const r of raw) {
    const title = cleanText(r.title, 180);
    if (title.length < 12) continue;
    const outlet = outletOf(r.url);
    if (!outlet) continue;
    const words = [...storySet(title)].join(' ');
    const id = idOf(outlet, words);
    if (have.has(id)) continue;
    have.add(id);
    const hostile = PLANTED.test(title);
    const summary = cleanText(r.summary, 260);
    out.push({
      id, title, outlet, words, kind: r.kind, url: r.url.split('#')[0], published: r.published,
      summary: PLANTED.test(summary) ? '' : summary,
      stale: hostile || isFiller(title) || !r.published || now - r.published > FRESH_MS || r.published - now > 600000,
    });
  }
  return out;
}

/** Counts the outlets that have run the same story, the item's own included. */
export function outletCounter(recent) {
  const rows = recent.map((r) => ({ outlet: r.outlet, words: new Set(r.words.split(' ')) }));
  return (item) => {
    const mine = new Set(item.words.split(' '));
    const names = new Set([item.outlet]);
    for (const r of rows) {
      if (names.has(r.outlet)) continue;
      let shared = false;                 // a cheap look first: nearly every pair has no word in common
      for (const w of mine) if (r.words.has(w)) { shared = true; break; }
      if (shared && sameStorySets(mine, r.words)) names.add(r.outlet);
    }
    return names.size;
  };
}
export const sameWords = (a, b) => sameStorySets(new Set(a.split(' ')), new Set(b.split(' ')));

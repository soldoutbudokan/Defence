// Gatekeeper between what the feed agent wrote and what is stored. Deterministic; a manipulated or
// sloppy model output must not be able to put junk in the feed.
import { canonicalUrl, cardId, domainOf, similar, sameStory, titleKey, xStatus } from './canon.mjs';
import { cleanText, looksLikeInjection } from './sanitize.mjs';
import { baitReasons } from './slop.mjs';

export const SOURCE_TYPES = ['paper', 'blog', 'news', 'hn', 'x', 'release', 'data', 'video', 'thread'];
export const CLAIM_TYPES = ['paper', 'news', 'data'];
export const SHORTENERS = [
  'bit.ly', 't.co', 'tinyurl.com', 'goo.gl', 'ow.ly', 'buff.ly', 'lnkd.in', 'is.gd', 'rebrand.ly', 'cutt.ly',
  'shorturl.at', 'tiny.cc', 'rb.gy', 'dlvr.it', 'trib.al', 'amzn.to', 'fb.me', 'j.mp', 'v.gd', 'x.gd',
  't.ly', 'bl.ink', 'shor.by', 'soo.gd', 'mailchi.mp', 'lnk.to', 'linktr.ee',
];
export const MAX_PER_RUN = 4;
export const MIN_SCORE = 0.6;
export const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

const URLISH = /https?:\/\/|\bwww\.[a-z0-9-]+\.[a-z]{2,}|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/[^\s)]/i;
const MARKDOWN = /\*\*\S|```|\]\(|^\s{0,3}#{1,6}\s|^\s{0,3}>\s|!\[/m;

function squash(s) { return s.normalize('NFC').replace(/[\s\u00A0]+/g, ' ').trim(); }

/**
 * Checks one free-text field. Returns the cleaned value (or null) and pushes reasons.
 * `min`/`max` are lengths of the cleaned text.
 */
export function checkText(value, name, min, max, reasons, { bait = false } = {}) {
  if (typeof value !== 'string') { reasons.push(`${name}: missing or not a string`); return null; }
  if (value.length > 5000) { reasons.push(`${name}: far too long`); return null; }
  const flat = squash(value);
  const clean = cleanText(value, 5000);
  let ok = true;
  if (clean !== flat || MARKDOWN.test(value)) { reasons.push(`${name}: contains markup, markdown or control characters`); ok = false; }
  if (clean.length < min) { reasons.push(`${name}: shorter than ${min} characters`); ok = false; }
  if (clean.length > max) { reasons.push(`${name}: longer than ${max} characters`); ok = false; }
  if (URLISH.test(clean)) { reasons.push(`${name}: contains a URL`); ok = false; }
  if (looksLikeInjection(value) || looksLikeInjection(clean)) { reasons.push(`${name}: reads like instructions to a model`); ok = false; }
  if (bait) {
    const why = baitReasons(clean);
    if (why.length) { reasons.push(`${name}: ${why.join(', ')}`); ok = false; }
  }
  return ok ? clean : null;
}

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function validateOne(card, ctx, env) {
  const reasons = [];
  const r = (msg) => reasons.push(msg);

  const title = checkText(card.title, 'title', 4, 110, reasons);
  const point = checkText(card.point, 'point', 40, 320, reasons);
  const why = checkText(card.why, 'why', 20, 220, reasons);
  const sourceName = card.sourceName == null ? undefined : checkText(card.sourceName, 'sourceName', 1, 60, reasons);
  const via = card.via == null ? undefined : checkText(card.via, 'via', 1, 60, reasons);

  if (title && point && why) {
    const joined = `${title}. ${point} ${why}`;
    const bait = baitReasons(joined);
    if (bait.length) r(`bait: ${bait.join(', ')}`);
    if (looksLikeInjection(joined)) r('text reads like instructions to a model');
    if (similar(title, point) > 0.8) r('point is a near-copy of the title');
  }

  const url = canonicalUrl(card.url);
  const domain = url ? domainOf(url) : null;
  if (!url) r('url: not a valid https link');
  else {
    if (SHORTENERS.includes(domain)) r('url: link shorteners are not allowed');
    if (env.candidateSet && !env.candidateSet.has(url)) {
      if (card.opened !== true) r('url: not among the harvested candidates and not marked as opened');
    }
  }

  if (!SOURCE_TYPES.includes(card.sourceType)) r('sourceType: not one of the allowed types');
  if (typeof card.topic !== 'string' || !env.topics.has(card.topic)) r('topic: not one of the reader’s topics');

  let account; let postUrl;
  if (card.account != null) {
    const want = typeof card.account === 'string' ? card.account.replace(/^@/, '').toLowerCase() : '';
    account = env.accounts.get(want);
    if (!account) r('account: not one of the reader’s accounts');
    else {
      const own = url ? xStatus(url) : null;
      const post = card.postUrl != null ? xStatus(card.postUrl) : null;
      const ownOk = own && own.user.toLowerCase() === want;
      const postOk = post && post.user.toLowerCase() === want;
      if (card.postUrl != null && !postOk) r('postUrl: not a status URL of that account');
      else if (!ownOk && !postOk) r('account: url is not a post by that account and no postUrl was given');
      if (postOk) postUrl = canonicalUrl(card.postUrl);
    }
  } else if (card.postUrl != null) r('postUrl: given without an account');

  let publishedAt;
  if (card.publishedAt != null) {
    if (typeof card.publishedAt !== 'number' || !Number.isFinite(card.publishedAt) || card.publishedAt <= 0
      || card.publishedAt > env.now + 86400000) r('publishedAt: not a plausible millisecond timestamp');
    else publishedAt = Math.floor(card.publishedAt);
  }

  let score = null;
  if (typeof card.score !== 'number' || !Number.isFinite(card.score)) r('score: missing or not a number');
  else {
    score = Math.min(1, Math.max(0, card.score));
    if (score < MIN_SCORE) r('not good enough to show');
  }

  let sure;
  const needsSure = CLAIM_TYPES.includes(card.sourceType) || card.claim === true;
  if (card.claim != null && typeof card.claim !== 'boolean') r('claim: must be true or false');
  if (card.sure != null) {
    if (!isPlainObject(card.sure)) r('sure: must be an object');
    else {
      const note = checkText(card.sure.note, 'sure.note', 10, 200, reasons, { bait: true });
      if (![1, 2, 3, 4].includes(card.sure.level)) r('sure.level: must be 1, 2, 3 or 4');
      else if (note) sure = { level: card.sure.level, note };
    }
  } else if (needsSure) r('sure: required for an empirical claim');

  let batch = card.batch == null ? env.batch : card.batch;
  if (typeof batch !== 'string' || !/^[\w.:-]{1,40}$/.test(batch)) { r('batch: must be a short id string'); batch = null; }

  if (reasons.length) return { reasons };

  const doc = { id: cardId(url), title, point, why, url, domain };
  if (sourceName) doc.sourceName = sourceName;
  doc.sourceType = card.sourceType;
  doc.topic = card.topic;
  if (account) doc.account = account;
  if (postUrl) doc.postUrl = postUrl;
  if (publishedAt !== undefined) doc.publishedAt = publishedAt;
  doc.foundAt = env.now;
  doc.addedAt = env.now;
  doc.score = score;
  if (sure) doc.sure = sure;
  if (via) doc.via = via;
  doc.batch = batch;
  return { doc };
}

/**
 * @param {object[]} cards  what the agent wrote
 * @param {{topics:string[], accounts:string[], seen:{u:string,t:string}[], now:number, candidates?:{url:string}[], batch?:string, maxPerRun?:number}} ctx
 * @returns {{ ok: object[], rejected: {title:string, reasons:string[]}[] }}
 */
export function validateCards(cards, ctx = {}) {
  const now = Number.isFinite(ctx.now) ? ctx.now : Date.now();
  const rejected = [];
  if (!Array.isArray(cards)) return { ok: [], rejected: [{ title: '', reasons: ['cards: not an array'] }] };

  const env = {
    now,
    topics: new Set((ctx.topics || []).filter((t) => typeof t === 'string')),
    accounts: new Map((ctx.accounts || []).filter((a) => typeof a === 'string' && HANDLE_RE.test(a.replace(/^@/, '')))
      .map((a) => [a.replace(/^@/, '').toLowerCase(), a.replace(/^@/, '')])),
    candidateSet: Array.isArray(ctx.candidates)
      ? new Set(ctx.candidates.map((c) => canonicalUrl(c && (c.url || c.canon))).filter(Boolean)) : null,
    batch: typeof ctx.batch === 'string' ? ctx.batch : 'b' + new Date(now).toISOString().slice(0, 16).replace(/[-:]/g, ''),
  };
  const seen = (Array.isArray(ctx.seen) ? ctx.seen : []).filter(isPlainObject);
  const seenUrls = new Set(seen.map((s) => s.u).filter((u) => typeof u === 'string'));
  const seenTitles = seen.map((s) => s.t).filter((t) => typeof t === 'string' && t);
  const cap = Number.isInteger(ctx.maxPerRun) && ctx.maxPerRun > 0 ? Math.min(ctx.maxPerRun, MAX_PER_RUN) : MAX_PER_RUN;

  const label = (c) => (isPlainObject(c) ? cleanText(c.title, 110) : '');
  const passed = [];
  cards.slice(0, 60).forEach((card, index) => {
    if (!isPlainObject(card)) { rejected.push({ title: '', reasons: ['card: not an object'] }); return; }
    const res = validateOne(card, ctx, env);
    if (res.reasons) { rejected.push({ title: label(card), reasons: res.reasons }); return; }
    const reasons = [];
    if (seenUrls.has(res.doc.url)) reasons.push('duplicate: link already shown');
    else if (seenTitles.some((t) => sameStory(res.doc.title, t))) reasons.push('duplicate: a similar title was already shown');
    if (reasons.length) { rejected.push({ title: res.doc.title, reasons }); return; }
    passed.push({ doc: res.doc, index });
  });
  for (const extra of cards.slice(60)) rejected.push({ title: label(extra), reasons: ['too many cards submitted'] });

  // Best first; ties keep the agent's order. Duplicates inside the batch lose to the better card.
  passed.sort((a, b) => b.doc.score - a.doc.score || a.index - b.index);
  const ok = [];
  for (const { doc } of passed) {
    if (ok.some((k) => k.url === doc.url || k.id === doc.id || sameStory(k.title, doc.title))) {
      rejected.push({ title: doc.title, reasons: ['duplicate within the batch'] });
    } else if (ok.length >= cap) {
      rejected.push({ title: doc.title, reasons: ['over the per-run cap'] });
    } else ok.push(doc);
  }
  return { ok, rejected };
}

export { titleKey };

// URL canonicalisation, card ids and title similarity. Pure functions, no I/O.
import { createHash } from 'node:crypto';

const TRACKING = new Set([
  'ref', 'ref_src', 'ref_url', 'fbclid', 'gclid', 'gclsrc', 'dclid', 'msclkid', 'yclid',
  'igshid', 'mc_cid', 'mc_eid', '_hsenc', '_hsmi',
]);
const HANDLE = '[A-Za-z0-9_]{1,15}';
const X_STATUS = new RegExp(`^/(?:#!/)?(${HANDLE})/status(?:es)?/(\\d{1,25})(?:/|$)`);
const X_ANON_STATUS = /^\/i\/(?:web\/)?status\/(\d{1,25})(?:\/|$)/;
const ARXIV = /^\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?(?:\.pdf)?\/?$/;

function bareHost(hostname) {
  return hostname.toLowerCase().replace(/\.$/, '').replace(/^(?:www|m|mobile)\./, '');
}

/** Canonical https URL, or null for anything that is not a plain public https link. */
export function canonicalUrl(input) {
  if (typeof input !== 'string' || input.length > 2000) return null;
  let u;
  try { u = new URL(input.trim()); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  let host = bareHost(u.hostname);
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':')) return null;
  if (host === 'twitter.com') host = 'x.com';

  if (host === 'x.com') {
    const m = X_STATUS.exec(u.pathname);
    if (m && m[1].toLowerCase() !== 'i') return `https://x.com/${m[1]}/status/${m[2]}`;
    const a = X_ANON_STATUS.exec(u.pathname);
    if (a) return `https://x.com/i/status/${a[1]}`;
  }
  if (host === 'arxiv.org' || host === 'export.arxiv.org') {
    const m = ARXIV.exec(u.pathname);
    if (m) return `https://arxiv.org/abs/${m[1]}`;
    host = 'arxiv.org';
  }
  if (host === 'youtu.be') {
    const id = u.pathname.split('/')[1] || '';
    if (/^[\w-]{6,20}$/.test(id)) return `https://youtube.com/watch?v=${id}`;
  }
  if (host === 'youtube.com' && u.pathname === '/watch') {
    const id = u.searchParams.get('v') || '';
    if (/^[\w-]{6,20}$/.test(id)) return `https://youtube.com/watch?v=${id}`;
  }
  if (host === 'news.ycombinator.com' && u.pathname === '/item') {
    const id = u.searchParams.get('id') || '';
    if (/^\d{1,12}$/.test(id)) return `https://news.ycombinator.com/item?id=${id}`;
  }

  const params = [];
  for (const [k, v] of u.searchParams) {
    const key = k.toLowerCase();
    if (key.startsWith('utm_') || TRACKING.has(key)) continue;
    if (host === 'x.com' && (key === 's' || key === 't')) continue;
    params.push([k, v]);
  }
  params.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const qs = new URLSearchParams(params).toString();
  const path = u.pathname.replace(/\/+$/, '');
  const port = u.port ? `:${u.port}` : '';
  return `https://${host}${port}${path}${qs ? `?${qs}` : ''}`;
}

/** { user, id } when the URL is a status URL on x.com/twitter.com, else null. */
export function xStatus(url) {
  const c = canonicalUrl(url);
  if (!c) return null;
  const m = new RegExp(`^https://x\\.com/(${HANDLE})/status/(\\d{1,25})$`).exec(c);
  if (!m || m[1] === 'i') return null;
  return { user: m[1], id: m[2] };
}

export function cardId(url) {
  const c = canonicalUrl(url);
  if (!c) return null;
  return 'c' + createHash('sha256').update(c).digest('hex').slice(0, 12);
}

export function domainOf(url) {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const h = bareHost(u.hostname);
    return h === 'twitter.com' ? 'x.com' : h || null;
  } catch { return null; }
}

const STOP = new Set(`a an and are as at be but by for from has have how in into is it its of on or our so than that the
their there these this those to was we were what when where which who why will with you your i s t vs via not no can do does
new using use about after over under more most some any all just up out if then also may might could should would been being
his her they them he she my me us am`.split(/\s+/));

function words(title) {
  if (typeof title !== 'string') return [];
  const flat = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const out = new Set();
  for (const w of flat.match(/[a-z0-9]+/g) || []) if (!STOP.has(w)) out.add(w);
  return [...out].sort();
}

/** Order-insensitive key of a title: lowercased alphanumeric words minus stopwords, sorted, unique. */
export function titleKey(title) { return words(title).join(' '); }

/** Jaccard similarity (0..1) of the title-key word sets. Accepts titles or title keys. */
export function similar(a, b) {
  const A = new Set(words(a)); const B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Word set of a title (or title key), for repeated comparisons. */
export function storySet(title) { return new Set(words(title)); }

/** sameStory on precomputed storySet values. */
export function sameStorySets(A, B, threshold = 0.6) {
  if (!A.size || !B.size) return false;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  if (Math.min(A.size, B.size) < 3) return inter === A.size && inter === B.size;
  return inter / (A.size + B.size - inter) >= threshold;
}

/**
 * Duplicate-title test used against the seen list. Very short titles (fewer than three
 * distinctive words) only count as duplicates when identical, since Jaccard is noisy there.
 */
export function sameStory(a, b, threshold = 0.6) {
  return sameStorySets(storySet(a), storySet(b), threshold);
}

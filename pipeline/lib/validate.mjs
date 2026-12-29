// Gatekeeper between what the feed agent wrote and what is stored. Deterministic, no network.
//
// What this enforces mechanically: the shape and length of a card, a safe https link, that the link
// was harvested or appears in the agent's opened log, a "how sure" note, no known bait / blame /
// injection wording, English text, no duplicates, a score floor and a per-run cap.
// What it cannot enforce: that the card is true, that the source says what the card says, or that
// it is worth reading. Those rest on the agent following agent/REFRESH.md and on the reader's
// alpha / slop ratings. The word lists are a net, not a proof.
import { sha256Hex, canonicalUrl, cardId, domainOf, registrableDomain, sameStorySets, similar, storySet, titleKey, urlKey, urlProblem, xStatus, SHORTENERS } from './canon.mjs';
import { cleanText, givesOrders } from './sanitize.mjs';
import { baitReasons, languageReasons, looksLikePrediction } from './slop.mjs';

export { SHORTENERS };
export const SOURCE_TYPES = ['paper', 'blog', 'news', 'hn', 'x', 'release', 'data', 'video', 'thread'];
export const MAX_PER_RUN = 6;
export const MAX_WIDE = 10; // while the person has rated little (pipeline/brief.mjs, openness)
export const MIN_SCORE = 0.6;
export const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
/** Sized so a whole card fits a phone screen without scrolling. Over-long cards are rejected, never truncated. */
export const LIMITS = { title: 90, point: 280, why: 180, note: 160, total: 620, token: 40 };

const URLISH = /https?:\/\/|\bwww\.[a-z0-9-]+\.[a-z]{2,}|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/[^\s)]/i;
const MARKDOWN = /\*\*\S|```|\]\(|^\s{0,3}#{1,6}\s|^\s{0,3}>\s|!\[/m;

// ───────────────────────── source names ─────────────────────────
// A well-known name may only label a link on that publication's own site. [name pattern, hosts, kind]:
// kind 'journal' may also sit on a DOI / PubMed page; kind 'agg' is an aggregator, fine in `via`.
const JOURNAL_ALSO = ['doi.org', 'nih.gov', 'europepmc.org'];
const ARXIV_SITES = ['arxiv.org', 'alphaxiv.org', 'ar5iv.org', 'huggingface.co', 'doi.org'];
export const KNOWN_SOURCES = [
  [/\bnature\b/, ['nature.com'], 'journal'], [/^science(?: magazine| advances| translational medicine| robotics| immunology| signaling)?$|\bscience (?:magazine|advances)\b/, ['science.org'], 'journal'],
  [/\blancet\b/, ['thelancet.com'], 'journal'], [/\bnew england journal\b|\bnejm\b/, ['nejm.org'], 'journal'], [/\bjama\b/, ['jamanetwork.com'], 'journal'],
  [/\bbmj\b|\bbritish medical journal\b/, ['bmj.com'], 'journal'], [/^cell(?: reports| metabolism| systems)?$|\bcell press\b/, ['cell.com'], 'journal'],
  [/\bpnas\b|\bproceedings of the national academy\b/, ['pnas.org'], 'journal'], [/\bplos\b/, ['plos.org'], 'journal'], [/\belife\b/, ['elifesciences.org'], 'journal'],
  [/\bcochrane\b/, ['cochrane.org', 'cochranelibrary.com'], 'journal'], [/\bieee\b/, ['ieee.org'], 'journal'], [/\bacm\b/, ['acm.org'], 'journal'],
  [/\bspringer\b/, ['springer.com', 'springernature.com'], 'journal'], [/\belsevier\b|\bsciencedirect\b/, ['sciencedirect.com', 'elsevier.com'], 'journal'],
  [/\barxiv\b/, ARXIV_SITES, 'pub'], [/\bbiorxiv\b/, ['biorxiv.org', 'doi.org'], 'pub'], [/\bmedrxiv\b/, ['medrxiv.org', 'doi.org'], 'pub'],
  [/\bpubmed\b|\bnih\b|\bnational institutes of health\b/, ['nih.gov'], 'pub'], [/\bssrn\b/, ['ssrn.com'], 'pub'], [/\bnber\b|\bnational bureau of economic research\b/, ['nber.org'], 'pub'],
  [/\bnew york times\b|\bnytimes\b|\bnyt\b/, ['nytimes.com'], 'pub'], [/\bwashington post\b/, ['washingtonpost.com'], 'pub'], [/\bwall street journal\b|\bwsj\b/, ['wsj.com'], 'pub'],
  [/\bfinancial times\b|^ft$/, ['ft.com'], 'pub'], [/\beconomist\b/, ['economist.com'], 'pub'], [/\bbloomberg\b/, ['bloomberg.com'], 'pub'], [/\breuters\b/, ['reuters.com'], 'pub'],
  [/\bassociated press\b|\bap news\b/, ['apnews.com'], 'pub'], [/\bbbc\b/, ['bbc.com', 'bbc.co.uk'], 'pub'], [/\bguardian\b/, ['theguardian.com'], 'pub'],
  [/\bthe atlantic\b/, ['theatlantic.com'], 'pub'], [/\bnew yorker\b/, ['newyorker.com'], 'pub'], [/\bwired\b/, ['wired.com'], 'pub'], [/\bars technica\b/, ['arstechnica.com'], 'pub'],
  [/\bthe verge\b/, ['theverge.com'], 'pub'], [/\btechcrunch\b/, ['techcrunch.com'], 'pub'], [/\btechnology review\b/, ['technologyreview.com'], 'pub'], [/\bquanta\b/, ['quantamagazine.org'], 'pub'],
  [/\bscientific american\b/, ['scientificamerican.com'], 'pub'], [/\bnew scientist\b/, ['newscientist.com'], 'pub'], [/\bstat news\b/, ['statnews.com'], 'pub'],
  [/\bthe information\b/, ['theinformation.com'], 'pub'], [/\bthe register\b/, ['theregister.com'], 'pub'], [/\blwn\b/, ['lwn.net'], 'pub'],
  [/\bnpr\b/, ['npr.org'], 'pub'], [/\bcnn\b/, ['cnn.com'], 'pub'], [/\bfox news\b/, ['foxnews.com'], 'pub'], [/\bpolitico\b/, ['politico.com', 'politico.eu'], 'pub'], [/\baxios\b/, ['axios.com'], 'pub'],
  [/\bforbes\b/, ['forbes.com'], 'pub'], [/\bcnbc\b/, ['cnbc.com'], 'pub'], [/\bfivethirtyeight\b/, ['fivethirtyeight.com', 'abcnews.go.com'], 'pub'], [/\bpew research\b/, ['pewresearch.org'], 'pub'],
  [/\bworld health organi[sz]ation\b|^who$/, ['who.int'], 'pub'], [/\bcdc\b|\bcenters for disease control\b/, ['cdc.gov'], 'pub'], [/\bfda\b/, ['fda.gov'], 'pub'],
  [/\bimf\b|\binternational monetary fund\b/, ['imf.org'], 'pub'], [/\bworld bank\b/, ['worldbank.org'], 'pub'], [/\boecd\b/, ['oecd.org'], 'pub'], [/\bbureau of labor statistics\b|\bbls\b/, ['bls.gov'], 'pub'],
  [/\bcensus bureau\b/, ['census.gov'], 'pub'], [/\bfederal reserve\b/, ['federalreserve.gov', 'stlouisfed.org', 'newyorkfed.org', 'frbsf.org', 'chicagofed.org', 'bostonfed.org', 'clevelandfed.org', 'philadelphiafed.org', 'richmondfed.org', 'atlantafed.org', 'minneapolisfed.org', 'kansascityfed.org', 'dallasfed.org'], 'pub'],
  [/\becb\b|\beuropean central bank\b|\beurostat\b/, ['europa.eu'], 'pub'], [/\bbank of england\b/, ['bankofengland.co.uk'], 'pub'], [/\bour world in data\b/, ['ourworldindata.org'], 'pub'],
  [/\bcftc\b/, ['cftc.gov'], 'pub'], [/\bsec\b/, ['sec.gov'], 'pub'], [/\bmetaculus\b/, ['metaculus.com'], 'pub'], [/\bpolymarket\b/, ['polymarket.com'], 'pub'], [/\bkalshi\b/, ['kalshi.com'], 'pub'], [/\bfangraphs\b/, ['fangraphs.com'], 'pub'],
  [/\bopenai\b/, ['openai.com'], 'pub'], [/\banthropic\b/, ['anthropic.com'], 'pub'], [/\bdeepmind\b/, ['deepmind.google', 'deepmind.com', 'google.com', 'blog.google'], 'pub'],
  [/\bgoogle\b/, ['google.com', 'google', 'googleblog.com', 'withgoogle.com', 'google.dev'], 'pub'], [/\bmicrosoft\b/, ['microsoft.com'], 'pub'], [/\bmeta ai\b|\bfacebook\b/, ['meta.com', 'fb.com', 'facebook.com'], 'pub'],
  [/\bapple\b/, ['apple.com'], 'pub'], [/\bnvidia\b/, ['nvidia.com'], 'pub'], [/\bamazon\b|\baws\b/, ['amazon.com', 'amazon.science', 'aboutamazon.com'], 'pub'],
  [/\bhugging ?face\b/, ['huggingface.co'], 'pub'], [/\bmozilla\b/, ['mozilla.org'], 'pub'], [/\bcloudflare\b/, ['cloudflare.com'], 'pub'], [/\bnetflix\b/, ['netflix.com', 'netflixtechblog.com'], 'pub'],
  [/\bharvard\b/, ['harvard.edu', 'hbr.org'], 'pub'], [/\bstanford\b/, ['stanford.edu'], 'pub'], [/\bmit\b/, ['mit.edu', 'technologyreview.com'], 'pub'], [/\bberkeley\b/, ['berkeley.edu'], 'pub'],
  [/\boxford\b/, ['ox.ac.uk', 'oup.com'], 'pub'], [/\bcambridge\b/, ['cam.ac.uk', 'cambridge.org'], 'pub'], [/\bwikipedia\b/, ['wikipedia.org'], 'pub'], [/\byoutube\b/, ['youtube.com'], 'pub'],
  [/\bgithub\b/, ['github.com', 'github.blog', 'github.io', 'githubusercontent.com'], 'agg'], [/\bhacker news\b|\bhn\b/, ['news.ycombinator.com'], 'agg'], [/\blobsters\b/, ['lobste.rs'], 'agg'],
  [/\breddit\b/, ['reddit.com'], 'agg'], [/\btechmeme\b/, ['techmeme.com'], 'agg'], [/\bpapers with code\b/, ['paperswithcode.com'], 'agg'],
];
const AGG_HOSTS = ['news.ycombinator.com', 'lobste.rs', 'reddit.com', 'x.com', 'github.com', 'techmeme.com'];
const REAL_TLDS = new Set(`com org net edu gov io ai dev co uk de fr app blog news info int me tv xyz so science tech us ca au jp cn ru in eu ch nl se no es it br
example google rs ly gg cc to mil`.split(/\s+/));
const AUTHORITY_CLAIM = /\bpeer[- ]reviewed\b|\bfact[- ]checked\b|\bverified\b|\btrusted source\b|\bofficial source\b|\breliable source\b/i;

const onHost = (host, list) => list.some((d) => host === d || host.endsWith('.' + d));
const flatName = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ').trim();

/**
 * Reasons a source label (`sourceName` or `via`) does not belong on a link to `host`: it names a
 * well-known publication or spells a domain that is not where the link goes, or claims authority.
 * `harvestSource` is the candidate's own source name, which is allowed as is.
 */
export function sourceLabelReasons(label, host, { field = 'sourceName', harvestSource = '' } = {}) {
  const reasons = [];
  if (typeof label !== 'string' || !label || !host) return reasons;
  const name = flatName(label);
  const harvested = flatName(harvestSource || '');
  if (AUTHORITY_CLAIM.test(name)) reasons.push(`${field}: claims authority (say how sure in the sure note instead)`);
  for (const [re, hosts, kind] of KNOWN_SOURCES) {
    const m = re.exec(name);
    if (!m) continue;
    if (onHost(host, hosts) || (kind === 'journal' && onHost(host, JOURNAL_ALSO))) continue;
    if (field === 'via' && kind === 'agg') continue;
    if (harvested && harvested.includes(m[0])) continue;
    reasons.push(`${field}: names a well-known source that is not where the link goes`);
    break;
  }
  const site = registrableDomain(host);
  for (const m of name.matchAll(/(?<![\w.-])((?:[a-z0-9-]+\.)+([a-z]{2,}))(?![\w-])/g)) {
    if (!REAL_TLDS.has(m[2]) || /^(?:asp|ml|vb|ado)\.net$/.test(m[1])) continue;
    const d = m[1].replace(/^www\./, '');
    if (registrableDomain(d) === site || (field === 'via' && onHost(d, AGG_HOSTS))) continue;
    reasons.push(`${field}: names a domain that is not where the link goes`);
    break;
  }
  return reasons;
}

// A note that admits thin evidence cannot sit under "Likely" or "Well established".
const WEAK_EVIDENCE = /\b(unverified|unconfirmed|rumou?r(ed|s)?|anonymous|hearsay|self[- ]reported|not (yet )?(peer[- ])?reviewed|not replicated|single (source|study|account)|one (anonymous|unnamed) |(him|her|them)sel(f|ves)\b.*\bown\b|own test|no (independent|outside) (check|confirmation|replication)|anecdot)/i;

/** The version a release card is about ("uv 0.14.0 ..." -> "0.14.0"), or null. */
export function releaseVersion(title) {
  const m = String(title || '').match(/\bv?(\d+\.\d+(?:\.\d+){0,2})\b/);
  return m ? m[1] : null;
}

const FORGES = ['github.com', 'gitlab.com', 'codeberg.org', 'sr.ht', 'bitbucket.org'];
const RELEASE_PATH = /^\/[^/]+\/[^/]+\/(?:-\/)?(?:releases|tags)(?:\/|$)|^\/[^/]+\/[^/]+\/(?:-\/)?(?:blob|raw|tree|src)\/.*(?:CHANGELOG|CHANGES|RELEASES?|RELEASE[-_]NOTES|NEWS|HISTORY|WHATSNEW)(?:\.[a-z]{2,4})?$/i;

/**
 * True for release notes on the project's own ground: a release / tag / changelog path on a code
 * forge, or a page on a host whose name contains the project named in the title, with a version
 * number in the title. Only such `release` cards may omit `sure`.
 */
export function firstPartyRelease(url, title) {
  let u;
  try { u = new URL(url); } catch { return false; }
  const host = u.hostname.toLowerCase();
  if (onHost(host, FORGES)) return RELEASE_PATH.test(u.pathname);
  if (typeof title !== 'string') return false;
  const m = /(?:^|\s)([A-Za-z][\w.+-]{1,30})\s+v?\d+\.\d+/.exec(title);
  if (!m) return false;
  const name = m[1].toLowerCase().replace(/[^a-z0-9]/g, '');
  const site = (registrableDomain(host) || '').split('.')[0].replace(/[^a-z0-9]/g, '');
  return name.length >= 3 && site.length >= 3 && (site.includes(name) || name.includes(site));
}
function squash(s) { return s.normalize('NFC').replace(/[\s\u00A0]+/g, ' ').trim(); }

/**
 * Checks one free-text field. Returns the cleaned value (or null) and pushes reasons.
 * `min`/`max` are lengths of the cleaned text. Every field is checked for markup, URLs, text that
 * gives orders, over-long unbroken tokens and non-English text; `bait` adds the slop lists.
 */
export function checkText(value, name, min, max, reasons, { bait = false } = {}) {
  if (typeof value !== 'string') { reasons.push(`${name}: missing or not a string`); return null; }
  if (value.length > 5000) { reasons.push(`${name}: far too long`); return null; }
  const flat = squash(value);
  const clean = cleanText(value, 5000);
  let ok = true;
  if (clean !== flat || MARKDOWN.test(value)) { reasons.push(`${name}: contains markup, markdown or control characters`); ok = false; }
  if (clean.length < min) { reasons.push(`${name}: shorter than ${min} characters`); ok = false; }
  if (clean.length > max) { reasons.push(`${name}: longer than ${max} characters (it is ${clean.length})`); ok = false; }
  if (clean.split(' ').some((w) => w.length > LIMITS.token)) { reasons.push(`${name}: has an unbroken run of more than ${LIMITS.token} characters`); ok = false; }
  if (URLISH.test(clean)) { reasons.push(`${name}: contains a URL`); ok = false; }
  if (givesOrders(value) || givesOrders(clean)) { reasons.push(`${name}: reads like instructions to a model, the curator or the reader`); ok = false; }
  const why = bait ? baitReasons(clean) : languageReasons(clean);
  if (why.length) { reasons.push(`${name}: ${why.join(', ')}`); ok = false; }
  return ok ? clean : null;
}

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function sharesAWord(a, b) {
  const A = storySet(a); const B = storySet(b);
  for (const x of A) for (const y of B) if (x === y || (x.length >= 4 && y.length >= 4 && (x.startsWith(y) || y.startsWith(x)))) return true;
  return false;
}

/**
 * Where did this link come from? Either the harvest (trusted: our own script fetched it) or the
 * agent's opened log. The log is the agent's own record and cannot be verified here; what can be
 * checked is: an entry exists for exactly this link, it loaded (2xx), it ended on the same site,
 * the final address is itself acceptable, and the page title recorded shares a word with the card.
 */
function provenance(card, url, env, r) {
  const key = urlKey(url);
  const cand = env.candidates.get(key);
  if (cand) return cand;
  const entries = env.opened.get(key) || [];
  const entry = entries.find((e) => canonicalUrl(e.url) === url || (typeof e.finalUrl === 'string' && canonicalUrl(e.finalUrl) === url)) || entries[0];
  if (!entry) { r('url: not among the harvested candidates and not in the opened log'); return null; }
  if (!Number.isInteger(entry.status) || entry.status < 200 || entry.status > 299) r('opened log: the page did not load (status must be 2xx)');
  const seenTitle = cleanText(typeof entry.title === 'string' ? entry.title : '', 300);
  if (seenTitle.length < 3) r('opened log: no page title recorded');
  else if (givesOrders(entry.title) || givesOrders(seenTitle)) r('opened log: the page title reads like instructions; that page is disqualified');
  else if (!sharesAWord(seenTitle, `${card.title || ''} ${card.point || ''} ${card.sourceName || ''}`)) r('opened log: the page title recorded shares no word with the card');
  const host = domainOf(url);
  const loggedHost = domainOf(canonicalUrl(String(entry.url || '')) || '');
  if (entry.finalUrl != null) {
    const finalHost = typeof entry.finalUrl === 'string' && !urlProblem(entry.finalUrl) ? domainOf(entry.finalUrl) : null;
    if (!finalHost) r('opened log: the final address is not an acceptable link');
    else if (registrableDomain(finalHost) !== registrableDomain(host)) r('opened log: the page redirected to another site; link the page that was actually read');
  } else if (loggedHost !== host) r('opened log: host differs from the card’s link');
  return null;
}

function validateOne(card, ctx, env) {
  const reasons = [];
  const r = (msg) => reasons.push(msg);

  const title = checkText(card.title, 'title', 4, LIMITS.title, reasons, { bait: true });
  const point = checkText(card.point, 'point', 40, LIMITS.point, reasons, { bait: true });
  const why = checkText(card.why, 'why', 20, LIMITS.why, reasons, { bait: true });
  const sourceName = card.sourceName == null ? undefined : checkText(card.sourceName, 'sourceName', 1, 60, reasons);
  const via = card.via == null ? undefined : checkText(card.via, 'via', 1, 60, reasons);

  let joined = '';
  if (title && point && why) {
    joined = `${title}. ${point} ${why}`;
    const bait = baitReasons(joined);
    if (bait.length) r(`bait: ${bait.join(', ')}`);
    if (givesOrders(joined)) r('text reads like instructions to a model, the curator or the reader');
    if (similar(title, point) > 0.8) r('point is a near-copy of the title');
  }

  const problem = urlProblem(card.url);
  const url = problem ? null : canonicalUrl(card.url);
  const domain = url ? domainOf(url) : null;
  let cand = null;
  if (!url) r(`url: ${problem || 'not a valid https link'}`);
  else {
    cand = provenance(card, url, env, r);
    const harvestSource = cand && typeof cand.source === 'string' ? cand.source : '';
    if (sourceName) for (const m of sourceLabelReasons(sourceName, domain, { field: 'sourceName', harvestSource })) r(m);
    if (via) for (const m of sourceLabelReasons(via, domain, { field: 'via', harvestSource })) r(m);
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
    if (score < (ctx.wide ? 0.45 : MIN_SCORE)) r('not good enough to show');
  }

  // "How sure": required on every card. The one exception is first-party release notes, decided
  // from the link and title here, never from a field the model sets.
  let sure;
  if (card.claim != null && typeof card.claim !== 'boolean') r('claim: must be true or false');
  if (card.sure != null) {
    if (!isPlainObject(card.sure)) r('sure: must be an object');
    else {
      const note = checkText(card.sure.note, 'sure.note', 10, LIMITS.note, reasons, { bait: true });
      if (![1, 2, 3, 4].includes(card.sure.level)) r('sure.level: must be 1, 2, 3 or 4');
      else if (card.sure.level >= 3 && WEAK_EVIDENCE.test(note)) r('sure: the note describes weak evidence, so the level must be 1 or 2');
      else if (note) sure = { level: card.sure.level, note };
    }
  } else if (!(card.sourceType === 'release' && url && firstPartyRelease(url, title || ''))) {
    r('sure: required (level 1-4 and a note) on every card except first-party release notes');
  }
  if (joined && looksLikePrediction(joined) && !(isPlainObject(card.sure) && (card.sure.level === 1 || card.sure.level === 2))) {
    r('prediction: a dated forecast needs sure.level 1 or 2');
  }

  if (title && point && why) {
    const total = title.length + point.length + why.length + (sure ? sure.note.length : 0);
    if (total > LIMITS.total) r(`card: title, point, why and sure note add up to ${total} characters; the limit is ${LIMITS.total} so a card fits one phone screen`);
  }

  let batch = card.batch == null ? env.batch : card.batch;
  if (typeof batch !== 'string' || !/^[\w.:-]{1,40}$/.test(batch)) { r('batch: must be a short id string'); batch = null; }

  if (reasons.length) return { reasons };

  // A release on a rolling changelog page gets an id per version, so the next release from the
  // same page is a new card and not an overwrite of the old one.
  const ver = card.sourceType === 'release' && firstPartyRelease(url, title) ? releaseVersion(title) : null;
  const doc = { id: ver ? 'c' + sha256Hex(`${canonicalUrl(url)}#${ver}`).slice(0, 12) : cardId(url), title, point, why, url, domain };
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

/** Map of urlKey -> entries for the agent's opened log ([{url, status, title, finalUrl?}] or {opened:[...]}). */
export function openedIndex(opened) {
  const list = Array.isArray(opened) ? opened : opened && Array.isArray(opened.opened) ? opened.opened : [];
  const map = new Map();
  for (const e of list.slice(0, 200)) {
    if (!isPlainObject(e) || typeof e.url !== 'string') continue;
    for (const u of [e.url, e.finalUrl]) {
      const k = typeof u === 'string' ? urlKey(u) : null;
      if (!k) continue;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(e);
    }
  }
  return map;
}

/**
 * @param {object[]} cards  what the agent wrote
 * @param {{topics:string[], accounts:string[], seen:{u:string,t:string}[], now:number, candidates?:{url:string}[], opened?:object[], batch?:string, maxPerRun?:number}} ctx
 *   `candidates` is what pipeline/harvest.mjs printed; `opened` is the agent's log of pages it read.
 *   A card whose link is in neither is rejected, so with both missing nothing passes.
 * @returns {{ ok: object[], rejected: {title:string, reasons:string[]}[] }}
 */
export function validateCards(cards, ctx = {}) {
  const now = Number.isFinite(ctx.now) ? ctx.now : Date.now();
  const rejected = [];
  if (!Array.isArray(cards)) return { ok: [], rejected: [{ title: '', reasons: ['cards: not an array'] }] };

  const candidates = new Map();
  for (const c of Array.isArray(ctx.candidates) ? ctx.candidates : []) {
    if (!isPlainObject(c)) continue;
    for (const u of [c.url, c.canon, c.discussion]) {
      const k = typeof u === 'string' && !urlProblem(u) ? urlKey(u) : null;
      if (k && !candidates.has(k)) candidates.set(k, c);
    }
  }
  const env = {
    now,
    topics: new Set((ctx.topics || []).filter((t) => typeof t === 'string')),
    accounts: new Map((ctx.accounts || []).filter((a) => typeof a === 'string' && HANDLE_RE.test(a.replace(/^@/, '')))
      .map((a) => [a.replace(/^@/, '').toLowerCase(), a.replace(/^@/, '')])),
    candidates,
    opened: openedIndex(ctx.opened),
    batch: typeof ctx.batch === 'string' ? ctx.batch : 'b' + new Date(now).toISOString().slice(0, 16).replace(/[-:]/g, ''),
  };
  const seen = (Array.isArray(ctx.seen) ? ctx.seen : []).filter(isPlainObject);
  const seenKeys = new Set();
  for (const s of seen) if (typeof s.u === 'string') { seenKeys.add(s.u); const k = urlKey(s.u); if (k) seenKeys.add(k); }
  const seenReleases = new Set();
  for (const s of seen) { const v = releaseVersion(s.t); const k = typeof s.u === 'string' ? urlKey(s.u) : null; if (v && k) seenReleases.add(`${k}#${v}`); }
  const seenTitles = seen.map((s) => s.t).filter((t) => typeof t === 'string' && t).map((t) => storySet(t));
  const cap = Number.isInteger(ctx.maxPerRun) && ctx.maxPerRun > 0 ? Math.min(ctx.maxPerRun, ctx.wide ? MAX_WIDE : MAX_PER_RUN) : ctx.wide ? MAX_WIDE : MAX_PER_RUN;

  const label = (c) => (isPlainObject(c) ? cleanText(c.title, 110) : '');
  const passed = [];
  cards.slice(0, 60).forEach((card, index) => {
    if (!isPlainObject(card)) { rejected.push({ title: '', reasons: ['card: not an object'] }); return; }
    const res = validateOne(card, ctx, env);
    if (res.reasons) { rejected.push({ title: label(card), reasons: res.reasons }); return; }
    const reasons = [];
    // Release notes often live on one rolling page (CHANGELOG.md), so a release is one story per
    // version, not per link: the next version from the same page is new.
    const ver = res.doc.sourceType === 'release' && firstPartyRelease(res.doc.url, res.doc.title) ? releaseVersion(res.doc.title) : null;
    const key = ver ? `${urlKey(res.doc.url)}#${ver}` : urlKey(res.doc.url);
    const words = storySet(res.doc.title);
    if (ver) { if (seenReleases.has(key)) reasons.push('duplicate: this release was already shown'); }
    else if (seenKeys.has(res.doc.url) || seenKeys.has(key)) reasons.push('duplicate: link already shown');
    else if (seenTitles.some((t) => sameStorySets(words, t))) reasons.push('duplicate: a similar title was already shown');
    if (reasons.length) { rejected.push({ title: res.doc.title, reasons }); return; }
    passed.push({ doc: res.doc, index, key, words });
  });
  for (const extra of cards.slice(60)) rejected.push({ title: label(extra), reasons: ['too many cards submitted'] });

  // Best first; ties keep the agent's order. Duplicates inside the batch lose to the better card.
  passed.sort((a, b) => b.doc.score - a.doc.score || a.index - b.index);
  const ok = []; const kept = [];
  for (const p of passed) {
    if (kept.some((k) => k.key === p.key || k.doc.id === p.doc.id || sameStorySets(k.words, p.words))) {
      rejected.push({ title: p.doc.title, reasons: ['duplicate within the batch'] });
    } else if (ok.length >= cap) {
      rejected.push({ title: p.doc.title, reasons: ['over the per-run cap'] });
    } else { ok.push(p.doc); kept.push(p); }
  }
  return { ok, rejected };
}

export { titleKey };

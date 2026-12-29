// URL safety, canonicalisation, story keys, card ids and title similarity.
// Pure functions, no I/O, no imports: this file also runs unchanged in a browser.

// ───────────────────────────── lists (owner-editable) ─────────────────────────────

/** Link shorteners: the destination cannot be known without a network call, so they are refused. */
export const SHORTENERS = [
  'bit.ly', 'bitly.com', 'bitly.is', 't.co', 'tinyurl.com', 'goo.gl', 'goo.su', 'g.co', 'ow.ly', 'buff.ly', 'lnkd.in', 'is.gd',
  'rebrand.ly', 'cutt.ly', 'shorturl.at', 'shorturl.com', 'short.io', 'short.gy', 'tiny.cc', 'tiny.one', 'rb.gy', 'dlvr.it',
  'trib.al', 'amzn.to', 'amzn.eu', 'a.co', 'fb.me', 'j.mp', 'v.gd', 'x.gd', 't.ly', 'bl.ink', 'shor.by', 'soo.gd', 'mailchi.mp',
  'lnk.to', 'linktr.ee', 'qr.ae', 'adf.ly', 'bit.do', 'cli.re', 'clck.ru', 'cl.ly', 'db.tt', 'fal.cn', 'git.io', 'hubs.ly', 'hubs.la',
  'ift.tt', 'kutt.it', 'lc.chat', 'mcaf.ee', 'msft.it', 'aka.ms', 'nyti.ms', 'wapo.st', 'econ.st', 'on.ft.com', 'reut.rs', 'bbc.in',
  'cnn.it', 'on.wsj.com', 'n.pr', 'apne.ws', 'tcrn.ch', 'wrd.cm', 'po.st', 'pst.cr', 'q.gs', 'qr.net', 's.id', 's2r.co',
  'shorte.st', 'snip.ly', 'sniply.io', 'spoti.fi', 'su.pr', 'surl.li', 'switchy.io', 't2m.io', 'tr.im', 'u.to', 'urlz.fr', 'urlzs.com',
  'vo.la', 'w.wiki', 'wp.me', 'x.co', 'y2u.be', 'yourls.org', 'zpr.io', 'zurl.co', '1url.com', '2.gp', '3.ly', 'chilp.it', 'ht.ly',
  'ln.run', 'n9.cl', 'oe.cd', 'page.link', 'app.link', 'onelink.me', 'smarturl.it', 'geni.us', 'fave.co', 'shope.ee', 's.click.aliexpress.com',
  'ebay.us', 'redd.it', 'flip.it', 'dub.sh', 'dub.co', 'tny.im', 'tny.sh', 'lihi.cc', 'reurl.cc', 'pse.is', 'ppt.cc', 'bom.so', 'han.gl',
  'me2.do', 'naver.me', 'url.kr', 'vvd.bz', 'kko.to', 'u.nu', 'ouo.io', 'bc.vc', 'linkvertise.com', 'beacons.ai', 'bio.link', 'lnk.bio',
  'taplink.cc', 'campsite.bio', 'tiny.pl', 'plu.sh', 'shrtco.de', '9qr.de', 'shrinkme.io', 'href.li', 'tinu.be',
];

/** Hosts that exist to bounce the visitor somewhere else (any path). Matched on the host or any parent domain. */
export const REDIRECT_HOSTS = [
  't.co', 'lnkd.in', 'l.facebook.com', 'lm.facebook.com', 'l.instagram.com', 'l.messenger.com', 'l.threads.net', 'l.threads.com',
  'out.reddit.com', 'click.redditmail.com', 'href.li', 'slack-redir.net', 'safelinks.protection.outlook.com', 'urldefense.com',
  'urldefense.proofpoint.com', 'urldefense.us', 'linkprotect.cudasvc.com', 'protect-us.mimecast.com', 'protect-eu.mimecast.com',
  'nam.safelink.emails.azure.net', 'away.vk.com', 'exit.sc', 'gate.sc', 'anon.to', 'nullrefer.com', 'dereferer.me', 'deref-gmx.net',
  'deref-web.de', 'r.search.yahoo.com', 'rd.yahoo.com', 'go.redirectingat.com', 'redirectingat.com', 'go.skimresources.com',
  'skimresources.com', 'awin1.com', 'anrdoezrs.net', 'dpbolvw.net', 'jdoqocy.com', 'tkqlhce.com', 'kqzyfj.com', 'shareasale.com',
  'shareasale-analytics.com', 'linksynergy.com', 'click.linksynergy.com', 'pntra.com', 'pxf.io', 'sjv.io', 'evyy.net', 'doubleclick.net',
  'ad.doubleclick.net', 'googleadservices.com', 'list-manage.com', 'sendgrid.net', 'mailgun.org', 'mandrillapp.com', 'hs-sites.com',
  'hubspotlinks.com', 'mkt.com', 'krtk.it', 'email.mg.substack.com', 'substack-mail.com', 'cc.dealnews.com', 'prf.hn', 'tradedoubler.com',
  'feedproxy.google.com', 'feeds.feedburner.com', 'nip.io', 'sslip.io', 'xip.io', 'localtest.me', 'lvh.me',
];

/** [host-or-parent-domain pattern, path pattern]: redirect endpoints on otherwise ordinary sites. */
const REDIRECT_PATHS = [
  [/(^|\.)google\.[a-z.]{2,6}$/, /^\/(url|imgres|interstitial|amp\/s?|search\/redirect)(\/|$)/i],
  [/(^|\.)google\.[a-z.]{2,6}$/, /^\/local\/redirect/i],
  [/(^|\.)bing\.com$/, /^\/(ck|aclk|newtabredir)(\/|$)/i],
  [/(^|\.)duckduckgo\.com$/, /^\/(l|y\.js)(\/|$)/i],
  [/(^|\.)yandex\.[a-z.]{2,6}$/, /^\/(clck|redir)/i],
  [/(^|\.)facebook\.com$/, /^\/(l\.php|flx\/warn|sharer)/i],
  [/(^|\.)linkedin\.com$/, /^\/(redir|safety\/go|slink|authwall|cws\/share)/i],
  [/(^|\.)youtube\.com$/, /^\/(redirect|attribution_link)(\/|$)/i],
  [/(^|\.)reddit\.com$/, /^\/(r\/[^/]+\/)?(s|link)\//i],
  [/(^|\.)steamcommunity\.com$/, /^\/linkfilter/i],
  [/(^|\.)vk\.com$/, /^\/away(\.php)?/i],
  [/(^|\.)medium\.com$/, /^\/m\/global-identity/i],
  [/(^|\.)x\.com$|(^|\.)twitter\.com$/, /^\/(i\/redirect|intent\/|share(\/|$))/i],
  [/(^|\.)t\.me$/, /^\/iv(\/|$)/i],
  [/(^|\.)news\.google\.com$/, /^\/(rss\/)?(articles|read)\//i],
  [/(^|\.)pinterest\.[a-z.]{2,6}$/, /^\/offsite/i],
  [/(^|\.)tumblr\.com$/, /^\/redirect/i],
  [/(^|\.)deviantart\.com$/, /^\/users\/outgoing/i],
  [/(^|\.)slack\.com$/, /^\/openid\/connect\/|^\/link/i],
  [/(^|\.)amazon\.[a-z.]{2,6}$/, /^\/gp\/(redirect|r\.html|slredirect)/i],
  [/./, /^\/(redirect|redir|out|away|goto|go|link|leave|exit|external|click|track|r)(\.php|\.aspx?|\.html?)?\/?$/i],
];

/** Top-level names that never resolve on the public internet or are special-use. */
const INTERNAL_TLDS = new Set(['localhost', 'local', 'internal', 'intranet', 'lan', 'home', 'corp', 'test', 'invalid', 'onion', 'localdomain', 'arpa', 'private']);

/** Query parameters that survive canonicalisation. Everything else (tracking, affiliate, session, paging) is dropped. */
const HOST_PARAMS = {
  'youtube.com': ['v'], 'news.ycombinator.com': ['id'], 'lesswrong.com': ['commentId'], 'alignmentforum.org': ['commentId'], 'openreview.net': ['id'], 'papers.ssrn.com': ['abstract_id'],
  'ssrn.com': ['abstract_id'], 'x.com': [], 'arxiv.org': [], 'github.com': [], 'gitlab.com': [], 'codeberg.org': [], 'lobste.rs': [],
  'reddit.com': [], 'medium.com': [], 'substack.com': [], 'wikipedia.org': [], 'nature.com': [], 'science.org': [], 'doi.org': [],
  'huggingface.co': [], 'alphaxiv.org': [], 'nytimes.com': [], 'ft.com': [], 'bloomberg.com': [], 'reuters.com': [], 'bbc.com': [],
  'bbc.co.uk': [], 'theguardian.com': [], 'economist.com': [], 'amazon.com': [], 'ebay.com': [], 'aliexpress.com': [],
};
const GENERIC_PARAMS = ['id', 'p', 'v', 'abstract_id', 'article_id', 'story_id', 'doi'];
const SEARCH_PATH = /(^|\/)(search|find|query|results?)(\/|\.[a-z]{2,5})?$/i;
const SAFE_VALUE = /^[\p{L}\p{N} ._\-:/+,]{1,120}$/u;

/** Second-level labels that are public suffixes under a country code (co.uk, com.au, ...). */
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'or', 'ne', 'go', 'gob', 'gouv', 'govt', 'mil', 'nom', 'sch', 'ltd', 'plc', 'me', 'info', 'biz', 'res', 'nic']);
/** Shared hosting where each customer has their own label. */
const SHARED_SUFFIXES = ['github.io', 'gitlab.io', 'substack.com', 'medium.com', 'blogspot.com', 'wordpress.com', 'pages.dev', 'vercel.app',
  'netlify.app', 'herokuapp.com', 'readthedocs.io', 'hashnode.dev', 'bearblog.dev', 'neocities.org', 'notion.site', 'web.app', 'fly.dev',
  'workers.dev', 'amazonaws.com', 'cloudfront.net', 'azurewebsites.net', 'appspot.com', 'firebaseapp.com', 'tumblr.com', 'ghost.io',
  'micro.blog', 'write.as', 'dreamwidth.org', 'livejournal.com', 'weebly.com', 'wixsite.com', 'squarespace.com', 'typepad.com',
  'mataroa.blog', 'onrender.com', 'surge.sh', 'codeberg.page', 'sourcehut.net', 'srht.site', 'hf.space', 'streamlit.app', 'replit.app', 'glitch.me'];

const ARXIV_HOSTS = new Set(['arxiv.org', 'export.arxiv.org', 'browse.arxiv.org', 'alphaxiv.org', 'ar5iv.org', 'ar5iv.labs.arxiv.org',
  'labs.arxiv.org', 'huggingface.co', 'papers.cool', 'arxiv-vanity.com', 'semanticscholar.org', 'api.semanticscholar.org', 'scholar.archive.org',
  'paperswithcode.com', 'arxiv.gg', 'emergentmind.com', 'catalyzex.com', 'scirate.com', 'arxiv-sanity-lite.com', 'bytez.com', 'paperreading.club']);

const HANDLE = '[A-Za-z0-9_]{1,15}';
const X_STATUS = new RegExp(`^/(?:#!/)?(${HANDLE})/status(?:es)?/(\\d{1,25})(?:/|$)`);
const X_ANON_STATUS = /^\/i\/(?:web\/)?status\/(\d{1,25})(?:\/|$)/;
const ARXIV_ID = '(\\d{4}\\.\\d{4,5}|[a-z-]+(?:\\.[A-Z]{2})?\\/\\d{7})';
const ARXIV = new RegExp(`^/(?:abs|pdf|html)/${ARXIV_ID}(?:v\\d+)?(?:\\.pdf)?/?$`);
const ARXIV_ANY = new RegExp(`(?:^|/)(?:abs|pdf|html|papers|paper|overview|arxiv|format|arxiv:)/?${ARXIV_ID}(?:v\\d+)?(?:\\.pdf)?/?$`, 'i');

// ───────────────────────────── hosts ─────────────────────────────

function bareHost(hostname) {
  return hostname.toLowerCase().replace(/^(?:www|m|mobile)\./, '');
}

function parentMatch(host, list) {
  for (const d of list) if (host === d || host.endsWith('.' + d)) return true;
  return false;
}

/**
 * The part of a host a person would call "the site": example.com for blog.example.com, example.co.uk
 * for www.example.co.uk, name.github.io for name.github.io. A heuristic, not the public suffix list.
 */
export function registrableDomain(host) {
  if (typeof host !== 'string' || !host) return null;
  const h = host.toLowerCase().replace(/\.$/, '');
  const labels = h.split('.');
  if (labels.length < 2) return h;
  for (const s of SHARED_SUFFIXES) {
    if (h.endsWith('.' + s)) return labels.slice(-(s.split('.').length + 1)).join('.');
  }
  const tld = labels[labels.length - 1];
  if (labels.length >= 3 && tld.length === 2 && SECOND_LEVEL.has(labels[labels.length - 2])) return labels.slice(-3).join('.');
  return labels.slice(-2).join('.');
}

function parse(input) {
  if (typeof input !== 'string' || input.length > 2000) return null;
  const raw = input.trim();
  if (!raw || /[\s\\\u0000-\u001f\u007f]/.test(raw)) return null;
  try { return new URL(raw); } catch { return null; }
}

/** Why the authority part is unacceptable, or null. `raw` is the string as written. */
function hostProblem(u, raw) {
  if (u.protocol !== 'https:') return 'not a valid https link';
  const authority = (/^https:\/\/([^/?#]*)/i.exec(raw) || [])[1] || '';
  if (u.username || u.password || authority.includes('@')) return 'has a user name in front of the host (user@host)';
  const written = authority.replace(/:\d*$/, '');
  if (/[^\x00-\x7f]/.test(written) || /%/.test(written)) return 'host is not plain ASCII';
  const host = u.hostname.toLowerCase();
  if (host.endsWith('.') || written.endsWith('.')) return 'host ends with a dot';
  if (host.startsWith('[') || host.includes(':') || /^[\d.]+$/.test(host) || /^0x[0-9a-f.x]+$/.test(host)) return 'host is an IP address';
  if (host.split('.').some((l) => l.startsWith('xn--'))) return 'host is punycode (internationalised look-alike names are not accepted)';
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(host)) return 'host is not a public DNS name';
  const tld = host.slice(host.lastIndexOf('.') + 1);
  if (!/^[a-z]{2,24}$/.test(tld) || INTERNAL_TLDS.has(tld)) return 'host is not a public DNS name';
  return null;
}

function looksLikeUrlValue(v) {
  let s = String(v);
  for (let i = 0; i < 2; i++) { try { const d = decodeURIComponent(s); if (d === s) break; s = d; } catch { break; } }
  s = s.trim();
  return /^(?:https?:|ftp:|javascript:|data:|file:|\/\/|www\.)/i.test(s) || /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/\S/i.test(s)
    || /^aHR0c[A-Za-z0-9+/=_-]{6,}$/.test(s);                                // base64 of "http"
}

/**
 * Why this link may not go on a card, or null when it is acceptable. Deterministic, no network.
 * Covers: scheme, user@host, non-ASCII / punycode / IP / trailing-dot / internal hosts, shorteners,
 * known redirect hosts and endpoints, and any path or query value that is itself a URL.
 */
// Pages that are never the source of a claim: feeds, sign-in flows, forms, raw downloads.
const NOT_A_SOURCE = [
  [/^(x|twitter)\.com$/, /^\/(?:home|explore|notifications|messages|search|i\/|settings|login|signup|compose)?(?:[/?]|$)/i],
  [/^docs\.google\.com$/, /^\/forms\//i],
  [/^drive\.google\.com$/, /^\/uc\b/i],
  [/./, /^\/(?:login|signin|sign-in|oauth|authorize|logout)(?:[/?]|$)|\/oauth\/authorize\b/i],
];

export function urlProblem(input) {
  const u = parse(input);
  if (!u) return 'not a valid https link';
  const hp = hostProblem(u, input.trim());
  if (hp) return hp;
  const full = u.hostname.toLowerCase();
  const host = bareHost(full);
  if (parentMatch(host, SHORTENERS) || parentMatch(full, SHORTENERS)) return 'link shorteners are not allowed';
  if (parentMatch(full, REDIRECT_HOSTS)) return 'redirect or tracking host';
  for (const [h, p] of REDIRECT_PATHS) if (h.test(full) && p.test(u.pathname)) return 'redirect endpoint (the real destination is hidden)';
  if (NOT_A_SOURCE.some(([h, re]) => h.test(host) && re.test(u.pathname + u.search))) return 'not a readable source (a feed, form, sign-in or download page)';
  let path = u.pathname;
  try { path = decodeURIComponent(path); } catch { /* keep the raw path */ }
  if (/\/(?:https?:\/{1,2}|https?%3a|www\.)[a-z0-9-]/i.test(path)) return 'path contains another URL';
  for (const [, v] of u.searchParams) if (looksLikeUrlValue(v)) return 'a query parameter is itself a URL (open redirect)';
  return null;
}

// ───────────────────────────── canonical form ─────────────────────────────

function cleanPath(pathname) {
  return pathname.replace(/\/{2,}/g, '/').replace(/\/(?:index|default)\.(?:html?|php|aspx?|shtml|jsp)$/i, '').replace(/\/+$/, '');
}

function keptQuery(host, path, searchParams) {
  let allow = null;
  for (let h = host; h && allow === null; h = h.includes('.') ? h.slice(h.indexOf('.') + 1) : '') {
    if (Object.prototype.hasOwnProperty.call(HOST_PARAMS, h)) allow = HOST_PARAMS[h];
  }
  const generic = allow === null;
  if (generic) allow = SEARCH_PATH.test(path) || path === '' ? [...GENERIC_PARAMS, 'q'] : GENERIC_PARAMS;
  const out = [];
  const seen = new Set();
  for (const [k, v] of searchParams) {
    const key = allow.find((a) => a.toLowerCase() === k.toLowerCase());
    if (!key || seen.has(key) || !SAFE_VALUE.test(v) || looksLikeUrlValue(v)) continue;
    seen.add(key); out.push([key, v]);
  }
  out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return out.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v).replace(/%20/g, '+')}`).join('&');
}

/**
 * Canonical https URL, or null for anything that is not a plain public https link (wrong scheme,
 * user@host, IP / punycode / non-ASCII / trailing-dot / internal host). Fragments are dropped and
 * only an allow-list of query parameters survives, so tracking, affiliate and session parameters
 * never reach the store. Shorteners and redirectors are judged separately by `urlProblem`.
 */
export function canonicalUrl(input) {
  const u = parse(input);
  if (!u || hostProblem(u, input.trim())) return null;
  let host = bareHost(u.hostname);
  if (host === 'twitter.com') host = 'x.com';

  if (host === 'x.com') {
    const m = X_STATUS.exec(u.pathname);
    if (m && m[1].toLowerCase() !== 'i') return `https://x.com/${m[1]}/status/${m[2]}`;
    const a = X_ANON_STATUS.exec(u.pathname);
    if (a) return `https://x.com/i/status/${a[1]}`;
  }
  if (host === 'arxiv.org' || host === 'export.arxiv.org' || host === 'browse.arxiv.org') {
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

  const path = cleanPath(u.pathname);
  const qs = keptQuery(host, path, u.searchParams);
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

export function domainOf(url) {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const h = bareHost(u.hostname.replace(/\.$/, ''));
    return h === 'twitter.com' ? 'x.com' : h || null;
  } catch { return null; }
}

// ───────────────────────────── story keys ─────────────────────────────

/** `arxiv:<id>` or `doi:<doi>` when the URL is a paper page on arXiv, a known mirror, or a DOI-bearing publisher URL. */
export function paperKey(url) {
  const u = parse(url);
  if (!u) return null;
  const host = bareHost(u.hostname);
  let path = u.pathname;
  try { path = decodeURIComponent(path); } catch { /* raw */ }
  if (parentMatch(host, [...ARXIV_HOSTS])) {
    const m = ARXIV_ANY.exec(path);
    if (m) return `arxiv:${m[1].toLowerCase()}`;
  }
  let doi = null;
  if (host === 'doi.org' || host === 'dx.doi.org') doi = (/^\/(10\.\d{4,9}\/\S+)$/.exec(path) || [])[1];
  if (!doi) doi = (/\/doi\/(?:abs\/|full\/|pdf\/|epdf\/|pdfdirect\/|book\/|reader\/|epub\/|suppl\/)?(10\.\d{4,9}\/[^\s?#]+)/i.exec(path) || [])[1];
  if (!doi && /(^|\.)(biorxiv|medrxiv)\.org$/.test(host)) doi = (/\/content\/(?:early\/\d+\/\d+\/\d+\/)?(10\.1101\/[\d.]+\d)/.exec(path) || [])[1];
  if (!doi && /(^|\.)nature\.com$/.test(host)) { const m = /^\/articles\/([a-z]\d{4,5}-\d{3}-\d{4,5}-[\w]+)/i.exec(path); if (m) doi = `10.1038/${m[1]}`; }
  if (!doi) return null;
  doi = doi.toLowerCase().replace(/\/+$/, '').replace(/\.pdf$/, '').replace(/\/(full|abstract|pdf|epdf)$/, '');
  const ax = /^10\.48550\/arxiv\.(.+)$/.exec(doi);
  return ax ? `arxiv:${ax[1].replace(/v\d+$/, '')}` : `doi:${doi}`;
}

/**
 * Comparison key of a link: two links with the same key are the same thing to read.
 *   x:<status id> · arxiv:<id> · doi:<doi> · yt:<video id> · otherwise
 *   u:<host><path>?<kept query>, host and path lowercased, without www./m./mobile./amp., a trailing
 *   slash, index.html, a trailing .html, or an /amp path segment.
 * Returns null when the link is not acceptable at all.
 */
export function urlKey(url) {
  const c = canonicalUrl(url);
  if (!c) return null;
  const x = /^https:\/\/x\.com\/(?:[A-Za-z0-9_]{1,15}|i)\/status\/(\d{1,25})$/.exec(c);
  if (x) return `x:${x[1]}`;
  const paper = paperKey(c);
  if (paper) return paper;
  const yt = /^https:\/\/youtube\.com\/watch\?v=([\w-]{6,20})$/.exec(c);
  if (yt) return `yt:${yt[1]}`;
  const u = new URL(c);
  const host = u.host.replace(/^amp\./, '');
  const path = cleanPath(u.pathname.toLowerCase().replace(/^\/amp(?=\/)/, '').replace(/\/amp\/?$/, '').replace(/\.html?$/, ''));
  return `u:${host}${path}${u.search}`;
}

/**
 * One key per story, for collapsing duplicates in a list of cards: the `urlKey` of the card's link,
 * or `t:<titleKey>` when the card has no usable link. Accepts a card ({url, title}) or a URL string.
 */
export function storyKey(card) {
  const url = typeof card === 'string' ? card : card && card.url;
  const key = typeof url === 'string' ? urlKey(url) : null;
  if (key) return key;
  const title = card && typeof card === 'object' ? titleKey(card.title) : '';
  return title ? `t:${title}` : null;
}

// ───────────────────────────── card ids ─────────────────────────────

const K = /* @__PURE__ */ (() => {
  const k = []; const isPrime = (n) => { for (let i = 2; i * i <= n; i++) if (n % i === 0) return false; return true; };
  for (let n = 2; k.length < 64; n++) if (isPrime(n)) k.push(Math.floor((Math.cbrt(n) % 1) * 0x100000000) >>> 0);
  return k;
})();

/** SHA-256 of a string (UTF-8), hex. Plain JS so this module needs no platform crypto. */
export function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const len = bytes.length;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(bytes); padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(len / 0x20000000)); view.setUint32(padded.length - 4, (len << 3) >>> 0);
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return h.map((x) => x.toString(16).padStart(8, '0')).join('');
}

export function cardId(url) {
  const c = canonicalUrl(url);
  if (!c) return null;
  return 'c' + sha256Hex(c).slice(0, 12);
}

// ───────────────────────────── titles ─────────────────────────────

const STOP = new Set(`a an and are as at be but by for from has have how in into is it its of on or our so than that the
their there these this those to was we were what when where which who why will with you your i s t vs via not no can do does
new using use about after over under more most some any all just up out if then also may might could should would been being
his her they them he she my me us am`.split(/\s+/));

const NUMBER_WORDS = { two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11',
  twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18', nineteen: '19', twenty: '20',
  thirty: '30', forty: '40', fifty: '50', sixty: '60', seventy: '70', eighty: '80', ninety: '90', hundred: '100', thousand: '1000' };

function words(title) {
  if (typeof title !== 'string') return [];
  const flat = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const out = new Set();
  for (const w of flat.match(/[a-z0-9]+/g) || []) if (!STOP.has(w)) out.add(w);
  return [...out].sort();
}

/** Light stemmer: number words to digits, plural and verb endings off. Good enough to match rewordings. */
export function stem(word) {
  let w = NUMBER_WORDS[word] || word;
  if (/\d/.test(w) || w.length < 4) return w;
  if (w.endsWith('ies') && w.length > 4) w = w.slice(0, -3) + 'y';
  else if (w.endsWith('sses')) w = w.slice(0, -2);
  else if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  if (w.length > 4 && /([b-df-hj-np-tv-z])\1$/.test(w) && !/(ss|ll)$/.test(w)) w = w.slice(0, -1);
  return w;
}

/** Order-insensitive key of a title: lowercased alphanumeric words minus stopwords, sorted, unique. */
export function titleKey(title) { return words(title).join(' '); }

/** Stemmed content-word set of a title (or title key), for repeated comparisons. */
export function storySet(title) { return new Set(words(title).map(stem)); }

const rare = (w) => /\d/.test(w) || w.length >= 8;
const sameToken = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));

function overlap(A, B) {
  let inter = 0; let rareShared = 0;
  const used = new Set();
  for (const a of A) {
    let hit = B.has(a) && !used.has(a) ? a : null;
    if (hit === null) for (const b of B) if (!used.has(b) && sameToken(a, b)) { hit = b; break; }
    if (hit === null) continue;
    used.add(hit); inter++;
    if (rare(a) || rare(hit)) rareShared++;
  }
  return { inter, rareShared, jaccard: inter / (A.size + B.size - inter) };
}

/** Jaccard similarity (0..1) of the stemmed content words. Accepts titles or title keys. */
export function similar(a, b) {
  const A = storySet(a); const B = storySet(b);
  if (!A.size || !B.size) return 0;
  return overlap(A, B).jaccard;
}

/**
 * Same-story test on precomputed storySet values. Two titles are the same story when
 *   - they share at least 55% of their stemmed content words (Jaccard), or
 *   - they share four or more words, two of them rare (a number, or eight letters and up), and
 *     at least 34% overall, or
 *   - the shorter title (four words or more) is at least 80% contained in the longer.
 * Titles that each carry a number the other lacks (versions, dates, counts) need 80% Jaccard, so
 * "Rust 1.80" and "Rust 1.81" stay apart. Titles of fewer than three content words must be identical.
 */
export function sameStorySets(A, B, threshold = 0.55) {
  if (!A.size || !B.size) return false;
  const { inter, rareShared, jaccard } = overlap(A, B);
  const min = Math.min(A.size, B.size);
  if (min < 3) return inter === A.size && inter === B.size;
  const nums = (S, T) => [...S].some((w) => /\d/.test(w) && !T.has(w));
  if (nums(A, B) && nums(B, A)) return jaccard >= 0.8;
  if (jaccard >= threshold) return true;
  if (inter >= 4 && rareShared >= 2 && jaccard >= 0.34) return true;
  return min >= 4 && inter / min >= 0.8;
}

/** Duplicate-title test used against the seen list and inside a batch. */
export function sameStory(a, b, threshold = 0.55) {
  return sameStorySets(storySet(a), storySet(b), threshold);
}

// Decides what happens to an X/Twitter URL. Pure; shared by the worker, the options
// page, the content script and the tests.
//
// Design: default deny. On an X host only the paths listed as "allow" below load;
// everything else is a feed (or might be one) and goes to the app. One ordered rule
// list drives both decide() and the declarativeNetRequest rules, so the two cannot
// drift apart. First matching rule wins.

// Wrapped in a function: as a classic script its names would otherwise collide
// with the worker's own (a SyntaxError that stops the worker).
(function () {
const MARKERS = ['home', 'explore', 'notifications', 'other'];

// A handle. Real ones are 1-15 characters, but a counted repeat ({1,15}) compiles
// past the 2 KB per-regex limit Chrome puts on network rules, so the length is not checked.
const U = '[a-z0-9_]+';
const REST = '(/.*)?';

// Subdomains that are not the X app (help centre, developer docs, the OAuth API...).
// They are left alone. Every other subdomain (www, mobile, m, pro, tweetdeck, ...)
// is treated as X itself.
const NONFEED_SUBS = ['help', 'support', 'business', 'ads', 'analytics', 'developer', 'developers', 'docs', 'devcommunity',
  'api', 'upload', 'about', 'blog', 'legal', 'privacy', 'transparency', 'careers', 'status', 'cards-dev', 'publish', 'platform'];

// First path segments that are X pages, not handles. Anything here that is not
// allowed or given a marker by an earlier rule redirects as 'other'.
const RESERVED = ['i', 'lists', 'bookmarks', 'communities', 'jobs', 'who_to_follow', 'connect_people', 'followers',
  'topics', 'grok', 'spaces', 'events', 'moments', 'live', 'premium', 'verified', 'tweetdeck', 'news', 'feed',
  'timeline', 'trends', 'discover', 'activity', 'mentions', 'replies', 'favorites', 'likes', 'media', 'status', 'statuses'];

const ALLOWED_FIRST = ['login', 'logout', 'signup', 'account', 'settings', 'intent', 'share', 'compose', 'messages', 'oauth',
  'tos', 'privacy', 'rules', 'about', 'help', 'download', 'imprint'];

// Chrome also rejects long alternations for the same 2 KB reason, so word lists are
// split into several short rules.
const CHUNK = 6;
function words(list, make) {
  const out = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(make(list.slice(i, i + CHUNK).join('|')));
  return out;
}

// when: undefined = always, otherwise a function of the options.
const PATH_RULES = [
  // A single post, with its photo/video viewers and the lists that belong to that one post.
  { allow: true, path: `/${U}/status(es)?/[0-9]+/?` },
  { allow: true, path: `/${U}/status(es)?/[0-9]+/(photo|video)/[0-9]+/?` },
  { allow: true, path: `/${U}/status(es)?/[0-9]+/(analytics|history|mediaviewer)/?` },
  { allow: true, path: `/${U}/status(es)?/[0-9]+/(quotes|retweets|likes)/?` },
  { allow: true, path: '/i/web/status/[0-9]+/?' },
  // Login, logout, OAuth, account and settings, posting, sharing, direct messages, legal pages.
  ...words(ALLOWED_FIRST, (w) => ({ allow: true, path: `/(${w})${REST}` })),
  { allow: true, path: `/i/(flow|jf/onboarding|oauth2|oauth|premium[a-z_-]*|verified[a-z_-]*)${REST}` },
  // Files such as /robots.txt or /favicon.ico (no handle contains a dot).
  { allow: true, path: '/[^/?#]*[.][^/?#]*' },
  { allow: true, path: `/(search|hashtag)${REST}`, when: (o) => o.allowSearch },
  { marker: 'home', path: '/?' },
  { marker: 'home', path: `/(home|foryou|following)${REST}` },
  { marker: 'home', path: `/i/(foryou|following|timeline)${REST}` },
  { marker: 'explore', path: `/(explore|search|hashtag|trending)${REST}` },
  { marker: 'explore', path: `/i/(trends|trending|explore|topics)${REST}` },
  { marker: 'notifications', path: `/(i/)?notifications${REST}` },
  ...words(RESERVED, (w) => ({ marker: 'other', path: `/(${w})${REST}` })),
  // Profiles are feeds; they open only if the option says so.
  { allow: true, path: `/${U}/?`, when: (o) => o.allowProfiles },
  { allow: true, path: `/${U}/(with_replies|media|highlights|articles|photo|header_photo)/?`, when: (o) => o.allowProfiles },
  { marker: 'other', path: REST },
];
const STATUS_RULES = 5; // the first five entries above

const DEFAULT_OPTS = { allowProfiles: false, allowSearch: false };
const compiled = PATH_RULES.map((r) => new RegExp('^' + r.path + '$', 'i'));

// 'app' = X itself, 'aside' = a non-app subdomain of X, null = not X at all.
function hostKind(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.+$/, '');
  const m = /^(?:(.*)\.)?(?:x|twitter)\.com$/.exec(h);
  if (!m) return null;
  const sub = m[1] || '';
  return sub && NONFEED_SUBS.includes(sub.split('.').pop()) ? 'aside' : 'app';
}
function isXHost(hostname) { return hostKind(hostname) !== null; }

// Returns null to let the page load, or the marker to redirect with.
function decide(urlString, opts) {
  const o = Object.assign({}, DEFAULT_OPTS, opts || {});
  let u;
  try { u = new URL(urlString); } catch (e) { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (hostKind(u.hostname) !== 'app') return null;
  for (let i = 0; i < PATH_RULES.length; i++) {
    const r = PATH_RULES[i];
    if (r.when && !r.when(o)) continue;
    if (compiled[i].test(u.pathname)) return r.allow ? null : r.marker;
  }
  return 'other';
}

function isStatusPath(pathname) { return compiled.slice(0, STATUS_RULES).some((re) => re.test(pathname)); }

function target(appUrl, marker) {
  let u;
  try { u = new URL(appUrl); } catch (e) { return null; }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))) return null;
  if (isXHost(u.hostname)) return null;
  u.hash = 'from-x-' + marker;
  return u.toString();
}

// The same rule list as declarativeNetRequest rules (RE2-safe regexes: no
// lookaround, no backreferences). Higher priority = earlier in the list.
const HOST_RE = '^https?://([^/]*[.])?(x|twitter)[.]com[.]?(:[0-9]+)?';
const TAIL_RE = '([?#].*)?$';

function dnrRules(appUrl, opts) {
  const o = Object.assign({}, DEFAULT_OPTS, opts || {});
  if (!target(appUrl, 'home')) return [];
  const cond = (regexFilter) => ({ regexFilter, isUrlFilterCaseSensitive: false, resourceTypes: ['main_frame'] });
  const top = PATH_RULES.length + 1;
  const out = words(NONFEED_SUBS, (w) => ({ priority: top, action: { type: 'allow' },
    condition: cond(`^https?://([^/]*[.])?(${w})[.](x|twitter)[.]com[.]?(:[0-9]+)?([/?#]|$)`) }));
  PATH_RULES.forEach((r, i) => {
    if (r.when && !r.when(o)) return;
    out.push({
      priority: top - 1 - i,
      action: r.allow ? { type: 'allow' } : { type: 'redirect', redirect: { url: target(appUrl, r.marker) } },
      condition: cond(HOST_RE + r.path + TAIL_RE),
    });
  });
  out.forEach((r, i) => { r.id = i + 1; });
  return out;
}

// What a browser would do with these rules, for tests and for the load check.
function dnrDecide(rules, urlString) {
  let best = null;
  for (const r of rules) {
    if (!new RegExp(r.condition.regexFilter, 'i').test(urlString)) continue;
    if (!best || r.priority > best.priority) best = r;
  }
  if (!best || best.action.type === 'allow') return null;
  return best.action.redirect.url;
}

// Event filter for webNavigation: exactly the X hosts, not "anything ending in x.com".
const NAV_FILTER = { url: [
  { hostEquals: 'x.com' }, { hostSuffix: '.x.com' }, { hostEquals: 'twitter.com' }, { hostSuffix: '.twitter.com' },
  { hostEquals: 'x.com.' }, { hostSuffix: '.x.com.' }, { hostEquals: 'twitter.com.' }, { hostSuffix: '.twitter.com.' },
] };

const DefenceRulesApi = { decide, target, dnrRules, dnrDecide, isXHost, hostKind, isStatusPath, MARKERS, NAV_FILTER, NONFEED_SUBS };
if (typeof module !== 'undefined' && module.exports) module.exports = DefenceRulesApi;
if (typeof globalThis !== 'undefined') globalThis.DefenceRules = DefenceRulesApi;
})();

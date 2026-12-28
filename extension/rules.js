// Decides what happens to an X/Twitter URL. Pure, shared by the worker and tests.
// Returns null to let the page load, or the marker to redirect with.

const X_HOSTS = new Set(['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com']);

// First path segments that are feeds or feed-like browsing, mapped to a marker.
const FEEDS = {
  '': 'home', home: 'home', explore: 'explore', notifications: 'notifications', search: 'explore',
  trending: 'explore', foryou: 'home', following: 'home',
};
// `/i/...` sections that are browsing surfaces rather than a single thing.
const I_FEEDS = { trends: 'explore', timeline: 'home', grok: 'explore', topics: 'explore', communities: 'explore', bookmarks: null, flow: null };

function decide(urlString, opts) {
  const o = Object.assign({ allowProfiles: true, allowSearch: false }, opts || {});
  let u;
  try { u = new URL(urlString); } catch (e) { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (!X_HOSTS.has(u.hostname.toLowerCase())) return null;
  const seg = u.pathname.split('/').filter(Boolean).map((s) => s.toLowerCase());
  const first = seg[0] || '';

  // A single post always opens: /<user>/status/<id>, /i/status/<id>, /i/web/status/<id>.
  const si = seg.indexOf('status');
  if (si >= 1 && /^\d+$/.test(seg[si + 1] || '')) return null;
  if (si >= 1 && seg[si - 1] === 'statuses') return null;

  if (first === 'i') {
    const second = seg[1] || '';
    if (Object.prototype.hasOwnProperty.call(I_FEEDS, second)) return I_FEEDS[second];
    return null; // login flows, oauth, spaces links, etc.
  }
  if (first === 'search') return o.allowSearch ? null : 'explore';
  if (Object.prototype.hasOwnProperty.call(FEEDS, first)) return FEEDS[first];
  if (first === 'communities' || first === 'jobs') return 'explore';

  // Things that are not feeds: settings, messages, compose, login, legal pages.
  const PASS = new Set(['settings', 'messages', 'compose', 'login', 'logout', 'signup', 'account', 'oauth', 'intent', 'share', 'tos', 'privacy', 'help', 'about', 'download']);
  if (PASS.has(first)) return null;

  // Anything else is a profile (/<user>, /<user>/with_replies, /<user>/media…).
  if (seg.length >= 1 && /^[a-z0-9_]{1,15}$/.test(first)) return o.allowProfiles ? null : 'home';
  return null;
}

function target(appUrl, marker) {
  let u;
  try { u = new URL(appUrl); } catch (e) { return null; }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))) return null;
  u.hash = 'from-x-' + marker;
  return u.toString();
}

const api = { decide, target, X_HOSTS };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DefenceRules = api;

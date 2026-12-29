import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// rules.js is a classic script (shared with the service worker); load it as CommonJS.
const src = readFileSync(new URL('../../extension/rules.js', import.meta.url), 'utf8');
const mod = { exports: {} }; new Function('module', src)(mod);
const { decide, target, dnrRules, dnrDecide, isXHost, isStatusPath, MARKERS, NAV_FILTER } = mod.exports;

const APP = 'https://claude.ai/artifact/abc';
const P = { allowProfiles: true }, S = { allowSearch: true }, D = {};
const ID = '1790000000000000000';

// [url, expected marker or null (loads), options]
const TABLE = [
  // --- single posts always open
  [`https://x.com/karpathy/status/${ID}`, null, D],
  [`https://x.com/karpathy/status/${ID}/`, null, D],
  [`https://twitter.com/karpathy/status/${ID}?s=20&t=abc`, null, D],
  ['https://mobile.twitter.com/a_b/status/12345', null, D],
  [`https://X.com/Karpathy/Status/${ID}`, null, D],
  [`https://x.com/karpathy/status/${ID}/photo/1`, null, D],
  [`https://x.com/karpathy/status/${ID}/video/1`, null, D],
  [`https://x.com/karpathy/status/${ID}/analytics`, null, D],
  [`https://x.com/karpathy/statuses/${ID}`, null, D],
  [`https://x.com/i/status/${ID}`, null, D],
  [`https://x.com/i/web/status/${ID}`, null, D],
  [`https://x.com/home/status/${ID}`, null, D], // a user really called "home"
  [`https://x.com./karpathy/status/${ID}`, null, D],
  [`https://www.x.com/karpathy/status/${ID}`, null, D],
  [`https://m.twitter.com/karpathy/status/${ID}`, null, D],
  // --- login, account, posting, messages, legal
  ['https://x.com/i/flow/login', null, D], ['https://x.com/i/jf/onboarding/web?mode=login', null, D], ['https://x.com/i/jf/other', 'other', D], ['https://x.com/i/flow/signup?x=1', null, D], ['https://x.com/login', null, D],
  ['https://x.com/logout', null, D], ['https://x.com/account/access', null, D], ['https://x.com/settings/account', null, D],
  ['https://x.com/i/oauth2/authorize?client_id=a', null, D], ['https://twitter.com/intent/post?text=hi', null, D],
  ['https://x.com/intent/follow?screen_name=a', null, D], ['https://x.com/share?url=https%3A%2F%2Fa.example', null, D],
  ['https://x.com/compose/post', null, D], ['https://x.com/messages', null, D], ['https://x.com/messages/123-456', null, D],
  ['https://x.com/tos', null, D], ['https://x.com/privacy', null, D], ['https://x.com/i/premium_sign_up', null, D],
  ['https://x.com/robots.txt', null, D],
  ['https://api.twitter.com/oauth/authenticate?oauth_token=a', null, D], ['https://help.x.com/en', null, D],
  ['https://developer.x.com/en/docs', null, D],
  // --- not X at all, or not a web page: left alone
  ['https://example.com/home', null, D], ['https://notx.com/', null, D], ['https://notx.com/home', null, D],
  ['https://x.com.evil.example/home', null, D], ['https://fox.com/home', null, D], ['https://dropbox.com/home', null, D],
  ['https://twitter.com.evil.example/', null, D], ['https://evil.example/x.com/home', null, D],
  ['https://evil.example/?u=https://x.com/home', null, D], ['https://nottwitter.com/home', null, D],
  ['https://t.co/abc', null, D], ['not a url', null, D], ['chrome://extensions', null, D], ['ftp://x.com/home', null, D],
  // --- handled before the review, still handled
  ['https://x.com/', 'home', D], ['https://x.com', 'home', D], ['https://x.com/home', 'home', D], ['https://X.com/Home', 'home', D],
  ['https://x.com/home/', 'home', D], ['https://twitter.com/home?lang=en', 'home', D], ['https://www.twitter.com/', 'home', D],
  ['https://mobile.x.com/home', 'home', D], ['https://mobile.twitter.com/home', 'home', D], ['http://x.com/home', 'home', D],
  ['https://x.com/?ref=a', 'home', D], ['https://x.com/following', 'home', D], ['https://x.com/i/timeline', 'home', D],
  ['https://x.com/explore', 'explore', D], ['https://x.com/explore/tabs/trending', 'explore', D], ['https://x.com/EXPLORE/', 'explore', D],
  ['https://x.com/i/trends', 'explore', D], ['https://x.com/search?q=ai', 'explore', D], ['https://x.com/search?q=ai&f=live', 'explore', D],
  ['https://x.com/notifications', 'notifications', D], ['https://x.com/notifications/mentions', 'notifications', D],
  ['https://x.com/Notifications?x=1', 'notifications', D],
  // --- the reviewer's list (M10): every one used to load
  ['https://x.com/hashtag/ai', 'explore', D],
  ['https://x.com/i/trending/1234', 'explore', D],
  ['https://x.com/i/lists/1234', 'other', D],
  ['https://x.com/karpathy/lists', 'other', D],
  ['https://x.com/karpathy/lists', 'other', P],
  ['https://x.com/i/bookmarks', 'other', D],
  ['https://x.com/i/foryou', 'home', D],
  ['https://x.com/i/following', 'home', D],
  ['https://x.com/i/events/1234', 'other', D],
  ['https://x.com/i/spaces/1abcDEF', 'other', D],
  ['https://x.com/i/connect_people', 'other', D],
  ['https://x.com/who_to_follow', 'other', D],
  ['https://x.com./home', 'home', D],
  ['https://pro.x.com/', 'home', D], ['https://pro.x.com/i/decks/1', 'other', D],
  ['https://tweetdeck.twitter.com/', 'home', D],
  ['https://m.twitter.com/home', 'home', D],
  ['https://x.com/karpathy', 'other', D], // profiles are off by default
  // --- other feeds and reserved words, which must never be read as a handle
  ['https://x.com/i/grok', 'other', D], ['https://x.com/i/grok', 'other', P], ['https://x.com/jobs', 'other', P],
  ['https://x.com/i/communities/1', 'other', P], ['https://x.com/communities', 'other', P], ['https://x.com/lists', 'other', P],
  ['https://x.com/bookmarks', 'other', P], ['https://x.com/connect_people', 'other', P], ['https://x.com/who_to_follow', 'other', P],
  ['https://x.com/i', 'other', P], ['https://x.com/i/', 'other', P], ['https://x.com/home', 'home', P], ['https://x.com/explore', 'explore', P],
  ['https://x.com/notifications', 'notifications', P], ['https://x.com/search', 'explore', P], ['https://x.com/hashtag/ai', 'explore', P],
  ['https://x.com/topics', 'other', P], ['https://x.com/i/topics/1', 'explore', P], ['https://x.com/followers', 'other', P],
  ['https://x.com/karpathy/followers', 'other', P], ['https://x.com/karpathy/following', 'other', P], ['https://x.com/karpathy/likes', 'other', P],
  ['https://x.com/karpathy/status', 'other', P], ['https://x.com/karpathy/status/abc', 'other', P], ['https://x.com/status/123', 'other', P],
  ['https://x.com/a/b/c/d', 'other', P], ['https://x.com//home', 'other', D],
  ['https://www.x.com./explore/', 'explore', D], ['https://MOBILE.Twitter.com./Home', 'home', D], ['https://x.com:443/home', 'home', D],
  ['https://x.com:8443/home', 'home', D],
  // --- profiles and search, only when the option allows
  ['https://x.com/karpathy', null, P], ['https://x.com/Karpathy/', null, P], ['https://x.com/karpathy?lang=en', null, P],
  ['https://x.com/karpathy/with_replies', null, P], ['https://x.com/karpathy/media', null, P], ['https://x.com/karpathy/highlights', null, P],
  ['https://x.com/karpathy/articles', null, P], ['https://x.com/karpathy/with_replies', 'other', D], ['https://x.com/karpathy/media', 'other', D],
  ['https://x.com/search?q=x', null, S], ['https://x.com/hashtag/ai', null, S], ['https://x.com/karpathy', 'other', S],
  ['https://x.com/explore', 'explore', S], ['https://x.com/messages', null, P], [`https://x.com/karpathy/status/1`, null, P],
];

test('the table has no duplicate rows', () => {
  const seen = new Set();
  for (const [u, , o] of TABLE) { const k = u + JSON.stringify(o); assert.ok(!seen.has(k), 'duplicate ' + k); seen.add(k); }
});
test('decide: every URL in the table', () => {
  for (const [u, want, o] of TABLE) assert.equal(decide(u, o), want, `${u} ${JSON.stringify(o)}`);
});
test('decide with no options is the default (profiles and search off)', () => {
  assert.equal(decide('https://x.com/karpathy'), 'other');
  assert.equal(decide('https://x.com/search?q=a'), 'explore');
});
test('only the documented markers are ever emitted', () => {
  assert.deepEqual(MARKERS, ['home', 'explore', 'notifications', 'other']);
  for (const [u, , o] of TABLE) { const m = decide(u, o); assert.ok(m === null || MARKERS.includes(m), u); }
  for (const o of [D, P, S]) for (const r of dnrRules(APP, o)) {
    if (r.action.type === 'redirect') assert.match(r.action.redirect.url, /^https:\/\/claude\.ai\/artifact\/abc#from-x-(home|explore|notifications|other)$/);
  }
});
test('network rules agree with decide on every URL in the table', () => {
  for (const [u, want, o] of TABLE) {
    let href; try { href = new URL(u).href; } catch (e) { continue; } // what the browser would request
    const got = dnrDecide(dnrRules(APP, o), href);
    assert.equal(got, want ? `${APP}#from-x-${want}` : null, `${u} ${JSON.stringify(o)}`);
  }
});
test('network rules are well formed and stay inside what RE2 accepts', () => {
  const rules = dnrRules(APP, P);
  assert.equal(new Set(rules.map((r) => r.id)).size, rules.length);
  for (const r of rules) {
    assert.ok(Number.isInteger(r.id) && r.id >= 1 && r.priority >= 1);
    assert.deepEqual(r.condition.resourceTypes, ['main_frame']);
    assert.ok(!/\(\?[=!<]|\\[1-9]/.test(r.condition.regexFilter), 'lookaround or backreference in ' + r.condition.regexFilter);
    // Chrome compiles each regex into at most 2 KB: no counted repeats, short alternations (checked for real by extension/test-load.mjs).
    assert.ok(!/\{\d/.test(r.condition.regexFilter) && r.condition.regexFilter.length < 160, 'costly regex: ' + r.condition.regexFilter);
    assert.ok(['allow', 'redirect'].includes(r.action.type));
  }
  assert.deepEqual(dnrRules('', D), []);
  assert.deepEqual(dnrRules('http://example.com/', D), []);
});
test('host matching: X and its subdomains, never look-alikes', () => {
  for (const h of ['x.com', 'X.COM', 'x.com.', 'www.x.com', 'mobile.x.com', 'm.twitter.com', 'pro.x.com', 'tweetdeck.twitter.com', 'twitter.com.', 'help.x.com']) assert.ok(isXHost(h), h);
  for (const h of ['notx.com', 'fox.com', 'dropbox.com', 'x.com.evil.example', 'xx.com', 'x.co', 'twitter.com.evil.example', 'nottwitter.com', '', 'localhost']) assert.ok(!isXHost(h), h);
});
test('the navigation event filter cannot match hosts that merely end in x.com', () => {
  const hit = (host) => NAV_FILTER.url.some((f) => (f.hostEquals !== undefined && f.hostEquals === host) || (f.hostSuffix !== undefined && host.endsWith(f.hostSuffix)));
  for (const h of ['x.com', 'www.x.com', 'twitter.com', 'mobile.twitter.com', 'x.com.', 'pro.x.com']) assert.ok(hit(h), h);
  for (const h of ['fox.com', 'dropbox.com', 'notx.com', 'nottwitter.com', 'x.com.evil.example']) assert.ok(!hit(h), h);
});
test('status-page detection for the content script', () => {
  for (const p of [`/karpathy/status/${ID}`, `/karpathy/status/${ID}/photo/1`, `/i/web/status/${ID}`, '/I/Status/1']) assert.ok(isStatusPath(p), p);
  for (const p of ['/', '/home', '/karpathy', '/karpathy/status', '/messages', '/i/bookmarks']) assert.ok(!isStatusPath(p), p);
});
test('target builds a plain hash marker and refuses bad app URLs', () => {
  assert.equal(target('https://claude.ai/artifact/abc', 'home'), 'https://claude.ai/artifact/abc#from-x-home');
  assert.equal(target('https://claude.ai/a#old', 'explore'), 'https://claude.ai/a#from-x-explore');
  assert.equal(target('http://localhost:5173/index.html', 'home'), 'http://localhost:5173/index.html#from-x-home');
  assert.equal(target('http://example.com/', 'home'), null);
  assert.equal(target('javascript:alert(1)', 'home'), null);
  assert.equal(target('', 'home'), null);
  assert.equal(target('https://x.com/home', 'home'), null); // would loop
  assert.equal(target('https://x.com/karpathy/status/1', 'home'), null);
});
test('the redirect target is never itself intercepted', () => {
  for (const m of MARKERS) { const t = target(APP, m); assert.equal(decide(t), null); assert.equal(dnrDecide(dnrRules(APP, D), t), null); }
});
test('both manifests are valid JSON, MV3, and list only files that exist', () => {
  const dir = new URL('../../extension/', import.meta.url);
  const has = (f) => { readFileSync(new URL(f, dir)); return true; };
  for (const name of ['manifest.json', 'manifest.firefox.json']) {
    const m = JSON.parse(readFileSync(new URL(name, dir), 'utf8'));
    assert.equal(m.manifest_version, 3);
    for (const p of ['storage', 'webNavigation', 'declarativeNetRequestWithHostAccess', 'alarms']) assert.ok(m.permissions.includes(p), `${name} ${p}`);
    const files = [m.options_ui.page, m.action.default_popup, ...Object.values(m.icons), ...m.content_scripts.flatMap((c) => [...c.js, ...c.css]),
      ...(m.background.scripts || []), ...(m.background.service_worker ? [m.background.service_worker] : [])];
    for (const f of files) assert.ok(has(f), `${name} ${f}`);
  }
  const chrome = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  assert.ok(chrome.background.service_worker && !chrome.background.scripts, 'Chrome manifest: service worker only');
  assert.ok(!chrome.browser_specific_settings);
  const ff = JSON.parse(readFileSync(new URL('manifest.firefox.json', dir), 'utf8'));
  assert.ok(ff.background.scripts && !ff.background.service_worker, 'Firefox manifest: event page scripts only');
});

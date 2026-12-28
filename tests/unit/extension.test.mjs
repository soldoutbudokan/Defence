import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
// rules.js is a classic script (shared with the service worker); load it as CommonJS.
const src = readFileSync(new URL('../../extension/rules.js', import.meta.url), 'utf8');
const mod = { exports: {} }; new Function('module', src)(mod);
const { decide, target } = mod.exports;

const OPEN = [
  'https://x.com/karpathy/status/1790000000000000000',
  'https://twitter.com/karpathy/status/1790000000000000000?s=20&t=abc',
  'https://mobile.twitter.com/a_b/status/12345',
  'https://x.com/karpathy/status/1790000000000000000/photo/1',
  'https://x.com/i/status/1790000000000000000',
  'https://x.com/i/web/status/1790000000000000000',
  'https://x.com/home/status/1790000000000000000', // a user really called "home"
  'https://x.com/messages', 'https://x.com/messages/123-456', 'https://x.com/settings/account',
  'https://x.com/compose/post', 'https://x.com/intent/post?text=hi', 'https://x.com/i/flow/login', 'https://x.com/login',
  'https://x.com/karpathy', 'https://x.com/karpathy/with_replies', 'https://x.com/i/bookmarks',
  'https://example.com/home', 'https://notx.com/', 'https://x.com.evil.example/home', 'not a url', 'chrome://extensions',
];
const SENT = [
  ['https://x.com/', 'home'], ['https://x.com', 'home'], ['https://x.com/home', 'home'], ['https://X.com/Home', 'home'],
  ['https://twitter.com/home?lang=en', 'home'], ['https://www.twitter.com/', 'home'], ['https://mobile.x.com/home', 'home'],
  ['https://x.com/explore', 'explore'], ['https://x.com/explore/tabs/trending', 'explore'], ['https://x.com/i/trends', 'explore'],
  ['https://x.com/search?q=ai', 'explore'], ['https://x.com/notifications', 'notifications'], ['https://x.com/notifications/mentions', 'notifications'],
  ['https://x.com/i/timeline', 'home'], ['https://x.com/i/grok', 'explore'], ['https://x.com/following', 'home'],
];

test('single posts and non-feed pages are left alone', () => { for (const u of OPEN) assert.equal(decide(u), null, u); });
test('feeds are sent to the app with the right marker', () => { for (const [u, m] of SENT) assert.equal(decide(u), m, u); });
test('options change profile and search handling only', () => {
  assert.equal(decide('https://x.com/karpathy', { allowProfiles: false }), 'home');
  assert.equal(decide('https://x.com/karpathy/status/1', { allowProfiles: false }), null);
  assert.equal(decide('https://x.com/search?q=x', { allowSearch: true }), null);
  assert.equal(decide('https://x.com/messages', { allowProfiles: false }), null);
});
test('target builds a plain hash marker and refuses bad app URLs', () => {
  assert.equal(target('https://claude.ai/artifact/abc', 'home'), 'https://claude.ai/artifact/abc#from-x-home');
  assert.equal(target('https://claude.ai/a#old', 'explore'), 'https://claude.ai/a#from-x-explore');
  assert.equal(target('http://localhost:5173/index.html', 'home'), 'http://localhost:5173/index.html#from-x-home');
  assert.equal(target('http://example.com/', 'home'), null);
  assert.equal(target('javascript:alert(1)', 'home'), null);
  assert.equal(target('', 'home'), null);
});
test('the redirect target is never itself intercepted', () => { assert.equal(decide(target('https://claude.ai/x', 'home')), null); });

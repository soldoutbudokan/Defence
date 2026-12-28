// The private-repository sync: the client against a small in-memory GitHub, and
// two "devices" (separate store instances) sharing one repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as gh from '../../app/js/core/github.js';

const sha1 = (buf) => createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
const TOKEN = 'github_pat_' + 'a'.repeat(40);

// Behaves like the contents API where it matters: git shas, 409 on a stale
// sha, 422 on a missing one, ETags, and 404 for files that are not there.
export function fakeGitHub({ isPrivate = true, repo = 'me/data' } = {}) {
  const files = new Map();
  const state = { files, puts: [], calls: [], fail: null, stale: null };
  const reply = (status, body, headers = {}) => new Response(status === 304 || status === 204 ? null : typeof body === 'string' ? body : JSON.stringify(body ?? {}), { status, headers });
  state.docs = (p) => (files.has(p) ? JSON.parse(files.get(p)).docs : null);
  state.put = (p, docs) => files.set(p, JSON.stringify({ v: 1, docs }));
  state.fetch = async (url, init = {}) => {
    const u = new URL(url); state.calls.push({ url, method: init.method || 'GET', auth: init.headers?.Authorization });
    if (state.fail) { const f = state.fail; if (f === 'network') throw new TypeError('Failed to fetch'); return reply(f, { message: 'no' }); }
    if (init.headers.Authorization !== 'Bearer ' + TOKEN) return reply(401);
    if (!u.pathname.startsWith('/repos/' + repo)) return reply(404);
    const m = u.pathname.slice(('/repos/' + repo).length);
    if (!m) return reply(200, { full_name: repo, private: isPrivate });
    const p = m.replace('/contents/', '');
    const cur = state.stale?.[p] ?? files.get(p);
    if ((init.method || 'GET') === 'GET') {
      if (cur == null) return reply(404);
      const tag = `W/"${sha1(Buffer.from(cur))}"`;
      if (init.headers['If-None-Match'] === tag) return reply(304);
      return reply(200, cur, { etag: tag });
    }
    const b = JSON.parse(init.body);
    const have = files.get(p);
    if (have != null && !b.sha) return reply(422);
    if (have != null && b.sha !== sha1(Buffer.from(have))) return reply(409);
    const text = Buffer.from(b.content, 'base64').toString('utf8');
    files.set(p, text); state.puts.push(p);
    return reply(have == null ? 201 : 200, { content: { sha: sha1(Buffer.from(text)) } });
  };
  return state;
}

let n = 0;
async function device(hub, storage = new Map()) {
  const ls = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k), key: (i) => [...storage.keys()][i] ?? null, get length() { return storage.size; } };
  const handlers = {};
  globalThis.window = { localStorage: ls, addEventListener(t, f) { handlers[t] = f; } };
  globalThis.document = { visibilityState: 'visible', addEventListener() {} };
  globalThis.fetch = hub.fetch;
  const store = await import(`../../app/js/core/store.js?device=${n++}`);
  // Each module instance reads window.localStorage at call time, so point it
  // at this device's storage around every call.
  const on = (fn) => async (...a) => { globalThis.window.localStorage = ls; globalThis.fetch = hub.fetch; const r = await fn(...a); return r; };
  return { storage, online: on(async () => { await handlers.online(); }), ...Object.fromEntries(Object.entries(store).map(([k, v]) => [k, ['connect', 'start', 'flush', 'refresh', 'wipe'].includes(k) ? on(v) : typeof v === 'function' ? (...a) => { globalThis.window.localStorage = ls; return v(...a); } : v])) };
}
const settle = () => new Promise((r) => setTimeout(r, 80));
const realInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realInterval(...a); t.unref?.(); return t; };

test('repository names and keys are checked before anything is sent', () => {
  assert.equal(gh.parseRepo(' https://github.com/me/defence-data.git '), 'me/defence-data');
  assert.equal(gh.parseRepo('me/defence-data/'), 'me/defence-data');
  for (const bad of ['', 'me', 'a/b/c', '../x', 'me/da ta', 'https://evil.example/me/data', 'me/data?x=1']) assert.equal(gh.parseRepo(bad), null, bad);
  assert.ok(gh.looksLikeKey(TOKEN)); assert.ok(!gh.looksLikeKey('ghp_' + 'a'.repeat(40)));
});

test('the content id matches git', async () => {
  // `printf 'hello\n' | git hash-object --stdin`
  assert.equal(await gh.blobSha(new TextEncoder().encode('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
});

test('a public repository is refused and nothing is written to it', async () => {
  const hub = fakeGitHub({ isPrivate: false });
  const d = await device(hub); await d.start();
  d.set('ratings/c1', { r: 'alpha', at: 1 });
  await assert.rejects(d.connect('me/data', TOKEN), /public/);
  assert.deepEqual(hub.puts, []);
  assert.equal(d.connection(), null);
});

test('a wrong key says so, and is not kept', async () => {
  const d = await device(fakeGitHub()); await d.start();
  await assert.rejects(d.connect('me/data', 'github_pat_' + 'b'.repeat(40)), /expired/);
  assert.equal(d.connection(), null);
});

test('the key goes to api.github.com and nowhere else', async () => {
  const hub = fakeGitHub(); const d = await device(hub); await d.start();
  await d.connect('me/data', TOKEN);
  assert.ok(hub.calls.length > 5);
  for (const c of hub.calls) assert.equal(new URL(c.url).origin, 'https://api.github.com');
  for (const text of hub.files.values()) assert.ok(!text.includes(TOKEN));
});

test('first connect uploads this device; a second device takes over its settings and keeps both sets of ratings', async () => {
  const hub = fakeGitHub();
  hub.put(gh.FEED_FILE, { 'cards/c9': { title: 'From the agent' }, 'meta/feed': { lastAdded: 1 } });
  const phone = await device(hub); await phone.start();
  phone.set('state/profile', { onboarded: true, topics: ['ai'] });
  phone.set('ratings/c1', { r: 'alpha', at: 1 });
  await phone.connect('me/data', TOKEN);
  assert.equal(phone.get('cards/c9').title, 'From the agent');
  assert.deepEqual(hub.docs('app/state.json')['state/profile'].topics, ['ai']);

  const mac = await device(hub); await mac.start();
  mac.set('state/profile', { onboarded: true, topics: ['health'] });      // newer, but only defaults
  mac.set('ratings/c2', { r: 'slop', at: 2 });
  await mac.connect('me/data', TOKEN);
  assert.deepEqual(mac.get('state/profile').topics, ['ai'], 'saved settings win over a new device');
  assert.deepEqual(Object.keys(hub.docs('app/ratings.json')).sort(), ['ratings/c1', 'ratings/c2']);
});

test('two devices saving at once: the later one merges instead of overwriting', async () => {
  const hub = fakeGitHub();
  const a = await device(hub); await a.start(); a.set('state/profile', { onboarded: true }); await a.connect('me/data', TOKEN);
  const b = await device(hub); await b.start(); await b.connect('me/data', TOKEN);
  a.set('ratings/a1', { r: 'alpha', at: 10 }); await a.flush();
  b.set('ratings/b1', { r: 'slop', at: 11 }); await b.flush();
  assert.deepEqual(Object.keys(hub.docs('app/ratings.json')).sort(), ['ratings/a1', 'ratings/b1']);
  assert.ok(b.get('ratings/a1'), 'and learned what the other saved');
});

test('an undone rating stays undone, on both devices', async () => {
  const hub = fakeGitHub();
  const a = await device(hub); await a.start(); a.set('state/profile', { onboarded: true }); await a.connect('me/data', TOKEN);
  a.set('ratings/a1', { r: 'alpha', at: 10 }); await a.flush();
  const store = new Map();
  const b = await device(hub, store); await b.start(); await b.connect('me/data', TOKEN);
  assert.ok(b.get('ratings/a1'));
  a.remove('ratings/a1'); await a.flush();
  assert.deepEqual(hub.docs('app/ratings.json'), {});
  const b2 = await device(hub, store); await b2.start(); await settle();
  assert.equal(b2.get('ratings/a1'), undefined);
});

test('changes made offline survive a reload and are sent later, deletions too', async () => {
  const hub = fakeGitHub(); const disk = new Map();
  const a = await device(hub, disk); await a.start(); a.set('state/profile', { onboarded: true }); a.set('ratings/old', { r: 'slop', at: 1 }); await a.connect('me/data', TOKEN);
  hub.fail = 'network';
  a.set('ratings/new', { r: 'alpha', at: 5 }); a.remove('ratings/old'); await a.flush();
  assert.equal(a.status.sync, 'offline');
  hub.fail = null;
  const again = await device(hub, disk); await again.start(); await settle();
  assert.ok(again.get('ratings/new')); assert.equal(again.get('ratings/old'), undefined, 'the server copy did not bring it back');
  await again.flush();
  assert.deepEqual(Object.keys(hub.docs('app/ratings.json')), ['ratings/new']);
});

test('GitHub briefly answering with the previous version loses nothing', async () => {
  const hub = fakeGitHub();
  const a = await device(hub); await a.start(); a.set('state/profile', { onboarded: true }); a.set('ratings/r1', { r: 'slop', at: 1 }); await a.connect('me/data', TOKEN);
  const before = hub.files.get('app/ratings.json');
  a.set('ratings/r2', { r: 'alpha', at: 2 }); await a.flush();
  hub.stale = { 'app/ratings.json': before };
  await a.online();
  assert.ok(a.get('ratings/r2'), 'the old answer did not count as a deletion');
  hub.stale = null;
  a.set('ratings/r3', { r: 'alpha', at: 3 }); await a.flush();
  assert.equal(Object.keys(hub.docs('app/ratings.json')).length, 3);
});

test('an expired key is reported and stops nothing else', async () => {
  const hub = fakeGitHub(); const a = await device(hub); await a.start(); a.set('state/profile', { onboarded: true }); await a.connect('me/data', TOKEN);
  hub.fail = 401; a.set('ratings/x', { r: 'alpha', at: 3 }); await a.flush();
  assert.equal(a.status.sync, 'error'); assert.match(a.status.error, /expired/);
  assert.ok(a.get('ratings/x'));
  hub.fail = null; await a.flush();
  assert.equal(a.status.sync, 'ok'); assert.ok(hub.docs('app/ratings.json')['ratings/x']);
});

test('the app never writes the agent’s file', async () => {
  const hub = fakeGitHub(); hub.put(gh.FEED_FILE, { 'cards/c1': { title: 'x' } });
  const a = await device(hub); await a.start(); a.set('state/profile', { onboarded: true }); await a.connect('me/data', TOKEN);
  await a.wipe();
  assert.ok(!hub.puts.includes(gh.FEED_FILE));
  assert.ok(a.get('cards/c1'));
  assert.deepEqual(hub.docs('app/state.json'), {});
});

test('drill progress from two devices: the skill practised last wins, xp never drops', async () => {
  const s = await device(fakeGitHub());
  const m = s.mergeProgress(
    { _u: 1, xp: 500, skills: { french: { skill: 5, at: 100 }, 'count:running': { skill: 2, at: 10 } }, streak: { n: 4, last: '2026-12-27', best: 9 } },
    { _u: 2, xp: 480, skills: { french: { skill: 4, at: 50 }, 'count:running': { skill: 3, at: 60 } }, streak: { n: 5, last: '2026-12-28', best: 5 } });
  assert.equal(m.skills.french.skill, 5); assert.equal(m.skills['count:running'].skill, 3);
  assert.equal(m.xp, 500); assert.deepEqual([m.streak.n, m.streak.best], [5, 9]);
});

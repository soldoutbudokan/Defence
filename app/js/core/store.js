// One store for everything the app remembers.
//
// Three backends:
//  - claude: the artifact's private database (syncs phone and desktop, and is
//    where the feed agent writes cards and reads ratings).
//  - github: a private GitHub repository, for the app on GitHub Pages
//    (see github.js). Whole files, so writes are gathered up and sent together.
//  - local: localStorage only, for running the static files on their own.
//
// Documents live at "collection/id" paths. The app renders from memory, writes
// through to the backend, and keeps a localStorage copy so it opens instantly.

import { mergeCounts } from './lockin.js';
import * as gh from './github.js';

const LS = 'defence:v1:';
const DIRTY = 'defence:dirty';
const COLLECTIONS = ['state', 'days', 'ratings', 'cards', 'digests', 'meta', 'srsFacts', 'srsState'];
const AGENT_OWNED = new Set(['cards', 'digests', 'meta', 'reader', 'posts', 'home']);   // the app never writes these

const docs = new Map();          // path -> data
const listeners = new Set();
const pending = new Map();       // path -> data | null (delete)
const loaded = new Set();        // collections with a definitive remote answer
let backend = null;
let flushTimer = 0;
let flushing = false;
let version = 0;

// `ready` turns true once there is something trustworthy to draw: the last
// visit's copy on this device, or the store's first full answer.
export const status = { mode: 'starting', sync: 'starting', error: '', ready: false };

function ls() { try { return window.localStorage; } catch { return null; } }
function cacheGet(path) { try { const v = ls()?.getItem(LS + path); return v ? JSON.parse(v) : undefined; } catch { return undefined; } }
function cacheSet(path, data) {
  try { data == null ? ls()?.removeItem(LS + path) : ls()?.setItem(LS + path, JSON.stringify(data)); } catch { /* quota or blocked: memory still works */ }
}
function cacheKeys() {
  const out = [];
  try { const s = ls(); for (let i = 0; s && i < s.length; i++) { const k = s.key(i); if (k && k.startsWith(LS)) out.push(k.slice(LS.length)); } } catch { /* ignore */ }
  return out;
}

// Which records still have to be sent, kept across a reload so a phone that
// was closed mid-send finishes the job next time.
let remember = false;
function saveDirty() {
  if (!remember) return;
  try { ls()?.setItem(DIRTY, JSON.stringify([...pending].map(([p, d]) => [p, d == null ? 0 : 1]))); } catch { /* full: memory still works */ }
}
function loadDirty() {
  try {
    for (const [p, has] of JSON.parse(ls()?.getItem(DIRTY) || '[]')) if (!pending.has(p)) { if (!has) pending.set(p, null); else if (docs.has(p)) pending.set(p, docs.get(p)); }
  } catch { /* nothing saved */ }
}

function emit() { version++; for (const fn of listeners) fn(version); }
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export const getVersion = () => version;

export function get(path) { return docs.get(path); }
export function list(collection) {
  const out = [];
  const pre = collection + '/';
  for (const [k, v] of docs) if (k.startsWith(pre)) out.push([k.slice(pre.length), v]);
  return out;
}

export function set(path, data, opts = {}) {
  const col = path.split('/')[0];
  if (AGENT_OWNED.has(col) && !opts.force) throw new Error('read-only collection: ' + col);
  const stamped = { ...data, _u: Date.now() };
  docs.set(path, stamped);
  cacheSet(path, stamped);
  pending.set(path, stamped); saveDirty();
  scheduleFlush(opts.delay ?? 500);
  if (!opts.silent) emit();
  return stamped;
}

export function remove(path) {
  docs.delete(path);
  cacheSet(path, null);
  pending.set(path, null); saveDirty();
  scheduleFlush(300);
  emit();
}

// Debounced, but a later, lazier write never pushes back an earlier deadline:
// the once-a-second time tick must not starve a rating that is waiting to go.
let flushAt = 0;
const BATCH_MS = 25000;
function scheduleFlush(delay) {
  // Every send to GitHub is a commit, so routine changes wait for company.
  // Leaving the app (delay 0) sends at once.
  if (backend?.batch && delay > 0) delay = Math.max(delay, BATCH_MS);
  const at = Date.now() + delay;
  if (flushAt && at >= flushAt) return;
  clearTimeout(flushTimer);
  flushAt = at;
  flushTimer = setTimeout(() => { flushAt = 0; flush(); }, delay);
}

export async function flush() {
  if (!backend) return;
  if (backend.batch) { await backend.flush(); return; }
  if (flushing) return;
  flushing = true;
  try {
    for (const [path, data] of [...pending]) {
      const col = path.split('/')[0];
      // Never write before the store has answered for this collection: an
      // empty first read does not mean nothing is saved.
      if (backend.remote && !loaded.has(col)) continue;
      pending.delete(path);
      try {
        await backend.write(path, data);
        if (status.sync !== 'ok') { status.sync = 'ok'; emit(); }
      } catch (e) {
        if (!pending.has(path)) pending.set(path, data);
        status.sync = 'error';
        status.error = String(e?.code || e?.message || e);
        emit();
        break;
      }
    }
  } finally {
    flushing = false;
    if (pending.size && status.sync === 'ok') scheduleFlush(300);
  }
}

// Merge a document arriving from the backend. Local edits that are newer and
// still unsent win; day records merge by taking the larger counters so two
// devices used on the same day both count.
function adopt(path, data) {
  const col = path.split('/')[0];
  const mine = docs.get(path);
  // Deleted here and not yet sent: an older copy must not bring it back.
  if (data != null && pending.has(path) && pending.get(path) == null) return false;
  if (data == null) {
    if (pending.has(path)) return false;
    if (!docs.has(path)) return false;
    docs.delete(path); cacheSet(path, null);
    return true;
  }
  if (mine && !AGENT_OWNED.has(col)) {
    if (col === 'days') {
      const merged = mergeDay(mine, data);
      if (same(merged, mine)) return false;
      docs.set(path, merged); cacheSet(path, merged);
      if (!same(merged, data)) { pending.set(path, merged); scheduleFlush(2000); }
      return true;
    }
    const both = path === 'state/progress' ? mergeProgress(mine, data) : col === 'srsState' ? mergeSrs(mine, data) : null;
    if (both) {
      if (same(both, mine)) { if (!same(both, data) && !pending.has(path)) { pending.set(path, mine); scheduleFlush(1500); } return false; }
      docs.set(path, both); cacheSet(path, both);
      if (!same(both, data)) { pending.set(path, both); scheduleFlush(1500); }
      return true;
    }
    // Ours is newer (edited offline, or not yet sent): keep it and send it.
    if ((mine._u || 0) > (data._u || 0)) { if (!pending.has(path)) { pending.set(path, mine); scheduleFlush(1500); } return false; }
  }
  if (mine && same(mine, data)) return false;
  docs.set(path, data); cacheSet(path, data);
  return true;
}

// Counted from the ratings by the model, so never merged by maximum.
const DERIVED = new Set(['feedSeen', 'alpha', 'slop', 'skipped']);

function mergeDay(a, b) {
  const out = { ...b, ...a };
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (typeof a[k] === 'number' && typeof b[k] === 'number' && k !== 'visitMs' && k !== 'graceUntil' && !DERIVED.has(k)) out[k] = Math.max(a[k], b[k]);
  }
  // Time is kept per device and added up, so a phone and a laptop used on
  // the same day both spend the one budget.
  if (a.byDev || b.byDev) {
    const A = a.byDev || { earlier: a.activeMs || 0 }, B = b.byDev || { earlier: b.activeMs || 0 };
    out.byDev = {};
    for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) out.byDev[k] = Math.max(A[k] || 0, B[k] || 0);
    out.activeMs = Object.values(out.byDev).reduce((x, y) => x + y, 0);
  }
  Object.assign(out, mergeCounts(a, b));
  const [w1, w2] = [a.feedWin, b.feedWin];
  if (w1 && w2) out.feedWin = Number(w1.w) !== Number(w2.w) ? (Number(w1.w) > Number(w2.w) ? w1 : w2) : { w: w1.w, n: Math.max(w1.n, w2.n) };
  const newer = (a.lastSeen || 0) >= (b.lastSeen || 0) ? a : b;
  out.visitMs = newer.visitMs; out.graceUntil = newer.graceUntil; out.visitIgnores = newer.visitIgnores;
  out.drillSlots = { ...(b.drillSlots || {}), ...(a.drillSlots || {}) };
  if (a.srsSkips || b.srsSkips) out.srsSkips = { ...((newer === a ? b : a).srsSkips || {}), ...(newer.srsSkips || {}) };
  return out;
}

// Drill progress from two devices: each skill keeps whichever copy was
// practised last, so a stale tab cannot wipe an evening's French.
export function mergeProgress(a, b) {
  const [old, cur] = (a._u || 0) >= (b._u || 0) ? [b, a] : [a, b];
  const skills = { ...(old.skills || {}) };
  for (const [k, v] of Object.entries(cur.skills || {})) if (!skills[k] || (v.at || 0) >= (skills[k].at || 0)) skills[k] = v;
  const s1 = old.streak || {}, s2 = cur.streak || {};
  const streak = (s1.last || '') > (s2.last || '') || ((s1.last || '') === (s2.last || '') && (s1.n || 0) > (s2.n || 0)) ? s1 : s2;
  return { ...old, ...cur, skills, streak: { ...streak, best: Math.max(s1.best || 0, s2.best || 0) }, xp: Math.max(old.xp || 0, cur.xp || 0) };
}
// Review schedules: per fact, the later review wins, and the later of deleting it and putting it back.
export function mergeSrs(a, b) {
  const [old, cur] = (a._u || 0) >= (b._u || 0) ? [b, a] : [a, b];
  const st = { ...(old.st || {}) };
  for (const [k, v] of Object.entries(cur.st || {})) if (!st[k] || (v.last || 0) >= (st[k].last || 0)) st[k] = v;
  const cut = { ...(old.cut || {}) };
  for (const [k, v] of Object.entries(cur.cut || {})) if (Math.abs(v) >= Math.abs(cut[k] || 0)) cut[k] = v;
  return { ...old, ...cur, st, ...(old.cut || cur.cut ? { cut } : {}) };
}

// Key order must not matter: a copy that has been through another device is
// the same record.
const stable = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : Array.isArray(v) ? v.map(stable) : v);
const same = (a, b) => a === b || JSON.stringify(stable(a)) === JSON.stringify(stable(b));

// ---------------------------------------------------------------- backends

function localBackend() {
  return {
    remote: false,
    async start() {
      const seed = window.__DEFENCE_SEED__ || null;
      if (seed) for (const [path, data] of Object.entries(seed)) if (!docs.has(path)) { docs.set(path, data); }
      for (const c of COLLECTIONS) loaded.add(c);
    },
    async write(path, data) { cacheSet(path, data); },
  };
}

function claudeBackend(db) {
  const subs = [];
  return {
    remote: true,
    async start() {
      const watch = (col, query) => new Promise((resolve) => {
        const timer = setTimeout(resolve, 10000);
        const un = query.onSnapshot((snap) => {
          if (snap.metadata?.hasPendingWrites) return;
          let changed = false;
          const seen = new Set();
          for (const d of snap.docs) {
            seen.add(col + '/' + d.id);
            if (adopt(col + '/' + d.id, { ...d.data() })) changed = true;
          }
          if (!snap.metadata?.fromCache) {
            // A definitive answer: anything we hold that the store lacks was
            // deleted elsewhere (or never saved; pending writes re-create it).
            if (!query.windowed) for (const [id] of list(col)) if (!seen.has(col + '/' + id) && adopt(col + '/' + id, null)) changed = true;
            if (!loaded.has(col)) { loaded.add(col); scheduleFlush(50); }
            clearTimeout(timer); resolve();
          }
          if (changed) emit();
        }, (err) => {
          status.sync = 'error'; status.error = String(err?.code || err); emit();
          clearTimeout(timer); resolve();
        });
        subs.push(un);
      });
      const c = (name) => db.collection(name);
      const windowed = (q) => { q.windowed = true; return q; };
      await Promise.all([
        watch('state', c('state')),
        watch('meta', c('meta')),
        watch('days', windowed(c('days').orderBy('date', 'desc').limit(35))),
        watch('ratings', windowed(c('ratings').orderBy('at', 'desc').limit(1000))),
        watch('cards', windowed(c('cards').orderBy('addedAt', 'desc').limit(150))),
        watch('digests', windowed(c('digests').orderBy('date', 'desc').limit(10))),
        watch('srsFacts', c('srsFacts')),
        watch('srsState', c('srsState')),
      ]);
      status.sync = loaded.size === COLLECTIONS.length ? 'ok' : 'offline';
    },
    async write(path, data) {
      const ref = db.doc(path);
      if (data == null) await ref.delete(); else await ref.set(data);
    },
  };
}

function githubBackend(cfg) {
  const api = gh.client(cfg);
  let chain = Promise.resolve();
  const serial = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  let lastPull = 0;
  let retry = 0;
  // Checked once each time the app is opened, before anything is read or sent:
  // a repository that has been made public since is refused.
  let checked = false;
  const checkOnce = async () => { if (!checked) { await api.check(); checked = true; } };

  // Take in one file's records. Whatever we hold that the file lacks was
  // deleted elsewhere, unless it is still waiting to be sent.
  function take(cols, remote) {
    let changed = false;
    for (const [path, data] of Object.entries(remote)) {
      if (cols.includes(path.split('/')[0]) && data && typeof data === 'object' && adopt(path, data)) changed = true;
    }
    for (const c of cols) for (const [id] of list(c)) if (!Object.hasOwn(remote, c + '/' + id) && adopt(c + '/' + id, null)) changed = true;
    for (const c of cols) loaded.add(c);
    return changed;
  }
  async function pullFile(cols, path) {
    const r = await api.read(path);
    if (r.same) return false;
    if (r.missing) {
      // No file yet (a new repository): what this device holds is the first copy.
      for (const c of cols) { loaded.add(c); if (gh.APP_COLS.includes(c)) for (const [id, d] of list(c)) if (!pending.has(c + '/' + id)) pending.set(c + '/' + id, d); }
      return false;
    }
    return take(cols, r.docs);
  }
  function good() { retry = 0; status.syncedAt = Date.now(); if (status.sync !== 'ok') { status.sync = 'ok'; status.error = ''; emit(); } }
  function bad(e) {
    status.sync = e?.code === 'offline' || e?.code === 'busy' ? 'offline' : 'error';
    status.code = e?.code || 'error';
    status.error = e?.message || String(e);
    emit();
    // Try again later, a little further apart each time. A bad key waits for the person.
    if (status.sync === 'offline' && pending.size) { retry = Math.min(retry + 1, 5); clearTimeout(this_.timer); this_.timer = setTimeout(() => this_.flush(), 30000 * 2 ** retry); }
  }

  const this_ = {
    remote: true, batch: true, timer: 0,
    pull(all = true) {
      return serial(async () => {
        lastPull = Date.now();
        try {
          await checkOnce();
          const jobs = [pullFile(gh.FEED_COLS, gh.FEED_FILE), pullFile(gh.READER_COLS, gh.READER_FILE), pullFile(gh.POSTS_COLS, gh.POSTS_FILE)];
          if (all) for (const c of gh.APP_COLS) jobs.push(pullFile([c], gh.fileOf(c)));
          const got = await Promise.allSettled(jobs);
          if (got.some((g) => g.value)) emit();
          const failed = got.find((g) => g.status === 'rejected');
          if (failed) throw failed.reason;
          good();
        } catch (e) { bad(e); }
        saveDirty();
        if (pending.size) scheduleFlush(BATCH_MS);
      });
    },
    flush() {
      return serial(async () => {
        clearTimeout(flushTimer); flushAt = 0;
        const cols = [...new Set([...pending.keys()].map((p) => p.split('/')[0]))].filter((c) => gh.APP_COLS.includes(c));
        if (!cols.length) return;
        try {
          await checkOnce();
          for (const c of cols) {
            for (let tries = 0; ; tries++) {
              // Never write a file we have not read: see the note in flush() above.
              if (!loaded.has(c)) { if (await pullFile([c], gh.fileOf(c))) emit(); }
              const sent = [...pending].filter(([p]) => p.startsWith(c + '/'));
              const all = gh.trimDocs(c, list(c));
              const ok = await api.write(gh.fileOf(c), Object.fromEntries(all.map(([id, d]) => [c + '/' + id, d])));
              if (ok) { for (const [p, d] of sent) if (pending.get(p) === d) pending.delete(p); saveDirty(); break; }
              if (tries >= 4) throw new gh.SyncError('busy', 'Another device keeps saving at the same moment.');
              if (await pullFile([c], gh.fileOf(c))) emit();
            }
          }
          good();
        } catch (e) { bad(e); }
        if (pending.size && status.sync === 'ok') scheduleFlush(BATCH_MS);
      });
    },
    async start() {
      remember = true;
      loadDirty();
      const waiting = !status.ready;
      const first = this_.pull();
      // With a copy from last time there is no need to wait for the network.
      if (waiting) await first;
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - lastPull > 15000) this_.pull(); });
      window.addEventListener('online', () => this_.pull());
      setInterval(() => { if (document.visibilityState === 'visible') this_.pull(); }, 4 * 60000);
    },
  };
  return this_;
}

// Asks for new cards now (used when a countdown runs out).
export function refresh() { return backend?.batch ? backend.pull(false) : undefined; }

export const connection = () => { const c = readConf(); return c ? { repo: c.repo } : null; };
function readConf() { const s = ls(); return s ? gh.readConfig(s) : null; }

// Connects this browser to a private repository. What is already saved there
// wins over this device's settings; ratings, progress and facts are combined.
export async function connect(repoText, token) {
  const repo = gh.parseRepo(repoText);
  if (!repo) throw new gh.SyncError('input', 'Write the repository as owner/name.');
  const cfg = { repo, token: String(token || '').trim() };
  if (!cfg.token) throw new gh.SyncError('input', 'Paste the key.');
  const api = gh.client(cfg);
  await api.check();
  const saved = (await api.read(gh.fileOf('state'))).docs || {};
  // A write that changes nothing personal proves the key can save.
  if (!await api.write('app/hello.json', {})) { await api.read('app/hello.json'); await api.write('app/hello.json', {}); }
  if (saved['state/profile']?.onboarded) { docs.delete('state/profile'); cacheSet('state/profile', null); pending.delete('state/profile'); }
  for (const [path, data] of docs) {
    const col = path.split('/')[0];
    if (gh.APP_COLS.includes(col)) pending.set(path, data);
    else { docs.delete(path); cacheSet(path, null); }
  }
  gh.writeConfig(ls(), cfg);
  for (const c of COLLECTIONS) loaded.delete(c);
  backend = githubBackend(cfg);
  status.mode = 'github'; status.sync = 'starting';
  status.ready = false;
  await backend.start();
  status.ready = true;
  emit();
  await flush();
}

// Each connected device leaves its name and when it was last used, so the
// settings can show which ones share this feed.
const HERE_EVERY = 10 * 60000;
export function noteDevice(name, now = Date.now()) {
  if (status.mode !== 'github') return;
  const path = 'state/device-' + deviceId();
  const was = docs.get(path);
  if (was && was.name === name && now - was.at < HERE_EVERY) return;
  set(path, { name, at: now });
}
export function devices() {
  return list('state').filter(([id, d]) => id.startsWith('device-') && d && d.at)
    .map(([id, d]) => ({ id: id.slice(7), name: String(d.name || 'Another device'), at: d.at, here: id.slice(7) === deviceId() }))
    .sort((a, b) => (b.here - a.here) || (b.at - a.at));
}

// The key this device uses, so it can be copied to the person's other devices.
export const connectionKey = () => readConf()?.token || '';

// Forgets the key. What is on this device stays; the repository is untouched.
export async function disconnect() {
  remove('state/device-' + deviceId());
  try { await flush(); } catch { /* leaving anyway */ }
  gh.writeConfig(ls(), null);
  try { ls()?.removeItem(DIRTY); } catch { /* fine */ }
  location.reload();
}

export async function start() {
  // Instant paint from the last visit's copy.
  for (const path of cacheKeys()) { const v = cacheGet(path); if (v !== undefined) docs.set(path, v); }
  if (docs.get('state/profile')?.onboarded) status.ready = true;
  emit();
  let db = null;
  if (window.claude?.use) {
    try { db = await Promise.race([window.claude.use('db'), new Promise((r) => setTimeout(() => r(null), 12000))]); } catch { db = null; }
  }
  const conf = window.claude?.use ? null : readConf();
  if (db) { backend = claudeBackend(db); status.mode = 'claude'; }
  else if (conf) { backend = githubBackend(conf); status.mode = 'github'; }
  else { backend = localBackend(); status.mode = window.claude?.use ? 'claude-offline' : 'local'; }
  await backend.start();
  try { window.addEventListener('storage', onStorage); } catch { /* no window */ }
  status.ready = true;
  if (status.sync === 'starting' && !backend.batch) status.sync = 'ok';
  emit();
  // Anything left over from last time goes now, not with the next batch.
  if (!backend.batch || pending.size) flush();
}

// One id per browser profile; tabs of the same browser share it (and share
// their records through storage events, below).
let devId = '';
// Only one tab on a device counts time at any moment. The lease lapses in a
// few seconds, so a closed or hidden tab hands over by itself.
const tabId = Math.random().toString(36).slice(2);
export function holdsClock(now = Date.now()) {
  try {
    const s = ls(); if (!s) return true;
    const cur = JSON.parse(s.getItem('defence:clock') || 'null');
    if (cur && cur.id !== tabId && now - cur.t < 2500 && now >= cur.t) return false;
    s.setItem('defence:clock', JSON.stringify({ id: tabId, t: now }));
    return true;
  } catch { return true; }
}

export function deviceId() {
  if (devId) return devId;
  try {
    devId = ls()?.getItem('defence:device') || '';
    if (!devId) { devId = 'd' + Math.random().toString(36).slice(2, 10); ls()?.setItem('defence:device', devId); }
  } catch { /* fall through */ }
  return devId || (devId = 'd' + Math.random().toString(36).slice(2, 10));
}

// Another tab of this browser changed something: take it in, so every tab
// draws from, and adds to, the same day record and ratings.
function onStorage(e) {
  if (!e.key || !e.key.startsWith(LS)) return;
  const path = e.key.slice(LS.length);
  let data = null;
  try { data = e.newValue ? JSON.parse(e.newValue) : null; } catch { return; }
  const col = path.split('/')[0];
  if (data == null) { if (docs.delete(path)) emit(); return; }
  const mine = docs.get(path);
  if (mine && col === 'days') data = mergeDay(mine, data);
  else if (mine && !AGENT_OWNED.has(col) && (mine._u || 0) > (data._u || 0)) return;
  if (mine && same(mine, data)) return;
  docs.set(path, data);
  emit();
}

export function flushSoon() { scheduleFlush(0); }
export function isLoaded(col) { return loaded.has(col); }

// Wipes everything this app has stored (settings screen, with confirmation).
export async function wipe() {
  for (const path of [...docs.keys()]) {
    const col = path.split('/')[0];
    if (AGENT_OWNED.has(col) && backend?.remote) continue;     // not personal, and not ours to delete
    docs.delete(path); cacheSet(path, null);
    if (!AGENT_OWNED.has(col) || backend?.remote === false) pending.set(path, null);
  }
  saveDirty();
  emit();
  await flush();
}

// Test hook: lets e2e tests read state without reaching into modules.
if (typeof window !== 'undefined') window.__defenceStore = { get, list, set, status };

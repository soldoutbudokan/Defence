// One store for everything the app remembers.
//
// Two backends with the same shape:
//  - claude: the artifact's private database (syncs phone and desktop, and is
//    where the feed agent writes cards and reads ratings).
//  - local: localStorage only, for running the static files on their own.
//
// Documents live at "collection/id" paths. The app renders from memory, writes
// through to the backend, and keeps a localStorage copy so it opens instantly.

const LS = 'defence:v1:';
const COLLECTIONS = ['state', 'days', 'ratings', 'cards', 'digests', 'meta', 'srsFacts', 'srsState'];
const AGENT_OWNED = new Set(['cards', 'digests', 'meta']);   // the app never writes these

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
  pending.set(path, stamped);
  scheduleFlush(opts.delay ?? 500);
  if (!opts.silent) emit();
  return stamped;
}

export function remove(path) {
  docs.delete(path);
  cacheSet(path, null);
  pending.set(path, null);
  scheduleFlush(300);
  emit();
}

// Debounced, but a later, lazier write never pushes back an earlier deadline:
// the once-a-second time tick must not starve a rating that is waiting to go.
let flushAt = 0;
function scheduleFlush(delay) {
  const at = Date.now() + delay;
  if (flushAt && at >= flushAt) return;
  clearTimeout(flushTimer);
  flushAt = at;
  flushTimer = setTimeout(() => { flushAt = 0; flush(); }, delay);
}

export async function flush() {
  if (flushing || !backend) return;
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
  const newer = (a.lastSeen || 0) >= (b.lastSeen || 0) ? a : b;
  out.visitMs = newer.visitMs; out.graceUntil = newer.graceUntil; out.visitIgnores = newer.visitIgnores;
  out.drillSlots = { ...(b.drillSlots || {}), ...(a.drillSlots || {}) };
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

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

export async function start() {
  // Instant paint from the last visit's copy.
  for (const path of cacheKeys()) { const v = cacheGet(path); if (v !== undefined) docs.set(path, v); }
  if (docs.get('state/profile')?.onboarded) status.ready = true;
  emit();
  let db = null;
  if (window.claude?.use) {
    try { db = await Promise.race([window.claude.use('db'), new Promise((r) => setTimeout(() => r(null), 12000))]); } catch { db = null; }
  }
  if (db) { backend = claudeBackend(db); status.mode = 'claude'; }
  else { backend = localBackend(); status.mode = window.claude?.use ? 'claude-offline' : 'local'; }
  await backend.start();
  try { window.addEventListener('storage', onStorage); } catch { /* no window */ }
  status.ready = true;
  if (status.sync === 'starting') status.sync = 'ok';
  emit();
  flush();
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
    docs.delete(path); cacheSet(path, null);
    if (!AGENT_OWNED.has(col) || backend?.remote === false) pending.set(path, null);
  }
  emit();
  await flush();
}

// Test hook: lets e2e tests read state without reaching into modules.
if (typeof window !== 'undefined') window.__defenceStore = { get, list, set, status };

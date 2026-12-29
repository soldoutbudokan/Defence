// Sync through a private GitHub repository, for the app running on GitHub Pages.
//
// The page itself is public and holds only code. Everything personal lives in a
// private repository that the person owns, reached with a fine-grained key limited
// to that one repository. The key stays in this browser and is only ever sent to
// api.github.com.
//
//   feed/feed.json      cards, digests and run status, written by the feed agent
//   scans/posts.json    every new post by the chosen X accounts, written by the X reader
//   scans/status.json   how the X reader's last run went, written by its workflow
//   app/<name>.json     settings, progress, day totals, ratings, facts and push addresses, written here
//
// Each file is { v: 1, docs: { "<collection>/<id>": {...} } }.

const API = 'https://api.github.com';
const CONF = 'defence:github';
export const APP_COLS = ['state', 'days', 'ratings', 'srsFacts', 'srsState', 'push'];
export const FEED_COLS = ['cards', 'digests', 'meta', 'home'];
export const FEED_FILE = 'feed/feed.json';
export const POSTS_COLS = ['posts'];
export const POSTS_FILE = 'scans/posts.json';
export const READER_COLS = ['reader'];
export const READER_FILE = 'scans/status.json';
export const fileOf = (col) => `app/${col}.json`;
// Old records fall off the end so the files stay small.
const KEEP = { ratings: 2000, days: 400 };

export class SyncError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function parseRepo(text) {
  const m = String(text || '').trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/, '').replace(/\/+$/, '')
    .match(/^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/);
  return m ? `${m[1]}/${m[2]}` : null;
}
export const looksLikeKey = (t) => /^github_pat_[A-Za-z0-9_]{20,}$/.test(String(t || '').trim());

export function readConfig(ls) {
  try { const c = JSON.parse(ls.getItem(CONF) || 'null'); return c && parseRepo(c.repo) && c.token ? c : null; } catch { return null; }
}
export function writeConfig(ls, c) { if (c) ls.setItem(CONF, JSON.stringify(c)); else ls.removeItem(CONF); }

// Where to make the key, with everything GitHub lets a link fill in.
export function newKeyUrl(owner) {
  const q = new URLSearchParams({ name: 'Defence app', description: 'Lets the Defence app read and save its private data', expires_in: '366', contents: 'write' });
  if (owner) q.set('target_name', owner);
  return 'https://github.com/settings/personal-access-tokens/new?' + q;
}
export function newRepoUrl(name = 'defence-data') {
  return 'https://github.com/new?' + new URLSearchParams({ name, visibility: 'private', description: 'Private data for Defence' });
}

// The id git gives this content, so a write can say which version it replaces.
export async function blobSha(bytes) {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head); all.set(bytes, head.length);
  const d = await crypto.subtle.digest('SHA-1', all);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function client({ repo, token }, fetchFn = (...a) => fetch(...a)) {
  const known = new Map();       // path -> { sha, etag }
  const replaced = new Map();    // path -> Set of versions we have since overwritten

  async function call(path, init = {}) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    let res;
    try {
      res = await fetchFn(`${API}/repos/${repo}${path}`, {
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', ...init, signal: ctl.signal,
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, ...(init.headers || {}) },
      });
    } catch { throw new SyncError('offline', 'GitHub could not be reached.'); } finally { clearTimeout(timer); }
    if (res.status === 401) throw new SyncError('auth', 'GitHub no longer accepts this key. It may have expired.');
    if (res.status === 429 || (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.get('retry-after')))) throw new SyncError('busy', 'GitHub asked this app to slow down.');
    if (res.status === 403) throw new SyncError('auth', 'This key may not do that. It needs Contents: read and write.');
    if (res.status >= 500) throw new SyncError('offline', 'GitHub is having trouble.');
    return res;
  }

  return {
    // Refuses a public repository outright: personal data must never go to one.
    async check() {
      const res = await call('');
      if (res.status === 404) throw new SyncError('missing', 'No such repository, or this key was not given access to it.');
      if (!res.ok) throw new SyncError('error', `GitHub answered ${res.status}.`);
      const info = await res.json();
      if (info.private !== true) throw new SyncError('public', 'That repository is public. Your data only goes to a private one.');
      return { repo: info.full_name };
    },

    // Returns { docs } when there is something newer than we hold, { same: true }
    // when there is not, and { docs: {}, missing: true } when there is no file yet.
    async read(path) {
      const k = known.get(path);
      const res = await call(`/contents/${path}`, { headers: { Accept: 'application/vnd.github.raw+json', ...(k?.etag ? { 'If-None-Match': k.etag } : {}) } });
      if (res.status === 304) return { same: true };
      // Just after a write GitHub can briefly answer with what was there before.
      if (res.status === 404) { if (k?.sha) return { same: true }; return { docs: {}, missing: true }; }
      if (!res.ok) throw new SyncError('error', `GitHub answered ${res.status}.`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const sha = await blobSha(bytes);
      if (replaced.get(path)?.has(sha)) return { same: true };
      let body;
      try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new SyncError('error', `${path} is not readable.`); }
      if (!body || typeof body.docs !== 'object' || !body.docs) throw new SyncError('error', `${path} is not readable.`);
      known.set(path, { sha, etag: res.headers.get('etag') || '' });
      return { docs: body.docs };
    },

    // Returns false when someone else changed the file first: read it, merge, retry.
    async write(path, docs) {
      const k = known.get(path);
      const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, docs }) + '\n');
      const res = await call(`/contents/${path}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'Update data', content: base64(bytes), ...(k?.sha ? { sha: k.sha } : {}) }) });
      if (res.status === 409 || res.status === 422) {
        // Forget what we thought we overwrote: the current version must be read.
        known.delete(path); replaced.delete(path);
        return false;
      }
      if (res.status === 404) throw new SyncError('auth', 'This key can read the repository but not write to it.');
      if (!res.ok) throw new SyncError('error', `GitHub answered ${res.status}.`);
      if (k?.sha) { if (!replaced.has(path)) replaced.set(path, new Set()); replaced.get(path).add(k.sha); }
      const sha = (await res.json())?.content?.sha || await blobSha(bytes);
      replaced.get(path)?.delete(sha);
      known.set(path, { sha, etag: '' });
      return true;
    },
  };
}

// The newest records of a collection, for the ones that would grow for ever.
export function trimDocs(col, entries) {
  const max = KEEP[col];
  if (!max || entries.length <= max) return entries;
  const at = ([id, d]) => (col === 'days' ? id : d.at || 0);
  return entries.sort((a, b) => (at(a) < at(b) ? 1 : -1)).slice(0, max);
}

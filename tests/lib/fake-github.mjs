// An in-memory stand-in for the parts of GitHub's API the app uses.
import { createHash } from 'node:crypto';

export const sha1 = (buf) => createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
export const TOKEN = 'github_pat_' + 'a'.repeat(40);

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

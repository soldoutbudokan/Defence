// The breaking-news checker: a Cloudflare Worker that runs every minute. It reads public news
// feeds, asks a model which new headlines are big, and sends those to the phones that asked.
// It knows nothing personal but the push addresses, which come from the private data repository.
import { dueSources } from './sources.mjs';
import { outletCounter, readSource, sameWords, saysEvent, tidy, unread } from './scan.mjs';
import { SCREEN_MIN, confirm, plainRule, screen } from './judge.mjs';
import { goodSub, makeKeys, message, send } from './push.mjs';
import { fromRepo } from './oidc.mjs';

const HOUR = 3600000;
const DAY_CAP = 8;              // a safety net: past this many in 24 hours nothing more is sent
const BATCH = 12;
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, title TEXT, summary TEXT, url TEXT, outlet TEXT, kind TEXT, words TEXT, published INTEGER, at INTEGER, todo INTEGER, score REAL)',
  'CREATE INDEX IF NOT EXISTS seen_at ON seen (at)',
  'CREATE TABLE IF NOT EXISTS alerts (n INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, words TEXT, url TEXT, outlet TEXT, kind TEXT, published INTEGER, at INTEGER, by TEXT, sent INTEGER)',
  'CREATE TABLE IF NOT EXISTS subs (id TEXT PRIMARY KEY, endpoint TEXT, p256dh TEXT, auth TEXT, sports INTEGER, world INTEGER, welcomed INTEGER)',
  'CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)',
];
const ready = new WeakSet();
async function prepare(db) { if (!ready.has(db)) { await db.batch(SCHEMA.map((s) => db.prepare(s))); ready.add(db); } }
const getKv = async (db, k) => JSON.parse((await db.prepare('SELECT v FROM kv WHERE k = ?').bind(k).first())?.v ?? 'null');
const putKv = (db, k, v) => db.prepare('INSERT INTO kv (k, v) VALUES (?1, ?2) ON CONFLICT (k) DO UPDATE SET v = ?2').bind(k, JSON.stringify(v));

export async function keysOf(db) {
  if (!await getKv(db, 'vapid')) await db.prepare('INSERT OR IGNORE INTO kv (k, v) VALUES (?, ?)').bind('vapid', JSON.stringify(await makeKeys())).run();
  return getKv(db, 'vapid');
}

async function deliver(env, sub, msg) {
  const r = await send(sub, msg, await keysOf(env.DB), env.SITE, env.fetchFn);
  if (r.status === 404 || r.status === 410) await env.DB.prepare('DELETE FROM subs WHERE id = ? AND endpoint = ?').bind(sub.id, sub.endpoint).run();
  else if (r.status >= 300) console.log('push refused', r.status, r.why);
  return r.status < 300;
}

export async function check(env, now = Date.now()) {
  const db = env.DB;
  // Every trip to the database costs some of the little time the free plan allows, so they are few.
  const kept = () => db.prepare("SELECT k, v FROM kv WHERE k IN ('health', 'last')").all();
  const kv = Object.fromEntries((await kept().catch(async () => { await prepare(db); return kept(); })).results.map((r) => [r.k, JSON.parse(r.v)]));
  const old = kv.health || {};
  const last = kv.last || {};                       // each feed's titles as of its last read
  const first = !old.at;
  const minute = Math.floor(now / 60000);
  const report = {};
  const raw = (await Promise.all((first ? dueSources(0).concat(dueSources(1), dueSources(2)) : dueSources(minute)).map(async (s) => {
    try { const items = await readSource(s, env.fetchFn); report[s.name] = items.length; return items; } catch (e) { report[s.name] = String(e.message || e).slice(0, 60); return []; }
  }))).flat();
  const items = tidy(unread(raw, last, now), now);

  // Only what no run has stored before comes back, so two runs that overlap never share a story.
  // On the very first run everything is old news.
  // `last` is written along with the stories, so a run cut short before that reads them again.
  const jobs = [db.prepare('SELECT * FROM seen WHERE todo = 1 AND at < ? AND at > ? LIMIT 10').bind(now - 150000, now - 20 * 60000)];   // left over from a run that was cut short
  if (items.length) {
    const rows = JSON.stringify(items.map((i) => ({ ...i, todo: first || i.stale ? 0 : 1 })));
    jobs.push(db.prepare(`INSERT INTO seen (id, title, summary, url, outlet, kind, words, published, at, todo)
      SELECT j.value->>'id', j.value->>'title', j.value->>'summary', j.value->>'url', j.value->>'outlet', j.value->>'kind', j.value->>'words', j.value->>'published', ?2, j.value->>'todo' FROM json_each(?1) j WHERE true
      ON CONFLICT (id) DO NOTHING RETURNING *`).bind(rows, now));
  }
  const titles = {};
  for (const r of raw) (titles[r.source] ||= []).push(r.title);
  if (Object.entries(titles).some(([k, t]) => t.join('\n') !== last[k]?.join('\n'))) jobs.push(putKv(db, 'last', { ...last, ...titles }));
  const [left, stored] = await db.batch(jobs);
  const queue = [...(items.length ? stored.results.filter((r) => r.todo) : []), ...left.results];
  let mode = 'idle';
  if (queue.length) mode = await decide(env, queue, now);

  await putKv(db, 'health', { at: now, mode: mode === 'idle' ? old.mode : mode, error: mode === 'rules' ? env.lastError : '', sources: { ...old.sources, ...report } }).run();
  if (minute % 720 === 7) await db.batch([db.prepare('DELETE FROM seen WHERE at < ?').bind(now - 72 * HOUR), db.prepare('DELETE FROM alerts WHERE at < ?').bind(now - 90 * 24 * HOUR)]);
}

async function decide(env, queue, now) {
  const db = env.DB;
  const [recent, past] = (await db.batch([
    db.prepare('SELECT outlet, words FROM seen WHERE at > ? ORDER BY at DESC LIMIT 250').bind(now - 2 * HOUR),
    db.prepare('SELECT title, words, at FROM alerts WHERE at > ? ORDER BY at DESC LIMIT 25').bind(now - 48 * HOUR),
  ])).map((r) => r.results);
  const sent = past.map((a) => a.title);
  let room = DAY_CAP - past.filter((a) => a.at > now - 24 * HOUR).length;
  const outlets = outletCounter(recent);
  const done = [];
  const cands = [];
  for (const q of queue) {
    q.outlets = outlets(q);
    if (past.some((a) => sameWords(a.words, q.words)) || (q.kind === 'sports' && q.outlets < 2 && !saysEvent(q.title))) done.push([q, 0]);
    else cands.push(q);
  }
  let mode = 'model';
  const picks = [];
  for (let i = 0; i < cands.length; i += BATCH) {
    const part = cands.slice(i, i + BATCH);
    let scores;
    try { scores = await screen(env.AI, part, sent); } catch (e) { mode = 'rules'; env.lastError = String(e.message || e).slice(0, 200); console.log('screen', env.lastError); scores = part.map((c) => (plainRule(c) ? 9 : 0)); }
    part.forEach((c, k) => { c.by = mode; done.push([c, scores[k]]); if (scores[k] >= SCREEN_MIN) picks.push([c, scores[k]]); });
  }
  picks.sort((a, b) => b[1] - a[1]);
  const now48 = [...past];
  for (const [c] of picks) {
    if (room <= 0 || now48.some((a) => sameWords(a.words, c.words))) continue;
    if (c.by === 'model') {
      try { if (!await confirm(env.AI, c, now48.map((a) => a.title))) continue; } catch (e) { mode = c.by = 'rules'; env.lastError = String(e.message || e).slice(0, 200); console.log('confirm', env.lastError); if (!plainRule(c)) continue; }
    }
    now48.unshift(c); room--;
    await alert(env, c, now);
  }
  await db.batch(done.map(([q, s]) => db.prepare('UPDATE seen SET todo = 0, score = ? WHERE id = ?').bind(s, q.id)));
  return mode;
}

async function alert(env, c, now) {
  const db = env.DB;
  // Noted before it is sent: a crash in between loses one alert rather than repeating it for ever.
  const { n } = await db.prepare('INSERT INTO alerts (title, words, url, outlet, kind, published, at, by, sent) VALUES (?,?,?,?,?,?,?,?,0) RETURNING n').bind(c.title, c.words, c.url, c.outlet, c.kind, c.published, now, c.by).first();
  const subs = (await db.prepare(`SELECT * FROM subs WHERE ${c.kind === 'sports' ? 'sports' : 'world'} = 1`).all()).results;
  const msg = message(env.SITE, { ...c, at: c.published || now });
  const ok = await Promise.all(subs.map((s) => deliver(env, s, msg).catch((e) => { console.log('push failed', String(e.message || e)); return false; })));
  await db.prepare('UPDATE alerts SET sent = ? WHERE n = ?').bind(ok.filter(Boolean).length, n).run();
}

/** Takes the full list of devices from the data repository. New ones get a first alert, to show it works. */
export async function setSubs(env, docs) {
  const db = env.DB;
  const want = Object.entries(docs || {}).slice(0, 20).filter(([p, d]) => /^push\/[\w-]{1,40}$/.test(p) && d?.on && goodSub(d)).map(([p, d]) => ({ ...d, id: p.slice(5) }));
  const had = new Map((await db.prepare('SELECT * FROM subs').all()).results.map((s) => [s.id, s]));
  for (const id of had.keys()) if (!want.some((w) => w.id === id)) await db.prepare('DELETE FROM subs WHERE id = ?').bind(id).run();
  let welcomed = 0;
  for (const w of want) {
    const isNew = had.get(w.id)?.endpoint !== w.endpoint;
    await db.prepare('INSERT OR REPLACE INTO subs (id, endpoint, p256dh, auth, sports, world, welcomed) VALUES (?,?,?,?,?,?,?)').bind(w.id, w.endpoint, w.p256dh, w.auth, w.sports === false ? 0 : 1, w.world === false ? 0 : 1, 1).run();
    if (isNew && await deliver(env, w, message(env.SITE, { title: 'Breaking news alerts are on', summary: 'Big sports and world news will show up like this.', kind: 'hello', at: Date.now() }))) welcomed++;
  }
  return { devices: want.length, welcomed };
}

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export default {
  async scheduled(event, env) { await check(env, event.scheduledTime || Date.now()); },
  async fetch(req, env) {
    const url = new URL(req.url);
    await prepare(env.DB);
    if (req.method === 'GET' && url.pathname === '/health') {
      const h = await getKv(env.DB, 'health');
      const day = await env.DB.prepare('SELECT count(*) AS n FROM alerts WHERE at > ?').bind(Date.now() - 24 * HOUR).first();
      const fine = !!h && Date.now() - h.at < 10 * 60000;
      return json({ ok: fine, ...h, alertsToday: day.n }, fine ? 200 : 503);
    }
    if (req.method === 'GET' && url.pathname === '/key') return json({ key: (await keysOf(env.DB)).pub });
    if (req.method === 'POST' && url.pathname === '/devices') {
      const token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
      if (!await fromRepo(token, { repo: env.DATA_REPO, audience: url.origin })) return json({ error: 'not allowed' }, 401);
      const text = await req.text();
      if (text.length > 100000) return json({ error: 'too big' }, 413);
      let docs; try { docs = JSON.parse(text).docs; } catch { return json({ error: 'not JSON' }, 400); }
      return json(await setSubs(env, docs));
    }
    return new Response('Not found', { status: 404 });
  },
};

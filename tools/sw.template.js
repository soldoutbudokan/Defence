// Offline copy of the app. Every file is stored under one version, so a page
// never mixes files from two releases. Only this site's own files are handled:
// requests to GitHub's API go straight through and are never stored.
const VERSION = '__VERSION__';
const FILES = __FILES__;
// French clips are several megabytes and rarely change, so they live in a store of
// their own that outlasts releases and fills in the background. Each is kept under
// its address plus a mark of its contents, so a new recording replaces the old one.
const VOICE = 'voice-1';
const CLIPS = __VOICE__;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('defence-') && k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});
let filling = null;
async function fillVoice() {
  const c = await caches.open(VOICE);
  const at = (f) => new URL(f, self.registration.scope).href;
  const want = new Set(Object.entries(CLIPS).map(([f, v]) => at(f) + '?v=' + v));
  const have = new Set();
  for (const r of await c.keys()) if (want.has(r.url)) have.add(r.url); else await c.delete(r);
  const todo = [...want].filter((u) => !have.has(u));
  for (let i = 0; i < todo.length; i += 8) {
    await Promise.all(todo.slice(i, i + 8).map(async (u) => { const r = await fetch(u); if (r.ok) await c.put(u, r); }));
  }
}
self.addEventListener('message', (e) => {
  if (e.data !== 'voice') return;
  filling = filling || fillVoice().catch(() => {}).finally(() => { filling = null; });
  e.waitUntil(filling);
});
// Breaking news. iPhones show these by themselves; other browsers hand them over here.
self.addEventListener('push', (e) => {
  let n = null;
  try { n = e.data.json().notification; } catch { /* not ours */ }
  if (n && n.title) e.waitUntil(self.registration.showNotification(n.title, { body: n.body, lang: n.lang, icon: 'icons/icon-512.png', data: { url: n.navigate } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = String(e.notification.data?.url || '');
  const to = url.startsWith(self.registration.scope) ? url : self.registration.scope;
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window' }))[0];
    if (open) { await open.focus(); await open.navigate(to); } else await self.clients.openWindow(to);
  })());
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const clip = CLIPS[u.href.slice(self.registration.scope.length).split('?')[0]];
    if (clip) {
      const v = await caches.open(VOICE);
      const at = u.origin + u.pathname + '?v=' + clip;
      const had = await v.match(at);
      if (had) return had;
      const r = await fetch(at);
      if (r.ok) await v.put(at, r.clone());
      return r;
    }
    const c = await caches.open(VERSION);
    const hit = await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true });
    return hit || fetch(e.request);
  })());
});

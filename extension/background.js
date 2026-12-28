// Redirects X's feed pages to the Defence app. Single posts load untouched.
// X is a single-page app, so both real navigations and in-page route changes
// (clicking the bird from an open post) are watched.

if (typeof importScripts === 'function') importScripts('rules.js');
const { decide, target } = globalThis.DefenceRules;
const api = globalThis.browser || globalThis.chrome;

const DEFAULTS = { appUrl: '', enabled: true, allowProfiles: true, allowSearch: false, pausedUntil: 0, count: 0, today: '', todayCount: 0 };
const filter = { url: [{ hostSuffix: 'x.com' }, { hostSuffix: 'twitter.com' }] };
const lastHit = new Map();

async function settings() { return Object.assign({}, DEFAULTS, await api.storage.local.get(DEFAULTS)); }

async function handle(details) {
  if (details.frameId !== 0) return;
  const s = await settings();
  if (!s.enabled || !s.appUrl || Date.now() < s.pausedUntil) return;
  const marker = decide(details.url, s);
  if (!marker) return;
  const to = target(s.appUrl, marker);
  if (!to) return;
  // One count per tab per 3 s: a real navigation is often followed by a history update.
  const prev = lastHit.get(details.tabId) || 0;
  lastHit.set(details.tabId, Date.now());
  if (Date.now() - prev > 3000) {
    const day = new Date().toISOString().slice(0, 10);
    await api.storage.local.set({ count: s.count + 1, today: day, todayCount: (s.today === day ? s.todayCount : 0) + 1 });
  }
  try { await api.tabs.update(details.tabId, { url: to }); } catch (e) { /* tab closed */ }
}

api.webNavigation.onBeforeNavigate.addListener(handle, filter);
api.webNavigation.onHistoryStateUpdated.addListener(handle, filter);
api.tabs.onRemoved.addListener((id) => lastHit.delete(id));
api.runtime.onInstalled.addListener(async (d) => { if (d.reason === 'install') api.runtime.openOptionsPage(); });

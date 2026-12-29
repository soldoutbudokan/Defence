// Sends X's feed pages to the Defence app. Single posts load untouched.
//
// Three layers, all driven by rules.js:
//  1. declarativeNetRequest dynamic rules redirect top-level navigations inside the
//     network stack, before X is requested at all: nothing of X is drawn.
//  2. webNavigation.onHistoryStateUpdated catches X's in-page (pushState) route
//     changes, which make no network request a rule could match.
//  3. webNavigation.onCommitted is a safety net for anything layer 1 missed (rules
//     failed to install, host permission not granted, page served by X's own
//     service worker).
// onBeforeNavigate only counts.

import './rules.js';
import { createReader } from './reader.js';
const { decide, target, dnrRules, NAV_FILTER } = globalThis.DefenceRules;
const api = globalThis.browser || globalThis.chrome;

const DEFAULTS = { appUrl: '', enabled: true, allowProfiles: false, allowSearch: false, cleanPosts: true, pausedUntil: 0,
  count: 0, today: '', todayCount: 0, dnrActive: false, dnrError: '' };
const RULE_KEYS = ['appUrl', 'enabled', 'allowProfiles', 'allowSearch', 'pausedUntil'];
// Reading the person's X accounts (reader.js). Firefox's manifest does not ask for what it needs.
const reader = api.scripting ? createReader(api) : null;
if (reader) reader.listen();
const lastHit = new Map();
let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn, fn));

async function settings() { return Object.assign({}, DEFAULTS, await api.storage.local.get(DEFAULTS)); }
function live(s) { return !!(s.enabled && target(s.appUrl, 'home') && Date.now() >= s.pausedUntil); }

// Make the network rules match the settings. Off or paused means no rules at all.
function sync() {
  return serial(async () => {
    const s = await settings();
    const add = live(s) ? dnrRules(s.appUrl, s) : [];
    let dnrActive = false, dnrError = '';
    try {
      const old = await api.declarativeNetRequest.getDynamicRules();
      await api.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map((r) => r.id), addRules: add });
      dnrActive = add.length > 0;
    } catch (e) { dnrError = String((e && e.message) || e); }
    if (s.dnrActive !== dnrActive || s.dnrError !== dnrError) await api.storage.local.set({ dnrActive, dnrError });
    if (s.pausedUntil > Date.now()) api.alarms.create('defence-resume', { when: s.pausedUntil + 500 });
  });
}

// One count per tab per 3 s: the same redirect can be seen by more than one event.
function count(tabId) {
  const prev = lastHit.get(tabId) || 0;
  lastHit.set(tabId, Date.now());
  if (Date.now() - prev <= 3000) return;
  serial(async () => {
    const s = await settings();
    const day = new Date().toISOString().slice(0, 10);
    await api.storage.local.set({ count: s.count + 1, today: day, todayCount: (s.today === day ? s.todayCount : 0) + 1 });
  });
}

async function handle(details, kind) {
  if (details.frameId !== 0) return;
  const s = await settings();
  if (!live(s)) return;
  const marker = decide(details.url, s);
  if (!marker) return;
  const to = target(s.appUrl, marker);
  if (!to) return;
  if (reader && await reader.isReaderTab(details.tabId)) return;
  // A page still being prerendered is not on screen; never move the tab for it.
  const visible = !details.documentLifecycle || details.documentLifecycle === 'active';
  if (kind === 'before') {
    if (visible) count(details.tabId);
    if (s.dnrActive || !visible) return; // the network rule does the redirect
  } else if (!visible) return;
  else count(details.tabId);
  try { await api.tabs.update(details.tabId, { url: to }); } catch (e) { /* tab closed */ }
}

api.webNavigation.onBeforeNavigate.addListener((d) => handle(d, 'before'), NAV_FILTER);
api.webNavigation.onCommitted.addListener((d) => handle(d, 'committed'), NAV_FILTER);
api.webNavigation.onHistoryStateUpdated.addListener((d) => handle(d, 'history'), NAV_FILTER);
api.tabs.onRemoved.addListener((id) => lastHit.delete(id));
api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && RULE_KEYS.some((k) => k in changes)) sync();
});
api.alarms.onAlarm.addListener((a) => { if (a.name === 'defence-resume') sync(); });
api.runtime.onStartup.addListener(sync);
api.runtime.onInstalled.addListener((d) => { sync(); if (d.reason === 'install') api.runtime.openOptionsPage(); });

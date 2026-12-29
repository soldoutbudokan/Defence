import { github, guessRepo, keyStore, nextAllowed, parseRepo } from './reader.js';
const api = globalThis.browser || globalThis.chrome;
const $ = (id) => document.getElementById(id);
const DEFAULTS = { appUrl: '', enabled: true, allowProfiles: false, allowSearch: false, cleanPosts: true, pausedUntil: 0, count: 0, today: '', todayCount: 0, dnrActive: false, dnrError: '' };

const TOGGLES = ['enabled', 'allowProfiles', 'allowSearch', 'cleanPosts'];

async function load() {
  const s = Object.assign({}, DEFAULTS, await api.storage.local.get(DEFAULTS));
  $('appUrl').value = s.appUrl;
  for (const k of TOGGLES) $(k).checked = !!s[k];
  $('total').textContent = s.count;
  $('today').textContent = s.today === new Date().toISOString().slice(0, 10) ? s.todayCount : 0;
  const left = s.pausedUntil - Date.now();
  $('paused').textContent = left > 0 ? `Paused for ${Math.ceil(left / 60000)} more min.` : '';
  const live = s.enabled && s.appUrl && left <= 0;
  $('engine').textContent = live && !s.dnrActive ? 'Fast redirect rules are not active' + (s.dnrError ? ' (' + s.dnrError + ')' : '') + '; the slower fallback is in use.' : '';
  if (!s.appUrl) say('Not set up yet: paste your Defence address above.', true);
}
function say(t, warn) { $('status').textContent = t; $('status').className = warn ? 'warn' : ''; }

$('save').addEventListener('click', async () => {
  const v = $('appUrl').value.trim();
  if (!globalThis.DefenceRules.target(v, 'home')) return say('That needs to be a full https:// address, and not one on X.', true);
  await api.storage.local.set({ appUrl: v });
  say('Saved. Try opening x.com.');
  showReader();
});
for (const k of TOGGLES) $(k).addEventListener('change', (e) => api.storage.local.set({ [k]: e.target.checked }));
$('pause').addEventListener('click', async () => { await api.storage.local.set({ pausedUntil: Date.now() + 10 * 60000 }); load(); });
api.storage.onChanged.addListener((ch) => { if ('dnrActive' in ch || 'count' in ch || 'pausedUntil' in ch) load(); });
load();

// ───────────── reading X accounts ─────────────
function note(t, warn) { $('readerStatus').textContent = t; $('readerStatus').className = warn ? 'warn' : ''; }
async function showReader() {
  if (!api.scripting) return;
  $('reader').hidden = false;
  const s = await api.storage.local.get({ appUrl: '', readOn: false, readerNote: null, reading: null });
  const conf = await keyStore.get();
  if (!$('repo').value) $('repo').value = conf ? conf.repo : guessRepo(s.appUrl);
  $('key').placeholder = conf ? 'Saved' : 'github_pat_…';
  $('readOn').checked = !!(conf && s.readOn);
  $('readOn').disabled = !conf; $('readNow').disabled = !conf || !!s.reading;
  if (s.readerNote) note(`${s.readerNote.text}${s.readerNote.state === 'busy' ? ' You can keep using your browser.' : ` (${new Date(s.readerNote.at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })})`}`, s.readerNote.state === 'warn');
  else note(conf ? 'Connected. No read yet.' : 'Not connected yet.');
}
$('signIn').addEventListener('click', async () => {
  await api.storage.local.set({ pausedUntil: Date.now() + 10 * 60000 });
  // Let the worker take its redirect rules out first.
  for (let i = 0; i < 20 && (await api.storage.local.get({ dnrActive: false })).dnrActive; i++) await new Promise((r) => setTimeout(r, 100));
  await api.tabs.create({ url: 'https://x.com/login' });
});
$('connect').addEventListener('click', async () => {
  const repo = parseRepo($('repo').value); const old = await keyStore.get();
  const key = $('key').value.trim() || (old && old.key) || '';
  if (!repo) return note('Write the repository as your-name/defence-data.', true);
  if (!/^github_pat_[A-Za-z0-9_]{20,}$/.test(key)) return note('That is not a key. It starts with github_pat_.', true);
  note('Checking…');
  try { await github({ repo, key }).check(); } catch (e) { return note(e.message, true); }
  await keyStore.set({ repo, key });
  $('key').value = '';
  await api.storage.local.set({ readerNote: null, ...(old ? {} : { readOn: true }) });
  await showReader();
});
$('readOn').addEventListener('change', (e) => api.storage.local.set({ readOn: e.target.checked }));
$('readNow').addEventListener('click', async () => {
  $('readNow').disabled = true;
  const r = await api.runtime.sendMessage({ type: 'read-now' });
  if (r === 'limit') {
    const { reads } = await api.storage.local.get({ reads: [] });
    note(`That is two reads in a day, which is the most it does. Next one after ${new Date(nextAllowed(reads, Date.now())).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.`, true);
    $('readNow').disabled = false;
  } else showReader();
});
api.storage.onChanged.addListener((ch) => { if ('readerNote' in ch || 'reading' in ch) showReader(); });
showReader();

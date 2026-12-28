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
});
for (const k of TOGGLES) $(k).addEventListener('change', (e) => api.storage.local.set({ [k]: e.target.checked }));
$('pause').addEventListener('click', async () => { await api.storage.local.set({ pausedUntil: Date.now() + 10 * 60000 }); load(); });
api.storage.onChanged.addListener((ch) => { if ('dnrActive' in ch || 'count' in ch || 'pausedUntil' in ch) load(); });
load();

const api = globalThis.browser || globalThis.chrome;
const $ = (id) => document.getElementById(id);
const DEFAULTS = { appUrl: '', enabled: true, allowProfiles: true, allowSearch: false, pausedUntil: 0, count: 0, today: '', todayCount: 0 };

async function load() {
  const s = Object.assign({}, DEFAULTS, await api.storage.local.get(DEFAULTS));
  $('appUrl').value = s.appUrl;
  for (const k of ['enabled', 'allowProfiles', 'allowSearch']) $(k).checked = !!s[k];
  $('total').textContent = s.count;
  $('today').textContent = s.today === new Date().toISOString().slice(0, 10) ? s.todayCount : 0;
  const left = s.pausedUntil - Date.now();
  $('paused').textContent = left > 0 ? `Paused for ${Math.ceil(left / 60000)} more min.` : '';
  if (!s.appUrl) say('Not set up yet: paste your Defence address above.', true);
}
function say(t, warn) { $('status').textContent = t; $('status').className = warn ? 'warn' : ''; }

$('save').addEventListener('click', async () => {
  const v = $('appUrl').value.trim();
  if (!globalThis.DefenceRules.target(v, 'home')) return say('That needs to be a full https:// address.', true);
  if (globalThis.DefenceRules.decide(v)) return say('That is an X feed address. Paste your Defence address.', true);
  await api.storage.local.set({ appUrl: v });
  say('Saved. Try opening x.com.');
});
for (const k of ['enabled', 'allowProfiles', 'allowSearch']) $(k).addEventListener('change', (e) => api.storage.local.set({ [k]: e.target.checked }));
$('pause').addEventListener('click', async () => { await api.storage.local.set({ pausedUntil: Date.now() + 10 * 60000 }); load(); });
load();

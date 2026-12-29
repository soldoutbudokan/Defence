import { html, useState, useStore } from './h.js';
import * as model from '../core/model.js';
import * as store from '../core/store.js';
import { ConnectPanel, ConnectionPanel } from './connect.js';
import { FactsView } from './facts.js';
import { ReaderStatus } from './digest.js';
import { AccountEditor, TopicPicker, LimitsEditor, FrenchLevel, CountLevel, ImportFacts, Switch, Seg } from './controls.js';

export function SettingsView() {
  useStore();
  const p = model.profile();
  const [confirm, setConfirm] = useState('');
  const [browse, setBrowse] = useState(false);
  const sync = store.status;
  const where = sync.mode === 'claude' ? (sync.sync === 'ok' ? 'Saved to your private Claude store and synced across your devices.' : sync.sync === 'offline' ? 'Can’t reach your private store right now. Changes are kept on this device and sent when it answers.' : `Sync problem (${sync.error}). Changes are kept on this device.`)
    : sync.mode === 'claude-offline' ? 'Not connected to your private store, so nothing syncs and the feed can’t refresh. Open this from claude.ai while signed in.'
      : sync.mode === 'github' ? (sync.sync === 'ok' ? 'Saved to your private repository and synced across your devices.' : sync.sync === 'error' ? `Not syncing: ${sync.error} Changes are kept on this device.` : sync.sync === 'offline' ? 'Offline. Changes are kept on this device and sent when it is back.' : 'Checking your private repository…')
      : 'Everything is saved in this browser only, and there is no feed until you connect it.';
  if (browse) return html`<${FactsView} from="Settings" onBack=${() => setBrowse(false)} />`;
  return html`
    <div class="view" key="settings"><div class="col">
      <h1>Settings</h1>
      ${sync.mode === 'local' || (sync.mode === 'github' && sync.sync === 'error') ? html`<${ConnectPanel} />` : sync.mode === 'github' ? html`<${ConnectionPanel} />` : null}
      <div class="panel"><h3>Topics</h3><p class="hint">The feed agent only looks for these.</p><${TopicPicker} /></div>
      <div class="panel"><h3>X accounts</h3>
        <p class="hint">Every post and reply they make goes in your feed, a reply with the post it answers. The alpha rate is the share you marked alpha. Muted accounts stay listed but are left out.</p>
        ${sync.mode === 'github' ? html`<${ReaderStatus} />` : null}
        <${AccountEditor} withStats /></div>
      <div class="panel"><h3>Lock in mode</h3><${LimitsEditor} />
        <div class="row" style="flex-wrap:wrap"><div class="grow"><div class="t">Instead, I should be</div><div class="d">Shown on the lock screen.</div></div>
          <input class="input" id="set-instead" maxlength="80" value=${p.instead} placeholder="e.g. finishing the model" onInput=${(e) => model.saveProfile({ instead: e.target.value })} /></div></div>
      <div class="panel"><h3>Drills in the deck</h3>
        <div class="row"><div class="grow"><div class="t">Your facts</div><div class="d">${model.factCount()} stored, ${model.dueFacts().length} due</div></div>${model.factCount() ? html`<button class="btn small quiet" onClick=${() => setBrowse(true)}>See all</button>` : null}<${Switch} on=${p.srs.on} label="Facts in the deck" onChange=${(v) => model.saveProfile({ srs: { on: v } })} /></div>
        <div class="row"><div class="grow"><div class="t">French</div></div><${Switch} on=${p.french.on} label="French in the deck" onChange=${(v) => model.saveProfile({ french: { ...p.french, on: v } })} /></div>
        <div class="row" style="flex-wrap:wrap"><div class="grow"><div class="t">French level</div><div class="d">Changing this restarts the adaptive level there.</div></div><${FrenchLevel} /></div>
        <div class="row" style="flex-wrap:wrap"><div class="grow"><div class="t">Voice</div></div><${Seg} value=${p.french.accent} label="French voice" options=${[['fr-CA', 'Québec'], ['fr-FR', 'France']]} onChange=${(v) => model.saveProfile({ french: { ...p.french, accent: v } })} /></div>
        <div class="row"><div class="grow"><div class="t">Card counting</div></div><${Switch} on=${p.count.on} label="Counting in the deck" onChange=${(v) => model.saveProfile({ count: { ...p.count, on: v } })} /></div>
        <div class="row" style="flex-wrap:wrap"><div class="grow"><div class="t">Counting stages unlocked</div></div><${CountLevel} /></div>
        <div class="row"><div class="grow"><div class="t">Brain games</div></div><${Switch} on=${p.games.on} label="Games in the deck" onChange=${(v) => model.saveProfile({ games: { on: v } })} /></div>
      </div>
      <div class="panel"><h3>Import facts from RemNote</h3><${ImportFacts} /></div>
      <div class="panel"><h3>Look and feel</h3>
        <div class="row" style="flex-wrap:wrap"><div class="grow"><div class="t">Colours</div></div><${Seg} value=${p.look} label="Colours" options=${[['light', 'Light'], ['dark', 'Dark'], ['auto', 'Match device']]} onChange=${(v) => model.saveProfile({ look: v })} /></div>
        <div class="row"><div class="grow"><div class="t">Sounds</div></div><${Switch} on=${p.sound} label="Sounds" onChange=${(v) => model.saveProfile({ sound: v })} /></div>
        <div class="row"><div class="grow"><div class="t">Vibration</div><div class="d">Android only; iPhone browsers don’t allow it.</div></div><${Switch} on=${p.haptics} label="Vibration" onChange=${(v) => model.saveProfile({ haptics: v })} /></div>
      </div>
      <div class="panel"><h3>Your data</h3><p class="hint">${where}</p>
        <p class="hint">Stored: settings, account list, ratings, drill progress, daily time totals and your facts. Nothing is written to the public code repository.</p>
        <div class="row" style="flex-wrap:wrap;border:0;padding:0"><input class="input" id="wipe-confirm" placeholder="Type DELETE to erase everything" value=${confirm} onInput=${(e) => setConfirm(e.target.value)} autocomplete="off" />
          <button class="btn small quiet" disabled=${confirm !== 'DELETE'} onClick=${async () => { await store.wipe(); setConfirm(''); }}>Erase</button></div>
        ${sync.mode === 'github' && sync.sync === 'error' ? html`<div class="row"><div class="grow"><div class="t">${store.connection()?.repo}</div></div><button class="btn small quiet" onClick=${() => store.disconnect()}>Disconnect</button></div>` : null}
        <button class="btn small quiet" onClick=${() => model.saveProfile({ onboarded: false })}>Run setup again</button>
      </div>
    </div></div>`;
}

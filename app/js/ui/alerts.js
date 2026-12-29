// Breaking-news alerts: the settings for this device, and the page a tapped alert opens.
import { html, useState, useEffect, useRef } from './h.js';
import * as alerts from '../core/alerts.js';
import { clockTime } from '../core/dates.js';
import { Switch } from './controls.js';
import { deviceName, needsHomeScreen } from './connect.js';

export function AlertsPanel() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!alerts.offered()) return null;
  const on = alerts.mine();
  const turnOn = async () => {
    setBusy(true); setErr('');
    try { if (!await alerts.turnOn(deviceName())) setErr(alerts.refused() ? '' : 'Alerts need your permission. Try again and choose Allow.'); } catch { setErr('This device could not be signed up. Check your connection and try again.'); }
    setBusy(false);
  };
  const body = needsHomeScreen() ? html`<p class="hint">Open Defence from its icon on your home screen to turn these on. iPhones only allow them there.</p>`
    : !alerts.supported() ? html`<p class="hint">This browser can’t receive alerts.</p>`
      : alerts.refused() ? html`<p class="hint">Notifications are blocked for Defence on this device. Allow them in the device’s settings, under Notifications, then come back.</p>`
        : !on ? html`<button class="btn small" style="align-self:flex-start" disabled=${busy} onClick=${turnOn}>${busy ? 'Turning on…' : 'Turn on alerts'}</button>`
          : html`
            <div class="row"><div class="grow"><div class="t">Sports</div><div class="d">Blockbuster trades, titles, stars out for the season.</div></div><${Switch} on=${on.sports !== false} label="Sports alerts" onChange=${(v) => alerts.choose({ sports: v })} /></div>
            <div class="row"><div class="grow"><div class="t">World</div><div class="d">Wars, leaders, disasters, market shocks.</div></div><${Switch} on=${on.world !== false} label="World alerts" onChange=${(v) => alerts.choose({ world: v })} /></div>
            <div class="row"><div class="grow"><div class="d">A first alert arrives within a couple of minutes of turning this on.</div></div><button class="btn small quiet" onClick=${() => alerts.turnOff()}>Turn off</button></div>`;
  return html`<div class="panel" id="alerts"><h3>Breaking news</h3><p class="hint">A notification on this device when something big happens. Most days that is a few at most, never more than eight.</p>${body}${err ? html`<div class="err" role="alert">${err}</div>` : null}</div>`;
}

const KIND = { sports: 'Sports', world: 'World', hello: 'Defence' };
export function AlertPage({ a, onClose }) {
  const box = useRef(null);
  useEffect(() => { box.current?.focus({ preventScroll: true }); const k = (e) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  return html`<div class="overlay newsflash" role="dialog" aria-modal="true" aria-labelledby="flash-title" tabindex="-1" ref=${box}>
    <div class="in">
      <p class="from">${KIND[a.kind]}${a.at ? `, ${clockTime(a.at)}` : ''}</p>
      <h1 id="flash-title">${a.title}</h1>
      ${a.summary ? html`<p class="sum">${a.summary}</p>` : null}
      <div class="go">
        ${a.url ? html`<a class="btn" href=${a.url} target="_blank" rel="noopener noreferrer">Read it at ${a.outlet}</a>` : null}
        <button class="btn quiet" onClick=${onClose}>${a.url ? 'That’s all I needed' : 'Got it'}</button>
      </div>
    </div>
  </div>`;
}

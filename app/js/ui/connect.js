// Connecting this device to the private repository that holds the feed.

import { html, useState, useNow } from './h.js';
import { I } from './icons.js';
import { clockTime } from '../core/dates.js';
import * as store from '../core/store.js';
import { newKeyUrl, newRepoUrl, parseRepo, looksLikeKey } from '../core/github.js';

const standalone = () => window.navigator.standalone === true || !!window.matchMedia?.('(display-mode: standalone)').matches;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
// An iPhone keeps a home-screen app's storage apart from Safari's.
export const needsHomeScreen = () => !window.claude?.use && isIOS() && !standalone();

export function deviceName(ua = navigator.userAgent, touch = navigator.maxTouchPoints) {
  const what = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && touch > 1) ? 'iPad' : /Android/.test(ua) ? 'Android phone'
    : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows PC' : /Linux|CrOS/.test(ua) ? 'Computer' : 'Device';
  const where = standalone() ? 'app' : /Edg/.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'browser';
  return `${what}, ${where}`;
}
function lastHere(at, now) {
  const min = Math.floor((now - at) / 60000);
  if (min < 15) return 'in the last few minutes';
  if (new Date(at).toDateString() === new Date(now).toDateString()) return `today, ${clockTime(at)}`;
  return new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

// A small mark beside the name on every page: this device is saving.
export function SyncMark({ goto }) {
  const { mode, sync } = store.status;
  if (mode !== 'github' || sync === 'error') return null;
  const label = sync === 'ok' ? 'Synced' : sync === 'offline' ? 'Offline. Changes wait on this device.' : 'Checking…';
  return html`<button class=${'syncmark ' + sync} title=${label} aria-label=${label} onClick=${() => goto('settings')}>${sync === 'ok' ? html`<${I.cloud} />` : html`<${I.cloudoff} />`}</button>`;
}

// On GitHub Pages the address names the owner: <owner>.github.io.
const guessOwner = () => (location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i) || [])[1] || '';

// What this device's connection is, and the way to bring another one along.
export function ConnectionPanel() {
  const [copied, setCopied] = useState('');
  const copy = async () => {
    try { await navigator.clipboard.writeText(store.connectionKey()); setCopied('yes'); } catch { setCopied('no'); }
  };
  const s = store.status.sync;
  const now = useNow(5000);
  const list = store.devices();
  const alone = list.every((d) => d.here);
  return html`
    <div class="panel">
      <div class="row" style="min-height:0;border:0;padding:0"><div class="grow"><h3>${s === 'ok' ? 'Synced' : s === 'offline' ? 'Offline for now' : 'Checking your feed…'}</h3><p class="hint">${s === 'ok' && store.status.syncedAt ? `Last checked ${clockTime(store.status.syncedAt)}. ` : ''}Saved in ${store.connection()?.repo}, private.</p></div>
        <button class="btn small quiet" onClick=${() => store.disconnect()}>Disconnect</button></div>
      ${list.map((d) => html`<div class="row device" key=${d.id}><div class="grow"><div class="t">${d.name}</div></div><div class="d">${d.here ? 'This device' : `Used ${lastHere(d.at, now)}`}</div></div>`)}
      <div class="row" style="flex-wrap:wrap;padding-bottom:0"><div class="grow"><div class="t">${alone ? 'Only this device so far' : 'Add another device'}</div><div class="d">Open Defence there, go to Settings, and paste this key. Treat it like a password.</div></div>
        <button class="btn small" onClick=${copy}>${copied === 'yes' ? 'Copied' : 'Copy key'}</button></div>
      ${copied === 'no' ? html`<div class="err" role="alert">This browser didn’t allow copying. Make a second key on the other device instead.</div>` : null}
    </div>`;
}

// Says so on every page while this device is on its own.
export function ConnectStrip({ goto }) {
  const { mode, sync } = store.status;
  const broken = mode === 'github' && sync === 'error';
  if (mode !== 'local' && !broken) return null;
  return html`<button class="strip" onClick=${() => goto('settings')}><span><b>${broken ? 'This device stopped syncing.' : 'This device isn’t connected.'}</b> ${broken ? 'Your changes are waiting here.' : 'No cards and no syncing yet.'}</span><i>${broken ? 'Fix' : 'Connect'}</i></button>`;
}

export function ConnectPanel() {
  const now = store.connection();
  const owner = guessOwner();
  const [repo, setRepo] = useState(now?.repo || (owner ? `${owner}/defence-data` : ''));
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const name = parseRepo(repo);
  const go = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr('');
    try { await store.connect(repo, key); } catch (x) { setErr(x?.message || 'That didn’t work.'); }
    setBusy(false);
  };
  return html`
    <form class="panel connect" onSubmit=${go}>
      <h3>${now ? 'Reconnect your feed' : 'Connect your feed'}</h3>
      <p class="hint">Your cards, ratings and facts live in a private GitHub repository. This device needs a key that opens that one repository and nothing else.</p>
      <ol>
        <li><b>Connected on another device?</b> There, open Settings, choose Copy key, and paste it here. Otherwise:</li>
        <li><a href=${newRepoUrl(name?.split('/')[1])} target="_blank" rel="noopener noreferrer">Create the private repository</a>, once. Skip this if you have it.</li>
        <li><a href=${newKeyUrl(name?.split('/')[0])} target="_blank" rel="noopener noreferrer">Make a key</a>. Under Repository access choose “Only select repositories” and pick it. The rest is filled in.</li>
        <li>Copy the key and paste it here.</li>
      </ol>
      <label class="ask"><span class="label">Private repository</span>
        <input class="input" id="gh-repo" value=${repo} placeholder="owner/defence-data" onInput=${(e) => { setRepo(e.target.value); setErr(''); }} autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck=${false} /></label>
      <label class="ask"><span class="label">Key</span>
        <input class="input" id="gh-key" type="password" value=${key} placeholder="github_pat_…" onInput=${(e) => { setKey(e.target.value); setErr(''); }} autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck=${false} /></label>
      ${key && !looksLikeKey(key) ? html`<p class="hint">That doesn’t look like a fine-grained key; those start with github_pat_.</p>` : null}
      ${err ? html`<div class="err" role="alert">${err}</div>` : null}
      <button class="btn" type="submit" disabled=${busy || !name || !looksLikeKey(key)}>${busy ? 'Connecting…' : 'Connect'}</button>
      <p class="hint">The key stays on this device and is only ever sent to GitHub.</p>
    </form>`;
}

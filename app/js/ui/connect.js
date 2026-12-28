// Connecting this device to the private repository that holds the feed.

import { html, useState } from './h.js';
import * as store from '../core/store.js';
import { newKeyUrl, newRepoUrl, parseRepo, looksLikeKey } from '../core/github.js';

const standalone = () => window.navigator.standalone === true || !!window.matchMedia?.('(display-mode: standalone)').matches;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
// An iPhone keeps a home-screen app's storage apart from Safari's.
export const needsHomeScreen = () => !window.claude?.use && isIOS() && !standalone();

// On GitHub Pages the address names the owner: <owner>.github.io.
const guessOwner = () => (location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i) || [])[1] || '';

// What this device's connection is, and the way to bring another one along.
export function ConnectionPanel() {
  const [copied, setCopied] = useState('');
  const copy = async () => {
    try { await navigator.clipboard.writeText(store.connectionKey()); setCopied('yes'); } catch { setCopied('no'); }
  };
  const s = store.status.sync;
  return html`
    <div class="panel">
      <div class="row" style="min-height:0;border:0;padding:0"><div class="grow"><h3>${s === 'ok' ? 'Connected and syncing' : s === 'offline' ? 'Offline for now' : 'Checking your feed…'}</h3><p class="hint">${store.connection()?.repo}, private</p></div>
        <button class="btn small quiet" onClick=${() => store.disconnect()}>Disconnect</button></div>
      <div class="row" style="flex-wrap:wrap;padding-bottom:0"><div class="grow"><div class="t">Add another device</div><div class="d">Open Defence there, go to Settings, and paste this key. Treat it like a password.</div></div>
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

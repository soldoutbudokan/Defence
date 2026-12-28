// First run: six short pages, every one pre-filled, done in about two minutes.

import { html, useState, useStore } from './h.js';
import { I } from './icons.js';
import { Shield } from './mascot.js';
import * as model from '../core/model.js';
import * as store from '../core/store.js';
import { ConnectPanel, needsHomeScreen } from './connect.js';
import { TopicPicker, AccountEditor, LimitsEditor, FrenchLevel, CountLevel, ImportFacts, Switch } from './controls.js';

export function Onboarding() {
  useStore();
  const [step, setStep] = useState(0);
  const [joining, setJoining] = useState(false);
  const p = model.profile();
  const finish = () => {
    model.saveProfile({ onboarded: true });
    const from = sessionStorage.getItem('pendingIntercept');
    if (from) { model.logIntercept(from); sessionStorage.removeItem('pendingIntercept'); }
  };
  const connect = store.status.mode !== 'local' ? null : joining ? html`<${ConnectPanel} />` : html`<div class="panel"><h3>Already using Defence on another device?</h3><p class="hint">Connect this one and your settings, cards and progress come with it. No need to set up twice.</p><button class="btn small" style="align-self:flex-start" onClick=${() => setJoining(true)}>Connect this device</button></div>`;
  const pages = [
    html`<div class="onb-face"><${Shield} mood="calm" /></div><h1>The feed that ends.</h1>
      <p class="lede">A few cards worth your time, a few short drills, then it tells you to leave. Rate each card alpha or slop and the picks get sharper.</p>
      <p class="lede">Setup takes two minutes. Everything is pre-filled, so you can also just start.</p>
      ${needsHomeScreen() ? html`<div class="panel"><h3>Put it on your home screen first</h3><p class="hint">Tap Share, then Add to Home Screen, and do this setup in the app you get. The app and Safari keep separate storage, so setup done here would not carry over.</p></div>` : null}
      ${connect}
      <div class="panel"><h3>What do you want cards about?</h3><${TopicPicker} /></div>`,
    html`<div class="onb-face"><${Shield} mood="side" /></div><h1>Whose posts matter?</h1>
      <p class="lede">Up to twelve X accounts to read in depth each day: threads, replies, quotes and the links they share. You get a short digest and the best of it as cards.</p>
      <div class="panel"><${AccountEditor} /></div>`,
    html`<div class="onb-face"><${Shield} mood="happy" /></div><h1>French, in bursts.</h1>
      <p class="lede">Listening, recall and sentence building, three questions at a time. It adjusts until you get about five in six right.</p>
      <div class="panel">
        <div class="row" style="flex-wrap:wrap"><div class="grow"><div class="t">Your level</div></div><${FrenchLevel} /></div>
        <div class="row"><div class="grow"><div class="t">Practise French</div></div><${Switch} on=${p.french.on} label="Practise French" onChange=${(v) => model.saveProfile({ french: { ...p.french, on: v } })} /></div>
      </div>`,
    html`<div class="onb-face"><${Shield} mood="calm" /></div><h1>Card counting.</h1>
      <p class="lede">Running count first, then true count, deck countdowns against the clock, basic strategy and the deviations. Each stage unlocks the next.</p>
      <div class="panel">
        <div class="row" style="flex-wrap:wrap"><div class="grow"><div class="t">Where are you now?</div></div><${CountLevel} /></div>
        <div class="row"><div class="grow"><div class="t">Practise counting</div></div><${Switch} on=${p.count.on} label="Practise counting" onChange=${(v) => model.saveProfile({ count: { ...p.count, on: v } })} /></div>
      </div>`,
    html`<div class="onb-face"><${Shield} mood="flat" /></div><h1>When should it stop you?</h1>
      <p class="lede">Time adds up across the whole day, on every device. New cards come a few at a time between looks, so checking back early only spends the same minutes.</p>
      <div class="panel"><${LimitsEditor} /></div>
      <div class="panel"><h3>What should you be doing instead?</h3>
        <input class="input" id="instead" style="flex:none" placeholder="Optional. Shown when it tells you to lock in." maxlength="80" value=${p.instead} onInput=${(e) => model.saveProfile({ instead: e.target.value })} /></div>`,
    html`<div class="onb-face"><${Shield} mood="calm" /></div><h1>Bring your facts.</h1>
      <p class="lede">Your RemNote flashcards come in once and get reviewed between cards. You can skip this and do it later in Settings.</p>
      <div class="panel"><${ImportFacts} /></div>`,
  ];
  const last = step === pages.length - 1;
  return html`
    <div class="overlay onb">
      <div class="progress" aria-label=${`Step ${step + 1} of ${pages.length}`}>${pages.map((_, i) => html`<i class=${i <= step ? 'on' : ''}></i>`)}</div>
      <div class="page" key=${step}>${pages[step]}</div>
      <div class="foot">
        ${step > 0 ? html`<button class="btn quiet" style="flex:none" onClick=${() => setStep(step - 1)} aria-label="Back"><${I.left} /></button>` : html`<button class="btn quiet" onClick=${finish}>Use defaults</button>`}
        <button class="btn" onClick=${() => (last ? finish() : setStep(step + 1))}>${last ? 'Start' : 'Next'}</button>
      </div>
    </div>`;
}

// Shown when the iPhone automation opens Safari, but the app itself lives on
// the home screen with its own storage.
export function Caught({ onSetup }) {
  return html`
    <div class="overlay onb caught"><div class="page">
      <div class="onb-face"><${Shield} mood="flat" /></div><h1>Caught you opening X.</h1>
      <p class="lede">Go to your home screen and open Defence from its icon.</p>
      <p class="lede">To land straight in your feed from here next time, connect this browser as well.</p>
    </div>
    <div class="foot"><button class="btn quiet" onClick=${onSetup}>Set up in this browser</button></div></div>`;
}

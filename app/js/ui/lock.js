// Lock in. Covers the app when a limit is hit. Staying costs effort, and the
// effort and the wording both escalate each time the limit is ignored.

import { html, useState, useRef, useEffect } from './h.js';
import * as model from '../core/model.js';
import { sfx, buzz } from './fx.js';
import { Shield } from './mascot.js';

export function Lock() {
  const st = model.lockStatus();
  const copy = model.lockCopy();
  const d = model.today();
  const p = model.profile();
  const [typed, setTyped] = useState('');
  const [prog, setProg] = useState(0);
  const raf = useRef(0);
  const t0 = useRef(0);
  const typedOk = !st.mustType || typed.trim().toLowerCase() === st.phrase.toLowerCase();

  const stop = () => { cancelAnimationFrame(raf.current); t0.current = 0; setProg(0); };
  const start = (e) => {
    e.preventDefault();
    if (!typedOk) return;
    if (st.holdMs === 0) { model.ignoreLock(); return; }
    t0.current = performance.now();
    const step = (t) => {
      const f = Math.min(1, (t - t0.current) / st.holdMs);
      setProg(f);
      if (f >= 1) { buzz(30); stop(); setTyped(''); model.ignoreLock(); return; }
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => stop, []);
  // Keyboard focus lives inside the lock while it is up.
  const box = useRef(null);
  useEffect(() => { box.current?.querySelector('input')?.focus({ preventScroll: true }); if (!box.current?.contains(document.activeElement)) box.current?.focus(); }, [st.canIgnore, st.mustType, d.ignores]);

  return html`
    <div class=${`overlay lock heat${Math.min(3, d.ignores)}`} role="alertdialog" aria-modal="true" aria-labelledby="lock-title" tabindex="-1" ref=${box}>
      <div class="lock-face" key=${'f' + d.ignores}><${Shield} mood=${d.ignores === 0 ? 'flat' : d.ignores === 1 ? 'cross' : 'furious'} /></div>
      <h1 id="lock-title" key=${d.ignores}>${copy.title}</h1>
      <p>${copy.body}</p>
      ${p.instead ? html`<p class="instead">You said you’d rather be: ${p.instead}</p>` : null}
      <div class="facts">
        <div><b>${Math.round(d.activeMs / 60000)}</b>min today</div>
        <div><b>${d.visits}</b>${d.visits === 1 ? 'visit' : 'visits'}</div>
        <div><b>${d.ignores}</b>ignored</div>
      </div>
      <p class="quiet-note">${window.matchMedia('(display-mode: standalone)').matches || navigator.standalone ? 'Close the app.' : 'Close this tab.'} ${st.reason === 'day' ? 'It reopens tomorrow.' : 'It reopens after 15 minutes away.'}</p>
      ${st.canIgnore ? html`
        <div class="stay">
          ${st.mustType ? html`
            <div class="phrase">To stay, type:<b>${st.phrase}</b></div>
            <input class="input" id="lock-phrase" value=${typed} onInput=${(e) => setTyped(e.target.value)} autocomplete="off" autocapitalize="off" spellcheck=${false} onPaste=${(e) => e.preventDefault()} aria-label="Type the phrase to stay" />` : null}
          <button class="hold" disabled=${!typedOk} style=${{ opacity: typedOk ? 1 : 0.4 }}
            onPointerDown=${start} onPointerUp=${stop} onPointerLeave=${stop} onPointerCancel=${stop}
            onKeyDown=${(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) start(e); }} onKeyUp=${stop}>
            <i style=${{ transform: `scaleX(${prog})` }}></i>
            <span>${st.holdMs ? `Hold ${st.holdMs / 1000}s for ${fmtGrace(st.graceMin)} more` : `${fmtGrace(st.graceMin)} more`}</span>
          </button>
        </div>` : html`<p class="quiet-note">No extensions left at this setting.</p>`}
    </div>`;
}

const fmtGrace = (m) => (m >= 1 ? `${m} min` : `${Math.round(m * 60)} s`);

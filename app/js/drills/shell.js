// Shared furniture for every drill card: header with level and streak,
// verdict strip, number pad, and the keyboard helper.

import { html, useEffect, useLayoutEffect, useRef, useState, cx } from '../ui/h.js';
import { I } from '../ui/icons.js';
import * as model from '../core/model.js';
import { levelOf, levelProgress } from '../core/adaptive.js';
import { sfx, buzz, burstFrom } from '../ui/fx.js';

export const TONE = {
  srs: ['var(--link)', 'color-mix(in srgb, var(--link) 14%, var(--card))'],
  french: ['var(--slop)', 'var(--slop-wash)'],
  count: ['var(--good)', 'var(--good-wash)'],
  game: ['#8a63d2', 'color-mix(in srgb, #8a63d2 16%, var(--card))'],
};

export function Shell({ kind, icon, name, sub, skillId, steps, children, foot }) {
  const s = skillId ? model.skill(skillId) : null;
  const [tone, wash] = TONE[kind] || TONE.game;
  return html`
    <section class="drill" style=${{ '--tone': tone, '--tone-wash': wash }}>
      <header class="drill-head">
        <span class="badge"><${icon} /></span>
        <div><div class="name">${name}</div><div class="sub">${sub}</div></div>
        <div class="right">
          ${steps && html`<span class="steps">${steps.map((st) => html`<i class=${st}></i>`)}</span>`}
          ${s && s.streak >= 3 ? html`<span class="run"><${I.bolt} />${s.streak}</span>` : null}
          ${s ? html`<span class="lv" title=${`${Math.round(levelProgress(s) * 100)}% to next level`}>Lv ${levelOf(s)}</span>` : null}
        </div>
      </header>
      <div class="drill-body" data-scroll>${children}</div>
      ${foot ? html`<footer class="drill-foot">${foot}</footer>` : null}
    </section>`;
}

// Records an answer and plays the feedback. Returns the model's result.
export function score(skillId, ok, part = '') {
  const res = model.answer(skillId, ok, part);
  if (ok) { sfx.right(); buzz(10); } else { sfx.wrong(); buzz([20, 40, 20]); }
  if (res.leveledUp) { setTimeout(() => { sfx.level(); burstFrom(document.querySelector('.slot.top .lv, .session .lv'), 26); }, 180); }
  return res;
}

// After a right answer the round moves on by itself, once there has been time
// to read what the verdict says. A tap on it, or Enter, moves on at once.
export const readingMs = (text, least = 950) => (text.length <= 32 ? least : Math.min(6500, Math.max(least, 700 + text.length * 27)));
export function useAfter(result, advance, least = 950) {
  useEffect(() => {
    if (!result?.ok) return undefined;
    const box = document.querySelector('.slot.top .verdict, .session .verdict');
    let gone = false;
    const go = () => { if (!gone) { gone = true; advance(); } };
    const key = (e) => { if (e.key === 'Enter' && !e.repeat) { e.preventDefault(); e.stopPropagation(); go(); } };
    const t = setTimeout(go, readingMs(box?.textContent || '', least));
    // Not the same press that gave the answer.
    const arm = setTimeout(() => { box?.addEventListener('click', go); window.addEventListener('keydown', key, true); }, 250);
    return () => { clearTimeout(t); clearTimeout(arm); box?.removeEventListener('click', go); window.removeEventListener('keydown', key, true); };
  }, [result]);
}

export function Verdict({ ok, title, children, xp }) {
  return html`
    <div class=${cx('verdict', ok ? 'ok' : 'no')} role="status">
      ${ok ? html`<${I.check} />` : html`<${I.x} />`}
      <div><b>${title}</b>${children ? html`<span class="more">${children}</span>` : null}</div>
      ${xp ? html`<span class="xp">+${xp} xp</span>` : null}
    </div>`;
}

export function Continue({ onClick, label = 'Continue', auto }) {
  const ref = useRef(null);
  useEffect(() => { const t = setTimeout(() => ref.current?.focus({ preventScroll: true }), 30); return () => clearTimeout(t); }, []);
  // On a short screen the feedback can push this button below the fold of the
  // card: bring it (and the verdict above it) into view.
  useEffect(() => {
    const show = () => {
      const body = ref.current?.closest('.drill-body');
      if (body && body.scrollHeight > body.clientHeight + 1) body.scrollTop = body.scrollHeight;
    };
    show();
    const t = setTimeout(show, 260);   // again once the verdict has finished growing in
    return () => clearTimeout(t);
  }, []);
  return html`<button ref=${ref} class="btn" onClick=${onClick}>${label}<span class="kbd">↵</span></button>`;
}

// On-screen number pad (phones) that also listens to the keyboard (desktop).
// After a wrong answer the keys go, so the question and the answer fit together.
export function NumPad({ value, onChange, onSubmit, allowNeg, allowDot, unit, state, active = true, max = 7 }) {
  const press = (k) => {
    if (state) return;
    sfx.tap();
    if (k === 'del') return onChange(value.slice(0, -1));
    if (k === '-') return onChange(value.startsWith('-') ? value.slice(1) : '-' + value);
    if (k === '.' && value.includes('.')) return;
    if (value.replace(/[-.]/g, '').length >= max) return;
    onChange(value + k);
  };
  useLayoutEffect(() => {
    if (!active) return undefined;
    const key = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); press(e.key); }
      else if (e.key === 'Backspace') { e.preventDefault(); press('del'); }
      else if (e.key === '-' && allowNeg) { e.preventDefault(); press('-'); }
      else if (e.key === '.' && allowDot) { e.preventDefault(); press('.'); }
      else if (e.key === 'Enter' && value !== '' && value !== '-' && !state) { e.preventDefault(); e.stopImmediatePropagation(); onSubmit(); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', allowNeg ? '-' : allowDot ? '.' : '', '0', 'del'];
  return html`
    <div class=${cx('readout', !value && 'empty', state)} aria-live="polite">${value || '?'}${unit ? html`<span class="unit">${unit}</span>` : null}</div>
    ${state === 'wrong' ? null : html`<div class="numpad" data-nodrag>
      ${keys.map((k) => (k === '' ? html`<span></span>` : html`<button onClick=${() => press(k)} aria-label=${k === 'del' ? 'Delete' : k === '-' ? 'Plus or minus' : k}>${k === 'del' ? '⌫' : k === '-' ? '±' : k}</button>`))}
    </div>`}
    ${allowNeg && allowDot && state !== 'wrong' ? html`<button class="linkish" onClick=${() => press('.')}>decimal point</button>` : null}
    ${state === 'wrong' ? null : html`<button class="btn go" disabled=${value === '' || value === '-' || !!state} onClick=${onSubmit}>Check<span class="kbd">↵</span></button>`}`;
}

// Number keys 1-9 pick an option; used by multiple-choice drills.
export function useOptionKeys(n, pick, active) {
  useLayoutEffect(() => {
    if (!active) return undefined;
    const key = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, textarea')) return;
      const i = Number(e.key) - 1;
      if (i >= 0 && i < n) { e.preventDefault(); pick(i); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
}

export function useEnter(fn, active) {
  useLayoutEffect(() => {
    if (!active) return undefined;
    const key = (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest?.('input, textarea, button, a')) { e.preventDefault(); fn(); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
}

// A drill that ended: score line plus Continue.
export function Summary({ right, total, xp, best, children, next }) {
  return html`
    <div class="center">
      <div class="big">${right} / ${total}</div>
      <div class="prompt">${right === total ? 'Clean round.' : right >= total * 0.6 ? 'Solid.' : 'That one bit back. It gets easier next time.'}${xp ? ` +${xp} xp` : ''}</div>
      ${best ? html`<div class="pill hot"><${I.bolt} />${best}</div>` : null}
      ${children}
    </div>`;
}

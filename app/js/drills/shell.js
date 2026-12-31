// Shared furniture for every drill card: header with level and streak,
// verdict strip, number pad, and the keyboard helper.

import { html, useEffect, useLayoutEffect, useMemo, useRef, useState, cx } from '../ui/h.js';
import { Shield } from '../ui/mascot.js';
import { I } from '../ui/icons.js';
import * as model from '../core/model.js';
import { levelOf, levelProgress } from '../core/adaptive.js';
import { sfx, buzz, burstFrom } from '../ui/fx.js';

// Each drill has its own colour: [band, lip, text on the band].
export const TONE = {
  srs: ['#2b46ff', '#1a2fbf', '#ffffff'],
  french: ['#ff6fb5', '#d1458c', '#38001f'],
  count: ['#0c8a5c', '#076142', '#ffffff'],
  game: ['#7a3df0', '#5a22c4', '#ffffff'],
  math: ['#ff7a45', '#d4531f', '#2c0800'],
  odds: ['#ffc61a', '#d99a00', '#231600'],
  estimate: ['#4cbcff', '#1c8fd4', '#04233d'],
  memory: ['#7a3df0', '#5a22c4', '#ffffff'],
  logic: ['#a6dd3c', '#79ab1c', '#122a08'],
  reflex: ['#ff4b6b', '#cc2847', '#33000a'],
  rikken: ['#0b6b80', '#064a5a', '#ffffff'],
  strategy: ['#26334d', '#121a2b', '#ffffff'],
};
export const toneVars = (k) => { const [t, l, o] = TONE[k] || TONE.game; return { '--tone': t, '--tone-lip': l, '--tone-on': o, '--tone-no': o === '#ffffff' ? '#ff7468' : o }; };

export function Shell({ kind, tone, icon, name, sub, skillId, steps, children, foot, onSkip }) {
  const s = skillId ? model.skill(skillId) : null;
  // A level gained shows at once. One lost waits for the summary, so the
  // header never disagrees with the question under it.
  const top = useRef(0);
  const level = s ? levelOf(s) : 0;
  top.current = Math.max(top.current, level);
  return html`
    <section class=${cx('drill', 'k-' + kind)} style=${toneVars(tone || kind)}>
      <header class="drill-head">
        <span class="badge"><${icon} /></span>
        <div><div class="name">${name}</div><div class="sub">${sub}</div></div>
        <div class="right">
          ${s && s.streak >= 3 ? html`<span class="run" key=${s.streak} title="Right in a row"><${I.flame} />${s.streak}</span>` : null}
          ${s ? html`<span class="lv" title=${`${Math.round(levelProgress(s) * 100)}% to next level`}>Lv ${foot ? level : top.current}</span>` : null}
          ${onSkip ? html`<button class="skip-btn" data-nodrag onClick=${onSkip} aria-label="Skip this for now">Skip<${I.next} /></button>` : null}
        </div>
      </header>
      <div class="steps-row">${steps ? html`<span class="steps">${steps.map((st) => html`<i class=${st}></i>`)}</span>` : null}</div>
      <div class="drill-body" data-scroll>${children}</div>
      ${foot ? html`<footer class="drill-foot">${foot}</footer>` : null}
    </section>`;
}

// Skip: in the feed the whole exercise steps aside and comes back later; in
// Train, just this question does. Never offered once a question is answered.
export function skipper({ done, marks, i, skip, setMarks, advance }) {
  if (done || marks.length > i) return null;
  return () => { sfx.tap(); if (skip) skip(); else { setMarks((m) => [...m, 'skip']); advance(); } };
}
export const graded = (marks) => marks.filter((m) => m !== 'skip').length;

// The feed stays in the page, out of sight, while Train is open: pick the one on screen.
export const shown = (sel) => [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length) || null;

// Records an answer and plays the feedback. Returns the model's result.
export function score(skillId, ok, part = '') {
  const res = model.answer(skillId, ok, part);
  if (ok) { sfx.right(res.state.streak - 1); buzz(10); } else { sfx.wrong(); buzz([20, 40, 20]); }
  if (res.leveledUp) { setTimeout(() => { sfx.level(); burstFrom(shown('.slot.top .lv, .session .lv'), 26); }, 180); }
  return res;
}

// After a right answer the round moves on by itself, once there has been time
// to read what the verdict says. A tap on it, or Enter, moves on at once.
export const readingMs = (text, least = 950) => (text.length <= 32 ? least : Math.min(6500, Math.max(least, 700 + text.length * 27)));
export function useAfter(result, advance, least = 950) {
  useEffect(() => {
    if (!result?.ok) return undefined;
    const box = shown('.slot.top .verdict, .session .verdict');
    let gone = false;
    const go = () => { if (!gone) { gone = true; advance(); } };
    const key = (e) => { if (e.key === 'Enter' && !e.repeat) { e.preventDefault(); e.stopPropagation(); go(); } };
    const t = setTimeout(go, readingMs(box?.textContent || '', least));
    // Not the same press that gave the answer.
    const arm = setTimeout(() => { box?.addEventListener('click', go); window.addEventListener('keydown', key, true); }, 250);
    return () => { clearTimeout(t); clearTimeout(arm); box?.removeEventListener('click', go); window.removeEventListener('keydown', key, true); };
  }, [result]);
}

// The answer, on a sheet that comes up from the bottom of the card. The body
// above it makes room for however tall it turns out to be, so the question
// and the options stay in view.
export function Verdict({ ok, title, children, xp, onNext }) {
  const box = useRef(null);
  const tap = useRef(null);
  useLayoutEffect(() => {
    const el = box.current, drill = el?.closest('.drill'), body = el?.closest('.drill-body');
    if (!drill) return undefined;
    const fit = () => {
      // The sheet may lie over the spent number pad; only the rest needs room.
      drill.style.setProperty('--sheet', Math.max(0, el.offsetHeight - (drill.querySelector('.pad')?.offsetHeight || 0)) + 'px');
      // If the question no longer fits above the sheet, show its end: the
      // options, with the right one marked.
      if (body && !drill.querySelector('.pad') && body.scrollHeight > body.clientHeight + 1) body.scrollTop = body.scrollHeight;
    };
    fit();
    const ro = new ResizeObserver(fit); ro.observe(el);
    const t = setTimeout(fit, 260);
    return () => { ro.disconnect(); clearTimeout(t); drill.style.removeProperty('--sheet'); };
  }, []);
  // Once the sheet is up, so the pieces come from the tick and not from below it.
  useEffect(() => { if (!ok) return undefined; const t = setTimeout(() => burstFrom(tap.current, 9, { power: 0.5, colors: ['#22b45f', '#7be3a2', '#ffc61a'] }), 200); return () => clearTimeout(t); }, []);
  return html`
    <div class=${cx('verdict', ok ? 'ok' : 'no')} role="status" ref=${box}>
      <div class="v-row">
        <i class="v-mark" ref=${tap}>${ok ? html`<${I.check} />` : html`<${I.x} />`}</i>
        <b>${title}</b>
        ${xp && ok ? html`<span class="xp">+${xp}</span>` : null}
        ${children ? html`<div class="more">${children}</div>` : null}
      </div>
      ${onNext ? html`<${Continue} onClick=${onNext} />` : null}
    </div>`;
}

export function Continue({ onClick, label = 'Continue', auto }) {
  const ref = useRef(null);
  useEffect(() => { const t = setTimeout(() => ref.current?.focus({ preventScroll: true, focusVisible: false }), 30); return () => clearTimeout(t); }, []);
  return html`<button ref=${ref} class="btn" onClick=${onClick}>${label}<span class="kbd">↵</span></button>`;
}

// What comes after the summary: on to the next card, or in Train, stop or go
// again. Stopping is the first thing offered.
export function EndFoot({ next, more, note }) {
  if (note === undefined) return html`<${Continue} onClick=${next} />`;
  return html`<div class="end-foot">${note ? html`<p class="note">${note}</p>` : null}<${Continue} onClick=${next} label="Finish" />
    ${more ? html`<button class="btn quiet" onClick=${more}>One more round</button>` : null}</div>`;
}

// On-screen number pad (phones) that also listens to the keyboard (desktop).
// Once answered the keys stay where they are, spent, and the sheet covers them,
// so neither the question nor the answer moves.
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
    <div class=${cx('readout', !value && 'blank', state)} aria-live="polite">${value || html`<i class="caret"></i>`}${unit ? html`<span class="uom">${unit}</span>` : null}</div>
    <div class=${cx('pad', state && 'spent')} inert=${!!state}><div class="numpad" data-nodrag>
      ${keys.map((k) => (k === '' ? html`<span></span>` : html`<button onClick=${() => press(k)} aria-label=${k === 'del' ? 'Delete' : k === '-' ? 'Plus or minus' : k}>${k === 'del' ? '⌫' : k === '-' ? '±' : k}</button>`))}
    </div>
    ${allowNeg && allowDot ? html`<button class="linkish" onClick=${() => press('.')}>decimal point</button>` : null}
    <button class="btn go" disabled=${value === '' || value === '-' || !!state} onClick=${onSubmit}>Check<span class="kbd">↵</span></button></div>`;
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

// A drill that ended: how it went, what it earned, and the level bar moving
// from where it was to where it is now.
export function Summary({ right, total, xp, best, skillId, none, children }) {
  const s = skillId ? model.skill(skillId) : null;
  const perfect = right === total && total > 0;
  const good = right >= total * 0.6;
  const start = useMemo(() => 0, []);
  const n = useCount(start, xp || 0, 700, 350);
  useEffect(() => {
    if (!perfect) return undefined;
    const t = setTimeout(() => { sfx.best(); burstFrom(shown('.slot.top .sum .shield, .session .sum .shield'), 40); }, 220);
    return () => clearTimeout(t);
  }, []);
  return html`
    <div class="center sum">
      <${Shield} mood=${perfect ? 'happy' : good ? 'calm' : 'side'} />
      <div class="big">${none ? none[0] : !total ? 'Skipped for now' : perfect ? 'Clean round' : good ? 'Solid round' : 'That one bit back'}</div>
      ${total ? html`<div class="sum-row">
        <div class="stat"><div class="v">${right}<small> of ${total}</small></div><div class="k">right</div></div>
        ${xp ? html`<div class="stat gold"><div class="v">+${n}</div><div class="k">xp</div></div>` : null}
        ${s ? html`<div class="stat"><div class="v">${levelOf(s)}</div><div class="k">level</div></div>` : null}
      </div>` : html`<div class="prompt">${none ? none[1] : 'Nothing was scored. It will come round again.'}</div>`}
      ${s && total ? html`<div class="lvbar"><div class="meter tone"><i style=${{ width: Math.max(4, levelProgress(s) * 100) + '%' }}></i></div><span>${Math.round(levelProgress(s) * 100)}% of the way to level ${levelOf(s) + 1}</span></div>` : null}
      ${total && !good && !perfect ? html`<div class="prompt">The next one will be a little easier.</div>` : null}
      ${best ? html`<div class="pill hot"><${I.bolt} />${best}</div>` : null}
      ${children}
    </div>`;
}

// Counts up to a number, after a beat.
export function useCount(from, to, ms = 700, wait = 0) {
  const [v, setV] = useState(from);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setV(to); return undefined; }
    let raf; const t0 = performance.now() + wait;
    const step = (t) => { const k = Math.max(0, Math.min(1, (t - t0) / ms)); setV(Math.round(from + (to - from) * (1 - (1 - k) ** 3))); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return v;
}

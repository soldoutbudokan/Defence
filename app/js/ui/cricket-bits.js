// Small pieces the cricket screens share: the team badge, a sheet to pick from, the balls of an over.

import { html, useEffect, useRef, useState, cx } from './h.js';
import { I } from './icons.js';

export function Badge({ short, bg, fg, big }) {
  return html`<span class=${cx('ck-badge', big && 'lg')} style=${{ '--bg': bg, '--fg': fg }}>${short}</span>`;
}

/** a panel that rises over the screen to choose something from; closes on Escape or a tap outside */
export function Sheet({ title, onClose, children, search, onSearch, wide, foot }) {
  const box = useRef(null);
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', key, true);
    const el = box.current && box.current.querySelector(search != null ? 'input' : 'button.ck-opt, button');
    if (el && window.matchMedia('(hover: hover) and (pointer: fine)').matches) el.focus({ preventScroll: true });
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  return html`
    <div class="ck-sheet-back" onClick=${(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class=${cx('ck-sheet', wide && 'wide')} role="dialog" aria-modal="true" aria-label=${title} ref=${box}>
        <div class="ck-sheet-h"><h3>${title}</h3><button class="ck-icon-btn" onClick=${onClose} aria-label="Close"><${I.x} /></button></div>
        ${search != null ? html`<input class="input" type="search" placeholder=${search} onInput=${(e) => onSearch(e.target.value)} aria-label=${search} autocomplete="off" spellcheck=${false} />` : null}
        <div class="ck-sheet-body" data-scroll>${children}</div>
        ${foot ? html`<div class="ck-sheet-foot">${foot}</div>` : null}
      </div>
    </div>`;
}

export const TOK = (s) => (/W/.test(s) ? 'tw' : s === '6' ? 't6' : s === '4' ? 't4' : /wd|nb|b$/.test(s) ? 'tx' : '');
/** one ball as the scorebook writes it */
export function Tok({ s, fresh }) {
  return html`<i class=${cx('ck-tok', TOK(s), fresh && 'new')} style="font-style:normal">${s === '.' ? '·' : s}</i>`;
}
/** the balls of an over as the scorebook writes them: 1 4 W . 2wd */
export function Tokens({ list, fresh, ghost = 0 }) {
  return html`<span class="ck-toks" aria-label=${`This over: ${list.length ? list.join(' ') : 'no balls yet'}`}>
    ${list.map((s, i) => html`<${Tok} key=${i} s=${s} fresh=${fresh && i === list.length - 1} />`)}
    ${Array.from({ length: Math.max(0, ghost) }, (_, i) => html`<i key=${'g' + i} class="ck-tok ghost" aria-hidden="true"></i>`)}
  </span>`;
}

/** the width of an element, kept current: charts are drawn to the pixels they have */
export function useWidth(ref, fallback = 320) {
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => { const x = Math.round(el.getBoundingClientRect().width); if (x > 0) setW(x); };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return w;
}

export const pc = (p, small = 0.0995) => (p >= small ? `${Math.round(100 * p)}%` : p > 0 && p < 0.0005 ? '<0.1%' : `${(100 * p).toFixed(1)}%`);
/** +0.12, −0.30, and a plain 0.00 for what rounds to nothing */
export const signed = (x, d = 2) => { const r = Math.abs(x).toFixed(d); return Number(r) === 0 ? r : `${x > 0 ? '+' : '−'}${r}`; };

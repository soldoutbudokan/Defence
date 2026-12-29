// Cards already passed, newest first: the same list on every device, because
// it is read from the ratings that sync.

import { html, useState, useEffect, cx } from './h.js';
import { I } from './icons.js';
import * as model from '../core/model.js';
import { dayKey, monthDay, clockTime, ago } from '../core/dates.js';
import { domainOf } from '../core/prefs.js';
import { safeUrl } from './feedcard.js';

const PAGE = 40;
export const MARK = { alpha: 'Marked alpha', slop: 'Marked slop', skip: 'Skipped' };
const ICON = { alpha: I.bolt, slop: I.sweep, skip: I.next };

export function HistoryList({ onOpen, onClose }) {
  const [n, setN] = useState(PAGE);
  const [only, setOnly] = useState('all');
  useEffect(() => { const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); });
  const now = Date.now();
  const all = model.passed().filter((p) => only === 'all' || p.r === only);
  const day = (at) => { const k = dayKey(at); return k === dayKey(now) ? 'Today' : k === dayKey(now - 86400000) ? 'Yesterday' : monthDay(k); };
  let last = '';
  return html`<div class="history view" role="dialog" aria-label="Cards you passed"><div class="col">
    <div class="facts-top"><button class="icon-btn" onClick=${onClose} aria-label="Back to the feed"><${I.left} /></button><h1>Passed cards</h1></div>
    <div class="seg-ctl" role="group" aria-label="Show">${[['all', 'All'], ['skip', 'Skipped'], ['alpha', 'Alpha'], ['slop', 'Slop']].map(([k, t]) => html`<button aria-pressed=${only === k} onClick=${() => { setOnly(k); setN(PAGE); }}>${t}</button>`)}</div>
    ${all.length ? null : html`<p class="note">Nothing here yet.</p>`}
    <div class="passed-list">${all.slice(0, n).map((p) => {
      const d = day(p.at), head = d !== last; last = d;
      const who = p.card?.author ? '@' + p.card.author : domainOf(p.url);
      const inside = html`<i class=${'mark ' + p.r} title=${MARK[p.r]}><${ICON[p.r]} /></i><span class="grow"><b>${p.title || 'Untitled'}</b><small>${who ? who + ', ' : ''}${clockTime(p.at)}${p.card ? '' : '. Only the link is left'}</small></span>`;
      return html`${head ? html`<h2 key=${'d' + d}>${d}</h2>` : null}${p.card ? html`<button class="passed" key=${p.id} onClick=${() => onOpen(p.id)}>${inside}</button>`
        : safeUrl(p.url) ? html`<a class="passed" key=${p.id} href=${safeUrl(p.url)} target="_blank" rel="noopener noreferrer">${inside}<${I.ext} /></a>` : html`<div class="passed" key=${p.id}>${inside}</div>`}`;
    })}</div>
    ${all.length > n ? html`<button class="btn small quiet" onClick=${() => setN(n + PAGE)}>Show ${Math.min(PAGE, all.length - n)} more</button>` : null}
  </div></div>`;
}

// Takes the place of the round's progress bar while an older card is up.
export function RewoundBar({ card, n, onList, onNow }) {
  const r = model.ratings().find((x) => x.id === card.id);
  return html`<div class="rewound"><${I.back} /><span class="grow">${r ? `${MARK[r.r]} ${ago(r.at, Date.now())}` : 'Passed'}</span>
    <button onClick=${onList}>All passed</button><button class="now" onClick=${onNow} aria-label=${`Back to where you were, ${n} ${n === 1 ? 'card' : 'cards'} on`}>Back to now</button></div>`;
}

// The deck: one card at a time, a finite set, and an end.
//
// Gestures on a feed card: right = alpha, left = slop, up = skip. On a drill
// card only up does anything (skip / continue). The card under the top one
// scales up as the top one leaves, so the next card is already there.

import { html, useState, useEffect, useLayoutEffect, useRef, useStore, useNow, cx } from './h.js';
import { I } from './icons.js';
import * as model from '../core/model.js';
import { sfx, buzz, burst } from './fx.js';
import { FeedCard } from './feedcard.js';
import { EndCard } from './endcard.js';
import { SrsDrill } from '../drills/srs.js';
import { FrenchDrill } from '../drills/french.js';
import { CountDrill } from '../drills/count.js';
import { GameDrill } from '../drills/games.js';

const DRILLS = { srs: SrsDrill, french: FrenchDrill, count: CountDrill, game: GameDrill };
const SLOP_PX = 9;

export function Deck({ onToast, paused, goto }) {
  useStore();
  const [queue, setQueue] = useState(() => model.currentDeck());
  const [index, setIndex] = useState(0);
  const [marks, setMarks] = useState({});           // slot key -> 'alpha' | 'slop' | 'done'
  const stage = useRef(null);
  const ghosts = useRef(null);
  const g = useRef({}).current;                     // gesture state
  const hist = useRef([]);

  const slots = queue.slots;
  const top = slots[index];
  const under = slots[index + 1];
  const atEnd = index >= slots.length;

  // On the end card, fresh cards may arrive (or a new window may open).
  const fresh = atEnd ? model.currentDeck() : null;
  const reload = () => { g.committed = null; setQueue(model.currentDeck()); setIndex(0); setMarks({}); hist.current = []; };

  // After a card leaves, the one beneath is promoted: it grows from where the
  // under-card sat to full size. It is live from the first frame, so the next
  // swipe never waits for the last one's exit.
  useLayoutEffect(() => {
    const el = stage.current; if (!el) return;
    el.style.setProperty('--p', '0');
    el.classList.remove('settling');
    const t = el.querySelector('.slot.top');
    if (t && g.from != null) {
      const f = g.from;
      t.animate([{ transform: `scale(${0.93 + 0.07 * f}) translateY(${(1 - f) * 16}px)` }, { transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2,.9,.3,1)' });
    }
    g.from = null;
  }, [index, queue]);

  const topEl = () => stage.current?.querySelector('.slot.top');

  function setDrag(dx, dy, axis) {
    const el = topEl(); if (!el) return;
    const w = el.offsetWidth;
    const isFeed = top?.type === 'feed';
    let x = 0, y = 0, rot = 0, p = 0, dir = null;
    if (axis === 'x') {
      x = isFeed ? dx : dx * 0.12;
      y = dy * 0.12;
      rot = isFeed ? Math.max(-14, Math.min(14, dx / 16)) : 0;
      p = isFeed ? Math.min(1, Math.abs(dx) / (w * 0.34)) : 0;
      dir = dx > 0 ? 'alpha' : 'slop';
    } else if (axis === 'y') {
      y = dy < 0 ? dy : dy * 0.18;
      p = dy < 0 ? Math.min(1, -dy / 150) : 0;
      dir = 'skip';
    }
    el.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${rot}deg)`;
    stage.current.style.setProperty('--p', p.toFixed(3));
    for (const s of el.querySelectorAll('.stamp')) s.style.opacity = isFeed && s.classList.contains(dir) ? Math.min(1, p * 1.25).toFixed(2) : 0;
    return { p, dir };
  }

  function settle() {
    const el = topEl(); if (!el) return;
    stage.current.classList.add('settling');
    stage.current.style.setProperty('--p', '0');
    const from = el.style.transform || 'none';
    el.style.transform = '';
    for (const s of el.querySelectorAll('.stamp')) s.style.opacity = 0;
    el.animate([{ transform: from }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,1.35,.4,1)' });
  }

  // Throws the top card away in `dir`. The real card is replaced at once by
  // the next one; what flies off is a copy, so nothing blocks on the animation.
  function commit(dir, velocity = 0, finished = false) {
    if (atEnd || g.committed === top.key) return;
    const el = topEl(); if (!el) return;
    g.committed = top.key;
    const w = stage.current.offsetWidth, h = stage.current.offsetHeight;
    const cur = el.style.transform || 'translate3d(0,0,0) rotate(0deg)';
    const to = dir === 'alpha' ? `translate3d(${w * 1.35}px, ${-h * 0.06}px, 0) rotate(22deg)`
      : dir === 'slop' ? `translate3d(${-w * 1.35}px, ${-h * 0.06}px, 0) rotate(-22deg)`
        : `translate3d(0, ${-h * 1.15}px, 0) rotate(0deg)`;
    const dur = Math.max(170, Math.min(330, 300 - Math.abs(velocity) * 90));
    if (top.type === 'feed') for (const s of el.querySelectorAll('.stamp')) s.style.opacity = s.classList.contains(dir) ? 1 : 0;
    el.getAnimations().forEach((a) => a.cancel());
    const ghost = el.cloneNode(true);
    ghost.classList.remove('top'); ghost.classList.add('ghost');
    ghost.setAttribute('aria-hidden', 'true'); ghost.inert = true;
    ghost.style.transform = cur;
    ghosts.current.appendChild(ghost);
    const anim = ghost.animate([{ transform: cur }, { transform: to }], { duration: dur, easing: 'cubic-bezier(.3,0,.7,.6)', fill: 'forwards' });
    anim.onfinish = anim.oncancel = () => ghost.remove();
    g.from = Number(stage.current.style.getPropertyValue('--p')) || 0;
    advance(dir, finished);
    setIndex(index + 1);
  }

  function advance(dir, finished) {
    const slot = top;
    if (slot.type === 'feed') {
      const r = dir === 'alpha' ? 'alpha' : dir === 'slop' ? 'slop' : 'skip';
      const ev = model.rateCard(slot.card, r, !!g.opened?.[slot.card.id]);
      // Already rated in another tab or on another device: just move on.
      if (ev === false) { onToast?.({ text: 'Already rated elsewhere' }); return; }
      setMarks((m) => ({ ...m, [slot.key]: r }));
      hist.current.push(slot);
      sfx[r](); buzz(r === 'alpha' ? [10, 30, 14] : 8);
      if (r === 'alpha') {
        const b = stage.current.getBoundingClientRect();
        burst(b.right - 40, b.top + b.height * 0.4, 12);
      }
      if (ev && ev.event !== 'kept') onToast?.({ streak: ev, undo: () => undo(slot) });
      else onToast?.({ text: r === 'alpha' ? 'Marked alpha' : r === 'slop' ? 'Marked slop' : 'Skipped', undo: () => undo(slot) });
    } else {
      model.markDrillDone(slot.type, slot.game, !finished);
      if (!finished) onToast?.({ text: 'Drill skipped', undo: () => { model.unmarkDrill(slot.type); reopen(slot); } });
      setMarks((m) => ({ ...m, [slot.key]: 'done' }));
      sfx.skip();
    }
  }

  function undo(slot) {
    model.unrate(slot.card.id);
    reopen(slot);
  }
  function reopen(slot) {
    setMarks((m) => { const n = { ...m }; delete n[slot.key]; return n; });
    g.committed = null;
    setIndex(slots.indexOf(slot));
  }

  // ------------------------------------------------------------ pointer
  function down(e) {
    if (atEnd || paused) return;
    if (e.button != null && e.button !== 0) return;
    const t = e.target;
    if (t.closest('input, textarea, select, [data-nodrag]')) return;
    // Inside a scrolling region a sideways drag still rates the card; an
    // up-and-down one is left to the browser as a scroll.
    const sc = t.closest('[data-scroll]');
    g.scrolls = !!(sc && sc.classList.contains('scrolls'));
    g.id = e.pointerId; g.x0 = e.clientX; g.y0 = e.clientY; g.axis = null; g.active = true; g.moved = false;
    g.samples = [{ t: e.timeStamp, x: e.clientX, y: e.clientY }];
  }
  function move(e) {
    if (!g.active || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.axis) {
      if (Math.abs(dx) < SLOP_PX && Math.abs(dy) < SLOP_PX) return;
      g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (g.axis === 'y' && g.scrolls) { g.active = false; g.axis = null; return; }
      g.moved = true;
      try { stage.current.setPointerCapture(g.id); } catch { /* fine */ }
      stage.current.classList.remove('settling', 'advancing');
      topEl()?.getAnimations().forEach((a) => a.cancel());
    }
    g.samples.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
    if (g.samples.length > 6) g.samples.shift();
    g.last = setDrag(dx, dy, g.axis);
  }
  function up(e) {
    if (!g.active || e.pointerId !== g.id) return;
    g.active = false;
    if (!g.axis) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    const a = g.samples[0], b = g.samples[g.samples.length - 1];
    const dt = Math.max(1, b.t - a.t);
    const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt;
    const isFeed = top?.type === 'feed';
    const w = stage.current.offsetWidth;
    let dir = null, v = 0;
    if (g.axis === 'x' && isFeed) {
      v = vx;
      if (Math.abs(dx) > w * 0.3 || (Math.abs(vx) > 0.5 && Math.abs(dx) > 56 && Math.sign(vx) === Math.sign(dx))) dir = dx > 0 ? 'alpha' : 'slop';
    } else if (g.axis === 'y') {
      v = vy;
      if (dy < -130 || (vy < -0.5 && dy < -64)) dir = 'skip';
    }
    // Swallow the click that follows a drag.
    const kill = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    stage.current.addEventListener('click', kill, { capture: true, once: true });
    setTimeout(() => stage.current?.removeEventListener('click', kill, { capture: true }), 60);
    if (dir) commit(dir, v); else settle();
  }
  function cancel(e) { if (g.active && e.pointerId === g.id) { g.active = false; if (g.axis) settle(); } }

  // Mark scroll regions that actually overflow, so only those take vertical
  // touch (see [data-scroll].scrolls in the stylesheet).
  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const mark = () => el.querySelectorAll('[data-scroll]').forEach((sc) => sc.classList.toggle('scrolls', sc.scrollHeight > sc.clientHeight + 6));
    mark();
    const mo = new MutationObserver(mark);
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    const ro = new ResizeObserver(mark);
    ro.observe(el);
    return () => { mo.disconnect(); ro.disconnect(); };
  }, []);

  // ----------------------------------------------------------- keyboard
  // Layout effect: re-bound before the browser handles the next key.
  useLayoutEffect(() => {
    function key(e) {
      if (paused || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.closest?.('input, textarea, select')) return;
      if (atEnd) return;
      const k = e.key;
      // Enter and Space belong to whatever button or link has the focus.
      if ((k === 'Enter' || k === ' ') && e.target.closest?.('button, a, [role="button"]')) return;
      if (top.type === 'feed') {
        if (k === 'ArrowRight' || k === 'l' || k === 'a') { e.preventDefault(); commit('alpha'); }
        else if (k === 'ArrowLeft' || k === 'h' || k === 's') { e.preventDefault(); commit('slop'); }
        else if (k === 'ArrowUp' || k === 'j' || k === ' ') { e.preventDefault(); commit('skip'); }
        else if (k === 'o' || k === 'Enter') { stage.current?.querySelector('.slot.top a.source')?.click(); }
      } else if (k === 'ArrowUp') { e.preventDefault(); commit('skip'); }
      if (k === 'z' && hist.current.length && index > 0) { const s = hist.current.pop(); if (s === slots[index - 1]) undo(s); }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const feedTotal = slots.filter((s) => s.type === 'feed').length;
  const feedDone = slots.slice(0, index).filter((s) => s.type === 'feed').length;

  return html`
    <div class="deck">
      <div class="segments" aria-label=${`Card ${Math.min(index + 1, slots.length)} of ${slots.length}`}>
        ${slots.map((s, i) => html`<div key=${s.key} class=${cx('seg', s.type !== 'feed' && 'drill', i < index && 'done', i === index && 'now', marks[s.key] === 'alpha' && 'alpha', marks[s.key] === 'slop' && 'slop')}><i></i></div>`)}
        ${slots.length > 0 && html`<span class="count">${atEnd ? 'Done' : `${feedTotal ? `${Math.min(feedDone + (top?.type === 'feed' ? 1 : 0), feedTotal)}/${feedTotal} cards` : 'Drills'}`}</span>`}
      </div>
      <div class="stage" ref=${stage} onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${cancel}>
        ${atEnd
          ? html`<div class="slot top" key="end"><div class="paper"><${EndCard} fresh=${fresh} onReload=${reload} played=${slots.length} held=${queue.held} goto=${goto} /></div></div>`
          : [top, under].filter(Boolean).map((s, i) => html`
            <div class=${cx('slot', i === 0 ? 'top' : 'under')} key=${s.key} style=${{ zIndex: 2 - i }}>
              <div class="paper">
                ${s.type === 'feed'
                  ? html`<${FeedCard} card=${s.card} active=${i === 0} onRate=${(r) => commit(r)} onOpen=${() => { g.opened = { ...(g.opened || {}), [s.card.id]: 1 }; model.noteOpened(); }} />`
                  : html`<${DRILLS[s.type]} slot=${s} active=${i === 0 && !paused} next=${() => commit('skip', 0, true)} />`}
              </div>
            </div>`)}
        ${!atEnd && !under && html`<div class="slot under" key="end-peek" style=${{ zIndex: 1 }}><div class="paper"></div></div>`}
        <div class="ghosts" key="ghosts" ref=${ghosts}></div>
      </div>
    </div>`;
}

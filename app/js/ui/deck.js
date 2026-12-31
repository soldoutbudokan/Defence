// The deck: one card at a time, a finite set, and an end.
//
// Gestures on a feed card: up = next, right = alpha, left = slop, two taps =
// alpha, down = back to the last one. On a drill card only up and down do
// anything. Going back never changes a rating by itself; it opens the cards
// already passed, on this device or another. Up and down page the deck: the next card is attached to the bottom
// edge of this one and both follow the finger. Sideways throws the card off,
// and the next is waiting behind it.

import { html, useState, useEffect, useLayoutEffect, useMemo, useRef, useStore, cx } from './h.js';
import { I } from './icons.js';
import * as model from '../core/model.js';
import { sfx, buzz, flyBolt } from './fx.js';
import { dress } from './art.js';
import { Shield } from './mascot.js';
import { FeedCard } from './feedcard.js';
import { PostCard } from './postcard.js';
import { DigestCard } from './digest.js';
import { EndCard } from './endcard.js';
import { HistoryList, RewoundBar } from './history.js';
import { SrsDrill } from '../drills/srs.js';
import { FrenchDrill } from '../drills/french.js';
import { CountDrill } from '../drills/count.js';
import { GameDrill } from '../drills/games.js';

const DRILLS = { srs: SrsDrill, french: FrenchDrill, count: CountDrill, game: GameDrill, digest: DigestCard };
const SLOP_PX = 9;
const TAP_MS = 290;
const FLICK_MS = 100;
const PAGE = 'cubic-bezier(.2,.75,.2,1)';          // starts at the finger's speed, lands softly
const SPRING = window.CSS?.supports?.('animation-timing-function', 'linear(0, 1)')
  ? 'linear(0, .17 7%, .55 18%, .86 29%, 1.02 40%, 1.058 49%, 1.045 60%, 1.012 74%, .998 86%, 1)' : 'cubic-bezier(.2,1.35,.4,1)';
// Where an element is right now, mid-animation or not.
const placeOf = (el) => { const m = new DOMMatrix(getComputedStyle(el).transform); return { x: m.m41, y: m.m42, s: Math.hypot(m.m11, m.m12) }; };

// Is there selectable text right under this point? The gaps beside a short line do not count.
function onText(x, y) {
  const r = document.caretRangeFromPoint?.(x, y) || (() => { const p = document.caretPositionFromPoint?.(x, y); if (!p) return null; const q = document.createRange(); q.setStart(p.offsetNode, p.offset); return q; })();
  const n = r?.startContainer;
  if (n?.nodeType !== 3) return false;
  const st = getComputedStyle(n.parentElement); if ((st.userSelect || st.webkitUserSelect) === 'none') return false;
  const w = document.createRange(); w.setStart(n, Math.max(0, r.startOffset - 1)); w.setEnd(n, Math.min(n.length, r.startOffset + 1));
  return [...w.getClientRects()].some((b) => x >= b.left - 3 && x <= b.right + 3 && y >= b.top && y <= b.bottom);
}
const selected = () => { const s = window.getSelection(); return s && !s.isCollapsed && s.rangeCount ? s : null; };

export function Deck({ onToast, onStreak, paused, keep, goto }) {
  useStore();
  const stageSeen = useRef(false);
  // A finished deck, or one that had no cards, is not worth coming back to once there are some.
  if (keep.current && !stageSeen.current) { const k = keep.current; if ((k.index >= k.queue.slots.length || !k.queue.feedCount) && model.currentDeck().feedCount > 0) keep.current = null; }
  stageSeen.current = true;
  const [queue, setQueue] = useState(() => keep.current?.queue || model.currentDeck());
  const [index, setIndex] = useState(() => keep.current?.index || 0);
  const [marks, setMarks] = useState(() => keep.current?.marks || {});           // slot key -> 'alpha' | 'slop' | 'done'
  const stage = useRef(null);
  const ghosts = useRef(null);
  const g = useRef({}).current;                     // gesture state
  const hist = useRef(keep.current?.hist || []);
  // Another tab takes the deck's place on screen. Coming back finds the same card.
  // Rewound: which passed card is up, in a list fixed when the rewind began. Null when live.
  const [back, setBack] = useState(() => keep.current?.back || null);
  const [listing, setListing] = useState(false);
  keep.current = { queue, index, marks, hist: hist.current, back };

  const slots = queue.slots;
  const pastSlot = (c) => ({ type: 'feed', key: 'past:' + c.id, card: c, past: true });
  const top = back ? pastSlot(back.list[back.n]) : slots[index];
  const under = back ? (back.n ? pastSlot(back.list[back.n - 1]) : slots[index]) : slots[index + 1];
  const looks = useMemo(() => dress(slots.filter((s) => s.type === 'feed').map((s) => s.card)), [queue]);
  const pastLooks = useMemo(() => (back ? dress(back.list) : null), [back?.list]);
  const atEnd = !back && index >= slots.length;
  // What going back would show: an exercise just skipped, or the last card passed.
  const before = !back && index > 0 && marks[slots[index - 1].key] === 'skip' && !['feed', 'digest'].includes(slots[index - 1].type) ? slots[index - 1] : null;
  const older = back ? back.n + 1 < back.list.length : !!before || model.ratings().length > 0;

  // On the end card, fresh cards may arrive (or a new window may open).
  const fresh = atEnd ? model.currentDeck() : null;
  const reload = () => { g.committed = null; setQueue(model.currentDeck()); setIndex(0); setMarks({}); hist.current = []; setBack(null); };

  // After a card leaves, the next is promoted and carries on from wherever it
  // had got to. It is live from the first frame, so the next swipe never waits
  // for the last one's exit.
  useLayoutEffect(() => {
    const el = stage.current; if (!el) return;
    el.classList.remove('dragging');
    const t = el.querySelector('.slot.top'), u = el.querySelector('.slot.under');
    if (u) { u.style.transform = ''; u.style.setProperty('--lag', 0); }
    if (!t) return;
    t.style.transform = ''; t.style.setProperty('--lag', 0);
    const f = g.from; g.from = null;
    if (!f) return;
    if (f.y != null) {
      const h = el.offsetHeight;
      t.animate([{ transform: `translate3d(0, ${f.y}px, 0)`, '--lag': f.y / h }, { transform: 'translate3d(0, 0, 0)', '--lag': 0 }], { duration: f.ms, easing: PAGE });
    } else if (f.side) {
      t.animate([{ transform: `translate3d(${f.side * el.offsetWidth * 1.15}px, 0, 0) rotate(${f.side * 12}deg)` }, { transform: 'translate3d(0, 0, 0) rotate(0deg)' }], { duration: 420, easing: PAGE });
    } else {
      t.animate([{ transform: `scale(${f.s})`, borderRadius: '28px' }, { transform: 'none', borderRadius: '28px' }], { duration: 340, easing: SPRING });
    }
  }, [index, queue, back]);

  const topEl = () => stage.current?.querySelector('.slot.top');
  const underEl = () => stage.current?.querySelector('.slot.under');

  function setDrag(dx, dy, axis) {
    const el = topEl(); if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, u = underEl();
    const isFeed = top?.type === 'feed';
    let x = 0, y = 0, rot = 0, p = 0, dir = null;
    if (axis === 'x') {
      x = isFeed ? dx : dx * 0.12;
      y = dy * 0.1 + (g.baseY || 0);
      // The card turns about the point it is held by, like paper.
      rot = isFeed ? Math.max(-11, Math.min(11, (dx / w) * 15)) * (g.y0rel > 0.6 ? -1 : 1) : 0;
      p = isFeed ? Math.min(1, Math.abs(dx) / (w * 0.3)) : 0;
      dir = dx > 0 ? 'alpha' : 'slop';
      if (u) u.style.transform = `scale(${(0.92 + 0.06 * p).toFixed(4)})`;
      if (isFeed && (p >= 1) !== !!g.armed) { g.armed = p >= 1; if (g.armed) { sfx.arm(); buzz(6); } el.classList.toggle('armed', g.armed); }
    } else if (axis === 'y') {
      const down = dy > 0;
      // Downwards there is only ever a peek: enough to feel that it gives.
      y = down ? dy * (older ? 0.42 : 0.2) : dy;
      p = Math.min(1, Math.abs(dy) / 130);
      dir = down ? 'back' : 'skip';
      el.style.setProperty('--lag', (y / h).toFixed(4));
      if (u) { u.style.transform = `translate3d(0, ${h + y}px, 0)`; u.style.setProperty('--lag', ((h + y) / h).toFixed(4)); }
    }
    el.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${rot.toFixed(2)}deg)`;
    stage.current.style.setProperty('--p', p.toFixed(3));
    for (const s of el.querySelectorAll('.stamp')) s.style.setProperty('--k', isFeed && s.classList.contains(dir) ? p.toFixed(3) : 0);
    return { p, dir };
  }

  function settle() {
    const el = topEl(); if (!el) return;
    const u = underEl(), h = stage.current.offsetHeight, from = el.style.transform || 'none', lag = el.style.getPropertyValue('--lag') || 0;
    const opts = { duration: 460, easing: SPRING };
    if (g.axis === 'y') {
      const y = Number(lag) * h;
      if (u) u.animate([{ transform: `translate3d(0, ${h + y}px, 0)` }, { transform: `translate3d(0, ${h}px, 0)` }], opts).onfinish = () => { if (!g.active) u.style.transform = ''; };
      if (u) u.style.transform = `translate3d(0, ${h}px, 0)`;
    } else if (u) u.style.transform = '';
    el.style.transform = ''; el.style.setProperty('--lag', 0); el.classList.remove('armed'); g.armed = false;
    for (const s of el.querySelectorAll('.stamp')) s.style.setProperty('--k', 0);
    const a = el.animate([{ transform: from, '--lag': lag }, { transform: 'none', '--lag': 0 }], opts);
    a.onfinish = () => { if (!g.active) stage.current?.classList.remove('dragging'); };
  }

  // Sends the top card away in `dir`. The real card is replaced at once by
  // the next one; what leaves is a copy, so nothing blocks on the animation.
  function commit(dir, velocity = 0, finished = false) {
    if (atEnd || g.committed === top.key) return;
    const el = topEl(); if (!el) return;
    clearTimeout(g.later); g.later = null;
    g.committed = top.key;
    const w = stage.current.offsetWidth, h = stage.current.offsetHeight;
    const page = dir === 'skip', here = placeOf(el);
    const cur = page ? `translate3d(0, ${here.y}px, 0)` : el.style.transform || 'translate3d(0,0,0) rotate(0deg)';
    const side = dir === 'alpha' ? 1 : -1;
    const to = page ? `translate3d(0, ${-h}px, 0)` : `translate3d(${side * w * 1.3}px, ${h * 0.04}px, 0) rotate(${side * (g.y0rel > 0.6 && g.axis === 'x' ? -20 : 20)}deg)`;
    // A flick lands sooner than a push.
    const ms = page ? Math.round(Math.max(260, Math.min(440, 430 - Math.abs(velocity) * 60))) : Math.max(220, Math.min(380, 360 - Math.abs(velocity) * 70));
    if (top.type === 'feed') for (const s of el.querySelectorAll('.stamp')) s.style.setProperty('--k', s.classList.contains(dir) ? 1 : 0);
    if (!page) el.classList.add('armed');
    const loops = el.getAnimations({ subtree: true }).filter((a) => a.effect?.target !== el);
    el.getAnimations().forEach((a) => a.cancel());
    const ghost = el.cloneNode(true);
    ghost.classList.remove('top'); ghost.classList.add('ghost');
    ghost.setAttribute('aria-hidden', 'true'); ghost.inert = true;
    ghost.style.transform = cur;
    // A copied scroll area starts at its top again; put it where it was.
    const at = el.querySelectorAll('[data-scroll]'); 
    ghosts.current.appendChild(ghost);
    ghost.querySelectorAll('[data-scroll]').forEach((s, i) => { s.scrollTop = at[i]?.scrollTop || 0; });
    // ...and so does a copied animation.
    ghost.getAnimations({ subtree: true }).forEach((a, i) => { if (loops[i]) a.currentTime = loops[i].currentTime; });
    const quick = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const lag = here.y / h;
    const anim = quick ? ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' })
      : ghost.animate([{ transform: cur, '--lag': lag }, { transform: to, '--lag': page ? -1 : lag }], { duration: ms, easing: page ? PAGE : 'cubic-bezier(.25,.4,.6,1)', fill: 'forwards' });
    anim.onfinish = anim.oncancel = () => ghost.remove();
    const u = underEl();
    g.from = quick ? null : page ? { y: h + here.y, ms } : { s: u?.style.transform ? placeOf(u).s : 0.92 };
    el.classList.remove('armed'); g.armed = false;
    advance(dir, finished);
    if (back) setBack(back.n && !g.now ? { ...back, n: back.n - 1 } : null); else setIndex(index + 1);
  }

  // Back one card. An exercise just skipped is taken up again; otherwise the
  // cards passed before this one, however long ago and on whichever device.
  function goBack() {
    const list = back ? back.list : before ? null : model.passed().filter((p) => p.card).map((p) => p.card);
    const n = back ? back.n + 1 : 0;
    if (!before && !list[n]) return false;
    clearTimeout(g.later?.t); g.later = null;
    const el = topEl(), h = stage.current.offsetHeight, here = placeOf(el).y;
    const ghost = el.cloneNode(true);
    ghost.classList.remove('top'); ghost.classList.add('ghost'); ghost.inert = true; ghost.setAttribute('aria-hidden', 'true');
    ghosts.current.appendChild(ghost);
    const a = ghost.animate([{ transform: `translate3d(0, ${here}px, 0)` }, { transform: `translate3d(0, ${h}px, 0)` }], { duration: 380, easing: PAGE, fill: 'forwards' });
    a.onfinish = a.oncancel = () => ghost.remove();
    g.from = { y: here - h, ms: 380 };
    g.committed = null; sfx.skip();
    if (before) unskip(before); else setBack({ list, n });
    return true;
  }

  // From the list: straight to that card. And straight back to the present.
  function openPassed(id) {
    const list = model.passed().filter((p) => p.card).map((p) => p.card), n = list.findIndex((c) => c.id === id);
    setListing(false); g.committed = null;
    if (n >= 0) setBack({ list, n });
  }
  function toNow() { g.committed = null; g.now = true; commit('skip'); g.now = false; }
  function unskip(slot) {
    if (!slot.again) model.unmarkDrill(slot.type);
    setQueue((q) => ({ ...q, slots: q.slots.filter((s) => s.again !== slot.key) }));
    reopen(slot);
  }

  function advance(dir, finished) {
    const slot = top;
    if (slot.past) {
      const ch = dir === 'alpha' || dir === 'slop' ? model.rerate(slot.card, dir) : null;
      g.popped = false;
      if (!ch) { sfx.skip(); return; }
      const show = (r) => setMarks((m) => (m['feed:' + slot.card.id] ? { ...m, ['feed:' + slot.card.id]: r } : m));
      show(dir); sfx[dir](); buzz(dir === 'alpha' ? [10, 30, 14] : 8);
      if (ch.ev) onStreak?.(ch.ev);
      onToast?.({ text: dir === 'alpha' ? 'Changed to alpha' : 'Changed to slop', kind: dir, undo: () => { model.rerate(slot.card, ch.was); show(ch.was); } });
      return;
    }
    if (slot.type === 'feed') {
      const r = dir === 'alpha' ? 'alpha' : dir === 'slop' ? 'slop' : 'skip';
      const at = stage.current.querySelector('.ghosts > :last-child .stamp.alpha i')?.getBoundingClientRect();
      const ev = model.rateCard(slot.card, r, !!g.opened?.[slot.card.id]);
      // Already rated in another tab or on another device: just move on.
      if (ev === false) { onToast?.({ text: 'Already rated elsewhere' }); return; }
      setMarks((m) => ({ ...m, [slot.key]: r }));
      hist.current.push(slot);
      sfx[r](); buzz(r === 'alpha' ? [10, 30, 14] : 8);
      if (r === 'alpha' && !g.popped) {
        flyBolt(Math.min(at.left + at.width / 2, window.innerWidth - 30), at.top + at.height / 2, true);
      }
      g.popped = false;
      if (ev) onStreak?.(ev);
      if (r !== 'skip') onToast?.({ text: r === 'alpha' ? 'Marked alpha' : 'Marked slop', kind: r, undo: () => undo(slot) });
    } else if (slot.type === 'digest') {
      model.markDigestSeen(slot.digest);
      setMarks((m) => ({ ...m, [slot.key]: 'done' }));
      sfx.skip();
    } else {
      model.markDrillDone(slot.type, slot.game, !finished, !!slot.again);
      if (!finished) {
        // It comes back once at the end of this round, and after that in the
        // next one, so skipping never makes the deck endless.
        const later = !slot.again && index + 1 < slots.length ? { ...slot, key: slot.key + ':again', again: slot.key } : null;
        if (later) setQueue((q) => ({ ...q, slots: [...q.slots, later] }));
        onToast?.({ text: later ? 'Skipped. It’s back at the end' : 'Skipped until the next round', undo: () => unskip(slot) });
      }
      setMarks((m) => ({ ...m, [slot.key]: finished ? 'done' : 'skip' }));
      sfx.skip();
    }
  }

  function undo(slot, animate = true) {
    // It comes back from the side it left by.
    const r = marks[slot.key] || model.ratings().find((x) => x.id === slot.card.id)?.r;
    if (animate) g.from = r === 'skip' ? { y: -stage.current.offsetHeight, ms: 380 } : { side: r === 'slop' ? -1 : 1 };
    model.unrate(slot.card.id);
    reopen(slot);
  }
  function reopen(slot) {
    setMarks((m) => { const n = { ...m }; delete n[slot.key]; return n; });
    g.committed = null;
    setBack(null);
    setIndex(slots.indexOf(slot));
  }

  // ------------------------------------------------------------ pointer
  function down(e) {
    if (atEnd || paused) return;
    if (e.button != null && e.button !== 0) return;
    if (g.later) { const go = g.later; g.later = null; clearTimeout(go.t); go.run(); return; }
    const t = e.target;
    if (t.closest('input, textarea, select, [data-nodrag]')) return;
    // A mouse on the words selects them; anywhere else it drags the card.
    if (e.pointerType === 'mouse' && onText(e.clientX, e.clientY)) { g.active = false; g.tap = null; return; }
    // On a phone a long press selects. Leave a selection alone while its ends
    // are being moved; a touch elsewhere lets go of it.
    const sel = selected();
    if (sel) {
      const near = [...sel.getRangeAt(0).getClientRects()].some((b) => e.clientX > b.left - 28 && e.clientX < b.right + 28 && e.clientY > b.top - 28 && e.clientY < b.bottom + 28);
      if (near && e.pointerType !== 'mouse') { g.active = false; return; }
      sel.removeAllRanges();
    }
    // Inside a scrolling region a sideways drag still rates the card; an
    // up-and-down one is left to the browser as a scroll.
    const sc = t.closest('[data-scroll]');
    g.scrolls = !!(sc && sc.classList.contains('scrolls'));
    g.id = e.pointerId; g.x0 = e.clientX; g.y0 = e.clientY; g.axis = null; g.active = true; g.moved = false; g.base = 0;
    { const b = stage.current.getBoundingClientRect(); g.y0rel = (e.clientY - b.top) / b.height; }
    g.samples = [{ t: e.timeStamp, x: e.clientX, y: e.clientY }];
  }
  function move(e) {
    if (!g.active || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.axis) {
      if (selected()) { g.active = false; return; }
      if (Math.abs(dx) < SLOP_PX && Math.abs(dy) < SLOP_PX) return;
      g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (g.axis === 'y' && g.scrolls) { g.active = false; g.axis = null; return; }
      g.moved = true;
      try { stage.current.setPointerCapture(g.id); } catch { /* fine */ }
      const el = topEl();
      // Caught in mid-flight: carry on from where it is, not from its slot.
      const at = el ? placeOf(el) : { x: 0, y: 0 };
      g.base = g.axis === 'y' ? at.y : 0;
      g.baseX = g.axis === 'x' && top?.type === 'feed' ? at.x : 0; g.baseY = g.axis === 'x' ? at.y : 0;
      el?.getAnimations().forEach((a) => a.cancel());
      underEl()?.getAnimations().forEach((a) => a.cancel());
      stage.current.classList.add('dragging');
      // Start from here, not from where the finger first came down, so the
      // card does not hop by the few pixels it took to tell the direction.
      g.x0 += g.axis === 'x' ? Math.sign(dx) * SLOP_PX : 0; g.y0 += g.axis === 'y' ? Math.sign(dy) * SLOP_PX : 0;
    }
    g.samples.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
    if (g.samples.length > 6) g.samples.shift();
    g.last = setDrag(e.clientX - g.x0 + g.baseX, e.clientY - g.y0 + g.base, g.axis);
  }
  function up(e) {
    if (!g.active || e.pointerId !== g.id) return;
    g.active = false;
    if (!g.axis) { tapped(e); return; }
    const dx = e.clientX - g.x0 + g.baseX, dy = e.clientY - g.y0 + g.base;
    // Speed at the moment of letting go. A finger that has come to rest sends
    // no more moves, so a drag that was held still is not a flick.
    const b = g.samples[g.samples.length - 1], a = g.samples.find((s) => e.timeStamp - s.t <= FLICK_MS) || b;
    const dt = Math.max(16, e.timeStamp - a.t);
    const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt;
    const isFeed = top?.type === 'feed';
    const w = stage.current.offsetWidth;
    let dir = null, v = 0;
    if (g.axis === 'x' && isFeed) {
      v = vx;
      if (Math.abs(dx) > w * 0.3 || (Math.abs(vx) > 0.5 && Math.abs(dx) > 56 && Math.sign(vx) === Math.sign(dx))) dir = dx > 0 ? 'alpha' : 'slop';
    } else if (g.axis === 'y') {
      v = vy;
      if (dy < -stage.current.offsetHeight * 0.17 || (vy < -0.35 && dy < -28)) dir = 'skip';
      else if ((dy > 110 || (vy > 0.45 && dy > 48)) && goBack()) dir = 'back';
    }
    // Swallow the click that follows a drag.
    const kill = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    stage.current.addEventListener('click', kill, { capture: true, once: true });
    setTimeout(() => stage.current?.removeEventListener('click', kill, { capture: true }), 60);
    if (dir === 'back') return;
    if (dir) commit(dir, v); else settle();
  }
  // Two quick taps in one place: alpha, with the bolt where you tapped.
  function tapped(e) {
    if (top?.type !== 'feed' || e.target.closest('a, button')) { g.tap = null; return; }
    const t = g.tap; g.tap = { at: e.timeStamp, x: e.clientX, y: e.clientY };
    if (!t || e.timeStamp - t.at > TAP_MS || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 36) return;
    g.tap = null; g.popped = true;
    flyBolt(e.clientX, e.clientY); buzz([10, 30, 14]);
    const run = () => commit('alpha');
    g.later = { run, t: setTimeout(() => { g.later = null; run(); }, 260) };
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
      if (paused || listing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.closest?.('input, textarea, select')) return;
      const k = e.key;
      if (k === 'ArrowUp' || k === 'k') { e.preventDefault(); goBack(); return; }
      if (atEnd) return;
      // Enter and Space belong to whatever button or link has the focus.
      if ((k === 'Enter' || k === ' ') && e.target.closest?.('button, a, [role="button"]')) return;
      if (top.type === 'feed') {
        if (k === 'ArrowRight' || k === 'l' || k === 'a') { e.preventDefault(); commit('alpha'); }
        else if (k === 'ArrowLeft' || k === 'h' || k === 's') { e.preventDefault(); commit('slop'); }
        else if (k === 'ArrowDown' || k === 'j' || k === ' ') { e.preventDefault(); commit('skip'); }
        else if (k === 'o' || k === 'Enter') { stage.current?.querySelector('.slot.top a.source')?.click(); }
      } else if (k === 'ArrowDown') { e.preventDefault(); commit('skip'); }
      if (k === 'z' && !back && hist.current.length && index > 0) { const s = hist.current.pop(); if (s === slots[index - 1]) undo(s); }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });


  return html`
    <div class=${cx('deck', back && 'is-back')}>
      ${back ? html`<${RewoundBar} card=${top.card} n=${back.n + 1} onList=${() => setListing(true)} onNow=${toNow} />` : null}
      <div class="segments" aria-label=${`Card ${Math.min(index + 1, slots.length)} of ${slots.length}`}>
        ${slots.map((s, i) => html`<div key=${s.key} class=${cx('seg', s.type !== 'feed' && s.type !== 'digest' && 'drill', i < index && 'past', i === index && 'now', marks[s.key])}><i></i></div>`)}
      </div>
      <div class="stage" ref=${stage} onPointerDown=${down} onMouseDown=${(e) => { if (g.active && !e.target.closest('button, a')) e.preventDefault(); }} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${cancel}>
        ${atEnd
          ? html`<div class="slot top" key="end"><div class="paper"><${EndCard} trail=${slots.filter((s) => s.type !== 'digest' && !slots.some((t) => t.again === s.key)).map((s) => ({ type: s.type, mark: marks[s.key] }))} fresh=${fresh} onBack=${older ? goBack : null} onList=${() => setListing(true)} onReload=${reload} played=${slots.length} held=${queue.held} goto=${goto} /></div></div>`
          : [top, under].filter(Boolean).map((s, i) => html`
            <div class=${cx('slot', i === 0 ? 'top' : 'under')} key=${s.key} style=${{ zIndex: 2 - i }}>
              <div class="paper">
                ${s.type === 'feed'
                  ? html`<${s.card.post ? PostCard : FeedCard} card=${s.card} look=${(s.past ? pastLooks : looks)?.get(s.card.id)} mark=${s.past ? model.ratings().find((r) => r.id === s.card.id)?.r : null} onBack=${older ? goBack : null} onRate=${(r) => commit(r)} onOpen=${() => { g.opened = { ...(g.opened || {}), [s.card.id]: 1 }; model.noteOpened(); }} />`
                  : html`<${DRILLS[s.type]} slot=${s} active=${i === 0 && !paused} next=${() => commit('skip', 0, true)} skip=${() => commit('skip')} onToast=${onToast} />`}
              </div>
            </div>`)}
        ${!atEnd && !under && html`<div class="slot under" key="end-peek" style=${{ zIndex: 1 }}><div class="paper blank"><${Shield} still /></div></div>`}
        <div class="ghosts" key="ghosts" ref=${ghosts}></div>
      </div>
      ${!atEnd && html`<div class="pager"><button onClick=${goBack} disabled=${!older} aria-label="Previous card"><${I.next} /></button><button onClick=${() => commit('skip')} aria-label="Next card"><${I.prev} /></button></div>`}
      ${listing ? html`<${HistoryList} onOpen=${openPassed} onClose=${() => setListing(false)} />` : null}
    </div>`;
}

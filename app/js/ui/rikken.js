// The Rikken table: you against three computer players who see only their own
// cards. Rules in core/rikken.js, the players in core/rikkenai.js.

import { html, useState, useEffect, useLayoutEffect, useRef, useMemo, cx } from './h.js';
import { I } from './icons.js';
import { Shield } from './mascot.js';
import { sfx, buzz, burstFrom } from './fx.js';
import { toneVars, useCount } from '../drills/shell.js';
import * as store from '../core/store.js';
import * as model from '../core/model.js';
import * as R from '../core/rikken.js';
import { readDeclaration } from '../core/rikkenai.js';

export const NAMES = ['You', 'Bram', 'Sanne', 'Daan'];
const SAVE = 'state/rikken';
// A choice counts as right if it is within a quarter point of the best, or if
// the difference is too small to be sure of.
const NEAR = 0.25, SURE = 2;
const signed = (n) => (n > 0 ? '+' + n : n < 0 ? '−' + Math.abs(n) : '0');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const Suit = ({ s }) => html`<i class=${cx('st', R.isRed(s) && 'red')}>${R.SUITS[s]}</i>`;
const Card = ({ c }) => html`<span class="cn">${R.RANKS[R.rank(c)]}<${Suit} s=${R.suit(c)} /></span>`;

// ------------------------------------------------------------- the opponents
let worker = null, broken = '', seq = 0;
const waiting = new Map();
function ask(kind, view, how) {
  if (!worker) {
    worker = new Worker(new URL('../rikkenworker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { const w = waiting.get(data.id); waiting.delete(data.id); if (data.ok) w?.[0](data.ok); else w?.[1](new Error(data.bad)); };
    worker.onerror = (e) => { broken = e.message || 'worker'; for (const [, no] of waiting.values()) no(new Error(broken)); waiting.clear(); worker = null; };
  }
  return new Promise((yes, no) => { waiting.set(++seq, [yes, no]); worker.postMessage({ id: seq, kind, view, how }); });
}
const HOW = { bid: { ms: 900, samples: 240, deals: 200 }, declare: { ms: 900, samples: 240, deals: 200 }, play: { ms: 750, samples: 240, deals: 160 } };
const kindOf = (g) => ({ bid: 'bid', declare: 'declare', play: 'play' }[g.phase]);
const optionsAt = (g) => (g.phase === 'bid' ? R.legalBids(g, g.turn).length : g.phase === 'play' ? R.legalCards(g).length : 2);
// A choice as the search names it, laid on the table.
export function act(g, id) {
  if (g.phase === 'bid') return R.bid(g, id);
  if (g.phase === 'play') return R.play(g, id);
  const { trump, suit } = readDeclaration(id);
  return R.declare(g, { trump, called: R.BIDS[g.high].pair ? R.callable(g.dealt[g.turn], trump).find((c) => R.suit(c) === suit) : null });
}

const fresh = () => ({ g: R.newHand({ dealer: Math.floor(Math.random() * 4) }), totals: [0, 0, 0, 0], notes: [] });

export function RikkenTable({ active, onExit }) {
  const [t, setT] = useState(() => { const s = store.get(SAVE); return s?.g?.v === 1 ? { g: s.g, totals: s.totals, notes: s.notes || [] } : fresh(); });
  const { g } = t;
  const [away, setAway] = useState(null);         // who the finished trick is going to
  const [say, setSay] = useState('');
  const [rules, setRules] = useState(false);
  const [hint, setHint] = useState(null);
  const [fault, setFault] = useState('');
  const [arriving, setArriving] = useState(!g.bids.length && !g.plays.length);
  const mine = useRef(null);                      // what the search makes of my choice, worked out while I think
  const live = useRef(true); useEffect(() => () => { live.current = false; }, []);
  const now = useRef(t); now.current = t;

  const put = (next) => {
    const v = { ...now.current, ...next }; now.current = v; setT(v);
    store.set(SAVE, v, { silent: true, delay: v.g.phase === 'done' ? 500 : 15000 });
  };

  // Everyone else's moves, the pause on a full trick, and the next deal.
  useEffect(() => {
    if (!active || rules) return undefined;
    const timers = []; let off = false;
    const later = (fn, ms) => timers.push(setTimeout(() => { if (!off) fn(); }, ms));
    if (g.phase === 'trick') {
      const w = R.ahead(g.trick, g.contract.trump).s;
      later(() => setAway(w), 1050);
      later(() => { setAway(null); const n = R.sweep(g); put({ g: n }); }, 1330);
    } else if (g.phase === 'thrown') later(() => deal(), 1900);
    else if (g.turn > 0) {
      const t0 = performance.now(), only = g.phase === 'play' && R.legalCards(g);
      const least = g.phase === 'play' ? (g.trick.length ? 520 : 760) : 620;
      const got = only.length === 1 ? Promise.resolve({ best: only[0] }) : ask(kindOf(g), R.viewOf(g, g.turn), HOW[kindOf(g)]);
      got.then((r) => later(() => { if (g.phase === 'play') sfx.deal(); put({ g: act(g, r.best) }); }, Math.max(0, least - (performance.now() - t0))),
        (e) => { if (!off) setFault(String(e.message)); });
    } else if (g.turn === 0 && optionsAt(g) > 1 && mine.current?.g !== g) {
      const job = { g, kind: kindOf(g), r: null }; mine.current = job;
      job.p = ask(job.kind, R.viewOf(g, 0), { ...HOW[job.kind], samples: 160, wide: true }).then((r) => { job.r = r; return r; }, () => null);
    }
    return () => { off = true; timers.forEach(clearTimeout); };
  }, [g, active, rules]);
  useEffect(() => { setHint(null); setSay(''); }, [g]);
  useEffect(() => { if (!arriving) return undefined; const k = setTimeout(() => setArriving(false), 900); return () => clearTimeout(k); }, [arriving]);

  // A finished hand is counted once, when the last of my choices has been looked at.
  useEffect(() => {
    if (g.phase !== 'done' || g.counted) return;
    const p = g.result.points[0];
    const done = () => {
      const free = now.current.notes.filter((n) => !n.hinted);
      model.rikkenHand({ points: p, choices: free.length, good: free.filter((n) => !n.cost).length });
    };
    put({ g: { ...g, counted: true }, totals: now.current.totals.map((x, i) => x + g.result.points[i]) });
    Promise.resolve(mine.current?.p).then(() => setTimeout(done, 0));
    if (p > 0) { sfx.level(); buzz([10, 40, 10]); setTimeout(() => burstFrom(document.querySelector('.rk-out .big'), 30), 260); } else sfx.slop();
  }, [g]);

  const deal = () => { mine.current = null; setArriving(true); sfx.deal(); put({ g: R.nextHand(now.current.g), notes: [] }); };

  // My own bid, declaration or card.
  const choose = (id) => {
    const n = act(g, id); if (n === g) return false;
    const job = mine.current?.g === g ? mine.current : null, hinted = !!hint, at = g.won.length + 1;
    if (g.phase === 'play') { sfx.deal(); buzz(8); } else sfx.tap();
    put({ g: n });
    job?.p.then((r) => {
      if (!r || !live.current) return;
      const o = (x) => r.options.find((y) => y.id === x), mineO = o(id), lost = mineO ? o(r.best).worth - mineO.worth : 0;
      const note = { kind: job.kind, at, picked: id, best: r.best, cost: lost > NEAR && lost > SURE * (mineO.unsure || 0) ? Math.round(lost * 10) / 10 : 0, hinted };
      if (now.current.g.no === g.no) put({ notes: [...now.current.notes, note] });
    });
    return true;
  };
  const showHint = () => { const job = mine.current; if (job?.g !== g) return; setSay('Thinking it through'); job.p.then((r) => { if (r && now.current.g === g) { setSay(''); setHint(r); } }); };

  const c = g.contract, my = g.turn === 0 && active && !rules, d = tableTone;
  return html`
    <section class="rk drill" style=${d}>
      <header class="drill-head">
        <span class="badge"><${I.trick} /></span>
        <div><div class="name">Rikken</div><div class="sub">${c ? html`<${Contract} g=${g} />` : g.phase === 'declare' ? `${NAMES[g.highSeat]} ${g.highSeat ? 'has' : 'have'} the bid: ${R.BIDS[g.high].name}` : `Hand ${g.no}. ${g.dealer ? NAMES[g.dealer] + ' deals' : 'You deal'}`}</div></div>
        <div class="right"><button class="rk-q" aria-label="Rules" onClick=${() => setRules(true)}>?</button></div>
      </header>
      <${Felt} g=${g} totals=${t.totals} away=${away} my=${my} arriving=${arriving} hint=${my && g.phase === 'play' ? hint : null} say=${say} setSay=${setSay} onCard=${choose} onHint=${showHint} />
      ${my && g.phase === 'bid' ? html`<${BidSheet} key=${g.bids.length} g=${g} hint=${hint} onHint=${showHint} say=${say} onBid=${choose} />` : null}
      ${my && g.phase === 'declare' ? html`<${DeclareSheet} g=${g} hint=${hint} onHint=${showHint} say=${say} onDone=${choose} />` : null}
      ${g.phase === 'thrown' ? html`<div class="rk-note">Everyone passed. Dealing again.</div>` : null}
      ${g.phase === 'done' ? html`<${Outcome} g=${g} notes=${t.notes} totals=${t.totals} onNext=${deal} onExit=${onExit} />` : null}
      ${rules ? html`<${Rules} onClose=${() => setRules(false)} onReset=${() => { mine.current = null; setRules(false); setArriving(true); put(fresh()); }} />` : null}
      ${fault ? html`<div class="rk-note bad">The computer players could not start on this device (${fault}). <button class="linkish" onClick=${() => { setFault(''); put({ g: { ...g } }); }}>Try again</button></div>` : null}
    </section>`;
}
const tableTone = toneVars('rikken');

function Contract({ g }) {
  const c = g.contract, b = R.BIDS[c.k], need = b.exact ? `${R.tricksFor(g)} taken` : null;
  const known = R.knownPartner(g, 0) != null || c.partner == null;
  return html`${NAMES[c.by]}: ${b.name}${c.trump != null ? html` in <${Suit} s=${c.trump} />` : c.k === R.BID.troela ? ', first card makes trump' : ''}${c.called != null ? html`, calls <${Card} c=${c.called} />` : null}${need ? `, ${need}` : known ? `, ${R.tricksFor(g)} of ${b.tricks}` : ''}`;
}

// ------------------------------------------------------------------ the table
function Felt({ g, totals, away, my, arriving, hint, say, setSay, onCard, onHint }) {
  const box = useRef(null), layer = useRef(null);
  const [size, setSize] = useState(null);
  const [lift, setLift] = useState(null);
  const [no, setNo] = useState(null);
  useLayoutEffect(() => {
    const el = box.current, fit = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    fit(); const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect();
  }, []);
  const hand = g.hands[0], playing = my && g.phase === 'play';
  const legal = useMemo(() => new Set(playing ? R.legalCards(g) : hand), [g, playing]);
  const upper = useMemo(() => upperRow(g.dealt[0]), [g.dealt]);
  const place = size && layout(size, hand, upper);
  useLayoutEffect(() => { if (place) box.current.parentNode.style.setProperty('--hand', place.handH + 8 + 'px'); }, [place?.handH]);

  const tryCard = (c) => {
    if (!playing) return;
    if (legal.has(c)) { setLift(null); onCard(c); return; }
    const called = g.contract.called;
    setNo(null); requestAnimationFrame(() => setNo(c)); buzz(20);
    setSay(legal.has(called) && legal.size === 1 ? `${R.cardName(called)} was called, so it has to come out now` : g.trick.length ? `Follow ${R.SUIT_NAME[R.suit(g.trick[0].c)]}` : `Lead that suit with ${R.cardName(called)}, the called card`);
  };
  // Press, slide along the hand, let go to play: a slip of the thumb is not a card played.
  const at = (e) => { const el = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.rkc[data-mine]'); return el ? Number(el.dataset.mine) : null; };
  const down = (e) => { const c = at(e); if (c == null || !playing) return; e.preventDefault(); layer.current.setPointerCapture(e.pointerId); setLift(c); };
  const move = (e) => { if (lift == null) return; const c = at(e); if (c != null) setLift(c); else if (e.clientY > box.current.getBoundingClientRect().bottom - 6) setLift(-1); };
  const up = (e) => { if (lift == null) return; const c = lift; setLift(null); if (c >= 0 && e.type === 'pointerup') tryCard(c); };
  useLayoutEffect(() => {
    if (!playing) return undefined;
    const key = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const list = hand.filter((c) => legal.has(c)); if (!list.length) return;
      const i = list.indexOf(lift);
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setLift(list[(i + (e.key === 'ArrowRight' ? 1 : i < 0 ? 0 : -1) + list.length) % list.length]); }
      else if ((e.key === 'Enter' || e.key === ' ') && i >= 0) { e.preventDefault(); tryCard(lift); }
      else if (e.key === 'h') onHint();
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  });
  useEffect(() => setLift(null), [g]);

  const up_ = R.faceUp(g), c = g.contract, best = hint?.best;
  const gap = hint && hint.options.length > 1 ? hint.options.map((o) => o.worth).sort((a, b) => b - a) : null;
  const line = say || (best != null ? html`Play <${Card} c=${best} />${gap[0] - gap[1] < 0.1 ? ', though it’s close' : `. The next best costs ${(gap[0] - gap[1]).toFixed(1)}`}` : playing ? (g.trick.length ? 'Your turn' : 'Your lead') : g.turn > 0 && g.phase !== 'bid' ? `${NAMES[g.turn]} is thinking` : '');
  const cards = place ? [
    ...hand.map((x, i) => ({ c: x, ...place.hand[i], z: i + 1, mine: true, i })),
    ...g.trick.map((p, i) => ({ c: p.c, ...place.trick[p.s], z: 30 + i, s: p.s })),
  ].sort((a, b) => a.c - b.c) : [];
  return html`
    <div class="rk-felt" ref=${box}>
      <div class="rk-seats">${[1, 2, 3].map((s) => html`<${Seat} key=${s} g=${g} s=${s} total=${totals[s]} />`)}</div>
      ${up_ ? html`<div class="rk-open"><b>${NAMES[up_]}’s hand</b>${[0, 1, 2, 3].map((s) => { const l = g.hands[up_].filter((x) => R.suit(x) === s); return l.length ? html`<span><${Suit} s=${s} />${l.map((x) => R.RANKS[R.rank(x)]).join(' ')}</span>` : null; })}</div>` : null}
      <div class="rk-cards" ref=${layer} onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up}>
        ${cards.map((p) => {
          const gone = !p.mine && away != null, to = gone ? place.home[away] : null, from = !p.mine && p.s ? place.home[p.s] : null;
          const y = p.y - (p.mine && lift === p.c ? 20 : p.mine && best === p.c ? 12 : 0);
          return html`<button key=${p.c} data-mine=${p.mine ? p.c : null} tabindex="-1" aria-label=${`${R.RANKS[R.rank(p.c)]} of ${R.SUIT_NAME[R.suit(p.c)]}`}
            class=${cx('rkc', R.isRed(R.suit(p.c)) && 'red', p.mine ? 'mine' : 'down', p.mine && playing && !legal.has(p.c) && 'off', no === p.c && 'shake', from && 'fly', gone && 'gone', p.mine && best === p.c && 'best', p.mine && arriving && 'dealt')}
            style=${{ width: place.cw + 'px', height: place.ch + 'px', fontSize: place.cw + 'px', zIndex: p.z, transform: `translate(${p.x}px, ${y}px) rotate(${p.r || 0}deg)`,
              '--fx': (from ? from.x - p.x : place.mid.x - p.x) + 'px', '--fy': (from ? from.y - p.y : place.mid.y - p.y) + 'px', '--wait': (p.i || 0) * 32 + 'ms',
              ...(gone ? { translate: `${to.x - p.x}px ${to.y - p.y}px` } : {}) }}
            onClick=${(e) => { if (e.detail === 0 && p.mine) tryCard(p.c); }}>
            <b>${R.RANKS[R.rank(p.c)]}<i>${R.SUITS[R.suit(p.c)]}</i></b><em>${R.SUITS[R.suit(p.c)]}</em></button>`;
        })}
      </div>
      ${place ? html`<div class="rk-me" style=${{ bottom: place.handH + 8 + 'px' }}>
        <${Seat} g=${g} s=${0} total=${totals[0]} />
        <span class="rk-line" role="status">${line}</span>
        <button class="rk-hint" aria-label="Show the best card" disabled=${!playing || legal.size < 2} onClick=${onHint}><${I.bulb} /></button></div>` : null}
      ${c && g.phase === 'play' && !g.plays.length && !my ? html`<div class="rk-call">${NAMES[c.by]} ${c.by ? 'plays' : 'play'} ${R.BIDS[c.k].name}</div>` : null}
    </div>`;
}

// Which cards make up the upper of two rows: split between two suits if one
// ends near the middle. Settled once for the hand, so no card changes rows.
function upperRow(dealt) {
  const k = [7, 6, 8, 5].find((x) => R.suit(dealt[x - 1]) !== R.suit(dealt[x])) ?? 7;
  return new Set(dealt.slice(0, k));
}

// Where everything lies, in pixels. A phone gets the hand in two rows, so every card has room for a thumb.
function layout({ w, h }, cards, upper) {
  const n = cards.length;
  const wide = w >= 560, cw = Math.round(Math.min(wide ? 84 : 72, w * 0.172, h * 0.125)), ch = Math.round(cw * 1.4), pad = 12;
  const rows = wide ? 1 : 2, step2 = Math.round(ch * 0.66), handH = ch + (rows - 1) * step2 + pad;
  const top = rows === 1 || n <= 6 ? 0 : cards.filter((c) => upper.has(c)).length;
  const row = (count, y) => { if (!count) return []; const s = count > 1 ? Math.min(cw + 6, (w - 2 * pad - cw) / (count - 1)) : 0, x0 = (w - cw - s * (count - 1)) / 2; return Array.from({ length: count }, (_, i) => ({ x: x0 + i * s, y })); };
  const low = h - ch - pad;
  const hand = [...(top ? row(top, low - step2) : []), ...row(n - top, low)];
  const head = 124, mid = { x: (w - cw) / 2, y: (head + h - handH - 58) / 2 - ch / 2 + 4 };
  const dy = Math.min(ch * 0.5, (h - handH - 58 - head - ch) / 2), dx = cw * 0.98;
  return { cw, ch, hand, handH, mid,
    trick: [{ x: mid.x, y: mid.y + dy, r: 1.5 }, { x: mid.x - dx, y: mid.y, r: -4 }, { x: mid.x, y: mid.y - dy, r: -1.5 }, { x: mid.x + dx, y: mid.y, r: 4 }],
    home: [{ x: mid.x, y: h - handH - ch * 0.6 }, { x: w / 6 - cw / 2, y: -10 }, { x: w / 2 - cw / 2, y: -10 }, { x: (w * 5) / 6 - cw / 2, y: -10 }] };
}

function Seat({ g, s, total }) {
  const c = g.contract, last = [...g.bids].reverse().find((b) => b.s === s);
  const partner = c && R.knownPartner(g, 0);
  const role = !c ? '' : s === c.by ? 'Bidder' : s === partner ? 'Partner' : '';
  const side = role ? 'play' : c && (c.partner == null || partner != null) ? 'against' : '';
  return html`<div class=${cx('rk-seat', g.turn === s && 'turn', side, s === 0 && 'self')}>
    ${s ? html`<i class="face">${NAMES[s][0]}</i>` : null}
    <span class="who-n"><b>${NAMES[s]}${g.dealer === s ? html`<u title="Dealer">D</u>` : null}</b><small>${signed(total)}</small></span>
    ${c ? html`<span class="took">${role ? role + ' ' : ''}<b key=${g.tricks[s]} class=${g.tricks[s] ? 'hit' : ''}>${g.tricks[s]}</b>${role ? '' : g.tricks[s] === 1 ? ' trick' : ' tricks'}</span>`
      : html`<span class=${cx('bubble', !last ? 'none' : !last.k && 'passed', s === g.highSeat && 'top')} key=${last?.k ?? 'x'}>${last ? R.BIDS[last.k].name : g.turn === s ? (s ? 'Thinking' : 'Your bid') : 'To bid'}</span>`}
  </div>`;
}

// ------------------------------------------------------------------- choosing
const stake = (k) => { const b = R.BIDS[k]; return b.pair ? `+${2 * (b.tricks - 7)} for ${b.tricks} tricks and +2 for each one more. −2 for each one short.` : b.over ? `+${3 * b.pays} for nine and +3 for each one more. −${3 * b.pays} if you miss.` : `+${3 * b.pays} if you make it, −${3 * b.pays} if you don’t.`; };

function BidSheet({ g, hint, onHint, say, onBid }) {
  const [k, setK] = useState(null);
  const legal = R.legalBids(g, 0).filter(Boolean);
  useEffect(() => { if (hint) setK(hint.best || null); }, [hint]);
  useLayoutEffect(() => {
    const key = (e) => { if (e.key === 'p') onBid(0); else if (e.key === 'Enter' && k && !e.target.closest?.('button')) onBid(k); else if (e.key === 'h') onHint(); };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  });
  const told = hint && (hint.best ? `Bid ${R.BIDS[hint.best].name}. ` : 'Pass. ') + worthLine(hint);
  return html`<div class="rk-sheet">
    <div class="rk-ask"><b>${g.high ? `${NAMES[g.highSeat]} ${g.highSeat ? 'bids' : 'bid'} ${R.BIDS[g.high].name}. Your bid?` : 'Your bid?'}</b><button class="rk-hint" aria-label="Show the best bid" onClick=${onHint}><${I.bulb} /></button></div>
    <div class="rk-bids">${legal.map((x) => html`<button key=${x} class="opt" aria-pressed=${k === x} onClick=${() => { sfx.tap(); setK(k === x ? null : x); }}>${R.BIDS[x].name}</button>`)}</div>
    <p class="rk-says">${told || say || (k ? html`${R.BIDS[k].says} <span>${stake(k)}</span>` : 'Tap a bid to see what it asks of you.')}</p>
    <div class="rk-go"><button class="btn quiet" onClick=${() => onBid(0)}>Pass</button><button class="btn" disabled=${!k} onClick=${() => onBid(k)}>${k ? `Bid ${R.BIDS[k].name}` : 'Bid'}</button></div>
  </div>`;
}
const worthLine = (h) => { const w = h.options.map((o) => o.worth).sort((a, b) => b - a); return w.length > 1 && w[0] - w[1] < 0.15 ? 'It’s close.' : `Worth about ${signed(Math.round(w[0] * 10) / 10)} from here.`; };

function DeclareSheet({ g, hint, onHint, say, onDone }) {
  const b = R.BIDS[g.high], hand = g.dealt[0], hearts = g.high === R.BID.beter;
  const longest = [0, 1, 2, 3].sort((x, y) => hand.filter((c) => R.suit(c) === y).length - hand.filter((c) => R.suit(c) === x).length)[0];
  const [trump, setTrump] = useState(hearts ? 1 : longest);
  const calls = b.pair ? R.callable(hand, trump) : [];
  const [called, setCalled] = useState(null);
  const pick = calls.includes(called) ? called : null;
  useEffect(() => { if (!hint) return; const d = readDeclaration(hint.best); setTrump(d.trump); if (b.pair) setCalled(R.callable(hand, d.trump).find((c) => R.suit(c) === d.suit)); }, [hint]);
  const ok = !b.pair || pick != null;
  return html`<div class="rk-sheet">
    <div class="rk-ask"><b>${hearts ? 'Hearts are trump' : 'Name your trump'}</b><button class="rk-hint" aria-label="Show the best choice" onClick=${onHint}><${I.bulb} /></button></div>
    ${hearts ? null : html`<div class="rk-suits">${[0, 1, 2, 3].map((s) => html`<button class="opt" aria-pressed=${trump === s} aria-label=${R.SUIT_NAME[s]} onClick=${() => { sfx.tap(); setTrump(s); }}><${Suit} s=${s} /><small>${hand.filter((c) => R.suit(c) === s).length}</small></button>`)}</div>`}
    ${b.pair ? html`<div class="rk-ask"><b>Call ${R.rank(calls[0]) === 12 ? 'an ace' : `a ${{ 11: 'king', 10: 'queen', 9: 'jack' }[R.rank(calls[0])] || 'card'}`} for a partner</b></div>
      <div class="rk-suits three">${calls.map((c) => html`<button class="opt" key=${c} aria-pressed=${pick === c} onClick=${() => { sfx.tap(); setCalled(c); }}><${Card} c=${c} /></button>`)}</div>` : null}
    ${say || hint ? html`<p class="rk-says">${say || worthLine(hint)}</p>` : null}
    <div class="rk-go"><button class="btn" disabled=${!ok} onClick=${() => onDone(trump * 4 + (b.pair ? R.suit(pick) : 0))}>${ok ? html`${R.SUIT_NAME[trump][0].toUpperCase() + R.SUIT_NAME[trump].slice(1)}${b.pair ? html`, calling <${Card} c=${pick} />` : ' it is'}` : 'Pick a card to call'}</button></div>
  </div>`;
}

// ---------------------------------------------------------------- hand's end
function slip(n) {
  const card = (c) => html`<${Card} c=${c} />`;
  const named = (id) => { const d = readDeclaration(id); return html`<${Suit} s=${d.trump} />`; };
  if (n.kind === 'bid') return html`You ${n.picked ? `bid ${R.BIDS[n.picked].name}` : 'passed'}. ${n.best ? `${R.BIDS[n.best].name} was better` : 'Passing was better'}`;
  if (n.kind === 'declare') { const a = readDeclaration(n.picked), b = readDeclaration(n.best); return a.trump !== b.trump ? html`You named ${named(n.picked)} trump. ${named(n.best)} was better` : html`You called <${Suit} s=${a.suit} />. <${Suit} s=${b.suit} /> was better`; }
  return html`Trick ${n.at}: you played ${card(n.picked)}. ${card(n.best)} was better`;
}
function Outcome({ g, notes, totals, onNext, onExit }) {
  const { made, tricks, points } = g.result, c = g.contract, b = R.BIDS[c.k], p = points[0];
  const [open, setOpen] = useState(false);
  const n = useCount(0, Math.abs(p), 600, 200);
  const free = notes.filter((x) => !x.hinted), good = free.filter((x) => !x.cost).length;
  const worst = free.filter((x) => x.cost).sort((x, y) => y.cost - x.cost).slice(0, 3);
  const who = R.sideOf(c).map((s) => (s ? NAMES[s] : 'you')).sort((x, y) => (x === 'you' ? -1 : y === 'you' ? 1 : 0)).join(' and ');
  return html`<div class="rk-out" role="dialog" aria-label="Hand over"><div class="rk-out-in" data-scroll>
    <${Shield} mood=${p > 0 ? 'happy' : 'side'} />
    <div class=${cx('big', p > 0 ? 'won' : 'lost')}>${p > 0 ? '+' : p < 0 ? '−' : ''}${n}</div>
    <p class="how">${who[0].toUpperCase() + who.slice(1)} ${made ? 'made' : 'missed'} ${b.name}${c.trump != null ? html` in <${Suit} s=${c.trump} />` : ''}: ${plural(tricks, 'trick')}${made ? '' : b.exact ? `, not ${b.tricks || 'none'}` : ` of ${b.tricks}`}.</p>
    <div class="rk-pts">${points.map((x, s) => html`<div class=${cx(x > 0 && 'up')} key=${s}><b>${signed(x)}</b><span>${NAMES[s]}</span><small>${signed(totals[s])} in all</small></div>`)}</div>
    ${free.length ? html`<div class="rk-rev"><h3>${good === free.length ? `All ${free.length} of your choices were right` : `${good} of your ${free.length} choices were right`}</h3>
      ${worst.map((x) => html`<div class="slip"><span>${slip(x)}</span><b>−${x.cost.toFixed(1)}</b></div>`)}
      <p class="note">${worst.length ? 'Points given up on average, judged only on what you could see at the time.' : 'Judged only on what you could see at the time.'}</p></div>` : null}
    <button class="linkish" onClick=${() => setOpen(!open)}>${open ? 'Hide' : 'See'} all four hands</button>
    ${open ? html`<div class="rk-four">${g.dealt.map((h, s) => html`<div key=${s}><b>${NAMES[s]}</b>${[0, 1, 2, 3].map((q) => html`<span><${Suit} s=${q} />${h.filter((x) => R.suit(x) === q).map((x) => R.RANKS[R.rank(x)]).join(' ') || '–'}</span>`)}</div>`)}</div>` : null}
  </div>
  <div class="rk-go"><button class="btn quiet" onClick=${onExit}>Finish</button><button class="btn" onClick=${onNext}>Next hand</button></div></div>`;
}

function Rules({ onClose, onReset }) {
  return html`<div class="rk-out rules" role="dialog" aria-label="Rules"><div class="rk-out-in" data-scroll>
    <h2>Rikken</h2>
    <p>Four players, thirteen tricks, ace high. Follow suit if you can; otherwise play anything. Bid for the right to name the game. Whatever one side wins, the other pays.</p>
    <p>In a rik you call an ace you don’t hold. Its holder is your partner, and nobody knows who that is until the ace is played. The first time its suit is led, the ace must come out.</p>
    <div class="rk-table">${R.BIDS.slice(1).map((b, k) => html`<div key=${b.id}><b>${b.name}</b><span>${b.says} ${stake(k + 1)}</span></div>`)}</div>
    <p class="note">The three others are computer players. They see their own cards and what has been played, never yours. After each hand you see where your choices cost points.</p>
    <button class="linkish" onClick=${onReset}>Start over from zero</button>
  </div><div class="rk-go"><button class="btn" onClick=${onClose}>Back to the table</button></div></div>`;
}

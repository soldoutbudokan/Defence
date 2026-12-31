import { html, useState, useEffect, useRef, useStore, cx } from './h.js';
import { I } from './icons.js';
import * as store from '../core/store.js';
import * as model from '../core/model.js';
import { IDLE_MS, VISIT_GAP_MS } from '../core/lockin.js';
import { configureFx, sfx } from './fx.js';
import { Deck } from './deck.js';
import { Lock } from './lock.js';
import { Onboarding, Caught } from './onboarding.js';
import { needsHomeScreen, ConnectStrip, SyncMark, deviceName } from './connect.js';
import { TrainView } from './train.js';
import { CricketView } from './cricket.js';
import { ScoreView } from './score.js';
import { SettingsView } from './settings.js';
import { Shield } from './mascot.js';
import { FLY_MS, burstFrom } from './fx.js';
import { Aside } from './aside.js';
import { AlertPage } from './alerts.js';
import { keepFresh, readAlert } from '../core/alerts.js';

const TABS = [
  { id: 'deck', label: 'Feed', icon: I.deck },
  { id: 'train', label: 'Train', icon: I.train },
  { id: 'cricket', label: 'Cricket', icon: I.cricket },
  { id: 'score', label: 'Score', icon: I.score },
  { id: 'settings', label: 'Settings', icon: I.gear },
];
const INTERCEPTS = { 'from-x': 'x', 'from-x-home': 'x-home', 'from-x-explore': 'x-explore', 'from-x-notifications': 'x-notifications', 'from-x-other': 'x-other', 'from-ios': 'ios' };

export function App() {
  useStore();
  const [tab, setTab] = useState('deck');
  const [toast, setToast] = useState(null);
  const [deckKey, setDeckKey] = useState(0);
  const deckKeep = useRef(null);
  const [caught, setCaught] = useState(false);
  const [flash, setFlash] = useState(null);
  const lastInput = useRef(Date.now());
  const lastTick = useRef(Date.now());
  const wasLocked = useRef(false);
  const booted = store.status.ready;
  const onboarded = model.isOnboarded();
  const p = model.profile();
  configureFx({ sound: p.sound, haptics: p.haptics });
  useEffect(() => {
    if (!booted) return undefined;
    // Also kept where look.js can read it before the first paint.
    try { localStorage.setItem('defence:look', p.look); } catch { /* fine */ }
    document.documentElement.dataset.look = p.look;
    const paint = () => document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--desk').trim());
    paint();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', paint);
    return () => mq.removeEventListener('change', paint);
  }, [booted, p.look]);

  const lock = booted && onboarded ? model.lockStatus() : null;
  const locked = !!lock?.locked;

  // An interception lands here with a marker in the hash; count it once.
  // (The artifact viewer passes a plain #name through to the page, sometimes
  // a moment after load, so listen for changes as well.)
  useEffect(() => {
    if (!booted) return undefined;
    const read = () => {
      const news = readAlert(location.hash);
      if (news) {
        try { history.replaceState(null, '', location.pathname + location.search); } catch { location.hash = ''; }
        setFlash(news);
        return;
      }
      const h = location.hash.replace('#', '');
      if (!INTERCEPTS[h]) return;
      try { history.replaceState(null, '', location.pathname + location.search); } catch { location.hash = ''; }
      if (model.isOnboarded()) {
        model.logIntercept(INTERCEPTS[h]);
        setToast({ text: 'Intercepted. You opened X and landed here.', gold: true, ms: 3800 });
      } else if (needsHomeScreen()) setCaught(true);
      else { try { sessionStorage.setItem('pendingIntercept', INTERCEPTS[h]); } catch { /* fine */ } }
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, [booted]);

  // Active time: counts while visible and recently touched, never while locked.
  useEffect(() => {
    if (!booted || !onboarded) return undefined;
    const touch = () => { lastInput.current = Date.now(); };
    const evs = ['pointerdown', 'keydown', 'wheel', 'pointermove'];
    evs.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const arrive = () => {
      if (document.visibilityState !== 'visible') { store.flushSoon(); return; }
      const now = Date.now();
      lastTick.current = now; lastInput.current = now;
      const d = model.arrive(now);
      store.noteDevice(deviceName(), now);
      const deck = model.currentDeck(now);
      if (deck.feedCount === 0) model.bumpDay({ checks: 1 });
      if (d.newVisit) { deckKeep.current = null; setDeckKey((k) => k + 1); }
    };
    arrive();
    document.addEventListener('visibilitychange', arrive);
    window.addEventListener('pagehide', store.flushSoon);
    const t = setInterval(() => {
      const now = Date.now();
      const dt = now - lastTick.current;
      lastTick.current = now;
      if (document.visibilityState !== 'visible') return;
      model.recount(now);
      if (model.lockStatus().locked) {
        // A locked page left open reopens by itself once the break is long enough.
        if (model.lockStatus().reason === 'visit' && now - (model.today(now).lastSeen || 0) > VISIT_GAP_MS) arrive();
        return;
      }
      if (now - lastInput.current > IDLE_MS) return;
      if (!store.holdsClock(now)) return;
      model.tick(now, dt);
    }, 1000);
    return () => {
      evs.forEach((e) => window.removeEventListener(e, touch));
      document.removeEventListener('visibilitychange', arrive);
      window.removeEventListener('pagehide', store.flushSoon);
      clearInterval(t);
    };
  }, [booted, onboarded]);

  // Connecting happens mid-visit, so say so then as well.
  const joined = store.status.mode === 'github' && booted && onboarded;
  useEffect(() => { if (joined) { store.noteDevice(deviceName()); keepFresh(); } }, [joined]);

  // Re-render every second so the budget ring and lock state stay current.
  const [, force] = useState(0);
  useEffect(() => { const t = setInterval(() => force((n) => n + 1), 1000); return () => clearInterval(t); }, []);

  useEffect(() => {
    if (locked && !wasLocked.current) {
      // One lock per episode, not one per reload of a locked page.
      const dd = model.today(); const key = `${lock.reason}:${dd.visits}:${dd.ignores}`;
      if (dd.lockKey !== key) { dd.lockKey = key; dd.locks = (dd.locks || 0) + 1; model.saveDay(dd, { urgent: true }); }
      sfx.lock();
    }
    wasLocked.current = locked;
  }, [locked]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), toast.ms || 2600);
    return () => clearTimeout(t);
  }, [toast]);

  // Leaving a tab takes its message along. Coming back to the feed after
  // changing what goes into it (topics, accounts, drills) starts it afresh.
  const madeOf = JSON.stringify([p.topics, p.accounts, p.french, p.count, p.games, p.srs, model.factCount()]);
  const made = useRef(null);
  useEffect(() => {
    setToast((t) => (t?.gold ? t : null));
    if (!booted || !onboarded) return;
    if (tab === 'deck' && made.current && made.current !== madeOf) { deckKeep.current = null; setDeckKey((k) => k + 1); }
    if (tab === 'deck') made.current = null; else if (!made.current) made.current = madeOf;
  }, [tab]);

  // A streak that starts or grows is celebrated on the flame. Only a freeze needs words.
  const onStreak = (ev) => { if (ev.event !== 'kept') setTimeout(() => burstFrom([...document.querySelectorAll('.pill.streak, .big-flame')].find((e) => e.offsetParent), 12, { power: 0.45, up: 0, colors: ['#ff7a1a', '#ffc61a', '#ff4b6b'] }), 60); if (/freeze|frozen/.test(ev.event)) showToast({ streak: ev }); };
  const showToast = (t) => {
    if (t.streak) {
      const { event, n } = t.streak;
      const text = event === 'freeze-earned' ? `${n}-day streak. You earned a streak freeze.`
        : event === 'frozen' ? `Streak freeze used. ${n} days and counting.`
          : event === 'restarted' ? 'New streak started. Day 1.'
            : `Day ${n}. Streak started.`;
      setToast({ text, gold: true, ms: 3600, undo: t.undo });
    } else setToast({ ...t, at: Date.now() });
  };

  if (!booted) return html`<div class="overlay splash"><${Shield} /></div>`;
  if (!onboarded && caught) return html`<${Caught} onSetup=${() => setCaught(false)} />`;
  if (!onboarded) return html`<${Onboarding} />`;

  const d = model.today();
  const st = model.streakStatus();
  const due = model.dueFacts().length;
  const nav = (cls) => TABS.map((t) => html`
    <button key=${t.id} class="tab" aria-current=${tab === t.id ? 'page' : null} onClick=${(e) => { setTab(t.id); sfx.tap(); e.currentTarget.blur(); }}>
      <${t.icon} />${t.label}${t.id === 'settings' && store.status.mode === 'github' && store.status.sync === 'error' ? html`<i class="dot bad"></i>` : null}
    </button>`);

  return html`
    <div class=${cx('frame', tab === 'cricket' && 'ck-wide')}>
     <div class="behind" inert=${locked} aria-hidden=${locked ? 'true' : null}>
      <header class="topbar">
        <div class="brand"><${Shield} mood=${lock?.warn || lock?.inGrace ? 'flat' : 'calm'} /><span>Defence</span></div>
        <${SyncMark} goto=${setTab} />
        <span class="spacer"></span>
        <${StreakPill} st=${st} />
        <${Alphas} n=${d.alpha} />
        <${Budget} lock=${lock} day=${d} limits=${p.limits} />
      </header>
      <nav class="rail" aria-label="Sections">
        <div class="top"><div class="brand"><${Shield} mood=${lock?.warn || lock?.inGrace ? 'flat' : 'calm'} />Defence</div><${SyncMark} goto=${setTab} /></div>
        ${nav()}
        ${tab === 'cricket' ? html`<div class="keys ck">
          <div><kbd>B</kbd> ball <kbd>O</kbd> over</div>
          <div><kbd>W</kbd> wicket <kbd>I</kbd> innings</div>
          <div><kbd>1</kbd>–<kbd>9</kbd> bowler <kbd>X</kbd> X-ray</div>
        </div>` : html`<div class="keys">
          <div><kbd>→</kbd> alpha <kbd>←</kbd> slop</div>
          <div><kbd>↓</kbd> next <kbd>↑</kbd> back</div>
          <div><kbd>O</kbd> open <kbd>Z</kbd> undo</div>
          <div><kbd>1</kbd>–<kbd>4</kbd> answer</div>
        </div>`}
      </nav>
      <main class="main">
        ${tab !== 'settings' && html`<${ConnectStrip} goto=${setTab} />`}
        ${tab === 'deck' && html`<${Deck} key=${deckKey} keep=${deckKeep} onToast=${showToast} onStreak=${onStreak} paused=${locked} goto=${setTab} />`}
        ${tab === 'train' && html`<${TrainView} paused=${locked} onToast=${showToast} />`}
        ${tab === 'cricket' && html`<${CricketView} paused=${locked} lock=${lock} day=${d} limits=${p.limits} />`}
        ${tab === 'score' && html`<${ScoreView} />`}
        ${tab === 'settings' && html`<${SettingsView} onToast=${showToast} />`}
      </main>
      <aside class="aside"><${Aside} lock=${lock} day=${d} st=${st} due=${due} /></aside>
      <nav class="tabs" aria-label="Sections">${nav()}</nav>
     </div>
      ${toast && !locked && html`
        <div class=${cx('toast', toast.gold && 'gold', toast.kind)} key=${toast.at} role="status">
          ${toast.text}
          ${toast.undo ? html`<button onClick=${() => { toast.undo(); setToast(null); }}>Undo</button>` : null}
        </div>`}
      ${locked && html`<${Lock} />`}
      ${flash && html`<${AlertPage} a=${flash} key=${flash.title} onClose=${() => setFlash(null)} />`}
    </div>`;
}

function StreakPill({ st }) {
  const prev = useRef(st.n);
  const [bump, setBump] = useState(false);
  useEffect(() => {
    if (st.n > prev.current) { setBump(true); setTimeout(() => setBump(false), 700); }
    prev.current = st.n;
  }, [st.n]);
  return html`<span class=${cx('pill streak', st.doneToday ? 'hot' : 'dim')} title=${st.doneToday ? 'Streak kept today' : 'Rate a card or finish a drill to keep your streak'}>
    <span class=${bump ? 'bump' : ''} style="display:inline-flex"><${I.flame} /></span>${st.n}${st.freezes ? html`<span title="Streak freezes" style="display:inline-flex;opacity:.7"><${I.snow} /></span>` : null}</span>`;
}

// Today's alpha. The number waits for the bolt to land before it goes up.
export function Alphas({ n }) {
  const [shown, setShown] = useState(n);
  const [hit, setHit] = useState(0);
  useEffect(() => {
    if (n <= shown) { setShown(n); return undefined; }
    const t = setTimeout(() => { setShown(n); setHit((k) => k + 1); }, FLY_MS - 60);
    return () => clearTimeout(t);
  }, [n]);
  return html`<span class=${cx('pill alphas', shown ? 'hot' : 'dim')} title="Cards you marked alpha today"><span key=${hit} class=${hit ? 'hit' : ''}><${I.bolt} /></span>${shown}</span>`;
}

export function Budget({ lock, day, limits }) {
  const frac = lock ? lock.dayFrac : 0;
  const C = 2 * Math.PI * 8;
  const visitFrac = lock ? Math.max(lock.visitFrac, lock.dayFrac) : 0;
  const state = lock?.reason === 'day' || frac >= 1 ? 'over' : lock?.warn || lock?.inGrace || lock?.reason ? 'warn' : '';
  const visitLeft = lock ? Math.ceil(lock.visitLeftMs / 60000) : limits.visitMin;
  const label = lock?.inGrace ? `${Math.ceil(lock.graceLeftMs / 1000)}s` : `${visitLeft} min`;
  return html`<span class=${cx('pill budget', state)} title=${`${visitLeft} min left this visit. ${Math.round(day.activeMs / 60000)} of ${limits.dayMin} minutes used today.`}>
    <svg class="ring" viewBox="0 0 22 22"><circle class="track" cx="11" cy="11" r="8"/><circle class="used" cx="11" cy="11" r="8" stroke-dasharray=${C} stroke-dashoffset=${C * (1 - Math.min(1, visitFrac))}/></svg>
    ${label}</span>`;
}

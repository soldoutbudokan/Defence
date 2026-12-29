// The match screen: the scoreboard with the next ball's chances, the two at the crease, what the captain can do,
// and the panels underneath. The engine is always a step ahead of the page: a ball is bowled the moment it is asked
// for, and the page then shows it (the pin slides to where the draw fell, the numbers change when it lands).

import { html, useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, cx } from './h.js';
import { I } from './icons.js';
import { Switch } from './controls.js';
import { sfx, buzz } from './fx.js';
import { Badge, Sheet, Tokens, Tok, pc } from './cricket-bits.js';
import * as V from '../cricket/view.js';
import * as data from '../cricket/data.js';
import { expected } from '../cricket/explain.js';
import { phaseOf, symbol } from '../cricket/engine.js';
import { STEPS, HANDS, saveGame, FUTURES, forecastSeed } from '../cricket/game.js';
import { matchColors } from '../cricket/colors.js';
import { LivePanel, CardPanel, WhyPanel, ForecastPanel, DayCard } from './cricket-panels.js';
import { ReportBody, FORMAT_NAMES, verdictOf } from './cricket-report.js';

const SPEEDS = { slow: { slide: 460, hold: 1000, label: '1×' }, normal: { slide: 300, hold: 460, label: '2×' }, fast: { slide: 150, hold: 200, label: '4×' } };
const LAND = 0.9;                                         // the marker is within a hundredth of its rest by then: the result is declared on arrival
const PER_FRAME = { t20: 2, odi: 4, test: 9 };            // balls a frame when skipping ahead
const LIVE_N = FUTURES.live, HIST_N = FUTURES.story;
const PART = { t20: 1 / 3, odi: 1 / 3, test: 1 / 2 };       // how much of a count has to be in before it is shown part-way
// on a phone the first tab is the match itself (scoreboard, crease, then the balls); on a desktop the scoreboard has
// its own column and the first tab is the balls alone
const TABS = [['live', 'Ball by ball', 'Match'], ['card', 'Scorecard'], ['why', 'Why'], ['fc', 'Forecast']];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** a wait the run it belongs to can cut short: asking for the next ball while this one is still on show hurries it along */
const nap = (ms, token) => new Promise((r) => {
  const done = () => { clearTimeout(t); if (token.wake === done) token.wake = null; r(); };
  const t = setTimeout(done, ms);
  token.wake = done;
});
const nextFrame = () => new Promise((r) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => r()) : setTimeout(r, 16)));
const still = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

/** everything the scoreboard and the crease card show, taken from the engine at one moment */
function buildVM(game, xray) {
  const D = game.D, m = game.match, P = m.P, Ic = m.cur, need = m.need;
  const teams = ['A', 'B'].map((s) => {
    const t = V.teamOf(D, m, s), inns = m.innings.filter((x) => x.bat === s && !x.sup), sup = m.innings.filter((x) => x.bat === s && x.sup);
    return { side: s, name: t.name, short: t.short, batting: !!Ic && Ic.bat === s, user: game.isUser(s), won: !!(m.done && m.result && m.result.winner === s),
      inns: inns.map((x) => ({ k: x.k, score: x.score, wk: x.wk, out: x.wk >= x.allOut, dec: x.end === 'declared', overs: V.oversShort(x.legal), live: x === Ic })),
      sup: sup.map((x) => ({ k: x.k, score: x.score, wk: x.wk, live: x === Ic, overs: V.oversShort(x.legal) })) };
  });
  const mine = !!need && game.isUser(need.side), mineBowl = mine && need.what === 'bowler', mineBat = mine && need.what === 'batter';
  let next = null;
  // while a new batter is awaited nobody knows who faces the next ball: the model draws that as he comes in
  if (Ic && !Ic.end && Ic.stk >= 0 && !Ic.pend) {
    const j = Ic.bowler >= 0 ? Ic.bowler : (need && need.what === 'bowler' ? (game.pick != null ? game.pick : -1) : -1);
    const p = j >= 0 ? m.probs(Ic.stk, j) : null;
    if (p) { const p8 = V.showProbs(p); next = { p: p8, raw: p, fig: V.bandFigures(p8), e: expected(P, p), stk: V.shortName(D, m, Ic.bat, Ic.stk), bowl: V.shortName(D, m, Ic.fld, j), j, pending: Ic.bowler < 0 }; }
  }
  const last = game.last && Ic && game.last.k === Ic.k ? game.last : null;
  let draw = null;
  if (last) {
    const d = V.showDraw(last.p, last.u, last.cls), sp = V.showProbs(last.p);
    draw = { x: d.x, seg: d.seg, p: sp[d.seg], all: sp, raw: last.p, fig: V.bandFigures(sp), text: V.ballText(last, P.isTest), tok: symbol(last.cls, last.runs, last.batr, last.gone), second: V.secondDraw(P, last), who: `${V.shortName(D, m, Ic.fld, last.bowler)} to ${V.shortName(D, m, Ic.bat, last.stk)}` };
  }
  const wait = Ic && !Ic.end ? m.waiting() : [];
  let decl = null;
  if (need && need.what === 'declare') {
    // what the model's captain has in front of him that a scoreboard does not spell out
    const f = {}; for (const x of m.declareFacts()) f[x.name] = x;
    const on = (k) => !!(f[k] && f[k].x > 0 && f[k].w > 0), men = [Ic.stk, Ic.nst].filter((x) => x >= 0);
    const past = men.find((x) => Ic.runs[x] >= 100 && Ic.runs[x] % 100 < 6);
    decl = { fell: on('fell'), hundred: on('hundred') && past != null ? V.shortName(D, m, Ic.bat, past) : '' };
  }
  return { rev: game.rev, seq: game.seq, done: m.done, teams, sit: V.situation(D, m, { xray }), crease: Ic && !Ic.end ? V.crease(D, m) : null, next, draw, lost: V.lostOdds(P),
    need: need ? { what: need.what, side: need.side, lead: need.lead, p: need.p, model: need.model, odds: !!need.odds } : null, mine, mineBowl, mineBat, pick: game.pick, decl,
    wkts: Ic ? Ic.wk : 0, order: !!(Ic && game.isUser(Ic.bat) && m.ctl[Ic.bat].bat === 'manual' && !Ic.sup),
    // whose choices these are while nothing is being asked: the attack is the captain's own, or the men to come are
    capBowl: !!(Ic && !Ic.end && game.isUser(Ic.fld) && m.ctl[Ic.fld].bowl === 'manual' && Ic.fixed < 0 && !Ic.sup),
    capBat: !!(Ic && !Ic.end && game.isUser(Ic.bat) && m.ctl[Ic.bat].bat === 'manual' && !Ic.sup && wait.length > 0), picked: !!game.picked,
    bat: Ic ? Ic.bat : null, fld: Ic ? Ic.fld : null, k: Ic ? Ic.k : 0, sup: !!(Ic && Ic.sup), inn: Ic ? Ic.inn : 0, over: Ic ? Ic.o : 0, lio: Ic ? Ic.lio : 0,
    nextIn: wait.length ? { m: wait[0], name: V.shortName(D, m, Ic.bat, wait[0]), n: wait.length } : null,
    canDeclare: game.canDeclare(), declP: game.canDeclare() ? m.declareChance() : 0, lead: Ic ? Ic.lead0 + Ic.score : 0, score: Ic ? V.scoreText(Ic) : '',
    result: m.done ? V.resultText(D, m) : '', clock: game.clock() };
}

export function MatchScreen({ game, oracle, paused, prefs, setPrefs, manifest, onExit, onAgain, onNew, onDone, extra }) {
  const D = game.D, fmt = D.fmt, P = D.P, card = (manifest && manifest.formats && manifest.formats[fmt] && manifest.formats[fmt].card) || null;
  const xray = !!prefs.xray, speed = SPEEDS[prefs.speed] ? prefs.speed : 'normal';
  const [vm, setVm] = useState(() => buildVM(game, xray));
  const [anim, setAnim] = useState(null);
  const [running, setRunning] = useState(null);
  const [tab, setTab] = useState('live');
  // is the score on the screen? On a phone it is not while another tab is open or the board is scrolled away, and the
  // line under the title then carries it
  const [away, setAway] = useState(false);
  // the forecast the toss was called on is the forecast of this first moment: the board opens on it
  const opening = game.opening && game.opening.rev === game.rev && !game.match.done ? { ...game.opening.fc, done: true, rev: vm.rev } : null;
  const [fc, setFc] = useState(opening), [fcx, setFcx] = useState(null);
  const [histRev, setHistRev] = useState(0);
  const [sheet, setSheet] = useState(null), [menu, setMenu] = useState(null), [err, setErr] = useState('');
  const run = useRef(null), alive = useRef(true), xr = useRef(xray), sp = useRef(speed), histJob = useRef(null), frozen = useRef(vm.rev), shown = useRef(opening ? { fc: opening } : {});
  xr.current = xray; sp.current = speed;
  const colors = useMemo(() => matchColors(game.match.sides.A.name, game.match.sides.B.name), [game]);
  const refresh = useCallback(() => { if (alive.current) setVm(buildVM(game, xr.current)); }, [game]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; if (run.current) run.current.stop = true; saveGame(game); }; }, [game]);
  useEffect(() => { refresh(); }, [xray]);
  useEffect(() => { if (vm.done && onDone) onDone(); }, [vm.done]);

  // ------------------------------------------------------------ playing
  const showBall = async (ev, token) => {
    const S = SPEEDS[sp.current], d = V.showDraw(ev.p, ev.u, ev.cls), calm = still(), I = game.match.innings[ev.k - 1];
    // the board goes on naming this ball's two men while it is shown, though the engine has already moved on
    const who = I ? `${V.shortName(D, game.match, I.fld, ev.bowler)} to ${V.shortName(D, game.match, I.bat, ev.stk)}` : '';
    const p8 = V.showProbs(ev.p);
    setAnim({ seq: ev.seq, x: d.x, seg: d.seg, p: p8, raw: ev.p, fig: V.bandFigures(p8), phase: 'slide', ms: calm ? 0 : S.slide, who });
    await nap(calm ? 40 : Math.round(LAND * S.slide), token);
    if (!alive.current) return;
    const bt = V.ballText(ev, P.isTest);
    setVm(buildVM(game, xr.current));
    setAnim((a) => (a ? { ...a, phase: 'land', flag: { tone: bt.tone, text: bt.flag } } : a));
    if (bt.tone === 'wicket') { sfx.slop(); buzz(14); } else if (bt.tone === 'four' || bt.tone === 'six' || bt.tone === 'bound') sfx.skip(); else sfx.deal();
    await nap(token.then ? 110 : token.stop ? 140 : S.hold, token);
    if (alive.current && !token.then) setAnim((a) => (a && a.seq === ev.seq ? { ...a, phase: 'rest' } : a));
  };
  const goRef = useRef(null);
  const go = useCallback(async (kind) => {
    const m = game.match;
    // one ball at a time is the usual way to play, so the controls stay live while it is on show: whatever is asked for
    // then is queued, and this ball's show is cut short to get to it
    if (run.current && run.current.kind === 'ball') { run.current.then = kind; setMenu(null); if (run.current.wake) run.current.wake(); return; }
    if (run.current || m.done) return;
    if (game.held() && kind !== 'match') return;
    const token = { stop: false, kind }, mark = game.mark(kind);
    run.current = token;
    frozen.current = game.rev;
    setMenu(null); setErr(''); setRunning({ kind, long: mark.long });
    try {
      if (!mark.long) {
        for (;;) {
          const seq0 = game.seq, r = game.tick(mark);
          if (r.ev && game.seq !== seq0) await showBall(r.ev, token); else refresh();
          if (r.stop || token.stop || !alive.current) break;
        }
      } else {
        const per = PER_FRAME[fmt];
        for (;;) {
          let stop = false;
          for (let i = 0; i < per && !stop; i++) stop = game.tick(mark).stop;
          refresh();
          if (stop || token.stop || !alive.current) break;
          await nextFrame();
        }
      }
    } catch (e) { if (alive.current) setErr(String((e && e.message) || e)); }
    run.current = null;
    saveGame(game);
    const then = alive.current && !game.match.done ? token.then : null;
    if (alive.current) { setRunning(null); if (mark.long) setAnim(null); refresh(); }
    if (then) goRef.current(then);
  }, [game, fmt]);
  goRef.current = go;
  const stop = () => { if (run.current) run.current.stop = true; };
  useEffect(() => { if (paused) stop(); }, [paused]);

  const act = (fn) => { if (run.current) return; fn(); refresh(); saveGame(game); };
  const pickMan = (x) => act(() => game.setPick(x));

  // ------------------------------------------------------------ forecasts
  const busyLong = !!(running && running.long);
  useEffect(() => {
    if (vm.done) { const r = game.match.result; setFc({ A: r.winner === 'A' ? 1 : 0, B: r.winner === 'B' ? 1 : 0, draw: r.by === 'draw' ? 1 : 0, tie: r.by === 'tie' ? 1 : 0, n: 0, done: true, final: true }); setFcx(null); shown.current = {}; return undefined; }
    if (busyLong || paused) return undefined;
    const state = game.match.snapshot(), seed = forecastSeed(game.cfg.seed, vm.clock), ids = [];
    // A forecast is shown twice at most: once part-way, when enough futures are in for it to be within a point or two
    // of where it will end, and once finished. Shown any sooner it would say one thing and then another, and the bar
    // would twitch after every ball. Until the finished one is in, the figures on the board are dimmed.
    const take = (key, set) => {
      let part = false;
      return (s, done, e) => {
        if (!alive.current || e || !s) return;
        if (!done && (part || s.n < PART[fmt] * LIVE_N[fmt])) return;
        part = true;
        const v = { ...s, done, rev: vm.rev };
        shown.current[key] = v; set(v);
        // counted in full: where the story has a point for this moment, it is this figure and no other
        if (done && key === 'fc' && game.noteLive(s)) setHistRev((n) => n + 1);
      };
    };
    const have = shown.current.fc;
    if (have && have.done && have.rev === vm.rev) { if (game.noteLive(have)) setHistRev((n) => n + 1); }      // counted already, at the toss
    else ids.push(oracle.ask(D, state, { n: LIVE_N[fmt], prio: 10, seed }, take('fc', setFc)));
    if (xray) ids.push(oracle.ask(D, state, { n: LIVE_N[fmt], xray: true, prio: 9, seed: seed ^ 0x5bd1e995 }, take('fcx', setFcx))); else { setFcx(null); delete shown.current.fcx; }
    return () => ids.forEach((id) => oracle.cancel(id));
  }, [vm.rev, xray, busyLong, paused]);
  // the story so far: one forecast for each state the game left behind, a few at a time in the background
  useEffect(() => {
    const pump = () => {
      if (histJob.current || !alive.current || paused) return;
      const snap = game.nextSnap();
      if (!snap) return;
      histJob.current = oracle.ask(D, snap.state, { n: HIST_N[fmt], prio: 1, seed: forecastSeed(game.cfg.seed, snap.x) }, (s, done, e) => {
        if (!done) return;
        histJob.current = null;
        const at = game.snaps.indexOf(snap);
        if (at >= 0) game.snaps.splice(at, 1);
        if (s && !e) game.record(snap.x, s);
        if (alive.current) { setHistRev((n) => n + 1); pump(); }
      });
    };
    pump();
  }, [vm.rev, paused]);
  useEffect(() => () => { if (histJob.current) { oracle.cancel(histJob.current); histJob.current = null; } }, []);

  // ------------------------------------------------------------ keys
  useEffect(() => {
    const key = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || sheet) return;
      const t = e.target, tag = t && t.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (tag === 'BUTTON' && (e.key === ' ' || e.key === 'Enter'))) return;
      const k = e.key.toLowerCase();
      if (k === 'escape') { if (menu) setMenu(null); else stop(); return; }
      if (run.current && run.current.kind !== 'ball') { if (k === ' ') { e.preventDefault(); stop(); } return; }
      if (k === ' ' || k === 'b') { e.preventDefault(); go('ball'); } else if (k === 'o' || k === 'enter') { e.preventDefault(); go('over'); } else if (k === 'w') go('wicket'); else if (k === 'i') go('innings');
      else if (k === 'x') setPrefs({ xray: !xr.current });
      else if (/^[1-9]$/.test(k) && game.need && game.isUser(game.need.side) && game.need.what === 'bowler') { const r = game.bowlerSheet().filter((x) => x.usual || x.started || x.isPick)[Number(k) - 1]; if (r && !r.bar) pickMan(r.j); }
      else if (/^[1-9]$/.test(k) && game.need && game.isUser(game.need.side) && game.need.what === 'batter') { const r = game.batterSheet()[Number(k) - 1]; if (r) pickMan(r.m); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [go, sheet, menu]);

  const names = { A: vm.teams[0].short, B: vm.teams[1].short };
  const panelRev = busyLong ? frozen.current : vm.rev;
  if (!busyLong) frozen.current = vm.rev;
  const venue = data.venueOf(D, game.cfg.ground.venue), mode = data.modeOf(game.cfg.mode);
  const where = venue ? venue.name : (game.cfg.ground.country ? `In ${game.cfg.ground.country}` : 'Neutral ground');
  const lvl = fmt === 't20' ? data.envLabel(D, game.cfg.env) : '', comp = data.compOf(D, game.cfg.mode);
  const what = fmt !== 't20' ? mode.long : mode.id === 'ipl' ? lvl : mode.id === 't20i' ? (comp && comp.env === game.cfg.env ? 'T20 International' : `T20I at ${lvl} level`) : `${lvl} level`;
  const css = { '--ck-a': colors.A, '--ck-b': colors.B, '--ck-a-ink': colors.inkA, '--ck-b-ink': colors.inkB };
  // the title's second line on a phone when the scoreboard is out of sight: the score, the last ball and the batting
  // side's chance, in that order of need (what does not fit is left off whole, never cut)
  const whatShort = fmt !== 't20' ? mode.name : mode.id === 'ipl' ? lvl : mode.name;
  const batT = vm.teams.find((t) => t.batting), liveInn = batT ? (batT.sup.find((x) => x.live) || batT.inns.find((x) => x.live)) : null;
  const shL = fc && !vm.done ? V.shares(fc) : null;
  const liveLine = vm.done ? html`<span class="live"><span><b>${V.resultText(D, game.match, true)}</b></span></span>`
    : liveInn ? html`<span class="live" aria-label=${`${batT.short} ${liveInn.score} for ${liveInn.wk} after ${liveInn.overs} overs`}>
        <span><b>${batT.short} ${liveInn.score}/${liveInn.wk}</b> (${liveInn.overs})</span>
        ${vm.draw ? html`<${Tok} s=${vm.draw.tok} fresh=${!!(anim && anim.phase === 'land')} />` : null}
        ${shL ? html`<span>win ${shL[batT.side]}</span>` : null}
      </span>` : null;

  // On a desktop the left column (scoreboard and crease) has to fit the window with the dock under it. It is measured
  // after every render and closed up a step at a time (four at most) until it does. A step taken is kept, so the board does not grow
  // and shrink as the dock does; a new window size or a change of X-ray starts the count again.
  const root = useRef(null), left = useRef(null), body = useRef(null), right = useRef(null), dz = useRef({ n: 0, key: '' });
  useEffect(() => {
    const el = left.current && left.current.querySelector('.ck-teams');
    if (!el || typeof IntersectionObserver !== 'function') return undefined;
    const io = new IntersectionObserver((es) => { const e = es[es.length - 1]; setAway(e.intersectionRatio < 0.6); }, { threshold: [0, 0.6, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // a panel opens at its top, whatever was being read in the last one
  const pickTab = (id) => {
    setTab(id);
    for (const r of [body, right]) if (r.current) r.current.scrollTop = 0;
  };
  const fit = useCallback((again) => {
    const R = root.current, L = left.current;
    if (!R || !L) return;
    const set = (n) => { for (let i = 1; i <= 4; i++) R.classList.toggle(`dz${i}`, n >= i); };
    let wide = false;
    try { wide = window.matchMedia('(min-width: 900px)').matches; } catch { /* no window to measure */ }
    let n = !wide || again ? 0 : dz.current.n;
    set(n);
    if (wide && !R.classList.contains('ended')) while (n < 4 && L.scrollHeight - L.clientHeight > 1) set(++n);
    dz.current.n = n;
  }, []);
  useLayoutEffect(() => { const key = `${xray}|${vm.done}`, again = dz.current.key !== key; dz.current.key = key; fit(again); });
  useEffect(() => {
    let raf = 0;
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => fit(true)); };
    window.addEventListener('resize', on);
    try { if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (alive.current) fit(true); }); } catch { /* fonts are what they are */ }
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', on); };
  }, [fit]);

  return html`
    <div class=${cx('ckm', vm.done && 'ended', `t-${tab}`, away && 'away')} style=${css} ref=${root}>
      <div class="ckm-top">
        <button class="ck-icon-btn" onClick=${onExit} aria-label="Leave the match (it is saved)" title="Leave the match (it is saved)"><${I.left} /></button>
        <div class="where">
          <b><span class="full">${vm.teams[0].name} v ${vm.teams[1].name}</span><span class="short">${vm.teams[0].short} v ${vm.teams[1].short}</span><span class="what"> · ${whatShort}</span></b>
          <span class="sub" title=${`${what} · ${where}`}><span class="what">${what} · </span>${where.split(', ').map((x, i) => html`<span>${i ? ', ' : ''}${x}</span>`)}</span>
          ${liveLine}
        </div>
        ${extra}
        <button class="ck-xray" aria-pressed=${xray ? 'true' : 'false'} onClick=${() => setPrefs({ xray: !xray })} title="X-ray: show the draws the model keeps hidden (how the match, each innings, each spell and each batter are going against expectation)"><${I.eye} />X-ray</button>
        <button class="ck-icon-btn" aria-label="Match options" aria-expanded=${menu === 'more' ? 'true' : 'false'} onClick=${() => setMenu(menu === 'more' ? null : 'more')}><${I.more} /></button>
        ${menu === 'more' ? html`<${MoreMenu} game=${game} vm=${vm} onClose=${() => setMenu(null)} act=${act} onExit=${onExit} onNew=${onNew} />` : null}
      </div>
      <div class="ckm-tabs">
        <div class="ck-tabs" role="tablist" aria-label="Match panels">${TABS.map(([id, label, small]) => html`<button role="tab" aria-selected=${tab === id ? 'true' : 'false'} aria-pressed=${tab === id ? 'true' : 'false'} onClick=${() => pickTab(id)}>${id === 'fc' && vm.done ? 'Story' : small ? html`<span class="lg">${label}</span><span class="sm">${small}</span>` : label}</button>`)}</div>
      </div>
      <div class="ckm-body" ref=${body}>
        <div class="ckm-left" ref=${left}>
          <${Board} vm=${vm} anim=${anim} fc=${fc} fcx=${fcx} xray=${xray} colors=${colors} game=${game} speed=${speed} busy=${busyLong} split=${!!prefs.split} setSplit=${(v) => setPrefs({ split: !!v })} />
          ${vm.crease ? html`<${Crease} vm=${vm} game=${game} anim=${anim} />` : null}
          ${vm.done ? html`<${Brief} game=${game} colors=${colors} /><${DayCard} game=${game} xray=${true} done=${true} />` : null}
        </div>
        <div class="ckm-right" ref=${right}>
          <div class=${cx('ck-panel', busyLong && 'held')}>
            ${tab === 'live' ? html`<${LivePanel} game=${game} rev=${panelRev} colors=${colors} />` : null}
            ${tab === 'card' ? html`<${CardPanel} game=${game} rev=${panelRev} colors=${colors} />` : null}
            ${tab === 'why' ? html`<${WhyPanel} game=${game} rev=${panelRev} xray=${xray} colors=${colors} setXray=${(v) => setPrefs({ xray: v })} />` : null}
            ${tab === 'fc' ? html`<${ForecastPanel} game=${game} rev=${panelRev} histRev=${histRev} fc=${fc} fcx=${fcx} xray=${xray} colors=${colors} names=${names} liveN=${LIVE_N[fmt]} onTrust=${card ? () => setSheet('trust') : null} verdict=${card && verdictOf(card) ? verdictOf(card).short : null} />` : null}
          </div>
        </div>
      </div>
      <div class="ckm-dock">
        ${err ? html`<div class="err" role="alert">${err}</div>` : null}
        <${Dock} vm=${vm} game=${game} running=${running} speed=${speed} setSpeed=${(v) => setPrefs({ speed: v })} go=${go} stop=${stop} act=${act} pickMan=${pickMan}
          menu=${menu} setMenu=${setMenu} openCompare=${() => setSheet('bowlers')} onAgain=${onAgain} onNew=${onNew} onExit=${onExit} />
      </div>
      ${sheet === 'bowlers' ? html`<${BowlerSheet} game=${game} vm=${vm} onPick=${(j) => { pickMan(j); }} onClose=${() => setSheet(null)} />` : null}
      ${sheet === 'trust' && card ? html`<${Sheet} title=${`How far to trust the ${FORMAT_NAMES[fmt]} model`} wide=${true} onClose=${() => setSheet(null)}>
        <p class="ck-rc-intro">The model's own account of itself, on matches it had not seen when it priced them. The words and figures are from the method note its build writes. Where the page adds a reading of its own, it says so.</p>
        <${ReportBody} card=${card} fmt=${fmt} />
      <//>` : null}
    </div>`;
}

// ---------------------------------------------------------------- the scoreboard
function Score({ inn, big }) {
  return html`<span class=${cx(big && 'lg')}>${inn.score}${inn.out ? '' : html`<span class="w">/${inn.wk}</span>`}${inn.dec ? html`<span class="w"> dec</span>` : ''}</span>`;
}
function TeamRow({ t, color, ink, sup }) {
  const live = t.inns.find((x) => x.live), supLive = t.sup.find((x) => x.live), cur = supLive || live, past = t.inns.filter((x) => x !== cur);
  return html`
    <div class=${cx('ck-team', (cur || t.batting || t.won) && 'live', t.won && 'won')}>
      <${Badge} short=${t.short} bg=${color} fg=${ink} />
      <span class="nm">${t.name}${t.user ? html` <span class="you">you</span>` : null}</span>
      ${cur || t.inns.length ? html`
        <span class="scov">
          <span class="sc">
            ${cur ? html`${past.length ? html`<span class="prev">${past.map((x, i) => html`${i ? ' & ' : ''}<${Score} inn=${x} />`)}${supLive ? '' : ' &'}</span>` : null}<${Score} inn=${cur} big=${true} />`
              : t.inns.map((x, i) => html`${i ? html`<span class="amp"> & </span>` : ''}<${Score} inn=${x} />`)}
          </span>
          <span class="ov">${cur ? `${cur.overs} ov` : (t.inns.length === 1 ? `${t.inns[0].overs} ov` : '')}</span>
        </span>`
        : html`<span class="yet">${sup ? '' : 'yet to bat'}</span>`}
    </div>`;
}
function WinBar({ fc, fcx, xray, names, hasDraw, busy, rev }) {
  if (!fc) return html`<div class="ck-win wait" aria-label="Working out the forecast"><div class="lab"><span>Forecast</span><span class="mid">playing the match out…</span><span></span></div><div class="bar"><i style="flex:1"></i></div></div>`;
  const sh = V.shares(fc), shx = fcx ? V.shares(fcx) : null, midName = hasDraw ? 'draw' : 'tie';
  const bar = (f) => html`<div class="bar" aria-hidden="true"><i class="a" style=${{ flexGrow: Math.max(f.A, 0.0001) }}></i>${f.draw + f.tie > 0.004 ? html`<i class="d" style=${{ flexGrow: f.draw + f.tie }}></i>` : null}<i class="b" style=${{ flexGrow: Math.max(f.B, 0.0001) }}></i></div>`;
  // the figures are firm when they are a finished count of this very moment; until then they are shown dimmed
  const firm = !!fc.final || (!!fc.done && fc.rev === rev);
  return html`
    <div class=${cx('ck-win', busy && 'stale', !firm && 'part')} role="group" aria-label=${`Forecast: ${names.A} ${sh.A}, ${names.B} ${sh.B}${hasDraw || sh.hasMid ? `, ${midName} ${sh.mid}` : ''}`}>
      <div class="lab"><span><b>${names.A} ${sh.A}</b></span>
        <span class="mid">${fc.final ? 'Result' : (hasDraw || sh.hasMid ? `${midName} ${sh.mid}` : 'win chance')}</span>
        <span><b>${names.B} ${sh.B}</b></span></div>
      ${bar(fc)}
      ${xray && fcx ? html`<div class="lab x"><span>${shx.A}</span><span class="mid">knowing the day's hidden draws${hasDraw ? `, draw ${shx.mid}` : ''}</span><span>${shx.B}</span></div>${bar(fcx)}` : null}
    </div>`;
}
const KEY = ['Dot', '1', '2', '3', '4', '6', 'Wkt', 'Extra'];
/** The strip: one band for each kind of outcome, as wide as its chance, and the draw as a point on it.
    It is in one of three states. A ball being bowled: its own chances, the marker sliding to the draw and the result
    declared as it comes to rest. At rest with a ball to come: that ball's chances, and above them, in small, the last
    ball as it fell, so that the sentence about the last draw sits on the chances that draw was made against. At rest
    with nobody to face (a new batter is awaited, or the innings is over): the last ball stays as it fell, marker and all. */
function NextBall({ vm, anim, speed, split, setSplit }) {
  const showing = !!anim && (anim.phase === 'slide' || anim.phase === 'land'), land = showing && anim.phase === 'land';
  const held = !showing && !vm.next && !!vm.draw;
  const src = showing ? anim : (vm.next || (held ? { p: vm.draw.all, raw: vm.draw.raw, fig: vm.draw.fig } : null));
  const lane = useRef(null), flagEl = useRef(null), [fw, setFw] = useState(0);
  const flag = land ? anim.flag : held ? { tone: vm.draw.text.tone, text: vm.draw.text.flag } : null;
  // the result's tag is centred on the marker, and moved only as far as keeps it on the strip
  useLayoutEffect(() => { const el = flagEl.current; if (el) { const w = el.offsetWidth; if (w && w !== fw) setFw(w); } });
  if (!src) return null;
  const p = src.p, fig = src.fig, e = vm.next ? vm.next.e : null;
  const pinX = showing ? anim.x : vm.draw ? vm.draw.x : (anim ? anim.x : 0), lit = land ? anim.seg : held ? vm.draw.seg : -1;
  const last = !showing && !held && vm.draw ? vm.draw : null;
  const S = SPEEDS[speed], parts = split ? V.bandSplit(src.raw, fig) : null;
  // where the marker stands on a band's own label, the label gives way: the tag above says what the band is
  let clash = false;
  if (lit >= 0) { let c0 = 0; for (let i = 0; i < lit; i++) c0 += p[i]; clash = Math.abs(pinX - (c0 + p[lit] / 2)) * (lane.current ? lane.current.clientWidth : 330) < 10; }
  const what = showing ? 'ball being bowled' : held ? 'last ball' : 'next ball';
  return html`
    <div class=${cx('ck-next', held && 'held')} style=${{ '--slide': `${showing ? anim.ms : 0}ms`, '--morph': `${Math.min(320, S.slide)}ms` }}>
      <div class="ck-next-h">
        <span class="k">${showing ? 'This ball' : held ? 'Last ball' : 'Next ball'}</span>
        <span class="pairs">${showing && anim.who ? html`<span class="pair">${anim.who}</span>` : vm.next ? html`<span class="pair">${vm.next.bowl} to ${vm.next.stk}</span>${vm.next.pending ? html`<span class="pend"> · ${vm.picked ? 'your pick' : 'the model\'s pick so far'}</span>` : ''}` : held ? html`<span class="pair">${vm.draw.who}</span>` : ''}</span>
        ${e && !showing ? html`<span class="exp" title="What the model expects from this ball"><b>${e.runs.toFixed(2)}</b> runs<span class="wk"> · <b>${fig[6].t}%</b> wicket</span></span>` : null}
      </div>
      <div class="ck-lane" ref=${lane}>
        ${showing || held ? null : last ? html`
          <p class="ck-roll" key=${`r${vm.seq}`}><span class="o">Last ball: <b>${last.text.flag}</b></span><span class="t"><span class="lg"> · the draw fell at <b>${(last.x * 100).toFixed(1)}%</b>, in the ${V.SHOW[last.seg].label} band (${last.fig[last.seg].t}% wide)</span><span class="sm"> · draw at <b>${(last.x * 100).toFixed(1)}%</b> · ${V.SHOW[last.seg].label} band ${last.fig[last.seg].t}%</span></span></p>
          <div class="ck-mini" key=${`m${vm.seq}`} aria-hidden="true">${V.SHOW.map((b, i) => html`<i class=${cx(i === last.seg && 'on')} style=${{ width: `${(last.all[i] * 100).toFixed(3)}%`, '--c': `var(--ck-o-${b.key})` }}></i>`)}<u style=${{ left: `${(last.x * 100).toFixed(3)}%` }}></u></div>`
          : html`<p class="ck-roll first">Each band is one kind of outcome, as wide as its chance.<span class="x2"> The draw is one point on the line.</span></p>`}
        <div class=${cx('ck-pin', !(showing || held) && 'none')} style=${{ left: `${(pinX * 100).toFixed(3)}%` }} aria-hidden="true"><span class="stem"></span></div>
        ${flag ? html`<span ref=${flagEl} class=${cx('ck-flag', `t-${flag.tone}`, land && 'pop')} style=${{ '--x': `${(pinX * 100).toFixed(3)}%`, '--fw': `${fw || Math.round(flag.text.length * 7.6 + 14)}px` }}>${flag.text}</span>` : null}
      </div>
      <div class="ck-odds" role="img" aria-label=${`Chances for the ${what}: ${V.SHOW.map((b, i) => `${b.label} ${fig[i].t}%`).join(', ')}`}>
        ${V.SHOW.map((b, i) => html`<div key=${b.key} class=${cx('ck-seg', lit === i && (land ? 'hit' : 'lit'), lit === i && clash && 'nolab')} style=${{ width: `${(p[i] * 100).toFixed(3)}%`, '--c': `var(--ck-o-${b.key})`, '--t': `var(--ck-t-${b.key})` }}><i><span>${b.short}</span></i></div>`)}
      </div>
      <div class="ck-key">
        ${V.SHOW.map((b, i) => {
          const body = html`<span class="n">${KEY[i]}</span><span class="p">${fig[i].t}<small>%</small></span>`, c = { '--c': `var(--ck-o-${b.key})` };
          return b.cls.length > 1
            ? html`<button key=${b.key} class=${cx('more', lit === i && 'hit')} style=${c} aria-expanded=${split ? 'true' : 'false'} aria-label=${`${b.label} ${fig[i].t}%: ${split ? 'hide' : 'show'} the outcomes inside it`} onClick=${() => setSplit(!split)}>${body}</button>`
            : html`<div key=${b.key} class=${cx(lit === i && 'hit')} style=${c} aria-hidden="true">${body}</div>`;
        })}
      </div>
      ${parts ? html`<div class="ck-split">
        ${parts.map((b) => html`<p key=${b.key}><i style=${{ '--c': `var(--ck-o-${b.key})` }}></i><b>${b.label} ${b.t}%</b> = ${b.parts.map((x, k) => html`${k ? ' + ' : ''}${x.name} <b>${x.t}%</b>`)}</p>`)}
        ${vm.lost ? html`<p class="n">The strip has eight bands for the model's eleven outcomes. A wide or a no-ball gets a second draw, for the runs it goes for and for a wicket: ${[vm.lost.wide ? `1 wide in ${vm.lost.wide.toLocaleString('en')}` : '', vm.lost.noball ? `1 no-ball in ${vm.lost.noball.toLocaleString('en')}` : ''].filter(Boolean).join(', ')}.</p>` : null}
      </div>` : null}
    </div>`;
}
function Board({ vm, anim, fc, fcx, xray, colors, game, speed, busy, split, setSplit }) {
  const hasDraw = game.D.P.isTest, names = { A: vm.teams[0].short, B: vm.teams[1].short };
  const sup = vm.sup || vm.teams.some((t) => t.sup.length);
  return html`
    <section class=${cx('ck-board', hasDraw && 'long')} aria-label="Scoreboard">
      <div class="ck-teams">
        <${TeamRow} t=${vm.teams[0]} color=${colors.A} ink=${colors.inkA} sup=${sup} />
        <${TeamRow} t=${vm.teams[1]} color=${colors.B} ink=${colors.inkB} sup=${sup} />
      </div>
      ${vm.done ? html`<div class="ck-final"><h2>${vm.result}</h2></div>` : html`<div class="ck-sit"><b>${vm.sit.head}</b><span class="sp"></span><span>${vm.sit.tail}</span></div>`}
      ${!vm.done ? html`<${WinBar} fc=${fc} fcx=${fcx} xray=${xray} names=${names} hasDraw=${hasDraw} busy=${busy} rev=${vm.rev} /><${NextBall} vm=${vm} anim=${busy ? null : anim} speed=${speed} split=${split} setSplit=${setSplit} />` : null}
    </section>`;
}

/** the finished match in a few lines: the best two with bat and ball in every innings */
function Brief({ game, colors }) {
  const rows = useMemo(() => V.matchSummary(game.D, game.match), [game.rev]), sup = game.match.innings.filter((x) => x.sup);
  return html`
    <section class="ck-crease ck-brief" aria-label="The match in brief">
      <div class="hd"><span class="ck-kicker">The match in brief</span></div>
      ${rows.map((r) => html`
        <div class="inn" key=${r.k}>
          <div class="h"><i style=${{ background: colors[r.side] }}></i><b>${r.short} ${r.score}</b><span>${r.allOut ? 'all out, ' : ''}${r.overs} overs</span></div>
          <div class="two">
            <div>${r.bat.map((b) => html`<span><span class="n">${b.short}</span><b>${b.runs}${b.out ? '' : '*'}</b> (${b.bf})</span>`)}</div>
            <div>${r.bowl.map((b) => html`<span><span class="n">${b.short}</span><b>${b.wk}/${b.runs}</b> (${V.oversShort(b.balls)})</span>`)}</div>
          </div>
        </div>`)}
      ${sup.length ? html`<div class="inn sup"><div class="h"><b>Super over</b><span>${sup.map((x) => `${V.teamOf(game.D, game.match, x.bat).short} ${x.score}/${x.wk}`).join(' · ')}</span></div></div>` : null}
    </section>`;
}

// ---------------------------------------------------------------- the two at the crease, and the bowler
function Pips({ s }) {
  return html`<span class="ck-pips" title=${`The model's step for balls faced: ${s.step + 1} of ${s.steps}`}>${Array.from({ length: s.steps }, (_, i) => html`<i class=${cx(i <= s.step && (s.early ? 'e' : 'f'))}></i>`)}</span>`;
}
function Crease({ vm, game, anim }) {
  const c = vm.crease, D = game.D, m = game.match, I = m.cur;
  if (!c || !I) return null;
  const pend = !c.bowler && vm.pick != null && vm.need && vm.need.what === 'bowler' ? V.bowlerLine(D, m, I, vm.pick) : null, bw = c.bowler || pend;
  const fresh = !!(anim && anim.phase === 'land');
  return html`
    <section class="ck-crease" aria-label="At the crease">
      <div class="hd"><span class="ck-kicker">${c.phase}${vm.sup ? '' : ` · over ${c.over + 1}`}${c.free ? ' · free hit' : ''}</span><span class="sp"></span><span class="x">Stand <b>${c.part.runs}</b> (${c.part.balls})</span></div>
      ${c.men.map((b) => html`
        <div class=${cx('ck-bat', b.onStrike && 'on')} key=${b.m}>
          <i class="mk" aria-hidden="true"></i><span class="nm">${b.name}${b.onStrike ? html`<span class="sr"> (on strike)</span>` : ''}</span>
          <span class="rb">${b.runs}<small>(${b.bf})</small></span>
          <span class="sub"><${Pips} s=${b.settled} /><span class="st">${b.settled.early ? (b.bf ? `new, ${b.settled.text} in` : 'new at the crease') : `in for ${b.settled.text}`}</span>${b.bf ? html`<span class="ck-tally"><span class="x46">${b.f4}×4 ${b.s6}×6</span><span class="sr-rate"><span class="x46"> · </span>SR ${b.sr.toFixed(0)}</span></span>` : null}</span>
        </div>`)}
      ${bw ? html`
        <div class=${cx('ck-bowl', pend && 'pend')}>
          <span class="nm">${bw.name}${pend ? html`<span class="ck-tag" style="margin-left:8px">to bowl</span>` : ''}</span><span class="fig">${bw.balls ? `${V.oversShort(bw.balls)}-${bw.maidens}-${bw.runs}-${bw.wk}` : pend ? '' : html`<small>yet to bowl</small>`}</span>
          <span class="sub"><span>${bw.kind || (bw.spin ? 'Spin' : 'Pace')}</span>${c.bowler ? html`<${Tokens} list=${c.tokens} fresh=${fresh} ghost=${Math.max(0, 6 - c.ball)} />` : null}<span class="sp"></span>${bw.balls ? html`<span>econ ${bw.econ.toFixed(2)}</span>` : null}</span>
        </div>` : null}
      ${vm.need && vm.need.what === 'batter' ? html`<div class="ck-nextin"><span>${vm.wkts} down. <b>Your call:</b> who comes in?</span></div>`
        : vm.nextIn ? html`<div class="ck-nextin"><span>Due in next: <b>${vm.nextIn.name}</b></span><span class="sp"></span>${vm.order && vm.nextIn.n > 1 ? html`<span>your call when a wicket falls</span>` : null}</div>` : null}
    </section>`;
}

// ---------------------------------------------------------------- what the captain can do now
/** a chance in whole per cent, never rounded to nothing or to a certainty */
const pcw = (p) => (p >= 0.995 ? '>99%' : p < 0.005 ? '<1%' : pc(p, 0));
/** how many columns a set of choices takes so that its rows come out even: seven men are four and three, never six and one */
const colsFor = (n, max) => Math.max(Math.min(3, max), Math.ceil(n / Math.ceil(n / max)));
function Dock({ vm, game, running, speed, setSpeed, go, stop, act, pickMan, menu, setMenu, openCompare, onAgain, onNew }) {
  const D = game.D, fmt = D.fmt;
  if (vm.done) {
    return html`<div class="ck-go">
      <button class="btn" onClick=${onAgain} title="The same sides with the same seed: the same hidden draws, as far as the same choices are made">Replay this day</button>
      <button class="btn quiet" onClick=${onNew}>New match</button>
    </div>`;
  }
  const one = !!running && running.kind === 'ball', busy = !!running && !one;
  if (!busy && vm.need && vm.need.what === 'followon') {
    const t = V.teamOf(D, game.match, vm.need.side);
    return html`<div class="ck-prompt" role="group" aria-label="Follow-on">
      <b>${t.name} lead by ${vm.need.lead}. Enforce the follow-on?</b>
      <p>The model's captains enforce it <b>${pcw(vm.need.p)}</b> of the time from here, going by the lead, how long the bowlers have just been in the field and how much of the match is left. This time its captain would <b>${vm.need.model ? 'enforce it' : 'bat again'}</b>.</p>
      ${vm.mine ? html`<div class="acts"><button class="btn" onClick=${() => act(() => game.followOn(true))}>Enforce it</button><button class="btn quiet" onClick=${() => act(() => game.followOn(false))}>Bat again</button></div>`
        : html`<div class="acts"><button class="btn" onClick=${() => act(() => game.autoDecide())}>See what they do</button></div>`}
    </div>`;
  }
  if (!busy && vm.need && vm.need.what === 'declare') {
    const t = V.teamOf(D, game.match, vm.need.side), d = vm.decl || {};
    const why = [d.fell ? 'a wicket has just fallen' : '', d.hundred ? `${d.hundred} has just reached his hundred` : ''].filter(Boolean);
    const where = vm.inn === 1 ? '' : vm.lead === 0 ? ', scores level' : `, ${Math.abs(vm.lead)} ${vm.lead > 0 ? 'ahead' : 'behind'}`;
    return html`<div class="ck-prompt" role="group" aria-label="Declaration">
      <b>The model's captain would declare here</b>
      <p>${t.short} are ${vm.score}${where}. At the end of an over like this one he calls them in <b>${pcw(vm.need.p)}</b> of the time, and this time the dice say he does.${why.length ? ` ${why.join(' and ').replace(/^./, (c) => c.toUpperCase())}: captains declare more readily then.` : ''} You are asked once an innings.</p>
      <div class="acts"><button class="btn" onClick=${() => act(() => game.declare())}>Declare at ${vm.score}</button><button class="btn quiet" onClick=${() => act(() => game.batOn())}>Bat on</button></div>
    </div>`;
  }
  // The captain's own men. They are asked for when a choice is due; a wide screen keeps them in view between choices
  // too (the attack while his side bowls, the men to come while it bats), so the dock is one height all innings long.
  const mode = !busy && vm.mineBowl ? 'bowl' : !busy && vm.mineBat ? 'bat' : vm.capBowl ? 'attack' : vm.capBat ? 'tocome' : null;
  const rows = mode === 'bowl' || mode === 'attack' ? game.bowlerSheet().filter((r) => r.usual || r.started || r.isPick) : null;
  const men = mode === 'bat' ? game.batterSheet() : mode === 'tocome' ? game.toCome() : null;
  const list = rows || men || [], idle = mode === 'attack' || mode === 'tocome';
  const grid = { '--cols': colsFor(list.length || 1, 4), '--cols-w': colsFor(list.length || 1, 5), '--cols-n': colsFor(list.length || 1, 3) };
  const steps = STEPS[fmt].slice(2);
  const bar = (p) => html`<span class="pb" aria-hidden="true"><i style=${{ width: `${Math.max(0, Math.min(1, p)) * 100}%` }}></i></span>`;
  const figs = (r) => (r.balls ? `${V.oversShort(r.balls)}-${r.maidens}-${r.runs}-${r.wk}` : '');
  const left = (r) => (r.left != null ? html`${r.left}<span class="lw"> left</span>` : '');
  const nm = (r) => cx('n', r.short.length > 10 ? 'xxl' : r.short.length > 9 ? 'xl' : r.short.length > 8 && 'long');
  const hand = (r) => (r.hand === 'L' ? 'LHB' : 'RHB');
  const rate = (r) => (r.ba ? (fmt === 't20' ? `SR ${r.ba[1].toFixed(0)}` : `avg ${r.ba[0].toFixed(1)}`) : (r.rated ? '' : 'unrated'));
  const now = rows ? rows.find((r) => r.on) : null;
  // (a short window says the same in fewer words, on the question's own line)
  const legend = html`<span class="lg"><i class="ck-mdot"></i>the model captain's draw this ${mode === 'bat' ? 'wicket' : 'over'} · % how often he ${mode === 'bat' ? 'sends each man in' : 'goes to each man'} here</span><span class="ls"><i class="ck-mdot"></i>model captain's draw · % his odds on each man</span>`;
  const panel = !mode || !list.length ? null : html`
    <div class=${cx('ck-ask', idle && 'idle')}>
      ${mode === 'bowl' ? html`<div class="q"><b>Over ${vm.over + 1}: who bowls?</b>${legend}<button class="ck-link" onClick=${openCompare}>Compare</button></div>` : null}
      ${mode === 'bat' ? html`<div class="q"><b>${vm.wkts} down: who comes in?</b>${vm.need.odds ? legend : html`<span class="lg">The model keeps to the order here: the next man in it comes in.</span><span class="ls">the model keeps to the order here</span>`}</div>` : null}
      ${mode === 'attack' ? html`<div class="q"><b>Your attack</b><span class="lg">${now ? `${now.short} is bowling over ${vm.over + 1}. ` : ''}You choose again when the over ends.</span><span class="ls">${now ? `${now.short} is bowling over ${vm.over + 1}` : 'you choose again when the over ends'}</span></div>` : null}
      ${mode === 'tocome' ? html`<div class="q"><b>To come</b><span class="lg">You choose who comes in when a wicket falls.</span><span class="ls">your call when a wicket falls</span></div>` : null}
      <div class="ck-bowlers" style=${grid} role=${idle ? 'group' : 'radiogroup'} aria-label=${mode === 'bowl' ? 'Bowler for the over' : mode === 'bat' ? 'Next batter' : mode === 'attack' ? 'Your attack' : 'The men to come'}>
        ${rows ? rows.map((r, i) => {
          const why = r.bar ? (r.bar === 'bowled the last over' ? 'just bowled' : /^has bowled his/.test(r.bar) ? 'bowled out' : r.bar) : '';
          const tip = `${r.name}, ${(r.kind || (r.spin ? 'spin' : 'pace')).toLowerCase()}, ${r.state.text}${figs(r) ? `, ${figs(r)}` : ''}`;
          if (idle) return html`<div key=${r.j} class=${cx('ck-bchip', r.on && 'on')} title=${tip}>
            <span class=${nm(r)}>${r.on ? html`<i class="now" aria-hidden="true"></i>` : null}${r.short}</span>
            <span class="f">${figs(r) || (D.P.cap ? '' : 'yet to bowl')}${r.on || r.left == null ? '' : html`${figs(r) ? ' · ' : ''}${left(r)}`}</span>
            ${bar(0)}
          </div>`;
          return html`<button key=${r.j} class="ck-bchip" role="radio" aria-checked=${r.isPick ? 'true' : 'false'} aria-pressed=${r.isPick ? 'true' : 'false'} disabled=${!!r.bar}
            title=${r.bar ? `${r.short} ${r.bar}` : `${tip}. The model's captain goes to him ${r.pct} of the time here.${i < 9 ? ` Key ${i + 1}.` : ''}`} onClick=${() => pickMan(r.j)}>
            <span class=${nm(r)}>${r.isModel ? html`<i class="ck-mdot" title="The model captain's draw this over"></i>` : null}${r.short}</span>
            <span class="f">${r.bar ? html`<span class="why">${why}</span>` : html`<b class="pct">${r.pct}</b> ${left(r) || (figs(r) ? `${V.oversShort(r.balls)} ov` : 'yet to bowl')}`}</span>${i < 9 && !r.bar ? html`<kbd aria-hidden="true">${i + 1}</kbd>` : null}
            ${bar(r.bar ? 0 : r.model)}
          </button>`;
        }) : men.map((r, i) => {
          const tip = `${r.name}, ${r.hand === 'L' ? 'left' : 'right'}-hand bat${r.isDue ? ', next in the order' : ''}${rate(r) ? `, ${rate(r)}` : ''}`;
          if (idle) return html`<div key=${r.m} class="ck-bchip" title=${tip}>
            <span class=${nm(r)}>${r.short}</span>
            <span class="f">${r.isDue ? html`<span class="due">due </span>` : ''}<span class="hd">${hand(r)}</span><span class="x">${rate(r) ? ` · ${rate(r)}` : ''}</span></span>
            ${bar(0)}
          </div>`;
          return html`<button key=${r.m} class="ck-bchip" role="radio" aria-checked=${r.isPick ? 'true' : 'false'} aria-pressed=${r.isPick ? 'true' : 'false'}
            title=${`${tip}${r.model != null ? `. The model's captain sends him in ${r.pct} of the time here.` : ''}${i < 9 ? ` Key ${i + 1}.` : ''}`} onClick=${() => pickMan(r.m)}>
            <span class=${nm(r)}>${r.isModel ? html`<i class="ck-mdot" title="The model captain's draw this wicket"></i>` : null}${r.short}</span>
            <span class="f">${r.model != null ? html`<b class="pct">${r.pct}</b> ` : ''}${r.isDue ? html`<span class="due">due </span>` : ''}<span class="hd">${hand(r)}</span><span class="x">${rate(r) ? ` · ${rate(r)}` : ''}</span></span>${i < 9 ? html`<kbd aria-hidden="true">${i + 1}</kbd>` : null}
            ${r.model != null ? bar(r.model) : bar(0)}
          </button>`;
        })}
      </div>
    </div>`;
  if (busy) {
    return html`${panel}<div class="ck-go"><button class="btn stop" onClick=${stop}>Stop</button><span class="ck-running">${running.long ? (running.kind === 'match' ? 'Playing it out: the model\'s captains make every call' : 'Skipping ahead: the model\'s captain picks your bowlers and batters') : (running.kind === 'over' ? 'Bowling the over' : 'Bowling')}</span></div>`;
  }
  return html`
    ${panel}
    ${vm.canDeclare && vm.declP >= 0.003 ? html`<div class="ck-decl"><span>${vm.inn === 1 ? `${vm.score} on the board` : vm.lead >= 0 ? `Lead of ${vm.lead}` : `${-vm.lead} behind`}. The model's captain would declare now <b>${pcw(vm.declP)}</b> of the time.</span><button class="ck-link" onClick=${() => { if (window.confirm(`Declare at ${vm.score}?`)) act(() => game.declare()); }}>Declare</button></div>` : null}
    <div class="ck-go">
      <button class="btn" onClick=${() => go('ball')} title="Bowl one ball (B or Space). Press again while it is in the air to hurry it.">Ball</button>
      <button class="btn quiet" onClick=${() => go('over')} title="Bowl the over (O or Enter)">Over</button>
      <button class="btn quiet narrow" aria-haspopup="menu" aria-expanded=${menu === 'skip' ? 'true' : 'false'} onClick=${() => setMenu(menu === 'skip' ? null : 'skip')}>Skip<${I.caret} /></button>
      <div class="ck-speed" role="group" aria-label="Speed of each ball">${Object.keys(SPEEDS).map((k) => html`<button aria-pressed=${speed === k ? 'true' : 'false'} onClick=${() => setSpeed(k)}>${SPEEDS[k].label}</button>`)}</div>
      ${menu === 'skip' ? html`<div class="ck-menu" role="menu">
        ${steps.map(([k, label]) => html`<button role="menuitem" onClick=${() => go(k)}>${label}</button>`)}
        <div class="nt">While you skip, the model's captain picks your bowlers and batting order.${fmt === 'test' ? ' A declaration or a follow-on still stops for your call, except on the way to the end of the match.' : ''}</div>
      </div>` : null}
    </div>`;
}

function MoreMenu({ game, vm, onClose, act, onExit, onNew }) {
  const D = game.D, hands = { ...HANDS, ...game.cfg.hands }, user = game.cfg.user;
  useEffect(() => {
    const out = (e) => { if (!e.target.closest || !e.target.closest('.ck-menu, [aria-expanded]')) onClose(); };
    window.addEventListener('pointerdown', out);
    return () => window.removeEventListener('pointerdown', out);
  }, []);
  return html`
    <div class="ck-menu top" role="menu">
      ${user !== 'none' ? html`
        <div class="rowsw"><div class="grow">I choose the bowlers<small>Off: the model's captain rotates them</small></div><${Switch} on=${!hands.bowl} onChange=${(v) => act(() => game.setHands({ bowl: !v }))} label="I choose the bowlers" /></div>
        <div class="rowsw"><div class="grow">I choose who comes in<small>${D.P.next ? 'Off: the model\'s captain sends them in' : 'Off: they come in as the order lists them'}</small></div><${Switch} on=${!hands.bat} onChange=${(v) => act(() => game.setHands({ bat: !v }))} label="I choose who comes in" /></div>
        ${D.fmt === 'test' ? html`<div class="rowsw"><div class="grow">I decide declarations<small>And whether to enforce the follow-on</small></div><${Switch} on=${!hands.declare} onChange=${(v) => act(() => game.setHands({ declare: !v }))} label="I decide declarations" /></div>` : null}
        <div class="sep"></div>` : null}
      ${vm.canDeclare ? html`<button role="menuitem" onClick=${() => { onClose(); if (window.confirm(`Declare at ${vm.score}?`)) act(() => game.declare()); }}>Declare at ${vm.score}</button><div class="sep"></div>` : null}
      <button role="menuitem" onClick=${onExit}>Save and leave</button>
      <button role="menuitem" onClick=${() => { if (vm.done || window.confirm('Leave this match unfinished and set up a new one?')) onNew(); }}>New match</button>
      <div class="nt">Seed ${game.cfg.seed}. The same seed and the same choices make the same match.</div>
    </div>`;
}

// ---------------------------------------------------------------- sheets
function BowlerSheet({ game, vm, onPick, onClose }) {
  const D = game.D, fmt = D.fmt, all = game.bowlerSheet(), F = data.FORMAT[fmt], Ic = game.match.cur, ph = Ic ? phaseOf(game.match.P, Ic.o, Ic.maxOvers) : 0;
  // the attack, and under a fold the rest of the eleven: a captain may turn to any of them, but the model has little or
  // nothing on how they bowl
  const [more, setMore] = useState(false);
  const main = all.filter((r) => r.usual || r.started || r.isPick), rest = all.filter((r) => main.indexOf(r) < 0), rows = more ? all : main;
  const bats = all.length && all[0].vs.length ? all[0].vs.map((v) => v.short) : [];
  const best = (k, lo) => { let b = null; for (const r of rows) if (!r.bar && r.vs[k]) { const v = r.vs[k]; if (b == null || (lo ? v.runs < b : v.wicket > b)) b = lo ? v.runs : v.wicket; } return b; };
  const lowR = [best(0, true), best(1, true)], hiW = [best(0, false), best(1, false)];
  const free = rows.filter((r) => !r.bar && r.usual), top = Math.max(0, ...free.map((r) => r.model)), topU = Math.max(0, ...free.map((r) => r.usual[ph] || 0));
  const usual = (q) => (fmt === 'test' ? `${Math.round(q)}%` : q >= 9.95 ? q.toFixed(0) : q.toFixed(1));
  return html`
    <${Sheet} title=${`Over ${vm.over + 1}: the bowlers`} onClose=${onClose} wide=${true} foot=${html`<button class="btn small" onClick=${onClose}>Done</button>`}>
      <p class="ck-foot" style="padding:0 2px 6px">One ball from each bowler to each batter as things stand: the runs the model expects and the chance of a wicket. The best figure in each column is in bold.</p>
      <details class="ck-prov" style="margin:0 0 8px"><summary><b>Now</b> and <b>usual</b> are the model's captain's. <span class="more"></span></summary>
        <p><b>Now</b> is how often he gives this over to each man. <b>Usual</b> is where he starts from: ${fmt === 'test' ? 'each man\'s share of the overs' : 'the overs each man usually bowls'} ${F.phases.map((x, i) => `${i === F.phases.length - 1 ? 'and ' : ''}${fmt === 'test' ? 'with the ' : 'in the '}${x.toLowerCase()} (${F.phaseShort[i]})`).join(', ')}. He then weighs who is in a spell, who has rested, who has taken wickets and who is batting. His choice is a draw from those odds, and the dot marks the man it fell on this over: often the likeliest man, and often not.</p></details>
      <div class="ck-cmp-wrap"><table class="ck-cmp">
        <thead><tr><th>Bowler</th>${bats.map((b) => html`<th colspan="2">to ${b}</th>`)}<th class="cap" colspan="2"><span class="ck-wide-only">The model's captain</span><span class="ck-narrow-only">Captain</span></th></tr>
          <tr class="units"><th></th>${bats.map(() => html`<th>runs</th><th>wicket</th>`)}<th>now</th><th class="plan">usual ${F.phases.map((x, i) => html`<span class=${cx(i === ph && 'on')} title=${x}>${F.phaseShort[i]}</span>`)}</th></tr></thead>
        <tbody>${rows.map((r) => {
          const pick = () => { if (!r.bar) onPick(r.j); }, cls = cx(r.isPick && 'sel', r.bar && 'bar');
          const figs = r.balls ? `${V.oversShort(r.balls)}-${r.maidens}-${r.runs}-${r.wk}` : '';
          const about = r.bar ? `${r.bar === 'bowled the last over' ? 'Bowled the last over' : r.bar.replace(/^./, (c) => c.toUpperCase())}${figs ? ` · ${figs}` : ''}`
            : !r.usual && !r.rated && !r.balls ? 'The model has none of his bowling: it gives him an ordinary bowler\'s figures'
            : [r.kind || (r.spin ? 'Spin' : 'Pace'), figs, r.state.text, r.rated ? '' : 'unrated'].filter(Boolean).join(' · ');
          return html`
          <tr key=${r.j} class=${cls} onClick=${pick}>
            <td><button class="nm" disabled=${!!r.bar} aria-pressed=${r.isPick ? 'true' : 'false'}>${r.isModel ? html`<i class="ck-mdot" title="The model captain's draw this over"></i>` : null}${r.short}</button></td>
            ${bats.map((_, k) => { const v = r.vs[k]; return v ? html`<td class=${cx(!r.bar && lowR[k] != null && v.runs.toFixed(2) === lowR[k].toFixed(2) && 'best')}>${v.runs.toFixed(2)}</td><td class=${cx(!r.bar && hiW[k] != null && pc(v.wicket) === pc(hiW[k]) && 'best')}>${pc(v.wicket)}</td>` : html`<td></td><td></td>`; })}
            <td class=${cx(!r.bar && r.usual && top > 0 && r.model === top && 'best')}>${r.bar || !r.usual ? '' : r.pct}</td>
            <td class="plan">${r.usual ? r.usual.map((q, i) => html`<span class=${cx(i === ph && 'on', i === ph && !r.bar && topU > 0 && q === topU && 'best', !q && 'z')}>${usual(q)}</span>`) : html`<span class="dim ck-wide-only">not in the attack</span>`}</td>
          </tr>
          <tr key=${`${r.j}s`} class=${cx('about', cls)} onClick=${pick}>
            <td colspan=${3 + 2 * bats.length}>${about}<span class="ck-narrow-only">${r.usual ? ` · usual ${r.usual.map((q, i) => `${F.phaseShort[i]} ${usual(q)}`).join(', ')}` : ''}</span></td>
          </tr>`; })}</tbody>
      </table></div>
      ${rest.length ? html`<button class="ck-link ck-cmp-more" aria-expanded=${more ? 'true' : 'false'} onClick=${() => setMore(!more)}>${more ? 'Show the attack only' : `Show the other ${rest.length === 1 ? 'man' : rest.length} in the side`}</button>` : null}
    <//>`;
}

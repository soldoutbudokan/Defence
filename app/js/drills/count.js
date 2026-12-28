// Card counting trainer: running count, true count, deck countdown, basic
// strategy, deviations. Each stage unlocks the next once it is solid.

import { html, useState, useMemo, useEffect, useLayoutEffect, useRef, cx } from '../ui/h.js';
import { I } from '../ui/icons.js';
import * as model from '../core/model.js';
import * as B from '../core/blackjack.js';
import { mulberry32 } from '../core/rng.js';
import { accuracy, levelOf } from '../core/adaptive.js';
import { Shell, Verdict, Continue, NumPad, Summary, score, useOptionKeys } from './shell.js';
import { sfx, buzz, burstFrom } from '../ui/fx.js';

const STAGES = model.COUNT_STAGES;
const ROUNDS = { running: 1, true: 3, speed: 1, strategy: 4, deviations: 3 };
const SUIT = { S: '♠', H: '♥', D: '♦', C: '♣' };
const ACTION = { H: 'Hit', S: 'Stand', D: 'Double', P: 'Split', R: 'Surrender', I: 'Take insurance', N: 'No insurance' };
const rank = (r) => (r === 'T' ? '10' : r);
const FRAC = { 0.25: '¼', 0.5: '½', 0.75: '¾' };
const frac = (n) => (n % 1 ? `${Math.floor(n) || ''}${FRAC[Math.round((n % 1) * 100) / 100] || (n % 1).toFixed(2).slice(1)}` : String(n));
const signed = (n) => (n > 0 ? '+' + n : String(n).replace('-', '\u2212'));

export function PlayingCard({ card, size = '', deal }) {
  if (!card) return html`<div class=${cx('pc back', size)}></div>`;
  const red = card.s === 'H' || card.s === 'D';
  return html`<div class=${cx('pc', size, red && 'red', deal && 'deal')} aria-label=${`${rank(card.r)} of ${card.s}`}>
    <span class="c">${rank(card.r)}<span>${SUIT[card.s]}</span></span>${SUIT[card.s]}</div>`;
}

// Newest unlocked stage most of the time, older ones as revision.
function pickStage(unlocked) {
  const avail = STAGES.slice(0, Math.max(1, Math.min(STAGES.length, unlocked)));
  if (avail.length === 1 || Math.random() < 0.55) return avail[avail.length - 1].id;
  return avail[Math.floor(Math.random() * (avail.length - 1))].id;
}

// A stage is solid at level 5+ with 80% over the last 12 or more answers.
function maybeUnlock(stageId) {
  const p = model.profile();
  const idx = STAGES.findIndex((s) => s.id === stageId);
  if (idx + 1 !== p.count.unlocked || idx + 1 >= STAGES.length) return null;
  const s = model.skill('count:' + stageId);
  const acc = accuracy(s, 12);
  if (s.recent.length >= 12 && acc >= 0.8 && s.skill >= 4.5) {
    model.saveProfile({ count: { ...p.count, unlocked: idx + 2 } });
    return STAGES[idx + 1];
  }
  return null;
}

export function CountDrill({ active, next, stage: forced }) {
  const p = model.profile();
  const stage = useMemo(() => forced || pickStage(p.count.unlocked), []);
  const rng = useMemo(() => mulberry32((Date.now() ^ (Math.random() * 1e9)) >>> 0), []);
  const total = ROUNDS[stage];
  const [i, setI] = useState(0);
  const [marks, setMarks] = useState([]);
  const [xp, setXp] = useState(0);
  const [unlocked, setUnlocked] = useState(null);
  const [bestNote, setBestNote] = useState('');
  const info = STAGES.find((s) => s.id === stage);
  const skillId = 'count:' + stage;
  const done = i >= total;

  const onResult = (ok, extra) => {
    const res = score(skillId, ok);
    setMarks((m) => [...m, ok ? 'ok' : 'no']);
    setXp((x) => x + res.gained);
    if (extra?.best) setBestNote(extra.best);
    const u = maybeUnlock(stage);
    if (u) { setUnlocked(u); setTimeout(() => { sfx.best(); burstFrom(document.querySelector('.slot.top .badge'), 30); }, 250); }
    return res;
  };
  const advance = () => setI((n) => n + 1);
  const steps = total > 1 ? Array.from({ length: total }, (_, k) => marks[k] || (k === i ? 'cur' : '')) : null;
  const Stage = { running: Running, true: TrueCount, speed: Speed, strategy: Strategy, deviations: Deviation }[stage];
  const level = model.skill(skillId).skill;

  return html`
    <${Shell} kind="count" icon=${I.cards} name=${info.name} sub=${info.short} skillId=${skillId} steps=${steps}
      foot=${done ? html`<${Continue} onClick=${next} />` : null}>
      ${done ? html`
        <${Summary} right=${marks.filter((m) => m === 'ok').length} total=${total} xp=${xp} best=${bestNote}>
          ${unlocked ? html`<div class="pill hot"><${I.lock} />Unlocked: ${unlocked.name}</div>` : null}
        <//>` : html`<${Stage} key=${i} level=${level} rng=${rng} rules=${p.count.rules} active=${active} onResult=${onResult} advance=${advance} />`}
    <//>`;
}

// After a verdict: move on by itself when right, wait for Continue when wrong.
function useAfter(result, advance) {
  useEffect(() => {
    if (!result || !result.ok) return undefined;
    const t = setTimeout(advance, 950);
    return () => clearTimeout(t);
  }, [result]);
}

// ------------------------------------------------------------ running count
function Running({ level, rng, active, onResult, advance }) {
  const d = useMemo(() => B.drillRunning(level, rng), []);
  const [phase, setPhase] = useState('ready');
  const [gi, setGi] = useState(0);
  const [val, setVal] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (phase !== 'deal' || !active) return undefined;
    const g = d.groups[gi];
    sfx.deal();
    const t = setTimeout(() => (gi + 1 < d.groups.length ? setGi(gi + 1) : setPhase('ask')), d.msPerCard * g.length);
    return () => clearTimeout(t);
  }, [phase, gi, active]);
  useLayoutEffect(() => {
    if (phase !== 'ready' || !active) return undefined;
    const key = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPhase('deal'); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const submit = () => {
    const ok = Number(val) === d.answer;
    setResult({ ok, ...onResult(ok) });
  };
  useAfter(result, advance);

  if (phase === 'ready') return html`
    <div class="center">
      <div class="prompt">Hi-Lo: 2–6 is +1, 7–9 is 0, 10 through ace is −1</div>
      <div class="big">${d.cards.length} cards${d.groups[0].length > 1 ? ', in pairs' : ''}</div>
      <div class="prompt">${(d.msPerCard / 1000).toFixed(1)} s each. Keep the running count.</div>
    </div>
    <div class="drill-foot" style="padding:0 0 16px"><button class="btn" onClick=${() => setPhase('deal')}>Deal<span class="kbd">↵</span></button></div>`;

  if (phase === 'deal') return html`
    <div class="felt"><span class="tag">${gi + 1} / ${d.groups.length}</span>
      <div class="hand" key=${gi}>${d.groups[gi].map((c) => html`<${PlayingCard} card=${c} size="lg" deal />`)}</div>
    </div>
    <div class="timerbar"><i key=${gi} style=${{ animation: `shrink ${d.msPerCard * d.groups[gi].length}ms linear forwards` }}></i></div>
    <div style="height:10px"></div>`;

  return html`
    <div class="prompt">What’s the running count?</div>
    <${NumPad} value=${val} onChange=${setVal} onSubmit=${submit} allowNeg active=${active && !result} state=${result ? (result.ok ? 'right' : 'wrong') : ''} />
    ${result ? html`
      <${Verdict} ok=${result.ok} title=${result.ok ? `Yes, ${signed(d.answer)}.` : `It was ${signed(d.answer)}.`} xp=${result.gained}>
        ${!result.ok ? html`<span class="hand" style="margin-top:6px;flex-wrap:wrap;gap:3px">${d.cards.map((c) => { const v = B.hiLo(c); return html`<span class=${'tally ' + (v > 0 ? 'up' : v < 0 ? 'down' : '')}>${rank(c.r)}${SUIT[c.s]}<small>${v === 0 ? '0' : signed(v)}</small></span>`; })}</span>` : null}
      <//>
      ${!result.ok ? html`<div class="drill-foot" style="padding:0 0 16px"><${Continue} onClick=${advance} /></div>` : null}` : html`<div style="height:6px"></div>`}`;
}

// --------------------------------------------------------------- true count
function TrueCount({ level, rng, active, onResult, advance }) {
  const d = useMemo(() => B.drillTrue(level, rng), []);
  const [val, setVal] = useState('');
  const [picked, setPicked] = useState(null);
  const [result, setResult] = useState(null);
  const answerWith = (n) => { if (result) return; const ok = n === d.answer; setPicked(n); setResult({ ok, ...onResult(ok) }); };
  useOptionKeys(d.options?.length || 0, (k) => answerWith(d.options[k]), active && !result);
  useAfter(result, advance);
  const dealt = d.cardsSeen / 52;
  const showLeft = level < 5;
  return html`
    <div class="felt" style="gap:26px">
      <span class="tag">${d.totalDecks}-deck shoe</span>
      <div class="tray"><div class="stack">
        ${Array.from({ length: d.totalDecks - 1 }, (_, k) => html`<b style=${{ bottom: `${((k + 1) / d.totalDecks) * 100}%` }}></b>`)}
        <i style=${{ height: `${Math.min(100, (dealt / d.totalDecks) * 100)}%` }}></i></div>discard tray</div>
      <div style="z-index:1;color:#fff;text-align:left">
        <div style="font-size:12px;font-weight:800;opacity:.7;letter-spacing:.06em">RUNNING COUNT</div>
        <div style="font-size:44px;font-weight:800;line-height:1">${signed(d.running)}</div>
        <div style="font-size:14px;font-weight:700;opacity:.85;margin-top:6px">${showLeft ? `${frac(d.decksRemaining)} ${d.decksRemaining === 1 ? 'deck' : 'decks'} left` : `${frac(d.totalDecks - d.decksRemaining)} dealt`}</div>
      </div>
    </div>
    <div class="prompt">True count? Divide by decks left and round down.</div>
    ${d.options ? html`
      <div class="opts two" data-nodrag>${d.options.map((o, k) => html`
        <button class=${cx('opt', result && o === d.answer && 'right', result && picked === o && o !== d.answer && 'wrong')} disabled=${!!result} onClick=${() => answerWith(o)}><span class="key">${k + 1}</span>${signed(o)}</button>`)}</div>`
      : html`<${NumPad} value=${val} onChange=${setVal} onSubmit=${() => answerWith(Number(val))} allowNeg active=${active && !result} state=${result ? (result.ok ? 'right' : 'wrong') : ''} />`}
    ${result ? html`
      <${Verdict} ok=${result.ok} title=${`${signed(d.running)} ÷ ${frac(d.decksRemaining)} = ${signed(d.answer)}`} xp=${result.gained}>
        ${Number.isInteger(d.running / d.decksRemaining) ? null : `Exactly ${(d.running / d.decksRemaining).toFixed(2)}; round down (toward −∞).`}
      <//>
      ${!result.ok ? html`<div class="drill-foot" style="padding:0 0 16px"><${Continue} onClick=${advance} /></div>` : null}` : html`<div style="height:6px"></div>`}`;
}

// ----------------------------------------------------------- deck countdown
// The level sets two things: how many cards are missing (so the answer cannot
// be guessed from three options) and the time allowed. A round only counts
// as right when the count is right AND the deck was finished inside the time.
const speedTarget = (level) => Math.round(62 - 4.2 * Math.min(10, Math.max(1, level)));   // 58 s at level 1, 20 s at 10
const MIN_HONEST_S = 9;     // nobody reads 50 cards faster; quicker is tapping through

function Speed({ level, rng, active, onResult, advance }) {
  const gone = level >= 7 ? 3 : level >= 4 ? 2 : 1;
  const target = speedTarget(level);
  const d = useMemo(() => B.drillDeck(rng, gone), []);
  const [n, setN] = useState(-1);                 // index of the card showing
  const [secs, setSecs] = useState(0);
  const [val, setVal] = useState('');
  const [result, setResult] = useState(null);
  const t0 = useRef(0);
  const flip = () => {
    if (n >= d.cards.length) return;
    if (n === -1) t0.current = performance.now();
    if (n + 1 >= d.cards.length) setSecs((performance.now() - t0.current) / 1000);
    sfx.deal();
    setN(n + 1);
  };
  useLayoutEffect(() => {
    if (!active || n >= d.cards.length) return undefined;
    const key = (e) => { if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); if (!e.repeat) flip(); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const asking = n >= d.cards.length;
  const submit = () => {
    const right = Number(val) === d.answer;
    const ok = right && secs <= target && secs >= MIN_HONEST_S;
    let best = '';
    if (right && secs >= MIN_HONEST_S) {
      const r = model.best('count:speed', 'deckSeconds', Math.round(secs * 10) / 10, true);
      if (r === 'beat') best = `New best: ${secs.toFixed(1)} s`;
      else if (r === 'first') best = `First clean deck: ${secs.toFixed(1)} s`;
    }
    setResult({ ok, right, ...onResult(ok, { best }) });
  };
  const bm = B.BENCHMARKS.deckSeconds;
  const grade = secs <= bm.expert ? 'Expert pace.' : secs <= bm.good ? 'Good pace.' : secs <= bm.pass ? 'Under 30 s: casino-ready.' : `Target is under ${bm.pass} s.`;
  const missing = d.removed.map((c) => `${rank(c.r)}${SUIT[c.s]} (${signed(B.hiLo(c))})`).join(', ');
  const pb = model.skill('count:speed').best?.deckSeconds;

  if (!asking) return html`
    <button class="felt" style="cursor:pointer" data-nodrag onPointerDown=${(e) => { e.preventDefault(); flip(); }} aria-label="Next card">
      <span class="tag">${Math.max(0, n + 1)} / ${d.cards.length}</span>
      ${pb ? html`<span class="tag r">best ${pb.toFixed(1)} s</span>` : null}
      ${n < 0 ? html`<${PlayingCard} size="lg" />` : html`<${PlayingCard} key=${n} card=${d.cards[n]} size="lg" deal />`}
    </button>
    <div class="prompt" style="text-align:center;padding-bottom:16px">${n < 0 ? `${gone === 1 ? 'One card is' : gone + ' cards are'} missing from this deck. Count it down in under ${target} s. Tap to flip; the clock starts on the first card.` : 'Tap or press space for the next card.'}</div>`;

  return html`
    <div class="prompt">${secs.toFixed(1)} s. What’s the count?</div>
    <${NumPad} value=${val} onChange=${setVal} onSubmit=${submit} allowNeg active=${active && !result} state=${result ? (result.ok ? 'right' : 'wrong') : ''} />
    ${result ? html`
      <${Verdict} ok=${result.ok} xp=${result.gained}
        title=${result.ok ? `${signed(d.answer)} in ${secs.toFixed(1)} s. ${grade}`
          : !result.right ? `It was ${signed(d.answer)}.`
            : secs < MIN_HONEST_S ? `Right count, but ${secs.toFixed(1)} s is tapping, not counting.`
              : `Right count, but ${secs.toFixed(1)} s is over the ${target} s for this level.`}>
        Missing: ${missing}. A full deck ends at 0, so the rest sum to ${signed(d.answer)}.
      <//>
      <div class="drill-foot" style="padding:0 0 16px"><${Continue} onClick=${advance} /></div>` : html`<div style="height:6px"></div>`}`;
}

// ----------------------------------------------------------- basic strategy
function Table({ player, up, tc }) {
  return html`
    <div class="felt" style="flex-direction:column;gap:14px">
      <span class="tag">Dealer</span>
      ${tc != null ? html`<span class="tag r" style="font-size:13px;color:#fff">True count ${signed(tc)}</span>` : null}
      <div class="hand dealer"><${PlayingCard} /><${PlayingCard} card=${up} deal /></div>
      ${player ? html`<div class="hand">${player.map((c) => html`<${PlayingCard} card=${c} deal />`)}</div>` : null}
    </div>`;
}

function Moves({ moves, answer, picked, result, onPick, active }) {
  useOptionKeys(moves.length, (k) => onPick(moves[k]), active && !result);
  return html`<div class=${cx('moves', moves.length === 3 && 'three')} data-nodrag>${moves.map((m, k) => html`
    <button class=${cx('opt', result && m === answer && 'right', result && picked === m && m !== answer && 'wrong')} disabled=${!!result} onClick=${() => onPick(m)}><span class="key">${k + 1}</span>${ACTION[m]}</button>`)}</div>`;
}

function Strategy({ level, rng, rules, active, onResult, advance }) {
  const weak = model.progress().weakBj || {};
  const d = useMemo(() => B.drillStrategy(level, rng, rules, weak), []);
  const [picked, setPicked] = useState(null);
  const [result, setResult] = useState(null);
  const info = B.handInfo(d.player);
  const moves = ['H', 'S', 'D', ...(info.pair ? ['P'] : []), ...(rules.surrender ? ['R'] : [])];
  const pick = (m) => {
    if (result) return;
    const ok = m === d.answer;
    setPicked(m);
    model.noteWeak('weakBj', d.key, ok);
    setResult({ ok, ...onResult(ok) });
  };
  useAfter(result, advance);
  return html`
    <${Table} player=${d.player} up=${d.up} />
    <${Moves} moves=${moves} answer=${d.answer} picked=${picked} result=${result} onPick=${pick} active=${active} />
    ${result ? html`
      <${Verdict} ok=${result.ok} title=${`${ACTION[d.answer]}.`} xp=${result.gained}>${d.why}<//>
      ${!result.ok ? html`<div class="drill-foot" style="padding:0 0 16px"><${Continue} onClick=${advance} /></div>` : null}` : html`<div class="prompt" style="text-align:center;padding-bottom:10px">${rules.h17 ? 'Dealer hits soft 17' : 'Dealer stands on soft 17'} · 6 decks</div>`}`;
}

// --------------------------------------------------------------- deviations
function Deviation({ level, rng, rules, active, onResult, advance }) {
  const d = useMemo(() => B.drillDeviation(level, rng, rules), []);
  const [picked, setPicked] = useState(null);
  const [result, setResult] = useState(null);
  const ins = d.dev.player.kind === 'insurance';
  const moves = ins ? ['I', 'N'] : [...new Set([d.dev.atOrAbove, d.dev.below, 'H', 'S'])].slice(0, 4);
  const pick = (m) => { if (result) return; const ok = m === d.answer; setPicked(m); setResult({ ok, ...onResult(ok) }); };
  useAfter(result, advance);
  return html`
    <${Table} player=${d.player} up=${d.up} tc=${d.tc} />
    <${Moves} moves=${moves} answer=${d.answer} picked=${picked} result=${result} onPick=${pick} active=${active} />
    ${result ? html`
      <${Verdict} ok=${result.ok} title=${`${ACTION[d.answer]} at ${signed(d.tc)}.`} xp=${result.gained}>
        ${d.dev.note} Index ${signed(d.index)}${d.isDeviation ? '; this departs from basic strategy.' : '; basic strategy holds here.'}
      <//>
      ${!result.ok ? html`<div class="drill-foot" style="padding:0 0 16px"><${Continue} onClick=${advance} /></div>` : null}` : html`<div class="prompt" style="text-align:center;padding-bottom:10px">${ins ? 'Dealer shows an ace' : 'Does the count change the play?'}</div>`}`;
}

export { STAGES, levelOf };

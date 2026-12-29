// Brain games: short rounds with instant feedback. One game per deck slot,
// rotating, each with its own adaptive level.

import { html, useState, useMemo, useEffect, useLayoutEffect, useRef, cx } from '../ui/h.js';
import { I } from '../ui/icons.js';
import * as model from '../core/model.js';
import { GAMES, describeLevel } from '../core/games.js';
import { partSkill } from '../core/adaptive.js';
import { mulberry32 } from '../core/rng.js';
import { Shell, Verdict, EndFoot, NumPad, Summary, skipper, graded, score, useOptionKeys, useAfter } from './shell.js';
import { sfx, buzz } from '../ui/fx.js';

const ROUNDS = { math: 4, odds: 3, estimate: 3, memory: 2, logic: 3, reflex: 1, strategy: 2 };
export const GAME_ICON = { math: I.plusminus, odds: I.die, estimate: I.dots, memory: I.cells, logic: I.shapes, reflex: I.bolt, strategy: I.piles };
const INK = { red: '#d9433b', blue: '#2f6fe0', green: '#1f9d5a', yellow: '#c99700', purple: '#8a4fd0', orange: '#e07a1f' };
const fmt = (n) => (typeof n === 'number' ? (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100)) : String(n));

// Some games mix unlike rounds (Nim and weighing bets). Pick the kind first,
// then ask it at that kind's own level.
export function roundFor(game, state, rng) {
  const { mode } = game.generate(state.skill, rng);
  if (!mode || !state.parts?.[mode]) return game.generate(state.skill, rng, mode ? { mode } : undefined);
  return game.generate(partSkill(state, mode), rng, { mode });
}

export function GameDrill({ slot, active, next, skip, more, note, game: forced }) {
  const id = forced || slot?.game || 'math';
  const game = GAMES[id];
  const rng = useMemo(() => mulberry32((Date.now() ^ (Math.random() * 1e9)) >>> 0), []);
  const total = ROUNDS[id] || 3;
  const skillId = 'game:' + id;
  const [i, setI] = useState(0);
  const [marks, setMarks] = useState([]);
  const [xp, setXp] = useState(0);
  const [bestNote, setBestNote] = useState('');
  const done = i >= total;
  const level = model.skill(skillId).skill;
  const round = useMemo(() => (done ? null : roundFor(game, model.skill(skillId), rng)), [i]);

  const onResult = (input, extra) => {
    const v = game.check(round, input);
    const res = score(skillId, v.ok, round.mode);
    setMarks((m) => [...m, v.ok ? 'ok' : 'no']);
    setXp((x) => x + res.gained);
    if (v.ok && extra?.best) {
      const r = model.best(skillId, extra.best.key, extra.best.value, extra.best.lower);
      if (r === 'beat') { setBestNote(`New best: ${extra.best.label}`); setTimeout(sfx.best, 200); }
    }
    return { ...v, gained: res.gained };
  };
  const advance = () => setI((n) => n + 1);
  const steps = total > 1 ? Array.from({ length: total }, (_, k) => marks[k] || (k === i ? 'cur' : '')) : null;
  // What the question was made for, not what the last answer did to the level.
  const asked = useRef(level); const askedFor = useRef(-1);
  if (askedFor.current !== i && !done) { askedFor.current = i; asked.current = level; }
  const View = VIEWS[round?.kind];

  return html`
    <${Shell} kind="game" tone=${id} icon=${GAME_ICON[id] || I.brain} name=${game.name} sub=${describeLevel(id, asked.current)} skillId=${skillId} steps=${steps} onSkip=${skipper({ done, marks, i, skip, setMarks, advance })}
      foot=${done ? html`<${EndFoot} ...${{ next, more, note }} />` : null}>
      ${done ? html`<${Summary} right=${marks.filter((m) => m === 'ok').length} total=${graded(marks)} xp=${xp} best=${bestNote} skillId=${skillId} />`
        : html`<${View} key=${i} round=${round} active=${active} onResult=${onResult} advance=${advance} />`}
    <//>`;
}

function After({ result, advance, title, children }) {
  if (!result) return null;
  return html`<${Verdict} ok=${result.ok} title=${title} xp=${result.gained} onNext=${result.ok ? null : advance}>${children}<//>`;
}

// Counts down while the round is live; calls onOut when time runs out.
function Timer({ ms, running, onOut }) {
  useEffect(() => {
    if (!running || !ms) return undefined;
    const t = setTimeout(onOut, ms);
    return () => clearTimeout(t);
  }, [running]);
  if (!ms) return null;
  return html`<div class="timerbar"><i style=${{ animation: `shrink ${ms}ms linear forwards`, animationPlayState: running ? 'running' : 'paused' }}></i></div>`;
}

function Choices({ options, answer, result, picked, onPick, active, render = fmt, two = true }) {
  useOptionKeys(options.length, (k) => onPick(options[k], k), active && !result);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  return html`<div class=${cx('opts', two && 'two')}>${options.map((o, k) => html`
    <button class=${cx('opt', result && same(o, answer) && 'right', result && picked === k && !same(o, answer) && 'wrong')} disabled=${!!result} onClick=${() => onPick(o, k)}><span class="key">${k + 1}</span>${render(o, k)}</button>`)}</div>`;
}

// --------------------------------------------------------------------- math
function MathView({ round, active, onResult, advance }) {
  const [val, setVal] = useState('');
  const [result, setResult] = useState(null);
  const submit = (timeout) => { if (result) return; setResult(onResult(timeout ? NaN : Number(val))); };
  useAfter(result, advance, 700);
  const dot = !Number.isInteger(round.answer);
  return html`
    <div class="board"><${Timer} ms=${round.timeLimitMs} running=${active && !result} onOut=${() => submit(true)} /><div class="big huge">${round.text}</div></div>
    <${NumPad} value=${val} onChange=${setVal} onSubmit=${() => submit(false)} allowNeg=${round.answer < 0 || !dot} allowDot=${dot} active=${active && !result} state=${result ? (result.ok ? 'right' : 'wrong') : ''} />
    <${After} result=${result} advance=${advance} title=${result?.ok ? 'Correct.' : `${round.text} = ${fmt(round.answer)}`} />`;
}

// --------------------------------------------------------------------- odds
function OddsView({ round, active, onResult, advance }) {
  const [val, setVal] = useState('');
  const [picked, setPicked] = useState(null);
  const [result, setResult] = useState(null);
  const unit = round.unit === 'odds' ? '' : round.unit;
  const show = (n) => (round.unit === 'odds' ? (n > 0 ? '+' + n : String(n).replace('-', '−')) : round.unit === '$' ? '$' + fmt(n) : fmt(n) + (round.unit || ''));
  useAfter(result, advance, 1400);
  return html`
    <div class="board"><div class="read ask-big">${round.text}</div></div>
    ${round.options ? html`<${Choices} options=${round.options} answer=${round.answer} result=${result} picked=${picked} active=${active} render=${show}
        onPick=${(o, k) => { if (result) return; setPicked(k); setResult(onResult(o)); }} />`
      : html`<${NumPad} value=${val} onChange=${setVal} onSubmit=${() => setResult(onResult(Number(val)))} unit=${unit} allowNeg=${round.unit === 'odds' || round.unit === '$'} allowDot=${round.unit !== 'odds'} active=${active && !result} state=${result ? (result.ok ? 'right' : 'wrong') : ''} />`}
    <${After} result=${result} advance=${advance} title=${result?.ok ? `Right: ${show(round.answer)}` : `Answer: ${show(round.answer)}`}>${round.explain}<//>`;
}

// ----------------------------------------------------------------- estimate
function EstimateView({ round, active, onResult, advance }) {
  const [val, setVal] = useState('');
  const [hidden, setHidden] = useState(false);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (round.mode !== 'dots' || !active) return undefined;
    const t = setTimeout(() => setHidden(true), round.showMs);
    return () => clearTimeout(t);
  }, [active]);
  useAfter(result, advance, 1200);
  const submit = () => setResult({ ...onResult(Number(val)), said: Number(val) });
  const off = result ? Math.round((Math.abs(result.said - round.answer) / round.answer) * 100) : 0;
  return html`
    <div class="board">
      ${round.mode === 'dots' ? html`<div class="dots small">${hidden && !result ? html`<div class="center" style="height:100%"><span class="prompt">How many dots?</span></div>` : round.dots.map((p) => html`<i style=${{ left: p.x * 100 + '%', top: p.y * 100 + '%' }}></i>`)}</div>` : null}
      ${round.mode === 'bar' ? html`<div class="prompt">How full is the bar, in percent?</div><div class="barest"><i style=${{ width: round.fraction * 100 + '%' }}></i></div>` : null}
      ${round.mode === 'calc' ? html`<div class="prompt">Estimate, within ${Math.round(round.tolerancePct)}%</div><div class="big huge">${round.text}</div>` : null}
    </div>
    <${NumPad} value=${val} onChange=${setVal} onSubmit=${submit} unit=${round.mode === 'bar' ? '%' : ''} active=${active && !result} state=${result ? (result.ok ? 'right' : 'wrong') : ''} />
    <${After} result=${result} advance=${advance} title=${`It was ${fmt(round.answer)}${round.mode === 'bar' ? '%' : ''}.`}>You were ${off}% off; this level allows ${Math.round(round.tolerancePct)}%.<//>`;
}

// ------------------------------------------------------------------- memory
function MemoryView({ round, active, onResult, advance }) {
  const [step, setStep] = useState(0);          // which item is showing
  const [entry, setEntry] = useState([]);
  const [result, setResult] = useState(null);
  const items = round.mode === 'digits' ? round.seq : round.cells;
  const showing = step < items.length;
  useEffect(() => {
    if (!active || !showing) return undefined;
    const t = setTimeout(() => setStep(step + 1), round.showMsPer);
    return () => clearTimeout(t);
  }, [active, step]);
  useAfter(result, advance, 900);
  const finish = (arr) => { const span = items.length; setResult(onResult(arr, { best: { key: round.mode + 'Span', value: span, label: `${span} ${round.mode === 'digits' ? 'digits' : 'cells'}` } })); };

  if (round.mode === 'digits') {
    const val = entry.join('');
    return html`
      ${showing ? html`<div class="board"><div class="prompt">Remember${round.reverse ? ', then enter backwards' : ''}</div><div class="big" key=${step} style="font-size:120px;animation:pop .2s var(--ease-spring)">${items[step]}</div><div class="steps">${items.map((_, k) => html`<i class=${k <= step ? 'cur' : ''}></i>`)}</div></div>`
        : html`<div class="board"><div class="read ask-big">${round.reverse ? 'Enter the digits in reverse order' : 'Enter the digits in order'}</div></div>
          <${NumPad} value=${val} onChange=${(v) => setEntry(v.split(''))} onSubmit=${() => finish(val.split('').map(Number))} max=${items.length} active=${active && !result} state=${result ? (result.ok ? 'right' : 'wrong') : ''} />
          <${After} result=${result} advance=${advance} title=${result?.ok ? 'Got it.' : `It was ${(round.reverse ? items.slice().reverse() : items).join(' ')}`} />`}`;
  }
  const n = round.size * round.size;
  const tap = (c) => {
    if (showing || result || entry.includes(c)) return;
    sfx.tap();
    const arr = [...entry, c];
    setEntry(arr);
    if (arr.length === items.length) finish(arr);
  };
  return html`
    <div class="board solo">
      <div class="prompt">${showing ? 'Watch' : round.ordered ? 'Tap them in the same order' : 'Tap the cells that lit up'}</div>
      <div class="grid" data-nodrag style=${{ gridTemplateColumns: `repeat(${round.size}, 1fr)` }}>
        ${Array.from({ length: n }, (_, c) => {
          const lit = showing && items[step] === c;
          const picked = entry.indexOf(c);
          const cls = result ? (items.includes(c) ? (picked >= 0 && (!round.ordered || items[picked] === c) ? 'right' : 'lit') : picked >= 0 ? 'wrong' : '') : picked >= 0 ? 'picked' : '';
          return html`<button class=${cx(lit && 'lit', cls)} onClick=${() => tap(c)} aria-label=${`Cell ${c + 1}`}>${round.ordered && picked >= 0 ? picked + 1 : ''}</button>`;
        })}
      </div>
    </div>
    <${After} result=${result} advance=${advance} title=${result?.ok ? 'Got it.' : 'Not quite. The lit cells are shown.'} />`;
}

// -------------------------------------------------------------------- logic
function LogicView({ round, active, onResult, advance }) {
  const [picked, setPicked] = useState(null);
  const [result, setResult] = useState(null);
  useAfter(result, advance, 1100);
  const pick = (o, k) => { if (result) return; setPicked(k); setResult(onResult(o)); };
  return html`
    <div class="board">
      ${round.mode === 'sequence' ? html`<div class="prompt">What comes next?</div><div class="seq">${round.seq.map((n) => html`<span>${n}</span>`)}<span class="q">?</span></div>`
        : html`<div class="premises">${round.premises.map((p) => html`<p>${p}</p>`)}</div><div class="read ask-big">${round.question}</div>`}
    </div>
    <${Choices} options=${round.options} answer=${round.answer} result=${result} picked=${picked} active=${active} onPick=${pick} />
    <${After} result=${result} advance=${advance} title=${result?.ok ? 'Correct.' : `Answer: ${fmt(round.answer)}`}>${round.mode === 'sequence' ? `Rule: ${round.rule}` : round.explain}<//>`;
}

// ------------------------------------------------------------------- reflex
function ReflexView({ round, active, onResult, advance }) {
  const [t, setT] = useState(0);
  const [phase, setPhase] = useState('ready');    // ready | wait | show | gap
  const [results, setResults] = useState([]);
  const [result, setResult] = useState(null);
  const [flash, setFlash] = useState('');
  const shownAt = useRef(0);
  const trial = round.trials[t];
  const stroop = round.mode === 'stroop';

  const record = (r) => {
    const all = [...results, r];
    setResults(all);
    setFlash(r.ok ? (r.ms != null ? `${Math.round(r.ms)} ms` : 'Held') : r.early ? 'Too soon' : r.ms == null ? 'Too slow' : 'Wrong');
    if (r.ok) sfx.tap(); else { sfx.wrong(); buzz(20); }
    if (all.length >= round.trials.length) {
      const goMs = all.filter((x) => x.ok && x.ms != null).map((x) => x.ms).sort((a, b) => a - b);
      const med = goMs.length ? goMs[Math.floor(goMs.length / 2)] : null;
      setPhase('done');
      setResult(onResult(all, med ? { best: { key: round.mode + 'Ms', value: Math.round(med), lower: true, label: `${Math.round(med)} ms median` } } : null));
    } else { setPhase('gap'); }
  };

  useEffect(() => {
    if (!active) return undefined;
    let timer;
    if (phase === 'gap') timer = setTimeout(() => { setT(t + 1); setPhase(stroop ? 'show' : 'wait'); }, 550);
    else if (phase === 'wait') timer = setTimeout(() => setPhase('show'), trial.delayMs);
    else if (phase === 'show') {
      shownAt.current = performance.now();
      if (stroop) timer = setTimeout(() => record({ ok: false, ms: null }), round.perTrialMs);
      else if (!trial.go) timer = setTimeout(() => record({ ok: true, ms: null }), 850);
      else timer = setTimeout(() => record({ ok: false, ms: null }), 1500);
    }
    return () => clearTimeout(timer);
  }, [phase, t, active]);

  const tapPad = (e) => {
    e?.preventDefault?.();
    if (phase === 'ready') { setPhase(stroop ? 'show' : 'wait'); return; }
    if (stroop || phase === 'done' || phase === 'gap') return;
    if (phase === 'wait') { record({ ok: false, ms: null, early: true }); return; }
    const ms = performance.now() - shownAt.current;
    record(trial.go ? { ok: true, ms } : { ok: false, ms });
  };
  useLayoutEffect(() => {
    if (!active || stroop) return undefined;
    const key = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) tapPad(); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const pickInk = (c) => { if (phase !== 'show') return; const ms = performance.now() - shownAt.current; record({ ok: c === trial.answer, ms }); };
  useOptionKeys(stroop && phase === 'show' ? trial.options.length : 0, (k) => pickInk(trial.options[k]), active && stroop);
  useAfter(result, advance, 1500);

  const dots = html`<div class="steps" style="justify-content:center">${round.trials.map((_, k) => html`<i class=${results[k] ? (results[k].ok ? 'ok' : 'no') : k === t && phase !== 'ready' ? 'cur' : ''}></i>`)}</div>`;
  if (phase === 'done') return html`
    <div class="board solo">${dots}<div class="big huge">${result.detail?.match(/\d+ ms/)?.[0] || (result.ok ? 'Sharp.' : 'Missed it.')}</div><div class="prompt">${result.detail}</div></div>
    <${After} result=${result} advance=${advance} title=${result.ok ? 'Passed.' : 'Not this time.'}>Target: ${round.targetMs} ms median with at least 80% right.<//>`;

  if (stroop) return html`
    ${phase === 'ready' ? html`<button class="board solo reflex" onClick=${tapPad}>Pick the colour of the ink, not the word.<br />Tap to start</button>`
      : html`<div class="board">${dots}<div class="stroop" style=${{ color: phase === 'show' ? INK[trial.ink] : 'transparent' }}>${trial.word}</div><div class="prompt" style="min-height:1.4em">${phase === 'gap' ? flash : ''}</div></div>
        <div class="swatches" data-nodrag>${trial.options.map((c, k) => html`<button style=${{ background: 'var(--card-2)', color: 'var(--ink)' }} disabled=${phase !== 'show'} onClick=${() => pickInk(c)}>${c}</button>`)}</div>`}`;

  return html`
    <button class=${cx('board solo reflex', phase === 'show' && (trial.go ? 'go' : 'nogo'), phase === 'wait' && 'wait')} data-nodrag=${phase !== 'ready' || null} onClick=${phase === 'ready' ? tapPad : null} onPointerDown=${phase === 'ready' ? null : tapPad}>
      ${dots}${phase === 'ready' ? html`<span>Tap when it turns green.<br />Don’t tap on red.<br /><br />Tap to start</span>` : html`<span>${phase === 'wait' ? 'Wait…' : phase === 'show' ? (trial.go ? 'TAP' : 'DON’T') : flash}</span>`}
    </button>`;
}

// ----------------------------------------------------------------- strategy
function StrategyView({ round, active, onResult, advance }) {
  const [picked, setPicked] = useState(null);
  const [result, setResult] = useState(null);
  useAfter(result, advance, 1500);
  const nim = round.mode === 'nim';
  const names = 'ABCD';
  const pick = (o, k) => { if (result) return; setPicked(k); setResult(onResult(nim ? o : k)); };
  return html`
    <div class="board">
      ${nim ? html`<div class="prompt">Nim. Take any number from one pile; whoever takes the last one wins. Your move.</div>
        <div class="piles">${round.piles.map((n, p) => html`<div class="pile"><small>${names[p]}</small>${Array.from({ length: n }, () => html`<i></i>`)}</div>`)}</div>`
        : html`<div class="read ask-big">${round.text}</div>`}
    </div>
    <${Choices} two=${nim} options=${round.options} answer=${nim ? round.answer : round.options[round.answer]} result=${result} picked=${picked} active=${active} onPick=${pick}
      render=${(o) => (nim ? `${o.take} from ${names[o.pile]}` : o.label)} />
    <${After} result=${result} advance=${advance} title=${result?.ok ? 'Best move.' : nim ? `Best: ${round.answer.take} from ${names[round.answer.pile]}` : `Best: ${round.options[round.answer].label}`}>${String(round.explain).replace(/\s*→ option \d+/, '')}<//>`;
}

const VIEWS = { math: MathView, odds: OddsView, estimate: EstimateView, memory: MemoryView, logic: LogicView, reflex: ReflexView, strategy: StrategyView };

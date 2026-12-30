// French in short bursts: hear it, recall it, build it. Three questions.

import { html, useState, useMemo, useEffect, useLayoutEffect, useRef, cx } from '../ui/h.js';
import { I } from '../ui/icons.js';
import * as model from '../core/model.js';
import * as F from '../core/french.js';
import { partSkill } from '../core/adaptive.js';
import { mulberry32 } from '../core/rng.js';
import { speakFrench, stopSpeaking, canSpeak, loadClip, primeOnTouch } from '../core/env.js';
import { Shell, Verdict, EndFoot, Summary, skipper, graded, score, useOptionKeys, useAfter } from './shell.js';
import { sfx } from '../ui/fx.js';

const KIND = { listen: 'Listen', recall: 'Say it in French', build: 'Build the sentence', vocab: 'Vocabulary', press: 'From an article' };
const KICON = { listen: I.speaker, recall: I.say, build: I.blocks, vocab: I.book, press: I.article };
const ACCENTS = ['é', 'è', 'ê', 'à', 'â', 'ç', 'î', 'ô', 'ù', 'û', 'œ'];

// Shown with a typographic apostrophe; answers are compared as stored.
const ty = (s) => String(s).replace(/'/g, '\u2019');

let knownAudio = null;
canSpeak().then((v) => { knownAudio = v; });

export function FrenchDrill({ active, next, skip, more, note, kind: forced }) {
  const p = model.profile();
  const rng = useMemo(() => mulberry32((Date.now() ^ (Math.random() * 1e9)) >>> 0), []);
  const [audio, setAudio] = useState(knownAudio);   // null until we know whether this device can speak French
  useEffect(() => { canSpeak().then((v) => { knownAudio = v; setAudio(v); }); const off = primeOnTouch(); return () => { off(); stopSpeaking(); }; }, []);
  const burst = useMemo(() => {
    const pr = model.progress();
    const st = model.skill('french');
    const skill = st.skill;
    const ctx = { skills: Object.fromEntries(Object.entries(st.parts || {}).map(([k, v]) => [k, v.skill])), avoid: new Set(pr.seenFr || []), weak: pr.weakFr || {} };
    const list = forced ? [0, 1, 2].map(() => F.makeExercise(forced, partSkill(st, forced), rng, ctx)) : F.pickBurst(skill, rng, ctx);
    return list;
  }, []);
  const [i, setI] = useState(0);
  const [marks, setMarks] = useState([]);
  const [xp, setXp] = useState(0);
  const done = i >= burst.length;
  let ex = burst[i];
  // No speech on this device: turn listening into reading recall.
  const waiting = !!ex && ex.kind === 'listen' && audio === null;
  if (ex) ex = { ...ex, part: ex.kind };
  if (ex && ex.kind === 'listen' && audio === false) ex = { ...ex, kind: 'recall', part: 'recall', mute: true, prompt: ex.item.en, answer: ex.item.fr };

  useEffect(() => { if (done) model.noteSeenFrench(burst.map((e) => e.item.id)); }, [done]);

  const onResult = (ok) => {
    const res = score('french', ok, ex.part);
    model.noteWeak('weakFr', ex.item.id, ok);
    setMarks((m) => [...m, ok ? 'ok' : 'no']);
    setXp((x) => x + res.gained);
    return res;
  };
  const onOverrule = (res) => {
    const r = model.overrule('french', res.before, ex.part);
    model.noteWeak('weakFr', ex.item.id, true);
    setMarks((m) => m.map((v, k) => (k === m.length - 1 ? 'ok' : v)));
    setXp((x) => x + r.gained - res.gained);
  };
  const advance = () => { stopSpeaking(); setI((n) => n + 1); };
  const steps = burst.map((_, k) => marks[k] || (k === i ? 'cur' : ''));
  const level = F.levelFromSkill(model.skill('french').skill);

  return html`
    <${Shell} kind="french" icon=${KICON[ex?.kind] || I.fr} name="French" sub=${done ? `Level ${level}` : `${KIND[ex.kind]} · ${ex.item.level}`} skillId="french" steps=${steps} onSkip=${skipper({ done, marks, i, skip, setMarks, advance })}
      foot=${done ? html`<${EndFoot} ...${{ next, more, note }} />` : null}>
      ${done ? html`<${Summary} right=${marks.filter((m) => m === 'ok').length} total=${graded(marks)} xp=${xp} skillId="french" />`
        : waiting ? html`<div style="flex:1"></div>`
        : html`<${Exercise} key=${i + ex.kind} ex=${ex} active=${active} onResult=${onResult} onOverrule=${onOverrule} advance=${advance} />`}
    <//>`;
}

function Exercise({ ex, active, onResult, onOverrule, advance }) {
  const [silent, setSilent] = useState(false);
  const [overruled, setOverruled] = useState(false);
  const [result, setResult] = useState(null);
  const [picked, setPicked] = useState(null);
  const [typed, setTyped] = useState('');
  const [placed, setPlaced] = useState([]);       // indices into ex.tiles
  const [playing, setPlaying] = useState(false);
  const [check, setCheck] = useState(null);
  const input = useRef(null);
  const item = ex.item;
  const listen = ex.kind === 'listen';
  const typing = ex.mode === 'type';

  const say = async (rate = 1) => { setPlaying(true); const ok = await speakFrench(item.fr, { rate }); setPlaying(false); if (!ok) setSilent(true); };
  useEffect(() => { loadClip(item.fr); }, []);
  // Autoplay needs a prior tap; by the time a drill card is on top there has been one.
  useEffect(() => { if (listen && active) { const t = setTimeout(() => say(1), 350); return () => clearTimeout(t); } return undefined; }, [active]);
  useEffect(() => { if (typing && active && window.matchMedia('(pointer: fine)').matches) input.current?.focus({ preventScroll: true }); }, [active]);

  const finish = (ok, c) => { setCheck(c || null); setResult({ ok, ...onResult(ok) }); if (!listen && (ok || press)) speakFrench(item.fr); };
  const choose = (o, k) => { if (result) return; setPicked(k); finish(o === ex.answer); };
  const submitTyped = (e) => { e?.preventDefault(); if (result || !typed.trim()) return; const c = F.checkTyped(typed, item); finish(c.ok, c); };
  const submitBuilt = () => { if (result || !placed.length) return; const c = F.gradeBuilt(placed.map((k) => ex.tiles[k]), item); finish(c.ok, c); };
  useOptionKeys(ex.options?.length || 0, (k) => choose(ex.options[k], k), active && !result && !typing);

  const mind = !!(check && (check.accentOnly || check.typo));
  const press = ex.kind === 'press';        // there is a sentence to hear and an article to open: wait for a tap
  useAfter(mind || press ? null : result, advance, 1500);
  useLayoutEffect(() => {
    if (!active || ex.kind !== 'build' || result) return undefined;
    const key = (e) => { if (e.key === 'Enter') { e.preventDefault(); submitBuilt(); } else if (e.key === 'Backspace') { e.preventDefault(); setPlaced((p) => p.slice(0, -1)); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  // What to show as the right answer: the accepted sentence closest to theirs,
  // except in dictation, where it is the one that was said.
  const given = ex.kind === 'build' ? placed.map((k) => ex.tiles[k]).join(' ') : typed;
  const shown = check && !listen ? check.best : item.fr;
  const slip = result && !result.ok && check ? F.explainSlip(given, shown) : null;
  // The note is about the wording of the model sentence: leave it out when
  // theirs was another sentence.
  const noteFits = shown === item.fr;

  // With tiles, only an order or a left-out word is open to argument: the extra tiles are wrong on purpose.
  const mayArgue = typing || (ex.kind === 'build' && !placed.some((k) => (item.distract || []).includes(ex.tiles[k])));

  const addAccent = (ch) => { setTyped((t) => t + ch); input.current?.focus(); };
  const frOpts = press || ex.kind === 'listen' || ex.kind === 'recall' || (ex.kind === 'vocab' && /^[a-zà-ÿœ' -]+$/i.test(String(ex.answer)) && ex.answer !== item.en);

  return html`
    ${listen ? html`
      <div class="board">
        <button class=${cx('speak', playing && 'playing')} onClick=${() => say(1)} aria-label="Play the sentence" data-nodrag><${I.speaker} /></button>
        <button class="linkish" onClick=${() => say(0.75)} data-nodrag>Slower</button>
        ${silent ? html`<p class="note">The sound for this one didn’t load. Read it instead:<br/><span class="fr" style="font-size:18px;color:inherit">${ty(item.fr)}</span></p>` : null}
      </div>` : press ? html`
      <div class="board ask-q"><div class="prompt">Which word is missing?</div>
        <div class="read fr press" lang="fr" style="margin-top:4px">${ty(item.before)}<span class=${cx('gap', result && 'filled')}>${result ? ty(item.gap) : html`<span class="sr">blank</span>`}</span>${ty(item.after)}</div>
        ${result ? html`<button class="linkish" onClick=${() => say(1)} data-nodrag>Hear it again</button>` : null}</div>` : html`
      <div class="board ask-q"><div class="prompt">${ex.kind === 'vocab' ? (ex.direction === 'en-fr' ? 'How do you say…' : 'What does this mean?') : ex.kind === 'build' ? 'Build this in French' : 'How do you say…'}</div>
        <div class=${cx('read', ex.kind === 'vocab' && 'big')} style="margin-top:4px">${ty(ex.prompt)}</div>
        ${ex.mute ? html`<p class="note">This browser can’t play sound, so read it instead.</p>` : null}</div>`}

    ${ex.kind === 'build' ? html`
      <div class="tiles answer" data-nodrag>${placed.map((k, pos) => html`<button class="tile" key=${k} disabled=${!!result} onClick=${() => { sfx.tap(); setPlaced(placed.filter((_, q) => q !== pos)); }}>${ty(ex.tiles[k])}</button>`)}</div>
      <div class="pad" inert=${!!result}><div class="tiles" data-nodrag>${ex.tiles.map((t, k) => html`<button class=${cx('tile', placed.includes(k) && 'ghosted')} disabled=${!!result} onClick=${() => { sfx.tap(); setPlaced([...placed, k]); }}>${ty(t)}</button>`)}</div>
      <button class="btn" disabled=${!placed.length || !!result} onClick=${submitBuilt}>Check<span class="kbd">↵</span></button></div>`
    : typing ? html`
      <form onSubmit=${submitTyped} style="display:flex;flex-direction:column;gap:9px" data-nodrag>
        <input ref=${input} id="fr-answer" class=${cx('field fr', result && (result.ok ? 'right' : 'wrong'))} value=${typed} onInput=${(e) => setTyped(e.target.value)} disabled=${!!result}
          placeholder=${listen ? 'Type what you hear' : 'En français…'} autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck=${false} lang="fr" aria-label="Your answer in French" />
        <div class=${cx('pad', result && 'spent')} inert=${!!result}><div class="accents">${ACCENTS.map((a) => html`<button type="button" onClick=${() => addAccent(a)} tabindex="-1">${a}</button>`)}</div>
        <button class="btn" style="flex:none" type="submit" disabled=${!typed.trim() || !!result}>Check<span class="kbd">↵</span></button></div>
      </form>`
    : html`<div class=${cx('opts', press && 'two')}>${ex.options.map((o, k) => html`
        <button class=${cx('opt', frOpts && 'fr', result && o === ex.answer && 'right', result && picked === k && o !== ex.answer && 'wrong')} disabled=${!!result} onClick=${() => choose(o, k)}><span class="key">${k + 1}</span>${ty(o)}</button>`)}</div>`}

    ${result ? html`
      <${Verdict} ok=${result.ok} xp=${result.gained} onNext=${!result.ok || mind || press ? advance : null}
        title=${result.ok ? (check?.accentOnly ? 'Right. Mind the accents:' : check?.typo ? 'Right, with a typo:' : 'Correct.') : ex.options ? 'Not quite.' : 'Correct answer:'}>
        ${/* With options on screen the right one is already marked; say only what is new. */''}
        ${ex.kind === 'vocab' ? html`<span class="more fr">${ty(item.fr)} = ${ty(item.en)}</span>`
          : ex.options ? (listen || press ? html`<span class="more">${ty(item.en)}</span>` : null)
            : html`<span class="more fr">${ty(shown)}</span><span class="more">${ty(item.en)}</span>`}
        ${result.ok && !ex.options && shown !== item.fr ? html`<span class="more">Or: <span lang="fr">${ty(item.fr)}</span></span>` : null}
        ${slip && !overruled ? html`<span class="more slip" style="margin-top:4px">${ty(slip)}</span>` : null}
        ${press ? html`<a class="more from" href=${ex.source.url} target="_blank" rel="noopener noreferrer" data-nodrag>${ty(ex.source.title)}</a><span class="more" style="font-size:12px">${ex.source.by}, Global Voices, CC BY 3.0</span>` : null}
        ${item.focus && noteFits && !result.ok && !overruled ? html`<span class="more" style="margin-top:4px">${ty(item.focus)}</span>` : null}
        ${overruled ? html`<span class="more" style="margin-top:4px">Counted as right.</span>` : null}
        ${mayArgue && !listen && !result.ok && !overruled && F.nearMiss(given, item) ? html`<button class="linkish" data-nodrag onClick=${() => { setOverruled(true); onOverrule(result); }}>My answer was also right</button>` : null}
      <//>` : null}`;
}

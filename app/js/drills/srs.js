// Spaced repetition: a few due facts per window, graded Again/Hard/Good/Easy.

import { html, useState, useRef, useLayoutEffect, cx } from '../ui/h.js';
import { I } from '../ui/icons.js';
import { MathText } from '../ui/math.js';
import * as model from '../core/model.js';
import * as fsrs from '../core/fsrs.js';
import { Shell, EndFoot, Summary, graded, useEnter } from './shell.js';
import { sfx, buzz } from '../ui/fx.js';

const PER_CARD = 4;
const GRADES = [[1, 'Again'], [2, 'Hard'], [3, 'Good'], [4, 'Easy']];

export function SrsDrill({ active, next, more, note, onToast, count = PER_CARD }) {
  // A fact graded Again comes back once at the end of the set, for the
  // retrieval practice; only its first answer moves its schedule.
  const [batch, setBatch] = useState(() => model.dueFacts().slice(0, count));
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(false);
  const [marks, setMarks] = useState([]);
  const [xp, setXp] = useState(0);
  const fact = batch[i];
  const done = i >= batch.length;

  const reveal = () => { if (!shown && !done) { setShown(true); sfx.tap(); } };
  const grade = (r) => {
    if (!shown || done) return;
    if (r > 1) { sfx.right(model.skill('srs').streak); buzz(8); } else { sfx.wrong(); }
    if (!fact.again) { const res = model.reviewFact(fact, r); setXp((x) => x + res.gained); }
    if (r === 1 && !fact.again) setBatch((b) => [...b, { ...fact, again: true }]);
    setMarks((m) => [...m, r > 1 ? 'ok' : 'no']);
    setShown(false);
    setI(i + 1);
  };
  // This fact steps aside and stays due; the next one takes over.
  const pass = () => {
    sfx.tap();
    if (!fact.again) model.skipFact(fact);
    setMarks((m) => [...m, 'skip']); setShown(false); setI(i + 1);
  };
  // Not worth knowing: it goes for good, and another due fact takes its place.
  const drop = () => {
    sfx.tap();
    model.deleteFact(fact);
    const extra = fact.again ? null : model.dueFacts().find((f) => !batch.some((b) => b.id === f.id));
    setBatch((b) => [...b.filter((f, k) => k < i || f.id !== fact.id), ...(extra ? [extra] : [])]);
    setShown(false);
    onToast?.({ text: 'Fact deleted', ms: 6000, undo: () => {
      model.restoreFact(fact);
      const k = at.current;
      setBatch((b) => [...b.slice(0, k), fact, ...b.slice(k).filter((f) => f !== extra)]);
      setShown(false);
    } });
  };
  const at = useRef(0); at.current = i;
  useEnter(() => (done ? next() : reveal()), active && !shown);
  useLayoutEffect(() => {
    if (!active || !shown) return undefined;
    const key = (e) => { const n = Number(e.key); if (n >= 1 && n <= 4) { e.preventDefault(); grade(n); } else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); grade(3); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const steps = batch.map((_, k) => marks[k] || (k === i ? 'cur' : ''));
  const prev = fact && shown ? fsrs.preview(fact.srs, Date.now()) : null;
  const left = model.dueFacts().length;

  return html`
    <${Shell} kind="srs" icon=${I.bulb} name="Your facts" sub=${done ? 'Reviewed' : fact?.again ? 'Once more' : fact?.srs.reps ? 'Due for review' : 'New fact'} skillId=${null} steps=${steps} onSkip=${done ? null : pass}
      foot=${done ? html`<${EndFoot} ...${{ next, more, note }} />` : shown
        ? html`<div class="grades" data-nodrag>${GRADES.map(([r, label]) => html`<button class=${'grade g' + r} onClick=${() => grade(r)}>${label}<small>${fact.again ? '' : fsrs.fmtInterval(prev[r])}</small></button>`)}</div>`
        : html`<button class="btn" onClick=${reveal}>Show answer<span class="kbd">space</span></button>`}>
      ${done ? html`
        <${Summary} right=${marks.filter((m) => m === 'ok').length} total=${graded(marks)} xp=${xp} skillId="srs" none=${marks.length ? null : ['Nothing left here', 'You deleted the last fact in this set.']}>
          <p class="note">${left > 0 ? `${left} more due. They’ll come round in later sets.` : 'Nothing else is due right now.'}</p>
        <//>` : html`
        <div class="board fact" data-scroll>
          <div class="ctx-row"><div class="ctx">${fact.c}</div><button class="cut-btn" data-nodrag aria-label="Delete this fact" onClick=${(e) => { e.currentTarget.blur(); drop(); }}><${I.trash} />Delete</button></div>
          <div class=${cx('q', fact.f.length > 150 ? 'xlong' : fact.f.length > 80 && 'long')}><${MathText} key=${fact.id} text=${fact.f} tex=${fact.fx} /></div>
          ${shown ? html`<hr /><div class=${cx('a', fact.b.length > 170 && 'long')}><${MathText} key=${fact.id} text=${fact.b} tex=${fact.bx} /></div>` : null}
        </div>`}
    <//>`;
}

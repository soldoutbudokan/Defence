// Every stored flashcard: by deck, or across all of them with a search.

import { html, useState, cx } from './h.js';
import { I } from './icons.js';
import { MathText } from './math.js';
import * as model from '../core/model.js';
import { monthDay, dayKey } from '../core/dates.js';

const PAGE = 60;
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Where a fact stands: [group order, words].
export function standing(f, now = Date.now()) {
  if (f.paused) return [3, 'Paused'];
  if (!f.srs.reps) return [2, 'New'];
  if (f.srs.due <= now) return [0, 'Due now'];
  return [1, 'Next ' + monthDay(dayKey(f.srs.due))];
}
// Every word typed must be somewhere in the question, answer or deck name.
export function searchFacts(list, q) {
  const words = plain(q).split(/\s+/).filter(Boolean);
  return words.length ? list.filter((f) => { const t = plain(`${f.f} ${f.b} ${f.c}`); return words.every((w) => t.includes(w)); }) : list;
}
export function decksOf(list) {
  const by = new Map();
  for (const f of list) { const k = f.c || 'No deck'; if (!by.has(k)) by.set(k, []); by.get(k).push(f); }
  return [...by.entries()].map(([name, facts]) => ({ name, facts })).sort((a, b) => a.name.localeCompare(b.name));
}
const inOrder = (list, now) => list.map((f) => [standing(f, now), f]).sort((a, b) => a[0][0] - b[0][0] || (a[1].srs.due || 0) - (b[1].srs.due || 0) || a[1].f.localeCompare(b[1].f));

function List({ facts, deck, onDelete }) {
  const [open, setOpen] = useState(null);
  const [n, setN] = useState(PAGE);
  const now = Date.now();
  const rows = inOrder(facts, now);
  return html`<div class="fact-list">
    ${rows.slice(0, n).map(([[g, words], f]) => html`<div class=${cx('fact-row', open === f.id && 'open')} key=${f.id}>
      <button aria-expanded=${open === f.id} onClick=${() => setOpen(open === f.id ? null : f.id)}><span class="grow"><b><${MathText} text=${f.f} tex=${f.fx} flat /></b>${deck ? html`<small>${f.c}</small>` : null}</span><span class=${'when g' + g}>${words}</span></button>
      ${open === f.id ? html`<div class="ans"><p><${MathText} text=${f.b} tex=${f.bx} /></p><small>${f.srs.reps ? `Reviewed ${f.srs.reps} ${f.srs.reps === 1 ? 'time' : 'times'}${f.srs.lapses ? `, forgotten ${f.srs.lapses}` : ''}` : 'Not shown yet'}</small><button class="btn small quiet" aria-label=${`Delete: ${f.f}`} onClick=${() => onDelete(f)}><${I.trash} />Delete</button></div>` : null}</div>`)}
    ${rows.length > n ? html`<button class="btn small quiet" onClick=${() => setN(n + PAGE)}>Show ${Math.min(PAGE, rows.length - n)} more of ${rows.length - n}</button>` : null}
  </div>`;
}

export function FactsView({ onBack, from, onToast }) {
  const [q, setQ] = useState('');
  const [deck, setDeck] = useState(null);
  const [bin, setBin] = useState(false);
  const p = model.profile();
  const all = model.facts().map((f) => ({ ...f, paused: model.isPaused(f, p) }));
  const decks = decksOf(all);
  const gone = model.deletedFacts();
  const del = (f) => { model.deleteFact(f); onToast?.({ text: 'Fact deleted', ms: 6000, undo: () => model.restoreFact(f) }); };
  const now = Date.now();
  const hits = q.trim() ? searchFacts(all, q) : null;
  const live = all.filter((f) => !f.paused);
  const due = live.filter((f) => f.srs.reps && f.srs.due <= now).length, fresh = live.filter((f) => !f.srs.reps).length;
  const subjects = [...new Set(decks.map((d) => model.subjectOf(d.name)))];
  return html`
    <div class="view" key="facts"><div class="col">
      <div class="facts-top"><button class="icon-btn" onClick=${onBack} aria-label=${'Back to ' + from}><${I.left} /></button><h1>Your facts</h1></div>
      <p class="sub">${all.length} stored: ${due} due for review, ${fresh} not seen yet, ${live.length - due - fresh} scheduled${all.length > live.length ? `, ${all.length - live.length} paused` : ''}.</p>
      <input class="input facts-find" type="search" value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Search questions and answers" aria-label="Search your facts" autocomplete="off" />
      ${hits ? html`<p class="note" role="status">${hits.length ? `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}` : 'No fact has all of those words.'}</p>${hits.length ? html`<div class="panel tight"><${List} key=${q} facts=${hits} deck onDelete=${del} /></div>` : null}`
        : subjects.map((s) => { const mine = decks.filter((d) => model.subjectOf(d.name) === s), off = mine[0].facts[0].paused;
          return html`<div class=${cx('subject', off && 'off')} key=${s}><div class="subject-head"><h3>${s}</h3><button class="btn small quiet" aria-label=${`${off ? 'Resume' : 'Pause'} ${s}`} onClick=${() => model.pauseSubject(s, !off)}>${off ? 'Resume' : 'Pause'}</button></div>
          ${off ? html`<p class="note">Paused. These don’t come up, and your progress is kept.</p>` : null}
          ${mine.map((d) => { const on = deck === d.name;
          return html`<div class="panel tight" key=${d.name}><button class="deck-head" aria-expanded=${on} onClick=${() => setDeck(on ? null : d.name)}>
            <span class="grow"><b>${d.name}</b><small>${d.facts.length} ${d.facts.length === 1 ? 'fact' : 'facts'}, ${d.facts.filter((f) => f.srs.reps).length} seen</small></span><i class=${cx('chev', on && 'on')}><${I.next} /></i></button>
            ${on ? html`<${List} facts=${d.facts} onDelete=${del} />` : null}</div>`; })}</div>`; })}
      ${gone.length && !hits ? html`<div class="subject" key="deleted"><div class="panel tight"><button class="deck-head" aria-expanded=${bin} onClick=${() => setBin(!bin)}>
        <span class="grow"><b>Deleted</b><small>${gone.length} ${gone.length === 1 ? 'fact' : 'facts'}. Importing again won’t bring ${gone.length === 1 ? 'it' : 'them'} back.</small></span><i class=${cx('chev', bin && 'on')}><${I.next} /></i></button>
        ${bin ? html`<div class="fact-list">${gone.map((f) => html`<div class="fact-row bin" key=${f.id}><span class="grow"><b><${MathText} text=${f.f} tex=${f.fx} flat /></b><small>${f.c}</small></span><button class="btn small quiet" aria-label=${`Restore: ${f.f}`} onClick=${() => model.restoreFact(f)}>Restore</button></div>`)}</div>` : null}</div></div>` : null}
    </div></div>`;
}

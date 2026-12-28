// Train: pick one drill and practise it on purpose. Still counts toward the
// time limits, and each session is a single round that ends.

import { html, useState, useStore, cx } from './h.js';
import { I } from './icons.js';
import * as model from '../core/model.js';
import * as B from '../core/blackjack.js';
import { GAMES, GAME_ORDER, describeLevel } from '../core/games.js';
import { levelOf, accuracy } from '../core/adaptive.js';
import { TONE } from '../drills/shell.js';
import { SrsDrill } from '../drills/srs.js';
import { FrenchDrill } from '../drills/french.js';
import { CountDrill } from '../drills/count.js';
import { GameDrill } from '../drills/games.js';
import { Seg } from './controls.js';

export function TrainView({ paused }) {
  useStore();
  const [session, setSession] = useState(null);
  const [round, setRound] = useState(0);
  const [between, setBetween] = useState(false);
  const [chartOpen, setChartOpen] = useState(false);
  const p = model.profile();

  if (session) {
    const C = { srs: SrsDrill, french: FrenchDrill, count: CountDrill, game: GameDrill }[session.type];
    return html`
      <div class="session">
        <div class="bar"><button class="btn small quiet" onClick=${() => setSession(null)}><${I.left} />Done</button><span class="spacer" style="flex:1"></span><span class="note">Round ${round + 1}</span></div>
        <div class="paper">${between
          ? html`<div class="end round-end">
              <h2>Round ${round + 1} done.</h2>
              <p class="lede">${round >= 2 ? 'That’s three in a row. Spaced practice beats a long sitting; come back later.' : 'A round is the unit. Stop here or take one more.'}</p>
              <button class="btn" onClick=${() => { setBetween(false); setSession(null); }}>Done</button>
              ${round < 2 ? html`<button class="btn quiet" onClick=${() => { setBetween(false); setRound(round + 1); }}>One more round</button>` : null}
            </div>`
          : html`<${C} key=${round} active=${!paused} next=${() => setBetween(true)} ...${session.props} />`}</div>
      </div>`;
  }

  const start = (type, props = {}) => { setRound(0); setBetween(false); setSession({ type, props }); };
  const tile = (kind, icon, title, sub, skillId, onClick, locked) => {
    const s = skillId ? model.skill(skillId) : null;
    const acc = s ? accuracy(s) : null;
    return html`<button class=${cx('train-tile', locked && 'locked')} disabled=${locked} onClick=${onClick} style=${{ '--tone': TONE[kind][0], '--tone-wash': TONE[kind][1] }}>
      <span class="badge"><${locked ? I.lock : icon} /></span><b>${title}</b><small>${sub}</small>
      ${s && s.n ? html`<span class="lv">Lv ${levelOf(s)}${acc != null ? ` · ${Math.round(acc * 100)}%` : ''}</span>` : null}</button>`;
  };
  const due = model.dueFacts().length;
  const nFacts = model.factCount();
  const pb = model.skill('count:speed').best?.deckSeconds;

  return html`
    <div class="view"><div class="col">
      <h1>Train</h1><p class="sub">One round at a time. The clock still runs.</p>

      <div class="panel"><h3>Card counting</h3>
        <div class="train-grid">${model.COUNT_STAGES.map((st, k) => tile('count', I.cards, st.name, k === 2 && pb ? `Best deck: ${pb.toFixed(1)} s` : st.blurb, 'count:' + st.id, () => start('count', { stage: st.id }), k + 1 > p.count.unlocked))}</div>
        <div class="row" style="flex-wrap:wrap;border:0;padding:0"><div class="grow" style="flex-basis:100%"><div class="t">Table rules</div><div class="d">6 decks, double after split, late surrender.</div></div>
          <${Seg} value=${p.count.rules.h17 ? 'h17' : 's17'} label="Dealer rule" options=${[['h17', 'Dealer hits soft 17'], ['s17', 'Dealer stands']]} onChange=${(v) => model.saveProfile({ count: { ...p.count, rules: { ...p.count.rules, h17: v === 'h17' } } })} /></div>
        <button class="btn small quiet" onClick=${() => setChartOpen(!chartOpen)}>${chartOpen ? 'Hide' : 'Show'} the strategy chart</button>
        ${chartOpen ? html`<${Chart} rules=${p.count.rules} />` : null}
      </div>

      <div class="panel"><h3>French</h3>
        <div class="train-grid">
          ${tile('french', I.speaker, 'Listening', 'Hear it, pick or type it', 'french', () => start('french', { kind: 'listen' }))}
          ${tile('french', I.fr, 'Recall', 'English to French', 'french', () => start('french', { kind: 'recall' }))}
          ${tile('french', I.deck, 'Build sentences', 'Word tiles', 'french', () => start('french', { kind: 'build' }))}
          ${tile('french', I.bulb, 'Vocabulary', 'Words that trip you up', 'french', () => start('french', { kind: 'vocab' }))}
        </div></div>

      <div class="panel"><h3>Brain games</h3>
        <div class="train-grid">${GAME_ORDER.map((id) => tile('game', I.brain, GAMES[id].name, describeLevel(id, model.skill('game:' + id).skill), 'game:' + id, () => start('game', { game: id })))}</div></div>

      <div class="panel"><h3>Your facts</h3>
        ${nFacts ? html`<div class="train-grid">${tile('srs', I.bulb, `${due} due`, `${nFacts} facts in total`, null, () => start('srs', { count: 8 }), due === 0)}</div>`
          : html`<div class="empty">No facts yet. Import your RemNote export in Settings.</div>`}</div>
    </div></div>`;
}

function Chart({ rules }) {
  const c = B.chart(rules);
  const ups = B.UPS;
  const block = (title, rows, label) => html`
    <div class="label" style="margin-top:6px">${title}</div>
    <div class="chart" style=${{ gridTemplateColumns: `42px repeat(${ups.length}, 1fr)` }}>
      <span class="hd"></span>${ups.map((u) => html`<span class="hd">${u === 'T' ? '10' : u}</span>`)}
      ${rows.map((k) => html`<span class="hd">${label(k)}</span>${ups.map((u) => { const code = c[title === 'Hard' ? 'hard' : title === 'Soft' ? 'soft' : 'pairs'][k][u]; return html`<span class=${code[0]} title=${code}>${code}</span>`; })}`)}
    </div>`;
  const hard = Object.keys(c.hard).map(Number).filter((n) => n >= 8 && n <= 17).sort((a, b) => b - a);
  const soft = Object.keys(c.soft).map(Number).sort((a, b) => b - a);
  const pairs = Object.keys(c.pairs);
  return html`<div data-scroll>
    ${block('Hard', hard, (k) => k)}
    ${block('Soft', soft, (k) => 'A,' + (k - 11))}
    ${block('Pairs', pairs, (k) => `${k === 'T' ? '10' : k},${k === 'T' ? '10' : k}`)}
    <p class="hint" style="margin-top:8px">H hit · S stand · D double (Ds: else stand) · P split (Ph: only if you can double after) · R surrender (Rh/Rs/Rp: else hit, stand, split)</p></div>`;
}

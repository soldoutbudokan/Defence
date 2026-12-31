// Train: pick one drill and practise it on purpose. Still counts toward the
// time limits, and each session is a single round that ends.

import { html, useState, useStore, cx } from './h.js';
import { I } from './icons.js';
import * as model from '../core/model.js';
import * as B from '../core/blackjack.js';
import { GAMES, GAME_ORDER, describeLevel } from '../core/games.js';
import { levelOf, accuracy, levelProgress } from '../core/adaptive.js';
import { toneVars } from '../drills/shell.js';
import { SrsDrill } from '../drills/srs.js';
import { FrenchDrill } from '../drills/french.js';
import { CountDrill, STAGE_ICON } from '../drills/count.js';
import { GameDrill, GAME_ICON } from '../drills/games.js';
import { Seg } from './controls.js';
import { RikkenTable } from './rikken.js';
import { FactsView } from './facts.js';

export function TrainView({ paused, onToast }) {
  useStore();
  const [session, setSession] = useState(null);
  const [round, setRound] = useState(0);
  const [chartOpen, setChartOpen] = useState(false);
  const [browse, setBrowse] = useState(false);
  const p = model.profile();

  if (browse) return html`<${FactsView} from="Train" onToast=${onToast} onBack=${() => setBrowse(false)} />`;

  if (session?.type === 'rikken') return html`
    <div class="session" key="rikken">
      <div class="bar"><button class="icon-btn" aria-label="Done" onClick=${() => setSession(null)}><${I.x} /></button><span style="flex:1"></span></div>
      <div class="paper"><${RikkenTable} active=${!paused} onExit=${() => setSession(null)} /></div>
    </div>`;

  if (session) {
    const C = { srs: SrsDrill, french: FrenchDrill, count: CountDrill, game: GameDrill }[session.type];
    const last = round >= 2;
    return html`
      <div class="session" key="session">
        <div class="bar"><button class="icon-btn" aria-label="Done" onClick=${() => setSession(null)}><${I.x} /></button><span style="flex:1"></span><span class="note">Round ${round + 1} of 3</span></div>
        <div class="paper"><${C} key=${round} active=${!paused} onToast=${onToast} next=${() => setSession(null)} more=${last ? null : () => setRound(round + 1)}
          note=${last ? 'That’s three in a row. Spaced practice beats a long sitting, so come back later.' : ''} ...${session.props} /></div>
      </div>`;
  }

  const start = (type, props = {}) => { setRound(0); setSession({ type, props }); };
  const due = model.dueFacts().length;
  const nFacts = model.factCount();
  const pb = model.skill('count:speed').best?.deckSeconds;
  const lv = (id) => { const s = model.skill(id); return s.n ? s : null; };
  // One square button with its own colour and picture.
  const tile = (tone, icon, title, sub, id, onClick, off) => {
    const s = id ? lv(id) : null;
    return html`<button class="train-tile" key=${title} disabled=${off} onClick=${onClick} style=${toneVars(tone)}>
      <span class="badge"><${icon} /></span><b>${title}</b><small>${sub}</small>
      ${s ? html`<span class="tile-lv"><span>Lv ${levelOf(s)}</span><i><em style=${{ width: Math.max(6, levelProgress(s) * 100) + '%' }}></em></i></span>` : null}</button>`;
  };
  const head = (tone, title, sub, right) => html`<div class="unit" style=${toneVars(tone)}><div><h3>${title}</h3><p>${sub}</p></div>${right || null}</div>`;
  const at = p.count.unlocked;
  const fr = lv('french');
  const rk = model.rikkenTotals();

  return html`
    <div class="view" key="menu"><div class="col">
      <h1>Train</h1>

      ${nFacts ? html`<button class="train-tile wide" disabled=${due === 0} onClick=${() => start('srs', { count: 8 })} style=${toneVars('srs')}>
        <span class="badge"><${I.bulb} /></span><span class="grow"><b>${due ? `${due} ${due === 1 ? 'fact' : 'facts'} due` : 'Facts are up to date'}</b><small>${nFacts} stored. Eight at a time.</small></span>${due ? html`<${I.right} />` : null}</button>
        <button class="btn small quiet see-facts" onClick=${() => setBrowse(true)}>See all ${nFacts} facts</button>`
        : html`<div class="train-tile wide" style=${toneVars('srs')}><span class="badge"><${I.bulb} /></span><span class="grow"><b>No facts yet</b><small>Import your RemNote export in Settings.</small></span></div>`}

      <button class="rk-door" style=${toneVars('rikken')} onClick=${() => start('rikken')}>
        <span><b>Rikken</b><small>${rk ? `${rk.hands} ${rk.hands === 1 ? 'hand' : 'hands'}, ${rk.choices ? Math.round((100 * rk.good) / rk.choices) + '% of choices right' : 'just started'}` : 'Bid, find your partner, take tricks. Three computer players.'}</small></span>
        <span class="fan" aria-hidden="true"><span>A<br />♠</span><span class="red">K<br />♥</span><span>Q<br />♣</span></span></button>

      <section class="unit-box">${head('count', 'Card counting', `Stage ${Math.min(at, model.COUNT_STAGES.length)} of ${model.COUNT_STAGES.length}: ${model.COUNT_STAGES[Math.min(at, model.COUNT_STAGES.length) - 1].name}`)}
        <div class="path" style=${toneVars('count')}>${model.COUNT_STAGES.map((st, k) => {
          const s = lv('count:' + st.id), locked = k + 1 > at, now = k + 1 === at, acc = s ? accuracy(s) : null;
          return html`<button class=${cx('node-row', locked && 'locked', now && 'now')} key=${st.id} disabled=${locked} onClick=${() => start('count', { stage: st.id })}>
            <span class="node">
              <svg class="nring" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" /><circle class="p" cx="50" cy="50" r="46" pathLength="100" stroke-dasharray=${`${s && !locked ? Math.min(100, (s.skill / 10) * 100) : 0} 100`} /></svg>
              <span class="badge"><${locked ? I.lock : STAGE_ICON[st.id]} /></span></span>
            <span class="node-t"><b>${st.name}</b><small>${st.id === 'speed' && pb ? `Best deck ${pb.toFixed(1)} s` : st.blurb}</small>${s && !locked ? html`<small class="lvl">Level ${levelOf(s)}${acc != null ? `, ${Math.round(acc * 100)}% right` : ''}</small>` : null}</span>
          </button>`; })}</div>
        <div class="unit-foot"><div class="row" style="flex-wrap:wrap"><div class="grow" style="flex-basis:100%"><div class="t">Table rules</div><div class="d">6 decks, double after split, late surrender.</div></div>
          <${Seg} value=${p.count.rules.h17 ? 'h17' : 's17'} label="Dealer rule" options=${[['h17', 'Dealer hits soft 17'], ['s17', 'Dealer stands']]} onChange=${(v) => model.saveProfile({ count: { ...p.count, rules: { ...p.count.rules, h17: v === 'h17' } } })} /></div>
        <button class="btn small quiet" onClick=${() => setChartOpen(!chartOpen)}>${chartOpen ? 'Hide' : 'Show'} the strategy chart</button>
        ${chartOpen ? html`<${Chart} rules=${p.count.rules} />` : null}</div>
      </section>

      <section class="unit-box">${head('french', 'French', fr ? `Level ${levelOf(fr)}, three questions a round` : 'Three questions a round')}
        <div class="train-grid">
          ${tile('french', I.speaker, 'Listening', 'Hear it, then pick or type it', null, () => start('french', { kind: 'listen' }))}
          ${tile('french', I.say, 'Recall', 'English to French', null, () => start('french', { kind: 'recall' }))}
          ${tile('french', I.blocks, 'Build', 'Put the words in order', null, () => start('french', { kind: 'build' }))}
          ${tile('french', I.book, 'Vocabulary', 'Words that trip you up', null, () => start('french', { kind: 'vocab' }))}
          ${tile('french', I.article, 'From articles', 'Real sentences, one word missing', null, () => start('french', { kind: 'press' }))}
        </div></section>

      <section class="unit-box">${head('game', 'Brain games', 'Each one finds your level')}
        <div class="train-grid">${GAME_ORDER.map((id) => tile(id, GAME_ICON[id] || I.brain, GAMES[id].name, describeLevel(id, model.skill('game:' + id).skill), 'game:' + id, () => start('game', { game: id })))}</div></section>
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

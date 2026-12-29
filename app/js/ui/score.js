// The weekly scoreboard.

import { html, useState, useStore, cx } from './h.js';
import { I } from './icons.js';
import * as model from '../core/model.js';
import { DOW, dayKey, monthDay } from '../core/dates.js';
import { levelOf, levelProgress, accuracy, playerLevel } from '../core/adaptive.js';
import { levelFromSkill } from '../core/french.js';
import { summarize } from '../core/prefs.js';
import { GAMES, GAME_ORDER } from '../core/games.js';

const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '–');

function Delta({ now, prev, lowerBetter, neutral, unit = '' }) {
  if (!prev && !now) return null;
  const d = Math.round(now - prev);
  if (d === 0) return html`<span class="delta">same as last week</span>`;
  const good = lowerBetter ? d < 0 : d > 0;
  if (neutral) return html`<span class="delta">${d > 0 ? '+' : '−'}${Math.abs(d)}${unit} vs last week</span>`;
  return html`<span class=${cx('delta', good ? 'up' : 'down')}>${d > 0 ? '+' : '−'}${Math.abs(d)}${unit} vs last week</span>`;
}

export function ScoreView() {
  useStore();
  const [off, setOff] = useState(0);
  const w = model.week(off), prev = model.week(off - 1);
  const p = model.profile();
  const pr = model.progress();
  const today = dayKey(Date.now());
  const limit = p.limits.dayMin;
  const maxMin = Math.max(limit * 1.15, ...w.days.map((d) => d.activeMs / 60000));
  const st = model.streakStatus();
  const lvl = playerLevel(pr.xp);
  const rated = w.alpha + w.slop + w.skipped;
  const fr = model.skill('french');
  const stages = model.COUNT_STAGES;
  const pb = model.skill('count:speed').best?.deckSeconds;
  const sum = summarize(model.prefModel());

  const wk = off === 0 ? 'this week' : 'that week';
  return html`
    <div class="view"><div class="col">
      <h1>${off === 0 ? 'This week' : off === -1 ? 'Last week' : `Week of ${monthDay(w.keys[0])}`}</h1>
      <div class="row" style="padding:0 4px;min-height:0;margin-top:-8px">
        <span class="sub grow" style="margin:0;padding:0">${monthDay(w.keys[0])} to ${monthDay(w.keys[6])}</span>
        <button class="btn small quiet" onClick=${() => setOff(off - 1)} aria-label="Previous week"><${I.left} /></button>
        <button class="btn small quiet" disabled=${off === 0} onClick=${() => setOff(off + 1)} aria-label="Next week"><${I.right} /></button>
      </div>

      <div class="panel">
        <div class="hero-num"><span class="v">${w.days.reduce((n, d) => n + Math.round(d.activeMs / 60000), 0)}</span><span class="u">${Math.round(w.minutes) === 1 ? 'minute' : 'minutes'} here</span><span style="flex:1"></span>${prev.visits ? html`<${Delta} now=${w.minutes} prev=${prev.minutes} lowerBetter unit=" min" />` : null}</div>
        <div class="bars">
          <div class="limit" style=${{ bottom: `calc(${(limit / maxMin) * 100}% * 0.72 + 22px)` }}><span>${limit} min limit</span></div>
          ${w.days.map((d, i) => { const m = d.activeMs / 60000; return html`
            <div class=${cx('b', m > limit && 'over', d.key === today && 'today', !m && 'none')}>
              <em>${m ? Math.round(m) : ''}</em><i style=${{ height: `${(m / maxMin) * 72}%` }}></i><small>${DOW[i]}</small></div>`; })}
        </div>
        <p class="hint">${w.visits} ${w.visits === 1 ? 'visit' : 'visits'} on ${Math.max(w.activeDays, w.visits ? 1 : 0)} ${Math.max(w.activeDays, w.visits ? 1 : 0) === 1 ? 'day' : 'days'}. Limits ignored ${w.ignores} ${w.ignores === 1 ? 'time' : 'times'}.</p>
      </div>

      <div class="tiles2">
        <div class="panel" style="--tc:#26334d;--to:#ffffff"><div class="hero-num"><span class="v">${w.intercepts}</span></div><h3>Twitter visits intercepted</h3><${Delta} now=${w.intercepts} prev=${prev.intercepts} neutral /></div>
        <div class="panel" style="--tc:#ffc61a;--to:#2a1c00"><div class="hero-num"><span class="v">${w.alpha}</span></div><h3>Cards marked alpha</h3><p class="hint">${rated ? `${pct(w.alpha, rated)} of ${rated} seen, ${w.slop} slop` : 'none rated yet'}</p></div>
        <div class="panel" style="--tc:#79d2ff;--to:#04233d"><div class="hero-num"><span class="v">${w.srs}</span></div><h3>Facts reviewed</h3><p class="hint">${w.srs ? `${pct(w.srsRight, w.srs)} remembered` : `${model.factCount()} ${model.factCount() === 1 ? 'fact' : 'facts'} stored`}</p></div>
        <div class="panel" style="--tc:#ff8a3d;--to:#331200"><div class="hero-num"><span class="v">${st.n}</span><span class="u">day streak</span></div><h3>Level ${lvl.level}</h3><div class="meter plain"><i style=${{ width: lvl.frac * 100 + '%' }}></i></div><p class="hint">${lvl.need - lvl.into} xp to level ${lvl.level + 1}. Best streak ${st.best}.</p></div>
      </div>

      <div class="panel"><h3>French</h3>
        <div class="skillrow"><span class="t">${levelFromSkill(fr.skill)} · level ${levelOf(fr)}</span><span class="n">${w.french ? pct(w.frenchRight, w.french) : '–'} ${wk}</span>
          <div class="meter good"><i style=${{ width: levelProgress(fr) * 100 + '%' }}></i></div>
          <span class="d">${w.french ? `${w.french} answers ${wk}` : `None yet ${wk}`}, ${fr.n} all time. Best run ${fr.bestStreak}.</span></div>
      </div>

      <div class="panel"><h3>Card counting</h3>
        ${stages.map((s, k) => { const sk = model.skill('count:' + s.id); const locked = k + 1 > p.count.unlocked; const a = accuracy(sk); return html`
          <div class="skillrow" style=${{ opacity: locked ? 0.45 : 1 }}><span class="t">${s.name}</span><span class="n">${locked ? 'locked' : sk.n ? `Lv ${levelOf(sk)}${a != null ? ` · ${Math.round(a * 100)}%` : ''}` : 'not started'}</span>
            <div class="meter good"><i style=${{ width: (locked || !sk.n ? 0 : (sk.skill / 10) * 100) + '%' }}></i></div>
            ${s.id === 'speed' && pb ? html`<span class="d">Best clean deck: ${pb.toFixed(1)} s (under 30 is the standard, 25 is good).</span>` : null}</div>`; })}
        <p class="hint">${w.count ? `${w.count} answers ${wk}, ${pct(w.countRight, w.count)} right.` : `No counting answers yet ${wk}.`}</p>
      </div>

      <div class="panel"><h3>Brain games</h3>
        ${GAME_ORDER.map((id) => { const sk = model.skill('game:' + id); const a = accuracy(sk); return html`
          <div class="skillrow" style=${{ opacity: sk.n ? 1 : 0.5 }}><span class="t">${GAMES[id].name}</span><span class="n">${sk.n ? `Lv ${levelOf(sk)}${a != null ? ` · ${Math.round(a * 100)}%` : ''} · best run ${sk.bestStreak}` : 'not played'}</span>
            <div class="meter good"><i style=${{ width: (sk.n ? (sk.skill / 10) * 100 : 0) + '%' }}></i></div></div>`; })}
        <p class="hint">${w.games ? `${w.games} answers ${wk}, ${pct(w.gamesRight, w.games)} right.` : `No games yet ${wk}.`} The target is about 83%: lower means it is too hard, higher too easy, and the level moves to fix that.</p>
      </div>

      ${model.rikkenTotals() ? html`<div class="panel"><h3>Rikken</h3>
        <div class="skillrow"><span class="t">${w.rikken ? `${w.rikkenPoints > 0 ? '+' : w.rikkenPoints < 0 ? '−' : ''}${Math.abs(w.rikkenPoints)} points ${wk}` : `No hands ${wk}`}</span><span class="n">${w.rikken ? `${w.rikken} ${w.rikken === 1 ? 'hand' : 'hands'}` : ''}</span>
          <div class="meter good"><i style=${{ width: (w.rikkenChoices ? (100 * w.rikkenGood) / w.rikkenChoices : 0) + '%' }}></i></div>
          <span class="d">${w.rikkenChoices ? `${pct(w.rikkenGood, w.rikkenChoices)} of your ${w.rikkenChoices} choices were the best or close to it. ` : ''}${model.rikkenTotals().hands} hands all time.</span></div></div>` : null}

      <div class="panel"><h3>What your ratings taught the feed</h3>
        ${sum.total < 5 ? html`<p class="hint">Rate a few more cards. After about five it starts to reorder and filter.</p>` : html`
          ${sum.likes.length ? html`<div><span class="label">More of</span><div class="togs">${sum.likes.map((x) => html`<span class="chip" style="--tone:var(--alpha-fill)">${x.label} · ${x.alpha}/${x.n}</span>`)}</div></div>` : null}
          ${sum.dislikes.length ? html`<div><span class="label">Less of</span><div class="togs">${sum.dislikes.map((x) => html`<span class="chip" style="--tone:var(--slop-fill)">${x.label} · ${x.alpha}/${x.n}</span>`)}</div></div>` : null}
          ${!sum.likes.length && !sum.dislikes.length ? html`<p class="hint">No clear patterns yet across ${sum.total} ratings.</p>` : null}`}
      </div>
    </div></div>`;
}

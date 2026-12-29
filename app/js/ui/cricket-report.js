// How far each model can be trusted, in its own words. Every figure and sentence here is read from the method note the
// model's build writes beside its parameters (see reportCard in tools/cricket-data.mjs); this file only lays them out.

import { html, useState, cx } from './h.js';
import { wilson, longDate } from '../cricket/view.js';
export { longDate };

export const FORMAT_NAMES = { t20: 'T20', odi: 'ODI', test: 'Test' };
const f3 = (x) => x.toFixed(3);
const pc1 = (x) => `${(100 * x).toFixed(1)}%`;
/** the four scores on one scale, best first, each set against a coin */
function Scores({ card }) {
  const s = card.scores;
  const rows = [['This model', s.model, 'me'], ['Results-only Elo', s.elo, ''], ['The old model', s.old, ''], ['A coin', s.coin, 'coin']].sort((a, b) => a[1] - b[1]);
  // one scale for every model (the widest gap any of them shows is about 0.1), so a sliver here means what it looks like
  const span = Math.max(0.12, ...rows.map((r) => Math.abs(r[1] - s.coin)));
  return html`
    <div class="ck-rc-scores" role="table" aria-label="Log loss on the winner, lower is better">
      <div class="ck-rc-sh" role="row"><span role="columnheader">Forecaster</span><span role="columnheader" class="v">Loss</span><span role="columnheader" class="ax"><span>better</span><span class="mid">a coin</span><span>worse</span></span></div>
      ${rows.map(([name, v, kind]) => {
        const d = v - s.coin, w = `${(Math.min(1, Math.abs(d) / span) * 100).toFixed(1)}%`, level = Math.abs(d) < 0.0005;
        return html`<div class=${cx('ck-rc-score', kind)} role="row" key=${name}>
          <span class="nm" role="cell"><b>${name}</b><small>${kind === 'coin' ? 'the mark to beat' : level ? 'level with a coin' : `${f3(Math.abs(d))} ${d < 0 ? 'better' : 'worse'}`}</small></span>
          <span class="v" role="cell">${f3(v)}</span>
          <span class="ck-rc-bar" role="cell" aria-hidden="true"><span class="neg">${d < 0 && !level ? html`<i style=${{ width: w }}></i>` : null}</span><span class="pos">${d > 0 && !level ? html`<i style=${{ width: w }}></i>` : null}</span></span>
        </div>`;
      })}
    </div>`;
}

/** what it said of its favourites against how often they won: a tick, a dot, and how far chance alone could move the dot */
function Favourites({ card }) {
  const rows = card.fav.rows.map((r) => ({ ...r, ci: wilson(r.won, r.n) }));
  // one scale for every model, so the cards can be set side by side: a range that runs off its left end is cut there
  const lo = 0.3, at = (x) => `${(((Math.max(lo, Math.min(1, x)) - lo) / (1 - lo)) * 100).toFixed(2)}%`;
  const ticks = []; for (let t = lo; t <= 1.0001; t += 0.1) ticks.push(Math.round(t * 10) / 10);
  return html`
    <div class="ck-rc-fav" role="table" aria-label=${`Favourites, ${card.fav.of}: what the model said and how often they won`}>
      <div class="ck-rc-fh" role="row"><span role="columnheader">Quoted</span><span role="columnheader" class="n">Matches</span><span role="columnheader" class="n">Said</span><span role="columnheader" class="n">Won</span>
        <span role="columnheader" class="ax" aria-hidden="true">${ticks.map((t) => html`<span key=${t} style=${{ left: at(t) }}>${Math.round(t * 100)}%</span>`)}</span></div>
      ${rows.map((r) => {
        const inside = r.said >= r.ci[0] && r.said <= r.ci[1];
        return html`<div class="ck-rc-frow" role="row" key=${r.bin}>
          <span role="cell" class="bin">${r.bin}</span><span role="cell" class="n">${r.n}</span><span role="cell" class="n">${pc1(r.said)}</span><span role="cell" class="n"><b>${pc1(r.won)}</b></span>
          <span role="cell" class="ck-rc-track" title=${`Quoted ${r.bin}: said ${pc1(r.said)}, won ${pc1(r.won)} of ${r.n}. With ${r.n} matches the true rate could lie anywhere from ${pc1(r.ci[0])} to ${pc1(r.ci[1])}. What it said is ${inside ? 'inside' : 'outside'} that range.`}>
            ${ticks.map((t) => html`<i class="g" key=${t} style=${{ left: at(t) }}></i>`)}
            <i class=${cx('ci', r.ci[0] < lo && 'cut')} style=${{ left: at(r.ci[0]), width: `calc(${at(r.ci[1])} - ${at(r.ci[0])})` }}></i>
            <i class=${cx('said', !inside && 'out')} style=${{ left: at(r.said) }}></i>
            <i class="won" style=${{ left: at(r.won) }}></i>
          </span>
        </div>`;
      })}
      <div class="ck-rc-key" aria-hidden="true"><span><i class="said"></i>what it said</span><span><i class="won"></i>how often they won</span><span><i class="ci"></i>where the true rate could lie, with so few matches (95%)${rows.some((r) => r.ci[0] < lo) ? `; an arrow where it runs below ${Math.round(lo * 100)}%` : ''}</span></div>
    </div>`;
}

/** The card's scores in one plain sentence: did it beat a coin, and a rating that knows only results?
    { text, short } - short is the clause alone, for a line inside a match. A gap under 0.003 is called level. */
export function verdictOf(card) {
  if (!card || !card.scores) return null;
  const s = card.scores, f3 = (x) => x.toFixed(3), near = 0.003, of = /^IPL/.test(card.title || '') ? card.of.replace(/^matches/, 'IPL matches') : card.of;
  const what = `${card.n.toLocaleString('en')} ${of} it had not seen`;
  if (s.model > s.coin - near) return { short: 'it picked winners no better than a coin', text: `On ${what}, the model picked winners no better than a coin: its log loss was ${f3(s.model)} and a coin's is ${f3(s.coin)}.` };
  if (s.elo == null) return { short: 'it beat a coin', text: `On ${what}, the model beat a coin (${f3(s.model)} against ${f3(s.coin)}).` };
  if (s.model > s.elo + near) return { short: 'it beat a coin, but a rating that knows only results did better',
    text: `On ${what}, the model beat a coin (${f3(s.model)} against ${f3(s.coin)}), but a results-only Elo rating, which knows nothing of the players, did better still (${f3(s.elo)}).` };
  if (s.model < s.elo - near) return { short: 'it beat a coin, and a rating that knows only results',
    text: `On ${what}, the model beat a coin (${f3(s.model)} against ${f3(s.coin)}) and did better than a results-only Elo rating (${f3(s.elo)}).` };
  return { short: 'it beat a coin and was level with a rating that knows only results', text: `On ${what}, the model beat a coin (${f3(s.model)} against ${f3(s.coin)}) and was level with a results-only Elo rating (${f3(s.elo)}).` };
}
/** where the published price is the simulator and something else besides: the game shows the simulator alone */
export const PUBLISHED = { test: 'The price BeatingAnything publishes for a Test is half this and half an Elo rating, so the two will differ.', odi: 'When an associate side plays, the price BeatingAnything publishes is half this and half an Elo rating.' };

/** One format's card. `compact` leaves out the weaknesses' heading copy for use inside a match. */
export function ReportBody({ card, fmt }) {
  if (!card) return null;
  const sure = card.fav.rows.filter((r) => { const c = wilson(r.won, r.n); return r.said < c[0] || r.said > c[1]; });
  return html`
    <div class="ck-rc">
      ${verdictOf(card) ? html`<p class="ck-rc-verdict">${verdictOf(card).text} Lower is better.</p>` : null}
      <p class="lede">${card.stands} ${card.market ? html`<b>${card.market}</b>` : null}</p>
      ${fmt === 't20' ? html`<p class="ck-foot">The T20 model is judged on the IPL: those ${card.n} matches are IPL matches. The same model plays the T20 internationals and the other leagues here.</p>` : null}
      <div class="ck-h4">Picking the winner <small>log loss, lower is better</small></div>
      <${Scores} card=${card} />
      <p class="ck-foot">Log loss is the price of being wrong: the average of minus the log of the chance given to the side that won, over ${card.n.toLocaleString('en')} decided ${card.of}${card.toss ? ', with the toss known' : ''}. A coin always scores 0.693. Each bar is the distance from the coin, on the same scale for all three models.</p>
      <div class="ck-h4">When it names a favourite <small>${card.fav.of}</small></div>
      <${Favourites} card=${card} />
      <p class="ck-foot">${sure.length ? `In ${sure.length === 1 ? 'one row' : `${sure.length} rows`} (${sure.map((r) => r.bin).join(', ')}) what it said lies outside the range: there its favourites won ${sure.every((r) => r.said > r.won) ? 'less often than it said' : sure.every((r) => r.said < r.won) ? 'more often than it said' : 'at another rate than it said'}. Luck alone puts about one row in twenty outside.` : 'In every row what it said lies inside the range: the gaps are no more than the luck of that many matches.'} The range is this page's own sum, from the matches and the share won.</p>
      <div class="ck-h4">Beside the tables</div>
      <div class="ck-rc-notes">${card.notes.map((n) => html`<p key=${n.lead}><b>${n.lead}</b>${n.rest}</p>`)}</div>
      <div class="ck-h4">Where it is weak, in its own words</div>
      <ul class="ck-rc-weak">${card.weak.map((w, i) => html`<li key=${i}>${w.lead ? html`<b>${w.lead}</b>` : null}${w.rest}</li>`)}</ul>
    </div>`;
}

/** The card with a switch between the three models, for the way in. */
export function ReportCard({ manifest, start = 't20' }) {
  const [fmt, setFmt] = useState(start), f = manifest && manifest.formats, card = f && f[fmt] && f[fmt].card;
  if (!f || !Object.keys(FORMAT_NAMES).some((k) => f[k] && f[k].card)) return null;
  return html`
    <div class="panel ck-report">
      <div class="ck-rc-top"><h3>How far to trust them</h3>
        <div class="seg-ctl" role="group" aria-label="Which model">${Object.keys(FORMAT_NAMES).filter((k) => f[k] && f[k].card).map((k) => html`<button key=${k} aria-pressed=${fmt === k ? 'true' : 'false'} onClick=${() => setFmt(k)}>${FORMAT_NAMES[k]}</button>`)}</div></div>
      <p class="ck-rc-intro">Each model's own account of itself, on matches it had not seen when it priced them. The words and figures are from the method note its build writes.</p>
      <${ReportBody} card=${card} fmt=${fmt} />
      ${card ? html`<p class="ck-foot">From ${card.from} in ${manifest.source} at ${String(manifest.commit).slice(0, 7)}: the ${card.title}, built on ${longDate(f[fmt].meta.build)}.</p>` : null}
    </div>`;
}

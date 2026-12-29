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
        // (under 0.003 the verdict above calls two scores level, and a bar that short would be a blip)
        const d = v - s.coin, w = `${(Math.min(1, Math.abs(d) / span) * 100).toFixed(1)}%`, level = Math.abs(d) < 0.003;
        return html`<div class=${cx('ck-rc-score', kind)} role="row" key=${name}>
          <span class="nm" role="cell"><b>${name}</b><small>${kind === 'coin' ? 'the mark to beat' : level ? (Math.abs(d) < 0.0005 ? 'level with a coin' : `level with a coin (${f3(Math.abs(d))} ${d < 0 ? 'better' : 'worse'})`) : `${f3(Math.abs(d))} ${d < 0 ? 'better' : 'worse'}`}</small></span>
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
      <div class="ck-rc-key" aria-hidden="true"><span><i class="said"></i>what it said</span><span><i class="won"></i>how often they won</span><span><i class="ci"></i>where the true rate could lie, given that many matches (95%)${rows.some((r) => r.ci[0] < lo) ? `; an arrow where it runs below ${Math.round(lo * 100)}%` : ''}</span></div>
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

/** the note's figures as the rest of the game writes them: a dash for a range, a true minus for a negative number */
export const typo = (t) => String(t || '').replace(/(\d)-(\d+(?:\.\d+)?%)/g, '$1–$2').replace(/(^|[\s[(,])-(?=\d)/g, '$1−');
/** The note's own figures read back in plain words (this page's reading, said to be so): is it too sure of itself, and does it
    add anything beside a rating that knows only results? Null where the note has neither line. */
export function plainWords(card) {
  const out = [], find = (re) => (card.notes || []).find((n) => re.test(n.lead));
  const sl = find(/^Too sure/), q = sl && /is ([\d.]+) ± ([\d.]+)/.exec(sl.rest);
  if (q) {
    const v = Number(q[1]), se = Number(q[2]);
    out.push(v < 1 - 1.96 * se ? `Its odds are too sure of themselves. Scored afterwards, they would have done best pulled towards evens: multiplied by ${q[1]} on the log-odds scale, which turns a quoted 90% into ${Math.round(100 / (1 + Math.exp(-v * Math.log(9))))}%.`
      : v > 1 + 1.96 * se ? `Its odds are not sure enough. Scored afterwards, they would have done best pushed away from evens: multiplied by ${q[1]} on the log-odds scale.`
        : `Its odds are about as sure as they should be: the stretch that would have scored best, ${q[1]} ± ${q[2]}, cannot be told from 1.`);
  }
  const el = find(/^Beside Elo/), w = el && /is ([\d.]+) ± ([\d.]+) on the model and ([\d.]+) ± ([\d.]+) on Elo/.exec(el.rest);
  if (w) {
    const m = Number(w[1]), ms = Number(w[2]), e = Number(w[3]), es = Number(w[4]), mOn = m > 1.96 * ms, eOn = e > 1.96 * es;
    out.push(mOn && eOn ? `Mixed with Elo to score best, the model gets ${w[1]} of the weight and Elo ${w[3]}, and neither weight can be mistaken for none: each knows something the other does not.`
      : !mOn && eOn ? `Mixed with Elo to score best, the model gets a weight of ${w[1]} ± ${w[2]}, which cannot be told from none. On these matches it is not shown to add anything to a rating that knows only results.`
        : mOn && !eOn ? `Mixed with Elo to score best, Elo gets a weight of ${w[3]} ± ${w[4]}, which cannot be told from none: the model already holds what the rating knows.`
          : `Mixed with Elo to score best, neither weight (${w[1]} ± ${w[2]} on the model, ${w[3]} ± ${w[4]} on Elo) can be told from none: these matches are too few to split the two.`);
  }
  return out.length ? out : null;
}

/** One format's card. `compact` leaves out the weaknesses' heading copy for use inside a match. */
export function ReportBody({ card, fmt }) {
  if (!card) return null;
  const ci = (r) => wilson(r.won, r.n), out = (r) => { const c = ci(r); return r.said < c[0] || r.said > c[1]; };
  const sure = card.fav.rows.filter(out), inRows = card.fav.rows.reduce((a, r) => a + r.n, 0), top = card.fav.rows[card.fav.rows.length - 1];
  // the note lists its surest favourites as a weakness even where that row is inside chance's range: say both
  const topWeak = top && !out(top) && /^90/.test(top.bin) && card.weak.some((w) => /surest favourites/i.test(w.lead || ''));
  // Tests have no associate sides: that sentence is carried over from the one-day note
  const weak = card.weak.map((w) => (fmt === 'test' ? { ...w, rest: w.rest.replace(/\s*Associates play few matches[^.]*\./, '') } : w)).filter((w) => w.lead || w.rest.trim());
  const words = plainWords(card), b = card.ball, n = (x) => x.toLocaleString('en'), sg = (x) => `${x < 0 ? '−' : '+'}${Math.abs(x).toFixed(4)}`;
  return html`
    <div class="ck-rc">
      ${verdictOf(card) ? html`<p class="ck-rc-verdict">${verdictOf(card).text} Lower is better.</p>` : null}
      <p class="lede">${typo(card.stands)} ${card.market ? html`<b>${card.market}</b>` : null}</p>
      ${fmt === 't20' ? html`<p class="ck-foot">The T20 model is judged on the IPL: those ${card.n} matches are IPL matches. The same model plays the T20 internationals and the other leagues here.</p>` : null}
      <div class="ck-h4">Picking the winner <small>log loss, lower is better</small></div>
      <${Scores} card=${card} />
      <p class="ck-foot">Log loss is the price of being wrong: the average of minus the log of the chance given to the side that won, over ${card.n.toLocaleString('en')} decided ${card.of}${card.toss ? ', with the toss known' : ''}. A coin always scores 0.693. Each bar is the distance from the coin, on the same scale for all three models.</p>
      <div class="ck-h4">When it names a favourite <small>${card.fav.of}</small></div>
      <${Favourites} card=${card} />
      <p class="ck-foot">${sure.length ? `In ${sure.length === 1 ? 'one row' : `${sure.length} rows`} (${sure.map((r) => r.bin).join(', ')}) what it said lies outside the range: there its favourites won ${sure.every((r) => r.said > r.won) ? 'less often than it said' : sure.every((r) => r.said < r.won) ? 'more often than it said' : 'at another rate than it said'}. Luck alone puts about one row in twenty outside.` : 'In every row what it said lies inside the range: the gaps are no more than the luck of that many matches.'}${topWeak ? ` That goes for the ${top.bin} row too, which the note lists below as a weakness: ${top.n} matches cannot settle it either way.` : ''} The range is this page's own sum, from the matches and the share won.${inRows !== card.n ? ` The rows come to ${n(inRows)} matches, ${n(Math.abs(card.n - inRows))} ${inRows < card.n ? 'fewer' : 'more'} than the ${n(card.n)} above: the note does not say why.` : ''}</p>
      ${b ? html`
        <div class="ck-h4">Pricing a ball <small>log loss a delivery, lower is better</small></div>
        <p class="ck-rc-ball">On <b>${n(b.n)}</b> deliveries it had not seen, each of the eleven outcomes priced, it loses <b>${b.model.toFixed(4)}</b> a ball. The model it replaced lost <b>${b.old.toFixed(4)}</b>: a difference of ${sg(b.diff)}, with a 95% interval of ${sg(b.lo)} to ${sg(b.hi)}.</p>
        <p class="ck-foot">This is the note's only test of what the strip shows every ball, and it is one figure over all eleven outcomes, set against the old model alone. The note has no table of how often its 10% fours or its 2% wickets came up, and no test of the forecast once a match is under way: the scores above are for prices before the first ball.</p>` : null}
      <div class="ck-h4">Beside the tables</div>
      <div class="ck-rc-notes">${card.notes.map((x) => html`<p key=${x.lead}><b>${x.lead}</b>${typo(x.rest)}</p>`)}</div>
      ${words ? html`<div class="ck-rc-plain"><div class="k">In plain words <small>this page's reading of the figures above</small></div>${words.map((t, i) => html`<p key=${i}>${t}</p>`)}</div>` : null}
      <div class="ck-h4">Where it is weak, in its own words</div>
      <ul class="ck-rc-weak">${weak.map((w, i) => html`<li key=${i}>${w.lead ? html`<b>${w.lead}</b>` : null}${typo(w.rest)}</li>`)}</ul>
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
      <p class="ck-rc-intro">Each model's own account of itself, on matches it had not seen when it priced them. The words and figures are from the method note its build writes. Where the page adds a reading of its own, it says so.</p>
      <${ReportBody} card=${card} fmt=${fmt} />
      ${card ? html`<p class="ck-foot">From ${card.from} in ${manifest.source} at ${String(manifest.commit).slice(0, 7)}: the ${card.title}, built on ${longDate(f[fmt].meta.build)}.</p>` : null}
    </div>`;
}

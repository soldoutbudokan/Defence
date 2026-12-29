// The panels under the scoreboard: ball by ball, the scorecard, why the odds are what they are, and the forecast.

import { html, useState, useMemo, cx } from './h.js';
import { I } from './icons.js';
import { pc, signed, TOK } from './cricket-bits.js';
import { Worm, Manhattan, WinStory, ScoreSpread, Numbers, Legend } from './cricket-charts.js';
import * as V from '../cricket/view.js';
import * as data from '../cricket/data.js';
import { explain } from '../cricket/explain.js';
import { symbol, WICKET, RUNOUT, CLASSES } from '../cricket/engine.js';
import { noiseOf } from '../cricket/game.js';
import { PUBLISHED } from './cricket-report.js';

/** a chance in whole per cent, never rounded to nothing or to a certainty */
const pcw = (p) => (p >= 0.995 ? '>99%' : p < 0.005 ? '<1%' : pc(p, 0));

// ---------------------------------------------------------------- ball by ball
function FeedItem({ it, D, m, fresh, plan }) {
  const In = it.k ? m.innings[it.k - 1] : null, bat = In ? In.bat : null, fld = In ? In.fld : null;
  const B = (x) => V.shortName(D, m, bat, x), W = (x) => V.shortName(D, m, fld, x), T = (s) => V.teamOf(D, m, s);
  if (it.t === 'toss') {
    if (it.how === 'coin' && it.won) return html`<div class="ck-note toss">${T(it.won).name} won the toss and chose to ${it.chose === 'bat' ? 'bat' : 'bowl'}</div>`;
    return null;
  }
  if (it.t === 'inn') {
    const label = it.sup ? `${T(it.bat).name}: super over` : m.P.isTest ? V.inningsLabel(D, m, In) : `${T(it.bat).name} innings`;
    return html`<div class="ck-note lg inn"><i style=${{ background: `var(--ck-${it.bat === 'A' ? 'a' : 'b'})` }}></i>${label}${it.fo ? html` <small>following on</small>` : ''}${it.target ? html` <small>need ${it.target} to win</small>` : ''}</div>`;
  }
  if (it.t === 'ov') {
    // whose call the over was, and how often the model's captain gives it to that man from there
    const tag = it.model != null ? `your call · the model's captain had ${W(it.model)}${it.p != null ? ` (yours ${pcw(it.p)} of the time)` : ''}`
      : it.manual ? (it.p != null ? `your call, and the model's captain's · ${pcw(it.p)} of the time` : 'your call') : (it.p != null ? `the model's captain · ${pcw(it.p)} of the time` : '');
    return html`<div class="ck-ovh"><b>Over ${it.o + 1}</b><span>${V.fullName(D, m, fld, it.j)}</span><span class="sp"></span>${tag ? html`<span class=${cx('ck-tag', it.model != null && 'model')} title="How often the model's captain gives this over to this bowler from here">${tag}</span>` : null}</div>`;
  }
  if (it.t === 'in') {
    let note = '';
    if (it.manual) note = it.model != null ? (it.p != null ? `your call: the model's captain would have sent ${B(it.model)}, and sends yours ${pcw(it.p)} of the time` : `your call: ${B(it.model)} was next in the order`) : (it.p != null ? `your call; the model's captain sends him ${pcw(it.p)} of the time here` : '');
    else if (it.due != null) note = `ahead of ${B(it.due)}${it.p != null ? `: the model's captain does that ${pcw(it.p)} of the time here` : ''}`;
    else if (it.p != null && it.p < 0.995) note = `next in the order; the model's captain sends him ${pcw(it.p)} of the time here`;
    return html`<div class="ck-note"><span>${V.fullName(D, m, bat, it.m)} comes in</span>${note ? html` <small>${note}</small>` : ''}</div>`;
  }
  if (it.t === 'b') {
    const tx = V.ballText(it, m.P.isTest), tok = symbol(it.cls, it.runs, it.batr, it.gone), legal = it.cls > 1;
    return html`<div class=${cx('ck-ball', fresh && 'new')}>
      <span class="at">${it.o}.${legal ? it.n : it.n + 1}</span><span class=${cx('ck-tok', TOK(tok))}>${tok === '.' ? '·' : tok}</span>
      <span class="tx">${W(it.j)} to ${B(it.stk)}, <b>${tx.text}</b>${it.free && it.cls > 1 ? ' (free hit)' : ''}
        ${it.gone ? html`<small>${B(it.v)} ${it.gone === 2 ? 'run out' : it.cls === 0 ? `stumped off ${W(it.j)}` : `out to ${W(it.j)}`} for ${it.vr} (${V.plural(it.vb, 'ball')}${it.v4 ? `, ${it.v4}×4` : ''}${it.v6 ? `, ${it.v6}×6` : ''}). ${it.ao ? `${it.s} all out` : `${it.s}/${it.w}`}. Stand of ${it.pr} in ${V.plural(it.pb, 'ball')}.</small>` : ''}</span>
    </div>`;
  }
  if (it.t === 'ms') {
    if (it.kind === 'bat') return html`<div class="ck-note ms">${B(it.m)} reaches ${it.mark} <small>${V.plural(it.bf, 'ball')}, ${it.f4}×4, ${it.s6}×6</small></div>`;
    if (it.kind === 'team') return html`<div class="ck-note ms">${T(it.bat).short} ${it.mark} up <small>in ${V.oversText(it.legal)} overs</small></div>`;
    if (it.kind === 'part') return html`<div class="ck-note ms">${it.mark} stand <small>${B(it.a)} and ${B(it.b)}, ${V.ordinal(it.wk)} wicket</small></div>`;
    return html`<div class="ck-note ms">${W(it.j)} has ${it.mark} <small>for ${it.runs}</small></div>`;
  }
  if (it.t === 'oe') {
    return html`<div class="ck-oe"><span><b>${it.part ? 'Over' : 'End of over'} ${it.o + 1}</b>: ${V.plural(it.r, 'run')}${it.w ? `, ${V.plural(it.w, 'wicket')}` : ''}</span><span><b>${T(bat).short} ${it.out ? `${it.s} all out` : `${it.s}/${it.wk}`}</b></span>
      <span>${W(it.j)} ${V.oversShort(it.fig[0])}-${it.fig[1]}-${it.fig[2]}-${it.fig[3]}</span>${it.bats.map(([b, r, bf]) => html`<span>${B(b)} ${r} (${bf})</span>`)}
      ${plan != null ? html`<span class="plan">Your call. The model's captain would have gone to ${W(plan)}.</span>` : null}</div>`;
  }
  if (it.t === 'dec') {
    const often = it.p != null ? `the model's captain declares ${pcw(it.p)} of the time from there, each over` : '';
    return html`<div class="ck-note lg">${T(it.bat).name} declare at ${it.s}/${it.w} <small>${it.manual ? (it.agreed ? `your call, and the model's captain's${it.p != null ? ` (${pcw(it.p)} an over from there)` : ''}` : `your call${often ? `; ${often}` : ''}`) : often}</small></div>`;
  }
  if (it.t === 'baton') return html`<div class="ck-note">${T(it.bat).short} bat on at ${it.s}/${it.w} <small>your call: the model's captain would have declared (${pcw(it.p)} an over from there)</small></div>`;
  if (it.t === 'hint') return html`<div class="ck-note">The model's captain would have declared here <small>${it.s}/${it.w}; ${pcw(it.p)} an over from there</small></div>`;
  if (it.t === 'fo') {
    const call = it.auto ? '' : it.model == null ? 'your call; ' : it.model === it.enforce ? 'your call, and the model\'s captain\'s; ' : `your call (the model's captain would have ${it.model ? 'enforced it' : 'batted again'}); `;
    return html`<div class="ck-note lg">${T(it.side).name} ${it.enforce ? 'enforce the follow-on' : 'choose to bat again'} <small>lead ${it.lead}; ${call}the model's captains enforce ${pcw(it.p)} of the time from there</small></div>`;
  }
  if (it.t === 'end') {
    const ov = V.oversShort(it.legal), how = { allout: `all out in ${ov} overs`, declared: `declared after ${ov} overs`, target: `in ${ov} overs: target reached`, time: `after ${ov} overs, when time ran out`, overs: `in their ${ov} overs` }[it.how] || `${ov} overs`;
    if (In && In.sup) return html`<div class="ck-note lg">${T(it.bat).name} ${it.s}/${it.w} <small>in the super over${it.how === 'allout' ? ', both wickets gone' : it.how === 'target' ? ': target reached' : ''}</small></div>`;
    return html`<div class="ck-note lg">${T(it.bat).name} ${it.s}${it.how === 'allout' ? '' : `/${it.w}`} <small>${how}</small></div>`;
  }
  if (it.t === 'res') return html`<div class="ck-note lg res">${it.text}</div>`;
  return null;
}
export function LivePanel({ game, rev }) {
  const [more, setMore] = useState(70), D = game.D, m = game.match;
  const { items, plan, total } = useMemo(() => {
    const done = new Map(), plan = new Map(), list = [];
    for (const it of game.feed) if (it.t === 'oe') done.set(`${it.k}:${it.o}`, it.id);
    let open = null;
    for (const it of game.feed) {
      if (it.t === 'ov') {
        const end = done.get(`${it.k}:${it.o}`);
        if (end != null) { if (it.model != null) plan.set(end, it.model); } else open = it;      // the over still on: its heading goes on top
        continue;
      }
      list.push(it);
    }
    if (open && !m.done) list.push(open);
    return { items: list.slice(-more).reverse(), plan, total: list.length };
  }, [rev, more]);
  const newest = items.find((it) => it.t === 'b');
  return html`
    <div class="ck-card">
      <div class="ck-feed" aria-live="off">
        ${items.map((it) => html`<${FeedItem} key=${it.id} it=${it} D=${D} m=${m} fresh=${it === newest} plan=${plan.get(it.id)} />`)}
        ${total > more ? html`<button class="ck-link" style="align-self:center;padding:10px" onClick=${() => setMore(more + 150)}>Earlier balls</button>` : null}
        ${items.length <= 2 ? html`<p class="ck-foot" style="padding-top:8px">Nothing bowled yet. Every ball here is one draw from the model's eleven chances for that ball: the scoreboard shows the chances, and the pin shows the draw. The percentage beside an over is how often the model's captain gives that over to that bowler.</p>` : null}
      </div>
    </div>`;
}

// ---------------------------------------------------------------- the scorecard
export function CardPanel({ game, rev, colors }) {
  const D = game.D, m = game.match, P = m.P, inns = m.innings;
  const [sel, setSel] = useState(0);
  const k = sel && inns[sel - 1] ? sel : (m.cur ? m.cur.k : inns.length);
  const In = inns[k - 1];
  const sc = useMemo(() => (In ? V.scorecard(D, m, In) : null), [rev, k]);
  const stands = useMemo(() => (In ? V.stands(D, m, In) : []), [rev, k]);
  const charts = useMemo(() => {
    const worms = V.worms(m), man = V.manhattan(m), count = {};
    const tag = (w) => { count[w.side] = (count[w.side] || 0) + 1; return P.isTest ? `${V.teamOf(D, m, w.side).short} ${count[w.side] === 1 ? '1st' : '2nd'}` : V.teamOf(D, m, w.side).short; };
    const total = {}; for (const w of worms) total[w.side] = (total[w.side] || 0) + 1;
    const seen = {};
    const lines = worms.map((w) => { seen[w.side] = (seen[w.side] || 0) + 1; const last = w.pts[w.pts.length - 1]; return { key: w.k, label: tag(w), color: colors[w.side], dim: P.isTest && seen[w.side] < total[w.side], pts: w.pts, wk: w.wk, end: V.scoreText(m.innings[w.k - 1]) }; });
    let far = 0; for (const w of worms) far = Math.max(far, w.pts[w.pts.length - 1].o);
    const xMax = P.isT20 ? 20 : P.isODI ? 50 : Math.max(30, Math.ceil(far / 10) * 10), bin = Math.max(1, Math.ceil(xMax / 60));
    const c2 = {};
    const rows = man.map((r) => {
      c2[r.side] = (c2[r.side] || 0) + 1;
      const bars = [];
      for (const b of r.bars) { const i = Math.floor((b.o - 1) / bin); if (!bars[i]) bars[i] = { o: i * bin + 1, o2: (i + 1) * bin, r: 0, w: 0 }; bars[i].r += b.r; bars[i].w += b.w; }
      for (let i = 0; i < bars.length; i++) if (!bars[i]) bars[i] = { o: i * bin + 1, o2: (i + 1) * bin, r: 0, w: 0 };
      return { key: r.k, label: P.isTest ? `${V.teamOf(D, m, r.side).short} ${c2[r.side] === 1 ? '1st' : '2nd'} innings` : V.teamOf(D, m, r.side).name, color: colors[r.side], bars };
    });
    const cur = m.cur, target = cur && cur.target && !P.isTest ? cur.target : null;
    return { lines, rows, xMax, bin, target };
  }, [rev, colors]);
  if (!sc) return html`<div class="ck-card"><p class="ck-foot">No innings yet.</p></div>`;
  const top = Math.max(1, ...stands.map((s) => s.runs));
  return html`
    <div class="ck-card">
      <div class="ck-pills" role="group" aria-label="Innings">${inns.map((x) => html`<button key=${x.k} aria-pressed=${x.k === k ? 'true' : 'false'} onClick=${() => setSel(x.k)}><i class="sw" style=${{ background: colors[x.bat] }}></i>${x.sup ? `${V.teamOf(D, m, x.bat).short} super over` : `${V.teamOf(D, m, x.bat).short} ${V.scoreFull(m, x)}`}</button>`)}</div>
      <table class="ck-table bat">
        <thead><tr><th>${sc.label}</th><th>R</th><th>B</th><th class="lc">4s</th><th class="lc">6s</th><th>SR</th></tr></thead>
        <tbody>
          ${sc.bat.map((b) => html`<tr key=${b.m} class=${cx(b.atCrease && !In.end && 'live')}><td><span class="nm">${b.name}</span><span class="how">${b.how}${b.atCrease && !In.end && b.onStrike ? ', on strike' : ''}</span></td><td><b>${b.runs}</b></td><td>${b.bf}</td><td>${b.f4}</td><td>${b.s6}</td><td class="dim">${b.sr == null ? '' : b.sr.toFixed(1)}</td></tr>`)}
          <tr class="pre"><td><span class="nm">Extras</span></td><td><b>${sc.extras}</b></td><td></td><td></td><td></td><td></td></tr>
          ${sc.extras ? html`<tr class="nt"><td colspan="6"><span class="how">${[sc.exW && V.plural(sc.exW, 'wide'), sc.exNb && V.plural(sc.exNb, 'no-ball'), sc.exB && V.plural(sc.exB, 'bye or leg-bye', 'byes and leg-byes')].filter(Boolean).join(', ')}</span></td></tr>` : null}
          <tr class="tot"><td colspan="4">Total <span class="how" style="display:inline;margin-left:6px;white-space:nowrap">${sc.allOut ? 'all out, ' : ''}${sc.overs} ov, RR ${sc.rr.toFixed(2)}</span></td><td colspan="2">${sc.total}</td></tr>
        </tbody>
      </table>
      ${sc.dnb.length ? html`<p class="ck-fow"><b>${In.end ? 'Did not bat' : 'To come'}:</b> ${sc.dnb.join(', ')}</p>` : null}
      ${sc.fow.length ? html`<p class="ck-fow"><b>Fall of wickets:</b> ${sc.fow.map((f, i) => html`${i ? ', ' : ''}<b>${f.wk}-${f.score}</b> (${f.name}, ${f.overs})`)}</p>` : null}
      <table class="ck-table">
        <thead><tr><th>Bowling</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th><th title="Wides: the runs they cost">Wd</th><th title="No-balls">Nb</th></tr></thead>
        <tbody>${sc.bowl.map((b) => html`<tr key=${b.j}><td><span class="nm">${b.name}</span></td><td>${b.overs.replace(/\.0$/, '')}</td><td>${b.maidens}</td><td>${b.runs}</td><td><b>${b.wk}</b></td><td class="dim">${b.econ == null ? '' : b.econ.toFixed(2)}</td><td class=${cx(!b.wd && 'z')}>${b.wd}</td><td class=${cx(!b.nb && 'z')}>${b.nb}</td></tr>`)}</tbody>
      </table>
      <p class="ck-foot">The model draws classes of outcome, not strokes or fielders. A wicket to a bowler is bowled, caught, leg before or stumped (it does not say which); a run out belongs to nobody. Byes and leg-byes are one class.</p>
    </div>
    ${stands.length ? html`<div class="ck-card">
      <h3>Stands</h3>
      <div class="ck-stands">${stands.map((s) => html`<div class="ck-stand" key=${s.wk}><span class="w">${V.ordinal(s.wk)}</span><span class="n">${s.a}${s.b ? `, ${s.b}` : ''}${s.open ? ' (unbroken)' : ''}</span><span class="v"><b>${s.runs}</b> (${s.balls})</span><span class="bar"><i style=${{ width: `${(100 * s.runs / top).toFixed(1)}%`, background: colors[In.bat] }}></i></span></div>`)}</div>
    </div>` : null}
    ${charts.lines.some((L) => L.pts.length > 1) ? html`<div class="ck-card">
      <h3>Runs against overs <small>dots are wickets</small></h3>
      <${Legend} items=${charts.lines.map((L) => ({ c: L.color, label: L.label, dim: L.dim }))} />
      <${Worm} lines=${charts.lines} xMax=${charts.xMax} target=${charts.target} />
      <h3 style="margin-top:6px">${charts.bin > 1 ? `Runs every ${charts.bin} overs` : 'Runs an over'} <small>dots above a column are wickets</small></h3>
      <${Manhattan} rows=${charts.rows} xMax=${charts.xMax} bin=${charts.bin} />
      <${Numbers} head=${['Innings', 'Over', 'Runs', 'Wkts']} rows=${charts.rows.flatMap((r) => r.bars.map((b) => [r.label, charts.bin > 1 ? `${b.o}–${b.o2}` : b.o, b.r, b.w]))} />
    </div>` : null}`;
}

// ---------------------------------------------------------------- why the odds are what they are
/** the model's ten outcomes other than a dot ball, in the order the strip shows them: [class index, short head, name] */
const OUTCOMES = [['r1', '1', 'a single'], ['r2', '2', 'two'], ['r3', '3', 'three'], ['r4', '4', 'four'], ['r6', '6', 'six'], ['wicket', 'Out', 'out to the bowler'], ['runout', 'RO', 'run out'], ['wide', 'Wd', 'wide'], ['noball', 'Nb', 'no-ball'], ['byes', 'B', 'byes or leg-byes']]
  .map(([k, head, name]) => ({ c: CLASSES.indexOf(k), head, name }));
/** a multiplier of the odds as it is written: 1.25, 0.80, 12 */
const times = (v) => { const x = Math.exp(v); return x >= 9.995 ? String(Math.round(x)) : x.toFixed(2); };
/** what a set of terms does to the odds of every outcome against a dot ball: one row a term, one column an outcome */
function Mults({ terms }) {
  return html`<table class="ck-mx">
    <thead><tr>${OUTCOMES.map((o) => html`<th scope="col"><abbr title=${o.name}>${o.head}</abbr></th>`)}</tr></thead>
    <tbody>${terms.map((t) => html`
      <tr class="lab" key=${`${t.key}l`}><th colspan="10" scope="rowgroup">${t.label}${t.every ? html` <small>drawn ${t.every}</small>` : ''}</th></tr>
      <tr key=${t.key}>${OUTCOMES.map((o) => {
        const v = t.v[o.c], a = Math.abs(v);
        return v < -20 ? html`<td class="z">none</td>` : html`<td class=${a < 0.005 ? 'z' : a >= 0.095 ? 'big' : ''} style=${a >= 0.095 ? { '--a': Math.min(0.26, 0.06 + a * 0.16).toFixed(3) } : null}>${times(v)}</td>`;
      })}</tr>`)}</tbody>
  </table>`;
}
/** the outcome a group of terms moves most, when it moves one by half or more: "no-ball ×6.89" */
function standout(v) {
  let best = null;
  for (const o of OUTCOMES) { const x = v[o.c]; if (x > -20 && Math.abs(x) >= 0.405 && (!best || Math.abs(x) > Math.abs(v[best.c]))) best = o; }
  return best ? `${best.name} ×${times(v[best.c])}` : '';
}
/** a bar out from the middle, its figure on the other side. sd: a notch one standard deviation out, on the bar's own
    side, where the figure never is */
function Diverge({ v, max, pos, neg, text, sd, unit }) {
  const w = Math.min(1, Math.abs(v) / max) * 100, none = Number(text.replace('−', '-')) === 0, n = sd ? Math.min(1, sd / max) * 50 : 0;
  return html`<span class="ck-dv"><span class="neg">${v < 0 && !none ? html`<i style=${{ width: `${w}%`, '--c': neg }}></i>` : null}</span><span class="pos">${v >= 0 && !none ? html`<i style=${{ width: `${w}%`, '--c': pos }}></i>` : null}</span>${n ? html`<u style=${{ left: `${(v < 0 && !none ? 50 - n : 50 + n).toFixed(2)}%` }}></u>` : null}<span class=${cx('num', v < 0 && !none ? 'r' : 'l', none && 'z')}>${text}${unit ? html`<small class="u"> ${unit}</small>` : null}</span></span>`;
}
const cap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
/** a group of terms in one line */
function groupLine(g, ctx) {
  const t = g.terms, sh = t.map((x) => x.short);
  if (g.group === 'situation') return [t[0].label, ...sh.slice(1)].join(' · ');
  if (g.group === 'chase' || g.group === 'position' || g.group === 'wear') return t.map((x) => x.label).join(' · ');
  if (g.group === 'season') return `${ctx.level}${t.length > 1 ? `, and ${sh[1]}` : ''}`;
  if (g.group === 'host') return `${t[0].label}${t.length > 1 ? `: ${sh.slice(1).join(', ')}` : ''}`;
  if (g.group === 'ground') return `${ctx.ground}${t.length > 1 ? `, ${sh.slice(1).join(', ')}` : ''}`;
  if (g.group === 'conditions') return ctx.conditions || cap(sh.join(', '));
  if (g.group === 'type') return [t[0].label, ...sh.slice(1)].join(', ');
  if (g.group === 'day') return `${V.plural(t.length, 'draw')} in play on this ball`;
  return cap(sh.join(', '));
}
export function WhyPanel({ game, rev, xray, colors, setXray }) {
  const D = game.D, m = game.match, Ic = m.cur, P = m.P;
  const [what, setWhat] = useState({ k: 0, stk: null, j: null }), [open, setOpen] = useState(null);
  const live = Ic && !Ic.end && Ic.stk >= 0 && !Ic.pend;
  const own = what.k === (Ic ? Ic.k : 0) ? what : { stk: null, j: null };
  const jNow = live ? (Ic.bowler >= 0 ? Ic.bowler : (game.pick != null ? game.pick : -1)) : -1;
  const stk = live ? (own.stk != null && (own.stk === Ic.stk || own.stk === Ic.nst) ? own.stk : Ic.stk) : -1, j = own.j != null ? own.j : jNow;
  const ex = useMemo(() => (live && j >= 0 ? explain(m, stk, j) : null), [rev, stk, j]);
  // the sum as a ledger: where the ball starts, what each group adds (shares that come to exactly the gap), the ball.
  // The figures are written as a column, so that the rows add up to the gap between the first figure and the last.
  const L = useMemo(() => (ex ? V.ledgerRows(ex) : null), [ex]), sh = L ? L.sh : null;
  if (!ex) {
    return html`<div class="ck-card"><h3>Why these odds</h3><p class="lede">${m.done ? 'The match is over. Every ball of it was one draw from eleven chances, and this panel showed where each chance came from.' : Ic && Ic.pend ? 'A wicket has fallen. The reasons come back when the next batter is in: the model draws who faces the next ball as he arrives.' : 'Between innings. The reasons come back with the next ball.'}</p></div>
      <${DayCard} game=${game} rev=${rev} xray=${xray || m.done} setXray=${setXray} done=${m.done} colors=${colors} />`;
  }
  const F = m.sides[Ic.fld], bat = Ic.bat, fld = Ic.fld, batC = colors[bat], fldC = colors[fld];
  const groups = ex.groups, cfg = game.cfg, venue = data.venueOf(D, cfg.ground.venue), cond = data.conditionChoices(D);
  const condBits = [cond.pitch && cond.pitch.find((x) => x.key === (cfg.conditions.pitch || 'normal')), cond.dew && cond.dew.find((x) => x.key === (cfg.conditions.dew || 'normal'))].filter(Boolean);
  const ctx = { level: D.fmt === 't20' ? data.envLabel(D, cfg.env) : '', ground: venue ? venue.name : 'An average ground',
    conditions: condBits.map((x, i) => `${i === 0 ? 'Pitch' : 'dew'}: ${x.label.toLowerCase()}`).join(', ') };
  const sN = V.shortName(D, m, bat, stk), bN = V.shortName(D, m, fld, j);
  const title = (g) => ({ batter: `${sN} himself`, bowler: `${bN} himself`, settled: `How long ${sN} has been in`, matchup: `${sN} against ${bN}`, partner: `Who ${sN} bats with`, day: 'The day: hidden draws' }[g.group] || g.label);
  const seen = (g) => g.group !== 'situation' && (xray || g.group !== 'day');
  const maxR = Math.max(0.08, ...groups.map((g, i) => (seen(g) ? Math.abs(sh[i].runs) : 0))), maxW = Math.max(0.004, ...groups.map((g, i) => (seen(g) ? Math.abs(sh[i].wicket) : 0)));
  // the figures as written: the strip's own for the chances, and the rows' shares rounded so that they add up to the
  // gap between the two figures they stand between
  const figStart = L.figStart, figNow = L.figNow, wr = L.wr;
  const bowlers = []; for (let x = 0; x < F.n; x++) if (F.plan.men.indexOf(x) >= 0 || Ic.bOvers[x] > 0 || x === j) bowlers.push(x);
  const set = (patch) => { setWhat({ k: Ic.k, stk, j, ...patch }); setOpen(null); };
  const whatIf = stk !== Ic.stk || j !== jNow;
  return html`
    <div class="ck-card">
      <h3>Why these odds</h3>
      <p class="lede">${ex.terms.length} of the model's terms apply to this ball, each one a push on the odds of every outcome against a dot ball. They are grouped below as a ledger: where the ball starts, what each group adds here, and the ball.</p>
      <div class="ck-whatif">
        <label><span>Batter <i>${stk === Ic.stk ? 'on strike' : 'at the other end'}</i></span><select class="ck-select" value=${stk} onChange=${(e) => set({ stk: Number(e.target.value) })}>${[Ic.stk, Ic.nst].filter((x) => x >= 0).map((x) => html`<option value=${x}>${V.shortName(D, m, bat, x)}</option>`)}</select></label>
        <label><span>Bowler <i>${j === jNow ? (Ic.bowler >= 0 ? 'bowling now' : (game.pick != null ? (game.picked ? 'your pick' : 'the model\'s pick so far') : 'to bowl')) : 'not bowling now'}</i></span><select class="ck-select" value=${j} onChange=${(e) => set({ j: Number(e.target.value) })}>${bowlers.map((x) => html`<option value=${x}>${V.shortName(D, m, fld, x)}</option>`)}</select></label>
      </div>
      ${whatIf ? html`<p class="ck-foot"><span class="ck-tag warn">What if</span> These are not the two in the middle now. <button class="ck-link" onClick=${() => set({ stk: null, j: null })}>Back to the ball as it is</button></p>` : null}
      <div class="ck-facts">
        <div class="ck-fact"><div class="v">${ex.now.runs.toFixed(2)}</div><div class="k">runs expected off the ball</div></div>
        <div class="ck-fact"><div class="v">${figNow[6].t}%</div><div class="k">chance of a wicket</div></div>
        <div class="ck-fact"><div class="v">${((figNow[4].u + figNow[5].u) / 10).toFixed(1)}%</div><div class="k">four or six</div></div>
      </div>
      <${Legend} items=${[{ c: batC, label: `helps ${V.teamOf(D, m, bat).short} (batting)`, kind: 'sq' }, { c: fldC, label: `helps ${V.teamOf(D, m, fld).short} (bowling)`, kind: 'sq' }]} />
      <div class="ck-why">
        <div class="ck-why-h"><span>What</span><span>Runs off the ball</span><span>Wicket chance, points</span><span></span></div>
        ${groups.map((g, i) => {
          const hide = g.group === 'day' && !xray, isOpen = open === g.group && !hide, first = g.group === 'situation';
          return html`
          <button class=${cx('ck-why-row', isOpen && 'open', first && 'sum')} key=${g.group} aria-expanded=${isOpen ? 'true' : 'false'} onClick=${() => setOpen(open === g.group ? null : g.group)} disabled=${hide}>
            <span class="what"><span class="t">${first ? 'Where it starts' : title(g)}</span><span class="d">${hide ? 'A draw the model keeps to itself' : groupLine(g, ctx)}${!hide && !first && standout(g.v) ? html`<span class="so"> · ${standout(g.v)}</span>` : ''}</span></span>
            ${hide ? html`<span class="ck-locked"><${I.lock} />X-ray shows it</span>` : first ? html`
              <span class="cell"><span class="lab">runs</span><span class="ck-abs">${ex.start.runs.toFixed(2)}</span></span>
              <span class="cell"><span class="lab">wicket</span><span class="ck-abs">${figStart[6].t}%</span></span>
              <span class="car" aria-hidden="true"><${I.caret} /></span>` : html`
              <span class="cell"><span class="lab">runs</span><${Diverge} v=${wr[i].runs} max=${maxR} pos=${batC} neg=${fldC} text=${signed(wr[i].runs)} /></span>
              <span class="cell"><span class="lab">wicket</span><${Diverge} v=${wr[i].wicket / 100} max=${maxW} pos=${fldC} neg=${batC} text=${signed(wr[i].wicket, 1)} unit="pts" /></span>
              <span class="car" aria-hidden="true"><${I.caret} /></span>`}
          </button>
          ${isOpen ? html`<div class="ck-why-more">
            ${first ? html`
              <div class="ck-term"><span class="tl">The chances with nothing else known</span><span class="ck-mults">${V.SHOW.map((x, k) => html`<span class="ck-mult">${x.label} <b>${figStart[k].t}%</b></span>`)}</span></div>
              <p class="ck-foot">The model's own table for this innings, over and wickets down: a ball there with nothing known of who is batting or bowling, where, or how the day is going. Every row below moves the ball from here.</p>` : html`
              <p class="ck-mx-cap">Times the odds of each outcome, against a dot ball</p>
              <${Mults} terms=${g.terms} />
              <p class="ck-foot">1.25 makes an outcome a quarter more likely than it was, 0.80 a fifth less, and 1.00 leaves it be. Out is out to the bowler, RO run out, Wd wide, Nb no-ball, B byes or leg-byes.</p>
              ${g.terms.filter((t) => t.note && t.note.kind === 'since').map((t) => html`<p class="ck-foot"><span class="ck-tag">How the model reads it</span> The model keeps no record of who came in when. After a wicket it reads the striker as the new man unless he has faced more balls than have been bowled since: ${sN} has faced ${t.note.faced}, and ${t.note.bowled} ${t.note.bowled === 1 ? 'has' : 'have'} been bowled since the wicket. So he gets the new man's row here, though he was in before it fell.</p>`)}`}
          </div>` : null}`;
        })}
        <div class="ck-why-row sum ck-total">
          <span class="what"><span class="t">${whatIf ? 'The ball you are trying out' : 'This ball'}</span><span class="d">${V.shortName(D, m, fld, j)} to ${V.shortName(D, m, bat, stk)}</span></span>
          <span class="cell"><span class="lab">runs</span><span class="ck-abs">${ex.now.runs.toFixed(2)}</span></span>
          <span class="cell"><span class="lab">wicket</span><span class="ck-abs">${figNow[6].t}%</span></span>
          <span></span>
        </div>
      </div>
      ${ex.rules.map((r) => html`<p class="ck-foot"><span class="ck-tag">Law</span> ${r}</p>`)}
      <p class="ck-foot">Runs are the runs the model expects off the ball; wicket is the chance of a wicket, and a row moves it by so many percentage points. A bar to the right is more runs, or more chance of a wicket; its colour says whom that helps. The terms compound, so a group's bar is its share of the move: what it adds, averaged over every order the groups could be added in. ${groups.some((g) => g.group === 'day') ? (xray ? 'The hidden draws come last: their row is the ball as it is against the same ball without them. The rows add up exactly.' : 'With the hidden row counted, the rows add up exactly.') : 'The rows add up exactly.'} Tap one for the terms inside it. ${ex.rated.bat ? '' : `${sN} has no rating of his own: a typical batter in his place stands in. `}${ex.rated.bowl ? '' : `${bN} has no rating of his own: a typical bowler of his kind stands in.`}</p>
    </div>
    <${DayCard} game=${game} rev=${rev} ex=${ex} whatIf=${whatIf} xray=${xray} setXray=${setXray} colors=${colors} />`;
}
/** The draws nobody in the match can see: which are in play on the ball about to be bowled and how large each is
    against its usual size, what they have been worth so far, and a Test's weather. */
export function DayCard({ game, rev, ex, whatIf, xray, setXray, done, colors }) {
  const m = game.match, P = m.P, D = game.D, Ic = m.cur;
  const h = V.hidden(m), rows = useMemo(() => game.dayRows(), [rev, game.rev]);
  // each draw's share of what the hidden draws do to this ball, written to come to the ledger's own row for them
  const ds = useMemo(() => (ex && xray ? V.drawShares(P, ex) : null), [ex, xray]), live = ds ? ds.live : [];
  const maxR = Math.max(0.02, ...live.map((t, i) => Math.max(Math.abs(ds.parts[i].runs), t.sd ? t.sd.runs : 0))) * 1.08, maxW = Math.max(0.001, ...live.map((t, i) => Math.max(Math.abs(ds.parts[i].wicket), t.sd ? t.sd.wicket : 0))) * 1.08;
  const batC = colors && Ic ? colors[Ic.bat] : 'var(--ink-2)', fldC = colors && Ic ? colors[Ic.fld] : 'var(--ink-3)';
  const weather = h.avail != null ? html`<div class="ck-facts two">
      <div class="ck-fact"><div class="v">${Math.round(h.avail)}</div><div class="k">${h.availSet ? 'overs this match is given' : 'overs the weather allows, of 450'}</div></div>
      <div class="ck-fact"><div class="v">${Math.max(0, Math.round(h.avail - m.balls / 6))}</div><div class="k">${done ? 'were left at the end' : 'of them still to come'}</div></div>
    </div>` : null;
  return html`
    <div class="ck-card">
      <h3>The hidden day</h3>
      <p class="lede">The model does not treat a match as so many separate balls. It draws how things will go against expectation for the match, each side, each innings, each passage of play, each bowler, each spell and each batter, and every ball inside one of those shares its draw${P.isTest ? '. It also draws how many overs the weather will allow' : ''}. Nobody in the match can see any of it, and the forecast does not know it.</p>
      ${!xray ? html`<div class="row" style="min-height:0"><div class="grow"><div class="t">X-ray</div><div class="d">Show the draws in play on each ball and what they have been worth, and add a forecast that knows them.</div></div><button class="switch" role="switch" aria-checked="false" aria-label="X-ray" onClick=${() => setXray(true)}></button></div>`
        : html`
        ${weather}
        ${live.length ? html`
          <h4 class="ck-h4">On ${whatIf ? 'the ball you are trying out' : 'the ball about to be bowled'}</h4>
          ${colors && Ic ? html`<${Legend} items=${[{ c: batC, label: `helps ${V.teamOf(D, m, Ic.bat).short} (batting)`, kind: 'sq' }, { c: fldC, label: `helps ${V.teamOf(D, m, Ic.fld).short} (bowling)`, kind: 'sq' }]} />` : null}
          <div class="ck-why">
            <div class="ck-why-h"><span>Draw</span><span>Runs off the ball</span><span>Wicket chance, points</span><span></span></div>
            ${live.map((t, i) => html`<div class="ck-why-row flat" key=${t.key}>
              <span class="what"><span class="t">${t.label}</span><span class="d">${t.every ? `drawn ${t.every}` : ''}</span></span>
              <span class="cell"><span class="lab">runs</span><${Diverge} v=${ds.runs[i]} max=${maxR} pos=${batC} neg=${fldC} text=${signed(ds.runs[i])} sd=${t.sd ? t.sd.runs : 0} /></span>
              <span class="cell"><span class="lab">wicket</span><${Diverge} v=${ds.wicket[i] / 100} max=${maxW} pos=${fldC} neg=${batC} text=${signed(ds.wicket[i], 1)} sd=${t.sd ? t.sd.wicket : 0} unit="pts" /></span>
              <span></span>
            </div>`)}
            <div class="ck-why-row flat sum ck-total">
              <span class="what"><span class="t">Together</span><span class="d">the hidden row of the ledger</span></span>
              <span class="cell"><span class="lab">runs</span><span class="ck-abs">${signed(ds.total.runs)}</span></span>
              <span class="cell"><span class="lab">wicket</span><span class="ck-abs">${signed(ds.total.wicket, 1)}<small class="u"> pts</small></span></span>
              <span></span>
            </div>
          </div>
          <p class="ck-foot">A bar is that draw's share of what the hidden draws do to this ball: the ball as it is against the same ball without them, shared out over every order the draws could be added in. A bar to the right is more runs, or more chance of a wicket. The notch marks one standard deviation of a draw of that kind, so a bar past its notch is an unusual one.</p>` : null}
        ${rows.length ? html`
          <h4 class="ck-h4">${done ? 'What the draws were worth' : 'What the draws have been worth so far'}</h4>
          <table class="ck-table ck-worth">
            <thead><tr><th>Innings</th><th class="num">Balls</th><th class="num">Runs</th><th class="num">Wickets</th></tr></thead>
            <tbody>${rows.map((r) => {
              // the parts are shares of the whole, so they are written to add up to the figure above them
              const u = V.apportion(r.parts.map((x) => x[0]), 1, Math.round(r.runs));
              return html`
              <tr key=${r.k}><td>${r.label}</td><td class="num">${r.n}</td><td class="num"><b>${signed(Math.round(r.runs), 0)}</b></td><td class="num"><b>${signed(r.wk, 1)}</b></td></tr>
              <tr class="nt"><td colspan="4"><span class="how">Runs by kind of draw: ${V.DAY_PARTS.map((q, i) => `${q.short} ${signed(u[i], 0)}`).join(' · ')}</span></td></tr>`;
            })}</tbody>
          </table>
          <p class="ck-foot">Each ball's chances with the draws, against the same ball without them, added up over the innings. Runs is what the hidden draws gave the batting side, and Wickets what they cost it. The rest of a surprising score is the luck of each ball.</p>` : (live.length ? null : html`<p class="ck-foot">Nothing has been bowled yet.</p>`)}
        ${done ? null : html`<div class="row" style="min-height:0"><div class="grow"><div class="d">X-ray is on. The main forecast still plays without it.</div></div><button class="switch" role="switch" aria-checked="true" aria-label="X-ray" onClick=${() => setXray(false)}></button></div>`}`}
    </div>`;
}

// ---------------------------------------------------------------- the forecast
/** who wins, as one bar split by chance, with the numbers under it */
function Split({ f, full, hasDraw, thin }) {
  const mid = f.draw + f.tie, sh = V.shares(f), show = hasDraw || sh.hasMid, midName = hasDraw ? 'draw' : 'tie';
  return html`
    <div class=${cx('ck-wp', thin && 'x')}>
      <div class="bar" role="img" aria-label=${`${full.A} ${sh.A}, ${show ? `${midName} ${sh.mid}, ` : ''}${full.B} ${sh.B}`}>
        <i class="a" style=${{ flexGrow: Math.max(f.A, 0.0001) }}></i>${mid > 0.004 ? html`<i class="d" style=${{ flexGrow: mid }}></i>` : null}<i class="b" style=${{ flexGrow: Math.max(f.B, 0.0001) }}></i>
      </div>
      <div class="names"><span><b>${sh.A}</b>${thin ? '' : ` ${full.A}`}</span><span class="mid">${show ? html`${midName} <b>${sh.mid}</b>` : ''}</span><span>${thin ? '' : `${full.B} `}<b>${sh.B}</b></span></div>
    </div>`;
}
/** how far a forecast's shares could move on a recount, 19 times in 20, in words: "2 points" */
function wobble(fc) {
  const e = Math.max(noiseOf(fc.A, fc.n), noiseOf(fc.B, fc.n), noiseOf(fc.draw + fc.tie, fc.n)), v = Math.max(1, Math.round(100 * e));
  return `${v} ${v === 1 ? 'point' : 'points'}`;
}
export function ForecastPanel({ game, rev, histRev, fc, fcx, xray, colors, names, liveN, onTrust, verdict }) {
  const D = game.D, m = game.match, P = m.P, Ic = m.cur, hasDraw = P.isTest;
  const story = useMemo(() => {
    const pts = game.hist.map((h) => ({ x: h.x / 6, A: h.A, B: h.B, draw: h.draw + h.tie, n: h.n, final: !!h.final }));
    // the forecast on the board is where the story has got to: its last point is that figure
    if (fc && !fc.final && !m.done && fc.rev === game.rev) {
      const x = game.clock() / 6, now = { x, A: fc.A, B: fc.B, draw: fc.draw + fc.tie, n: fc.n, now: true }, last = pts[pts.length - 1];
      if (!last || last.x < x) pts.push(now); else if (last.x === x) pts[pts.length - 1] = now;
    }
    const marks = []; let at = 0, seen = {};
    for (const In of m.innings) { if (In.sup) continue; seen[In.bat] = (seen[In.bat] || 0) + 1; if (at > 0) marks.push({ x: at / 6, label: `${V.teamOf(D, m, In.bat).short} ${P.isTest ? (seen[In.bat] === 1 ? '1st' : '2nd') : 'bat'}` }); at += In.legal; }
    const xMax = P.isTest ? Math.max(90, Math.ceil(at / 6 / 30) * 30) : (P.isT20 ? 40 : 100);
    return { pts, marks, xMax };
  }, [rev, histRev, fc]);
  const full = { A: V.teamOf(D, m, 'A').name, B: V.teamOf(D, m, 'B').name };
  // the finished match in three plain facts: where it started, the over that moved it most, and how far down the winner had been
  const turn = useMemo(() => {
    const h = game.hist.filter((x) => !x.final), win = m.result && m.result.winner;
    let best = null, low = null;
    // A swing is a move in one side's lead over the other between two points of the story. Each point is a count, and
    // counts wobble: a move is named only when it is far outside what the two counts' noise could make of nothing.
    const wob = (q) => Math.max(q.A + q.B - (q.A - q.B) ** 2, 0.0004) / Math.max(q.n, 1);
    for (let i = 1; i < h.length; i++) {
      const d = h[i].A - h[i - 1].A - (h[i].B - h[i - 1].B), z = Math.abs(d) / Math.sqrt(wob(h[i]) + wob(h[i - 1]));
      if (Math.abs(d) >= 0.16 && z >= 3.5 && (!best || Math.abs(d) > Math.abs(best.d))) best = { d, a: h[i - 1], b: h[i] };
    }
    if (win) for (const x of h) if (!low || x[win] < low[win]) low = x;
    return { first: h.length && h[0].x === 0 ? h[0] : null, best, low: low && low[win] < 0.4 && low !== h[0] ? low : null, win };
  }, [rev, histRev]);
  /** a count of balls in the match as a place in an innings: "8 overs of the Delhi Capitals innings" */
  const place = (x, who) => {
    let at = 0, hit = null;
    for (const In of m.innings) { if (In.sup) continue; if (x >= at) hit = { In, at }; at += In.legal; }
    if (!hit) return null;
    const t = V.teamOf(D, m, hit.In.bat).name, nth = m.innings.filter((q) => !q.sup && q.bat === hit.In.bat && q.k <= hit.In.k).length;
    const nthText = nth === 1 ? 'first' : 'second';
    return { k: hit.In.k, balls: x - hit.at, of: who === t ? (P.isTest ? `their ${nthText} innings` : 'their innings') : P.isTest ? `${t}${/s$/.test(t) ? '’' : '’s'} ${nthText} innings` : `the ${t} innings` };
  };
  const ovs = (n) => (n % 6 === 0 ? String(n / 6) : V.oversText(n));
  const when = (x, who) => { const q = place(x, who); return !q ? '' : q.balls === 0 ? `at the start of ${q.of}` : `after ${ovs(q.balls)} ${q.balls === 6 ? 'over' : 'overs'} of ${q.of}`; };
  const span = (a, b, who) => {
    const p = place(a.x, who), q = place(b.x, who);
    if (!p || !q) return '';
    if (p.k !== q.k && q.balls !== 0) return 'across the change of innings';
    const end = p.k !== q.k ? null : q.balls;
    if (end != null && end - p.balls === 6 && end % 6 === 0) return `in over ${end / 6} of ${p.of}`;
    if (end != null && p.balls === 0) return `in the first ${ovs(end)} overs of ${p.of}`;
    return end == null ? `at the end of ${p.of}` : `between overs ${ovs(p.balls)} and ${ovs(end)} of ${p.of}`;
  };
  const mid = fc ? fc.draw + fc.tie : 0;
  const live = fc && !fc.final && fc.score && Ic && !Ic.end;
  const refs = live ? [{ v: Math.round(fc.score.mid), label: `median ${Math.round(fc.score.mid)}`, strong: true }, ...(Ic.target ? [{ v: Ic.target, label: `target ${Ic.target}` }] : [])] : [];
  return html`
    <div class="ck-card">
      <h3>${fc && fc.final ? 'How it went' : 'Who wins from here'}</h3>
      ${fc && fc.final ? html`
        <p class="lede"><b>${V.resultText(D, m)}.</b>${turn.first ? ((sh) => ` Before a ball was bowled the model had ${full.A} at ${sh.A}${hasDraw ? `, ${full.B} at ${sh.B} and the draw at ${sh.mid}` : ` and ${full.B} at ${sh.B}`}.`)(V.shares(turn.first)) : ''}</p>
        ${turn.best ? ((k) => html`<p class="lede">The biggest swing: ${full[k]} went from ${pc(turn.best.a[k], 0)} to ${pc(turn.best.b[k], 0)} ${span(turn.best.a, turn.best.b, full[k])}.</p>`)(turn.best.d > 0 ? 'A' : 'B') : null}
        ${turn.low ? html`<p class="lede">${full[turn.win]} had been as low as about ${pc(turn.low[turn.win], 0)}, ${when(turn.low.x, full[turn.win])}.</p>` : null}`
      : fc ? html`
        <${Split} f=${fc} full=${full} hasDraw=${hasDraw} />
        ${html`
          <p class="lede">The model played the rest of this match <b>${fc.n.toLocaleString('en')}</b> times from the ball about to be bowled${fc.done ? '' : html` (of ${liveN.toLocaleString('en')}, still counting)`}, its own captains in charge of both sides.${P.isT20 && fc.sup > 0.002 ? ` ${pc(fc.sup)} of them went to a super over.` : ''}</p>
          <p class="lede">Counted again, these shares would come out within about <b>${wobble(fc)}</b> of where they are. That is the noise of the count. It says nothing of how far the model itself is from the truth, which is the larger matter.</p>
          ${!fc.done ? html`<div class="ck-progress"><i style=${{ width: `${Math.min(100, 100 * fc.n / liveN)}%` }}></i></div>` : null}`}
        ${xray && fcx && !fc.final ? html`
          <div class="ck-xr"><span class="ck-kicker">X-ray</span><span>The same forecast, told the hidden draws made so far</span></div>
          <${Split} f=${fcx} full=${full} hasDraw=${hasDraw} thin=${true} />` : null}` : html`<p class="lede">Playing the match out…</p><div class="ck-progress"><i style="width:8%"></i></div>`}
      ${onTrust ? html`<p class="ck-foot ck-trust">How good is a forecast like this?${verdict ? ` On matches it had not seen, ${verdict}.` : ''} <button class="ck-link" onClick=${onTrust}>The model's report card</button>${PUBLISHED[D.fmt] && !(fc && fc.final) ? html`<br />This is the simulator on its own. ${PUBLISHED[D.fmt]}` : null}</p>` : null}
    </div>
    ${live ? html`
      <div class="ck-card">
        <h3>Where this innings ends <small>${V.teamOf(D, m, Ic.bat).name}</small></h3>
        <div class="ck-facts">
          <div class="ck-fact"><div class="v">${Math.round(fc.score.mid)}</div><div class="k">median final score</div></div>
          <div class="ck-fact"><div class="v">${Math.round(fc.score.lo)}–${Math.round(fc.score.hi)}</div><div class="k">nine futures in ten</div></div>
          <div class="ck-fact"><div class="v">${pc(fc.allOut, 0)}</div><div class="k">bowled out</div></div>
        </div>
        <${ScoreSpread} sorted=${fc.score.sorted} color=${colors[Ic.bat]} refs=${refs} />
        <p class="ck-foot">Each column is the share of those ${fc.n.toLocaleString('en')} futures in which the innings ended on that score.</p>
        ${fc.stk || fc.nst ? html`<div class="ck-proj">
          <span class="h">Batter</span><span class="h">Now</span><span class="h">Median</span><span class="h">Nine in ten</span>
          ${[[Ic.stk, fc.stk], [Ic.nst, fc.nst]].filter(([x, s]) => x >= 0 && s).map(([x, s]) => html`<span class="n">${V.fullName(D, m, Ic.bat, x)}</span><span class="v">${Ic.runs[x]}</span><span class="v">${Math.round(s.mid)}</span><span class="v"><small>${Math.round(s.lo)}–${Math.round(s.hi)}</small></span>`)}
        </div>` : null}
      </div>` : null}
    <div class="ck-card">
      <h3>${m.done ? 'The story of the match' : 'The story so far'} <small>${hasDraw ? 'result chances by over' : 'win chance by over'}</small></h3>
      ${story.pts.length > 1 ? html`
        <${WinStory} pts=${story.pts} marks=${story.marks} colors=${colors} names=${names} hasDraw=${hasDraw} xMax=${story.xMax} />
        <p class="ck-foot">Each point is a count of futures from that moment, and the shading round a line is the count's own noise: counted again, 19 times in 20 the line would stay inside it.${m.done ? '' : ' The last point is the forecast on the scoreboard.'}${game.snaps.length ? ` ${game.snaps.length === 1 ? 'One more point is' : `${game.snaps.length} more points are`} still being counted, and the line runs straight across the gap until ${game.snaps.length === 1 ? 'it is' : 'they are'} in.` : ''}</p>
        <${Numbers} head=${['Overs', names.A, ...(hasDraw ? ['Draw'] : []), names.B, 'Futures']} rows=${story.pts.map((p) => { const sh = V.shares(p); return [Number.isInteger(p.x) ? p.x : V.oversText(Math.round(p.x * 6)), sh.A, ...(hasDraw ? [sh.mid] : []), sh.B, p.final ? 'the result' : p.n.toLocaleString('en')]; })} />`
        : html`<p class="lede">${m.done ? 'This match was put away before its story was worked out, so there is no line to show for it.' : `The chance of each result, over by over. The line fills in as the match goes on: a forecast for ${P.isT20 ? 'every over' : P.isODI ? 'every two overs' : 'every five overs'}, each one played out in the background.`}</p>`}
      <p class="ck-foot">The forecast does not try to read the pitch from the score. For every future it makes every hidden draw afresh, so early collapses and fast starts move it less than a commentator would. X-ray shows what knowing the draws is worth.</p>
    </div>`;
}
void WICKET; void RUNOUT; void data;

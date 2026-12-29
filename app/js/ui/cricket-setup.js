// Before the match: the way in, the choices (sides, ground, conditions, elevens, toss) and the toss itself.

import { html, useState, useEffect, useMemo, useRef, cx } from './h.js';
import { I } from './icons.js';
import { Badge, Sheet, pc } from './cricket-bits.js';
import * as data from '../cricket/data.js';
import * as G from '../cricket/game.js';
import { teamColor, matchColors } from '../cricket/colors.js';
import { ReportCard, longDate } from './cricket-report.js';
import { shares } from '../cricket/view.js';

/** where an eleven comes from, in the lineup's own words. An IPL side is published as a twelve; outside the IPL there
    is no Impact Player, so the eleven is the twelve without him and its bowling is laid again. */
const basisOf = (team, L) => {
  const b = team.lineups[L.key].basis || '';
  return L.relaid ? `${b.replace(/^The twelve the model expects/, 'The eleven from the twelve the model expects')} No Impact Player outside the IPL: the bowling was laid again for the eleven.` : b;
};
const delta = (x) => { const d = Math.round((x - 1) * 100); return d === 0 ? 'average' : `${d > 0 ? '+' : '−'}${Math.abs(d)}%`; };
const fmtDate = (t) => { try { return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); } catch { return ''; } };

// ---------------------------------------------------------------- the way in
function SummaryLines({ sum }) {
  const by = { A: [], B: [] };
  for (const l of sum.lines || []) (by[l.side] || []).push(l.sup ? `(${l.text})` : l.text);
  return html`<div class="lines">${['A', 'B'].map((s) => { const c = teamColor(sum[s].name); return html`<div class="line"><${Badge} short=${sum[s].short} bg=${c.bg} fg=${c.fg} /><span>${sum[s].name}</span><span class="sc">${by[s].join(' & ') || ''}</span></div>`; })}</div>`;
}
export function Home({ manifest, saved, recent, onMode, onResume, onForget, busy, error, extra }) {
  const modes = (manifest && manifest.modes) || {}, f = (manifest && manifest.formats) || {};
  const facts = (id) => { const m = modes[id]; if (!m) return ''; return id === 'league' ? `${m.levels} levels · ${m.sides} sides` : `${m.sides} sides · ${m.grounds} grounds`; };
  // a finished match is in the banner above: the list under it starts with the one before
  const sum = saved && saved.sum, past = (recent || []).filter((r) => !(sum && sum.done && r.id === sum.id));
  return html`
    <div class="view"><div class="col ck-home">
      <div class="ck-topline"><h1>Cricket</h1>${extra}</div>
      <p class="sub">The BeatingAnything ball-by-ball models, played as a captain's game.</p>
      ${sum ? html`
        <div class="ck-resume">
          <span class="ck-kicker">${sum.done ? 'Last match' : 'Match in progress'} · ${data.modeOf(sum.mode).name} · ${sum.ground}</span>
          <${SummaryLines} sum=${sum} />
          <div class="st">${sum.text}</div>
          <div class="acts"><button class="btn small" onClick=${onResume} disabled=${!!busy}>${sum.done ? 'Look back at it' : 'Carry on'}</button><button class="btn small quiet" onClick=${onForget}>Discard</button></div>
        </div>` : null}
      ${error ? html`<div class="err" role="alert">${error}</div>` : null}
      <div class="ck-modes">
        ${data.MODES.map((m) => html`
          <button key=${m.id} class=${cx('ck-mode', m.id === 'test' && 'wide', busy === m.id && 'busy')} onClick=${() => onMode(m.id)} disabled=${!!busy}>
            <b>${m.name}</b><span class="long">${m.card}</span><small>${m.blurb}</small><span class="facts">${busy === m.id ? 'Loading the model…' : facts(m.id)}</span>
          </button>`)}
      </div>
      ${past.length ? html`
        <div class="panel"><h3>${sum && sum.done ? 'Earlier results' : 'Recent results'}</h3><div>
          ${past.map((r) => html`<div class="ck-result-row" key=${r.id}><div class="grow"><div class="t">${r.text}</div><div class="d">${data.modeOf(r.mode).name} · ${r.A.short} ${scoreOf(r, 'A')} · ${r.B.short} ${scoreOf(r, 'B')} · ${r.ground} · ${fmtDate(r.at)}</div></div></div>`)}
        </div></div>` : null}
      <div class="panel ck-how">
        <h3>What this is</h3>
        <ol>
          <li><b>One model a format.</b> ${f.t20 ? html`The T20 model was fitted to ${f.t20.meta.balls.toLocaleString('en')} deliveries, the ODI model to ${f.odi.meta.balls.toLocaleString('en')}, the Test model to ${f.test.meta.balls.toLocaleString('en')}.` : ''} For every ball each one gives eleven chances: a wide, a no-ball, byes, a wicket, a run out, and 0, 1, 2, 3, 4 or 6 off the bat.</li>
          <li><b>The game is that model, one draw at a time.</b> The scoreboard shows the chances for the next ball and where the draw fell. Automated checks hold the game's engine to the simulators published with the models: the same match, ball for ball.</li>
          <li><b>You captain.</b> Pick the eleven and its order, choose who bowls each over and who comes in at each wicket, declare. The other side is led by the model's own captain, a second model fitted to how real captains use their bowlers. At every choice you see what he would do, and how often.</li>
          <li><b>No dials the model cannot feel.</b> It knows who bowls to whom, the state of the match, the ground and the conditions. It has no fields, lines, lengths or intent, so the game has none either.</li>
          <li><b>A match is more than its balls.</b> The models also draw what nobody can see: how the match, each innings, each spell and each batter will go against expectation. X-ray shows those draws and what they are worth.</li>
          <li><b>The forecast is the same engine run forward</b> a few thousand times from the ball about to be bowled.</li>
        </ol>
        ${manifest ? html`<p class="hint">Model files from ${manifest.source} at ${String(manifest.commit).slice(0, 7)}, copied on ${longDate(manifest.built)}.</p>` : null}
      </div>
      <${ReportCard} manifest=${manifest} />
    </div></div>`;
}
function scoreOf(r, side) { return (r.lines || []).filter((l) => l.side === side && !l.sup).map((l) => l.text).join(' & ') || ''; }

// ---------------------------------------------------------------- setting a match up
function TeamSheet({ D, cfg, side, onPick, onClose }) {
  const teams = data.teamsFor(D, cfg.mode), other = cfg.sides[side === 'A' ? 'B' : 'A'].team, cur = cfg.sides[side].team;
  const groups = D.fmt === 't20' && cfg.mode === 'league' ? [['Franchises', teams.filter((t) => t.comp === 'IPL')], ['National sides (the model\'s pick)', teams.filter((t) => t.comp !== 'IPL')]] : [['', teams]];
  // one line a side: where the model ranks it among those listed with it, and who opens the batting order
  const nth = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
  const about = (t, list) => {
    const ranked = list.filter((x) => x.rank).length, men = t.lineups.default.order.slice(0, 3).map((id) => data.playerName(D, id)).join(', ');
    return `${t.rank && ranked > 1 ? `${nth(t.rank)} of ${ranked} on the model's rating · ` : ''}${men}…`;
  };
  return html`
    <${Sheet} title="Choose a side" onClose=${onClose}>
      ${groups.map(([label, list]) => html`${label ? html`<div class="ck-group">${label}</div>` : null}
        ${list.map((t) => { const c = teamColor(t.name); return html`
          <button class="ck-opt" key=${t.name} aria-pressed=${t.name === cur ? 'true' : 'false'} onClick=${() => onPick(t.name)}>
            <${Badge} short=${t.short} bg=${c.bg} fg=${c.fg} big=${true} />
            <span class="grow"><span class="t">${t.name}</span><span class="d">${t.name === other ? 'The other side now: choosing it swaps the two' : about(t, list)}</span></span>
          </button>`; })}`)}
    <//>`;
}
function GroundSheet({ D, cfg, onPick, onClose }) {
  const [q, setQ] = useState('');
  const A = D.teams[cfg.sides.A.team], B = D.teams[cfg.sides.B.team], intl = D.fmt !== 't20';
  const all = useMemo(() => data.groundsFor(D, A, B), [D, A, B]);
  const want = q.trim().toLowerCase();
  const list = want ? all.filter((v) => `${v.name} ${v.city || ''} ${v.country || ''}`.toLowerCase().includes(want)) : all;
  const hosts = intl ? data.hostsFor(D).filter((c) => !want || c.toLowerCase().includes(want)) : [];
  // each side's own grounds first, under its own heading; every other ground is in the long list below
  const home = list.filter((v) => v.home), ofA = (v) => v.id === A.home || v.country === A.name, cap = want ? 60 : 8;
  const gA = home.filter(ofA), gB = home.filter((v) => !ofA(v)), split = gA.length + gB.length > 3 && gA.length && gB.length;
  const groups = !home.length ? [] : split ? [[`In ${gA[0].country || A.name}`, gA.slice(0, cap)], [`In ${gB[0].country || B.name}`, gB.slice(0, cap)]] : [['Home grounds', gA.concat(gB).slice(0, cap)]];
  const shown = new Set(groups.flatMap(([, g]) => g.map((v) => v.id))), others = list.filter((v) => !shown.has(v.id)).sort((x, y) => (y.n - x.n) || (x.name < y.name ? -1 : 1));
  // an IPL match: the grounds the IPL has used come before the rest of the world's
  const league = cfg.mode === 'ipl' ? others.filter((v) => v.ipl > 0).sort((x, y) => (y.ipl - x.ipl) || (x.name < y.name ? -1 : 1)) : [];
  const rest = league.length ? others.filter((v) => !(v.ipl > 0)) : others;
  const row = (v) => html`
    <button class="ck-opt" key=${v.id} aria-pressed=${cfg.ground.venue === v.id ? 'true' : 'false'} onClick=${() => onPick({ venue: v.id })}>
      <span class="grow"><span class="t">${v.name}</span><span class="d">${[v.country, cfg.mode === 'ipl' && v.ipl > 0 ? `${v.ipl} IPL ${v.ipl === 1 ? 'match' : 'matches'} of ${v.n} in the data` : `${v.n} ${v.n === 1 ? 'match' : 'matches'} in the data`].filter(Boolean).join(' · ')}</span></span>
      <span class="r">runs ${delta(v.m.rpo)}<br />wickets ${delta(v.m.wpo)}</span>
    </button>`;
  return html`
    <${Sheet} title="Choose a ground" onClose=${onClose} search="Search grounds, cities, countries" onSearch=${setQ}>
      ${groups.map(([label, g]) => html`<div class="ck-group" key=${label}>${label}</div>${g.map(row)}`)}
      ${intl && !want ? html`<div class="ck-group">No particular ground</div>
        <button class="ck-opt" aria-pressed=${!cfg.ground.venue && !cfg.ground.country ? 'true' : 'false'} onClick=${() => onPick({})}><span class="grow"><span class="t">Neutral ground</span><span class="d">An average host country, nobody at home</span></span></button>` : null}
      ${hosts.length ? html`<div class="ck-group">A country, no particular ground</div>${hosts.map((c) => html`<button class="ck-opt" key=${c} aria-pressed=${!cfg.ground.venue && cfg.ground.country === c ? 'true' : 'false'} onClick=${() => onPick({ country: c })}><span class="grow"><span class="t">Somewhere in ${c}</span><span class="d">The host country's terms, an average ground</span></span></button>`)}` : null}
      ${league.length ? html`<div class="ck-group">${want ? 'Other IPL grounds' : `The other ${league.length} grounds the IPL has used, most IPL matches first`}</div>${league.map(row)}` : null}
      ${rest.length ? html`<div class="ck-group">${want ? (groups.length || league.length ? 'Other grounds' : 'Grounds') : league.length ? `${rest.length} grounds elsewhere, most matches first` : `The other ${rest.length} grounds, most matches first`}</div>${rest.slice(0, 80).map(row)}${rest.length > 80 ? html`<p class="ck-foot" style="padding:8px 10px">${rest.length - 80} more. Search to narrow it down.</p>` : null}` : null}
      ${!list.length && !hosts.length ? html`<div class="empty">No ground matches that.</div>` : null}
    <//>`;
}

/** what the model's term for a ground does, against an average ground */
function GroundFacts({ D, venue }) {
  const m = venue.m, t20 = D.fmt === 't20';
  const tiles = t20
    ? [[m.rpo, 'runs an over'], [m.wpo, 'wickets an over'], [m.six, 'sixes'], [m.i2_rpo, 'runs an over, chasing']]
    : [[m.rpo, 'runs an over'], [m.wpo, 'wickets an over'], [m.rpw, 'runs a wicket'], [m.late_rpw, D.fmt === 'test' ? 'runs a wicket, innings 3 and 4' : 'runs a wicket, chasing']];
  const split = t20
    ? `Spin takes ${word(m.spin_wpo, 'wickets')} and goes for ${word(m.spin_rpo, 'runs')}; pace takes ${word(m.pace_wpo, 'wickets')} and goes for ${word(m.pace_rpo, 'runs')}.`
    : `Spin takes ${word(m.spin_wpo, 'wickets')}, pace ${word(m.pace_wpo, 'wickets')}.`;
  return html`
    <div class="ck-gfacts">${tiles.filter(([v]) => v != null).map(([v, k]) => html`<div class="ck-gfact" key=${k}><div class="v">${delta(v)}</div><div class="k">${k}</div></div>`)}</div>
    <p class="hint">The model's term for this ground: each figure is against the same thing at an average ground. ${split}</p>
    <p class=${cx('hint', venue.n < 20 && 'ck-thin')}>${venue.n < 20 ? html`<b>Thin evidence.</b> ` : null}It rests on ${venue.n} ${venue.n === 1 ? 'match' : 'matches'} here, and the model publishes no range for it${venue.n < 20 ? ': read these as rough.' : '.'}</p>`;
}
const word = (x, what) => { const d = Math.round((x - 1) * 100); return d === 0 ? `the usual ${what}` : `${Math.abs(d)}% ${d > 0 ? 'more' : 'fewer'} ${what}`; };

function role(D, id, k) {
  const p = D.players[id] || {}, bits = [p.h === 'L' ? 'Left-hand bat' : 'Right-hand bat'];
  const kind = data.bowlKind(D, id);
  if (kind) bits.push(kind);
  void k;
  return bits.join(' · ');
}
/** the model's published line for a man in this format, in cricket's own terms: what he averages and how fast, and what he costs */
function figures(D, id) {
  const p = D.players[id] || {}, out = [];
  if (p.ba) out.push(`avg ${p.ba[0].toFixed(1)} · SR ${p.ba[1].toFixed(0)}`);
  if (p.bo) out.push(D.fmt === 'test' ? `bowling avg ${p.bo[1].toFixed(1)}` : `econ ${p.bo[0].toFixed(2)}`);
  return out;
}
/** short names within one side: a surname, or the whole name where two of its men share one */
function namer(D, L) {
  const nm = data.shortNames(D, L.order.concat(L.plan.map((x) => x.id), L.impact ? [L.impact] : []));
  return (id) => nm.get(id) || data.surname(D, id);
}
/** overs to one place, without a pointless ".0" on a whole number of ten or more */
const ov1 = (x) => (x >= 9.95 ? x.toFixed(0) : x.toFixed(1));
function PlanTable({ D, lineup, plan }) {
  const F = data.FORMAT[D.fmt], keys = F.planKeys, sn = namer(D, lineup), test = D.fmt === 'test', rows = plan || lineup.plan;
  return html`<table class="ck-plan"><thead><tr><th>${test ? 'Share of the overs' : 'Usual overs'}</th>${F.phases.map((p) => html`<th>${p}</th>`)}${test ? null : html`<th>All</th>`}</tr></thead>
    <tbody>${rows.map((x) => html`<tr key=${x.id}><td>${sn(x.id)}</td>${keys.map((k) => html`<td class=${cx(!(x[k] >= (test ? 0.5 : 0.05)) && 'z')}>${test ? `${Math.round(x[k])}%` : ov1(x[k])}</td>`)}${test ? null : html`<td>${ov1(keys.reduce((s, k) => s + x[k], 0))}</td>`}</tr>`)}</tbody></table>`;
}
function XiSheet({ D, cfg, side, setCfg, onClose }) {
  const s = cfg.sides[side], team = D.teams[s.team], L = s.lineup, comp = data.compOf(D, cfg.mode), impactOn = D.fmt === 't20' && comp && comp.impact;
  const [swap, setSwap] = useState(null);       // index in the order, or 'impact'
  const inXi = new Set(L.order.concat(L.impact ? [L.impact] : []));
  const bench = team.squad.filter((p) => !inXi.has(p.id));
  const apply = (order, impact) => setCfg(G.editLineup(D, cfg, side, order, impactOn ? impact : null));
  const move = (i, d) => { const o = L.order.slice(), j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; apply(o, L.impact); };
  const put = (id) => { if (swap === 'impact') apply(L.order, id); else { const o = L.order.slice(); o[swap] = id; apply(o, L.impact); } setSwap(null); };
  const gap = data.planGap(D, L.plan), choices = data.lineupChoices(D, team), sn = namer(D, L), model = G.expectedKey(D, cfg, side);
  if (swap != null) {
    const out = swap === 'impact' ? L.impact : L.order[swap];
    return html`
      <${Sheet} title=${out ? `Replace ${sn(out)} with` : 'Choose the Impact Player'} onClose=${() => setSwap(null)}>
        ${swap !== 'impact' && L.impact ? html`<button class="ck-opt" onClick=${() => { const o = L.order.slice(), imp = L.impact; o[swap] = imp; apply(o, out); setSwap(null); }}><span class="grow"><span class="t">${data.playerName(D, L.impact)}</span><span class="d">The Impact Player: the two change places</span></span></button>` : null}
        ${bench.map((p) => html`<button class="ck-opt" key=${p.id} onClick=${() => put(p.id)}>
          <span class="grow"><span class="t">${p.n}</span><span class="d">${role(D, p.id)}${p.rated ? '' : ' · unrated'}${p.apps != null ? ` · ${p.apps} ${p.apps === 1 ? 'match' : 'matches'}` : ''}</span></span>
          <span class="r">${figures(D, p.id).map((x, i) => html`${i ? html`<br />` : ''}${x}`)}</span></button>`)}
        ${!bench.length ? html`<div class="empty">Nobody else in the squad the model has for this side.</div>` : null}
      <//>`;
  }
  return html`
    <${Sheet} title=${`${team.name}: the eleven`} onClose=${onClose} foot=${html`${L.edited ? html`<button class="btn small quiet" onClick=${() => setCfg(G.setLineup(D, cfg, side, L.key))}>Back to the model's eleven</button>` : null}<button class="btn small" onClick=${onClose}>Done</button>`}>
      ${choices.length > 1 ? html`<div class="ck-field" style="padding-bottom:8px"><div class="togs">${choices.map((c) => html`<button class="tog" key=${c.key} aria-pressed=${!L.edited && L.key === c.key ? 'true' : 'false'} onClick=${() => setCfg(G.setLineup(D, cfg, side, c.key))}>${c.key === model ? html`<i class="ck-mdot" title="The model's pick here today"></i>` : null}${c.label}${c.key === model ? html`<span class="sr">, the model's pick here today</span>` : null}</button>`)}</div>
        <p class="ck-foot" style="padding:6px 2px 0"><i class="ck-mdot"></i> ${pickedWhy(D, team, model, data.hostCountry(D, cfg.ground))}</p></div>` : null}
      <p class="ck-foot" style="padding:0 2px 6px">${L.edited ? 'Your eleven. The usual overs below were laid again by the rules the model\'s pipeline uses.' : basisOf(team, L)} The figures are the model's own line for each man in this format.</p>
      <div class="ck-xi">
        ${L.order.map((id, i) => html`<div class="ck-xi-row" key=${id}>
          <span class="no">${i + 1}</span><span class="man"><span class="nm">${data.playerName(D, id)}</span><span class="meta">${role(D, id)}${data.ratedBat(D, id) ? '' : ' · unrated'}</span></span>
          <span class="figs">${figures(D, id).map((x) => html`<span>${x}</span>`)}</span>
          <span class="acts"><button onClick=${() => move(i, -1)} disabled=${i === 0} aria-label=${`Move ${sn(id)} up the order`}><${I.up} /></button><button onClick=${() => move(i, 1)} disabled=${i === L.order.length - 1} aria-label=${`Move ${sn(id)} down the order`}><${I.down} /></button><button onClick=${() => setSwap(i)} aria-label=${`Replace ${sn(id)}`}><${I.swap} /></button></span>
        </div>`)}
        ${impactOn ? html`<div class="ck-xi-row impact"><span class="no">+</span><span class="man"><span class="nm">${L.impact ? data.playerName(D, L.impact) : 'No Impact Player'}</span><span class="meta">Impact Player: a twelfth player, who may bat and bowl</span></span>
          <span class="figs">${L.impact ? figures(D, L.impact).map((x) => html`<span>${x}</span>`) : null}</span>
          <span class="acts">${L.impact ? html`<button onClick=${() => apply(L.order, null)} aria-label="Play without an Impact Player"><${I.x} /></button>` : null}<button onClick=${() => setSwap('impact')} aria-label="Choose the Impact Player"><${I.swap} /></button></span></div>` : null}
      </div>
      <div style="padding-top:12px"><${PlanTable} D=${D} lineup=${L} plan=${G.planAt(D, cfg, side)} /></div>
      <p class="ck-foot">${D.fmt === 'test' ? `What each man usually bowls with the new, middle-aged and old ball${G.place(D, cfg).host ? `, as sides bowl in ${G.place(D, cfg).host}` : ''}.` : 'What each man usually bowls in each part of an innings.'} The model's captain starts from these and chooses over by over; so do you.</p>
      ${L.filled && L.filled.length ? html`<p class="ck-foot"><span class="ck-tag warn">Short of bowling</span> ${L.filled.map((id) => sn(id)).join(', ')} ${L.filled.length === 1 ? 'fills' : 'fill'} in as part-time bowling.</p>` : null}
      ${gap ? html`<p class="err">${gap}</p>` : null}
    <//>`;
}

/** averages rarely fill an innings: say what they come to, and who finds the rest */
function restOf(D, plan, tot) {
  const all = D.fmt === 't20' ? 20 : 50, sum = plan.reduce((s, x) => s + tot(x), 0);
  return sum < all - 0.25 ? ` That is ${ov1(sum)} of the ${all}: the captain finds the rest on the day.` : '';
}
/** why the model expects that eleven of a side today, in a sentence (models/intl/team.py `expected_lineup`) */
function pickedWhy(D, team, key, host) {
  const fresh = D.game.freshDays, last = team.last ? longDate(team.last) : null;
  if (fresh == null || !last) return "The model's pick.";
  if (key === 'default') return (Date.now() - Date.parse(`${team.last}T00:00:00Z`)) / 864e5 <= fresh
    ? `The model's pick today: ${team.name} last played on ${last}, and within ${fresh} days of a match it expects the same eleven.`
    : `The model's pick today: the latest eleven is also the usual one.`;
  if (key.startsWith('default_')) return `The model's pick today: ${team.name} last played on ${last}, and within ${fresh} days of a match it expects the same eleven, with the spinners the side picks in this part of the world.`;
  return `The model's pick today: ${team.name} last played on ${last}. After ${fresh} days without a match it expects the usual eleven${key.startsWith('usual_') && host ? `, with the balance the side picks in that part of the world` : ''}.`;
}

function SideCard({ D, cfg, side, onEdit }) {
  const s = cfg.sides[side], team = D.teams[s.team], L = s.lineup, c = teamColor(team.name);
  const tot = (x) => (D.fmt === 'test' ? 0 : x.pp + x.mid + x.death), sn = namer(D, L), plan = G.planAt(D, cfg, side);
  return html`
    <div class="panel">
      <div class="row" style="min-height:0"><${Badge} short=${team.short} bg=${c.bg} fg=${c.fg} /><h3 class="grow">${team.name}</h3><button class="btn small quiet" onClick=${onEdit}>Change</button></div>
      <ol class="ck-eleven">${L.order.map((id) => html`<li key=${id}>${data.playerName(D, id)}</li>`)}</ol>
      ${L.impact ? html`<p class="hint">Impact Player: <b>${data.playerName(D, L.impact)}</b></p>` : null}
      <p class="hint">${D.fmt === 'test' ? `Attack: ${plan.map((x) => sn(x.id)).join(', ')}` : `Overs a match, on average: ${plan.map((x) => `${sn(x.id)} ${ov1(tot(x))}`).join(', ')}.${restOf(D, plan, tot)}`}</p>
      <p class="hint">${L.edited ? 'Your eleven, with its bowling laid again.' : basisOf(team, L)}</p>
    </div>`;
}

export function Setup({ D, cfg, setCfg, onBack, onStart, extra }) {
  const [sheet, setSheet] = useState(null);
  const mode = data.modeOf(cfg.mode), comp = data.compOf(D, cfg.mode), A = D.teams[cfg.sides.A.team], B = D.teams[cfg.sides.B.team];
  const col = useMemo(() => matchColors(A.name, B.name), [A.name, B.name]);
  const venue = data.venueOf(D, cfg.ground.venue), cond = data.conditionChoices(D), envs = D.fmt === 't20' ? data.envChoices(D, cfg.mode) : null;
  const host = data.hostCountry(D, cfg.ground), home = data.homeSide(D, cfg.ground, A, B);
  const pickTeam = (side, name) => {
    const other = side === 'A' ? 'B' : 'A';
    let next = cfg;
    if (cfg.sides[other].team === name) next = G.setTeam(D, next, other, cfg.sides[side].team);
    setCfg(G.setTeam(D, next, side, name)); setSheet(null);
  };
  const env = envs ? envs.list.find((e) => e.key === cfg.env) : null;
  const gapA = data.planGap(D, cfg.sides.A.lineup.plan), gapB = data.planGap(D, cfg.sides.B.lineup.plan);
  const pitch = cond.pitch ? cond.pitch.find((x) => x.key === (cfg.conditions.pitch || 'normal')) : null, dew = cond.dew ? cond.dew.find((x) => x.key === (cfg.conditions.dew || 'normal')) : null;
  const time = data.TEST_TIME.find((t) => t.key === cfg.time) || data.TEST_TIME[0];
  const sidePick = (side, team, c, ink) => html`
    <button class="ck-side-pick" onClick=${() => setSheet({ kind: 'team', side })}>
      <${Badge} short=${team.short} bg=${c} fg=${ink} big=${true} /><span class="nm">${team.name}</span>
      <span class="cap">${cfg.user === 'both' || cfg.user === side ? 'You captain' : 'The model captains'}${home === side ? ' · at home' : ''}</span>
    </button>`;
  return html`
    <div class="ck-setup">
      <div class="ck-setup-scroll" data-scroll>
        <div class="ck-setup-grid">
          <div class="ck-topline full"><button class="ck-icon-btn" onClick=${onBack} aria-label="Back to the formats"><${I.left} /></button><h1>${mode.long}</h1>${extra}</div>
          ${comp && comp.note ? html`<details class="ck-prov full"><summary><span class="ck-tag warn">Built for the game</span> <span class="b">${comp.brief || ''}</span> <span class="more"></span></summary><p>${comp.note}</p></details>` : null}
          <div class="ck-setup-col">
            <div class="panel">
              <h3>Sides</h3>
              <div class="ck-versus">${sidePick('A', A, col.A, col.inkA)}<span class="v">v</span>${sidePick('B', B, col.B, col.inkB)}</div>
              <div class="ck-field"><div class="lab"><b>You captain</b></div>
                <div class="seg-ctl" role="group" aria-label="Which side you captain">${[['A', A.short], ['B', B.short], ['both', 'Both'], ['none', 'Neither']].map(([v, l]) => html`<button aria-pressed=${cfg.user === v ? 'true' : 'false'} onClick=${() => setCfg({ ...cfg, user: v })}>${l}</button>`)}</div>
                <p class="hint">${cfg.user === 'none' ? 'Watch the model play itself. You can still stop on any ball and look inside.' : cfg.user === 'both' ? 'Every bowling change and every batter sent in, for both sides, is yours.' : 'The other side is led by the model\'s own captain.'}</p></div>
            </div>
            <div class="panel">
              <h3>Ground</h3>
              <button class="ck-ground" onClick=${() => setSheet({ kind: 'ground' })}>
                <${I.pin} /><span class="grow"><span class="nm">${venue ? venue.name : (cfg.ground.country ? `Somewhere in ${cfg.ground.country}` : 'Neutral ground')}</span>
                <span class="d">${venue ? [venue.country, `${venue.n} ${venue.n === 1 ? 'match' : 'matches'} in the data`].filter(Boolean).join(' · ') : 'No ground term: an average one'}${home ? ` · ${D.teams[cfg.sides[home].team].name} at home` : ' · nobody at home'}</span></span>
                <${I.caret} />
              </button>
              ${venue ? html`<${GroundFacts} D=${D} venue=${venue} />` : null}
              ${D.fmt !== 't20' && host ? html`<p class="hint">Host country: ${host}. The model has a term for cricket there, and for who is at home.</p>` : null}
              ${D.fmt === 't20' && home ? html`<p class="hint">${D.teams[cfg.sides[home].team].name} are at their own ground. The model has a small term for that, with bat and with ball.</p>` : null}
            </div>
            <div class="panel">
              <h3>Conditions</h3>
              ${envs ? html`<div class="ck-field"><div class="lab"><b>Level of play</b><span>${env && env.approx ? 'rebuilt' : env && env.carried ? 'not yet played' : 'fitted to that season'}</span></div>
                <select class="ck-select" value=${cfg.env} onChange=${(e) => setCfg({ ...cfg, env: e.target.value })} aria-label="Level of play">
                  ${envs.list.some((e) => e.approx) ? html`<optgroup label="Rebuilt from the model's league figures">${envs.list.filter((e) => e.approx).map((e) => html`<option value=${e.key}>${e.label}</option>`)}</optgroup>` : null}
                  <optgroup label="IPL seasons, as published">${envs.list.filter((e) => !e.approx).slice().reverse().map((e) => html`<option value=${e.key}>${e.label}${e.carried ? ' (to come)' : ''}</option>`)}</optgroup>
                </select>
                <p class="hint">${env && env.note ? env.note : env && env.carried ? `${env.label} has not been played. The model plays it at the level of ${env.carried}, the last season in its data: how freely runs came and wickets fell that year.` : 'How freely runs came and wickets fell in that season, as the model fitted it.'}</p></div>` : null}
              ${cond.pitch ? html`<div class="ck-field"><div class="lab"><b>Pitch</b></div>
                <div class="togs">${cond.pitch.map((x) => html`<button class="tog" key=${x.key} aria-pressed=${(cfg.conditions.pitch || 'normal') === x.key ? 'true' : 'false'} onClick=${() => setCfg({ ...cfg, conditions: { ...cfg.conditions, pitch: x.key } })}>${x.label}</button>`)}</div>
                <p class="hint">${pitch ? pitch.note : ''}</p></div>` : null}
              ${cond.dew ? html`<div class="ck-field"><div class="lab"><b>Dew</b></div>
                <div class="togs">${cond.dew.map((x) => html`<button class="tog" key=${x.key} aria-pressed=${(cfg.conditions.dew || 'normal') === x.key ? 'true' : 'false'} onClick=${() => setCfg({ ...cfg, conditions: { ...cfg.conditions, dew: x.key } })}>${x.label}</button>`)}</div>
                <p class="hint">${dew ? dew.note : ''}</p></div>` : null}
              ${D.fmt === 'test' ? html`<div class="ck-field"><div class="lab"><b>Time</b></div>
                <div class="togs">${data.TEST_TIME.map((x) => html`<button class="tog" key=${x.key} aria-pressed=${cfg.time === x.key ? 'true' : 'false'} onClick=${() => setCfg({ ...cfg, time: x.key })}>${x.label}</button>`)}</div>
                <p class="hint">${time.note}</p></div>` : null}
              <div class="ck-field"><div class="lab"><b>Batting first</b></div>
                <div class="seg-ctl" role="group" aria-label="Batting first">${[['coin', 'Toss a coin'], ['A', A.short], ['B', B.short]].map(([v, l]) => html`<button aria-pressed=${cfg.toss.how === v ? 'true' : 'false'} onClick=${() => setCfg({ ...cfg, toss: { how: v } })}>${l}</button>`)}</div></div>
            </div>
          </div>
          <div class="ck-setup-col">
            <${SideCard} D=${D} cfg=${cfg} side="A" onEdit=${() => setSheet({ kind: 'xi', side: 'A' })} />
            <${SideCard} D=${D} cfg=${cfg} side="B" onEdit=${() => setSheet({ kind: 'xi', side: 'B' })} />
          </div>
        </div>
      </div>
      <div class="ck-startbar">
        ${gapA || gapB ? html`<span class="err">${gapA ? `${A.short}: ${gapA}` : `${B.short}: ${gapB}`}</span>` : html`<span class="seed">New hidden draws are made when you start</span>`}
        <button class="btn" disabled=${!!(gapA || gapB)} onClick=${onStart}>${cfg.toss.how === 'coin' ? 'To the toss' : 'Start the match'}</button>
      </div>
      ${sheet && sheet.kind === 'team' ? html`<${TeamSheet} D=${D} cfg=${cfg} side=${sheet.side} onPick=${(n) => pickTeam(sheet.side, n)} onClose=${() => setSheet(null)} />` : null}
      ${sheet && sheet.kind === 'ground' ? html`<${GroundSheet} D=${D} cfg=${cfg} onPick=${(g) => { setCfg(G.setGround(D, cfg, g)); setSheet(null); }} onClose=${() => setSheet(null)} />` : null}
      ${sheet && sheet.kind === 'xi' ? html`<${XiSheet} D=${D} cfg=${cfg} side=${sheet.side} setCfg=${setCfg} onClose=${() => setSheet(null)} />` : null}
    </div>`;
}

// ---------------------------------------------------------------- the toss
function coin(seed) { let x = (seed ^ 0x9e3779b9) >>> 0; x = Math.imul(x ^ (x >>> 16), 0x85ebca6b); x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35); return ((x ^ (x >>> 16)) >>> 0) & 1 ? 'A' : 'B'; }
export function Toss({ D, cfg, oracle, onPlay, onBack }) {
  const won = useMemo(() => coin(cfg.seed), [cfg.seed]), lost = won === 'A' ? 'B' : 'A';
  const mine = cfg.user === 'both' || cfg.user === won;
  const [fc, setFc] = useState({}), [flipped, setFlipped] = useState(false), [call, setCall] = useState(null);
  const alive = useRef(true), latest = useRef({});
  const W = D.teams[cfg.sides[won].team], c = teamColor(W.name), isTest = D.fmt === 'test';
  const FULL = G.FUTURES.live[D.fmt], QUICK = G.FUTURES.toss[D.fmt];
  // Tests: the model knows what captains who win the toss do in each country, and its captain does as they do
  const habit = useMemo(() => G.tossHabit(D, cfg), [D, cfg.seed]), host = G.place(D, cfg).host;
  useEffect(() => {
    alive.current = true;
    const t = setTimeout(() => { if (alive.current) setFlipped(true); }, 950);
    // Each way round is the match exactly as it would begin, counted as the scoreboard will count it: the figure under
    // a choice is the figure the board opens on.
    const st = G.tossStates(D, cfg, won), ids = [], seed = G.forecastSeed(cfg.seed, 0);
    let shownAt = 0;
    for (const first of ['A', 'B']) ids.push(oracle.ask(D, st[first], { n: FULL, prio: 6, seed }, (s, done) => {
      if (!alive.current || !s) return;
      // the shares as the scoreboard will write them: whole per cents that add up to a hundred
      const sh = shares(s);
      latest.current = { ...latest.current, [first]: { p: s[won], draw: s.draw + s.tie, n: s.n, done, sum: done ? s : null, win: sh[won], pts: sh.n[won === 'A' ? 0 : 2], mid: sh.mid } };
      const L = latest.current, now = performance.now(), both = L.A && L.B;
      // the model's own captain calls on a quick count; the count goes on to the full one all the same
      if (both && Math.min(L.A.n, L.B.n) >= QUICK) setCall((x) => x || { bat: L[won].p, bowl: L[lost].p, n: Math.min(L.A.n, L.B.n), batWin: L[won].win, bowlWin: L[lost].win, gap: Math.abs(L[won].pts - L[lost].pts) });
      if (done || (both && Math.min(L.A.n, L.B.n) >= 150 && now - shownAt > 320)) { shownAt = now; setFc(L); }
    }));
    return () => { alive.current = false; clearTimeout(t); ids.forEach((id) => oracle.cancel(id)); };
  }, []);
  // the winner's chance if they bat first, and if they bowl first
  const bat = fc[won], bowl = fc[lost], ready = !!(bat && bowl && bat.done && bowl.done);
  const play = (chose) => { const got = latest.current[chose === 'bat' ? won : lost]; onPlay({ first: chose === 'bat' ? won : lost, toss: { how: 'coin', won, chose } }, got && got.done ? got.sum : null); };
  // a gap between two counts, and how far it could be from nothing but the counts' own noise (19 times in 20)
  const gapOf = (a, b, n) => { const g = a - b, e = 1.96 * Math.sqrt((Math.max(a * (1 - a), 0.0001) + Math.max(b * (1 - b), 0.0001)) / Math.max(n, 1)); return { g, e, clear: Math.abs(g) > e }; };
  const pts = (x) => { const v = Math.round(100 * Math.abs(x)); return `${v} ${v === 1 ? 'point' : 'points'}`; };
  // a gap is told as the difference of the two figures on show, so that the screen adds up
  const gapPts = (a, b) => pts((a.pts - b.pts) / 100);
  const pm = (x) => `± ${Math.max(1, Math.round(100 * G.noiseOf(x.p, x.n)))}`;
  const where = host ? `in ${host}` : 'on neutral ground', times = habit ? Math.round(100 * habit.p) : 0;
  const custom = habit ? `Test captains who win the toss ${where} bat first ${times} times in 100.` : '';
  const live = bat && bowl ? gapOf(bat.p, bowl.p, Math.min(bat.n, bowl.n)) : null, better = live && live.clear ? (live.g > 0 ? 'bat' : 'bowl') : null;
  const said = call ? gapOf(call.bat, call.bowl, call.n) : null;
  const theirs = habit ? (habit.bat ? 'bat' : 'bowl') : call ? (call.bat >= call.bowl ? 'bat' : 'bowl') : null;
  const range = (q) => { const lo = Math.round(100 * (Math.abs(q.g) - q.e)), hi = Math.round(100 * (Math.abs(q.g) + q.e)); return `between ${Math.max(lo, 0)} and ${hi}`; };
  const tile = (x, isBest) => html`
    <span class="w">${x ? html`win ${x.win} <small>${pm(x)}</small>` : 'working it out…'}</span>
    ${isTest ? html`<span class="d">${x ? `draw ${x.mid}` : ''}</span>` : null}
    <span class=${cx('tag', !isBest && 'off')}>${isBest ? 'the better call' : ''}</span>`;
  const counting = bat && bowl && !ready ? html`<p class="ck-foot">Counting: ${Math.min(bat.n, bowl.n).toLocaleString('en')} of ${FULL.toLocaleString('en')} futures each way.</p>` : null;
  const verdict = !ready ? null : live.clear
    ? `From ${FULL.toLocaleString('en')} futures each way, ${live.g > 0 ? 'batting' : 'bowling'} first is worth about ${gapPts(bat, bowl)} to ${W.short} here (${range(live)}).`
    : `From ${FULL.toLocaleString('en')} futures each way the count cannot tell the two apart: the gap is ${gapPts(bat, bowl)}, and a gap from counts this size is good to about ${pts(live.e)} either way.`;
  const about = habit
    ? 'The Test model has a term for the choice itself: for the first 80 overs a side that chose to bat is played a little differently from one that was put in, because the captain who chose saw something in the pitch. The rest of any gap comes from the pitch wearing and who bats against whom when.'
    : `The model has no term for the toss itself. Any gap comes from the ground when chasing${D.raw.conditions && D.raw.conditions.dew ? ', the dew' : ''} and who bats against whom when.`;
  return html`
    <div class="view"><div class="col">
      <div class="ck-topline"><button class="ck-icon-btn" onClick=${onBack} aria-label="Back to the setup"><${I.left} /></button><h1>The toss</h1></div>
      <div class="panel ck-toss">
        <div class=${cx('ck-coin', !flipped && 'spin')} style=${flipped ? { background: c.bg, color: c.fg } : null} aria-hidden="true">${flipped ? W.short : ''}</div>
        ${!flipped ? html`<h2>The coin is up</h2><p>While it turns, the model plays the match both ways round.</p>` : html`
          <h2>${W.name} won the toss</h2>
          ${mine ? html`
            <p>Your call. Under each choice is how often ${W.short} win when the model plays the match out that way.${custom ? ` ${custom}` : ''}</p>
            <div class="ck-tossway">
              <button class=${cx(better === 'bat' && ready && 'best')} onClick=${() => play('bat')}><b>Bat first</b>${tile(bat, better === 'bat' && ready)}</button>
              <button class=${cx(better === 'bowl' && ready && 'best')} onClick=${() => play('bowl')}><b>Bowl first</b>${tile(bowl, better === 'bowl' && ready)}</button>
            </div>
            <div class="said">${counting}${verdict ? html`<p class="ck-foot"><b>${verdict}</b></p>` : null}</div>` : habit ? html`
            <p>${custom} This one will <b>${theirs} first</b>.${bat && bowl ? ` Played out both ways, the model has them winning ${bat.win} batting first (draw ${bat.mid}) and ${bowl.win} bowling first (draw ${bowl.mid}).` : ''}</p>
            <button class="btn" style="flex:none;min-width:200px" onClick=${() => play(theirs)}>Play</button>
            ${counting}
            ${verdict ? html`<p class="ck-foot">${verdict}</p>` : null}` : html`
            ${call ? html`<p>They will <b>${theirs} first</b>. Over ${call.n.toLocaleString('en')} futures each way the model had them winning ${call.batWin} batting first and ${call.bowlWin} bowling first. ${said.clear
                ? `${theirs === 'bat' ? 'Batting' : 'Bowling'} first is worth about ${pts(call.gap / 100)} to them here.`
                : `A gap of ${pts(call.gap / 100)} is inside the noise of a count that size (about ${pts(said.e)}): the captain takes the thin edge.`}</p>
              <button class="btn" style="flex:none;min-width:200px" onClick=${() => play(theirs)}>Play</button>`
              : html`<p>They are making up their mind: the model is playing the match out both ways round${bat || bowl ? ` (${Math.min(99, Math.round(100 * Math.min((bat && bat.n) || 0, (bowl && bowl.n) || 0) / QUICK))}%)` : ''}.</p>`}`}
          ${ready || call ? html`<p class="ck-foot">${about}</p>` : null}`}
      </div>
    </div></div>`;
}

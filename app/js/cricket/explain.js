// Why the next ball has the chances it has: the same sum the engine makes, laid out term by term.
//
// Every term is a list of eleven log-odds, one per outcome, measured against a dot ball (whose entry is always 0).
// Adding the terms and taking the softmax gives the chances. This file works each term out again from the published
// tables, on its own, so that the page can show them one at a time; the tests check that they add up to exactly what
// the engine plays.

import { NC, CLASSES, WIDE, NOBALL, BYES, WICKET, RUNOUT, bk, bl } from './engine.js';

const Z = () => new Float64Array(NC);
function plus(out, v, s = 1) { if (v) for (let c = 0; c < NC; c++) out[c] += s * v[c]; return out; }
function row(tbl, off) { const v = Z(); for (let c = 0; c < NC; c++) v[c] = tbl[off + c]; return v; }
export function softmax(lg, out = new Float64Array(NC)) {
  let mx = -1e9, tot = 0;
  for (let c = 0; c < NC; c++) if (lg[c] > mx) mx = lg[c];
  for (let c = 0; c < NC; c++) { out[c] = Math.exp(lg[c] - mx); tot += out[c]; }
  for (let c = 0; c < NC; c++) out[c] /= tot;
  return out;
}

/** what a set of chances means on the scoreboard: runs a ball (all of them, extras too), and the chance of a wicket */
export function expected(P, p) {
  const m = P.exMean;
  const runs = p[WIDE] * m.wide_runs + p[NOBALL] * (1 + m.nb_bat) + p[BYES] * m.bye_runs + p[RUNOUT] * m.runout_runs + p[6] + 2 * p[7] + 3 * p[8] + 4 * p[9] + 6 * p[10];
  return { runs, wicket: p[WICKET] + p[RUNOUT], dot: p[5], four: p[9], six: p[10], extra: p[WIDE] + p[NOBALL] + p[BYES], legal: 1 - p[WIDE] - p[NOBALL] };
}

export const GROUPS = {
  situation: 'The state of the innings',
  settled: 'How long he has been in',
  chase: 'The chase',
  position: 'The state of the match',
  season: 'League and season',
  host: 'Host country',
  ground: 'The ground',
  conditions: 'Pitch and dew, as set',
  home: 'Home and away',
  day: 'The day (hidden draw)',
  wear: 'Wear and workload',
  type: 'The kind of bowling',
  bowler: 'The bowler himself',
  batter: 'The batter himself',
  matchup: 'Match-up',
  rule: 'Laws',
};

/**
 * The terms of the next ball, with `stk` on strike to bowler `j` (the men in place by default).
 * Returns { terms: [{ key, group, label, v }], logits, probs, steps: [{ group, label, probs, runs, wicket }] } or null.
 * `terms` are in the order the page shows them; `steps` is the running total after each group is added.
 */
export function explain(match, stk, j) {
  const I = match.cur, P = match.P;
  if (!I || I.end) return null;
  if (stk == null) stk = I.stk;
  if (j == null) j = I.bowler;
  if (stk < 0 || j < 0) return null;
  const raw = P.raw, C = match.C, S = match.sides[I.bat], F = match.sides[I.fld], b = S.bat[stk], w = F.bowl[j];
  const spin = w.spin ? 1 : 0, lh = b.hand === 'L' ? 1 : 0, ph = I.ph, sbf = I.bf[stk];
  const bRated = !!raw.batters[S.ids[stk]], wRated = !!raw.bowlers[F.ids[j]];
  const terms = [];
  // `short` is the term in a few words, for a one-line summary of its group
  const push = (key, group, label, v, short) => { if (v && v.some((x) => x !== 0)) terms.push({ key, group, label, short: short || label, v: Float64Array.from(v) }); };
  const phName = P.isTest ? ['new ball', 'middle-aged ball', 'old ball'][ph] : (P.isT20 ? ['powerplay', 'middle overs', 'death overs'][ph] : ['first ten overs', 'middle overs', 'last ten overs'][ph]);
  const bfB = bl(P.bfEdges, sbf), bfLo = P.bfEdges[bfB], bfHi = P.bfEdges[bfB + 1];
  const bfName = bfHi == null ? `${bfLo}+ balls faced` : (bfHi - bfLo === 1 ? `${bfLo} ball${bfLo === 1 ? '' : 's'} faced` : `${bfLo}–${bfHi - 1} balls faced`);

  if (P.isT20) {
    const oo = I.maxOvers === 20 ? I.o : 19, wkc = Math.min(I.wk, P.nWk - 1), inn = I.inn;
    push('base', 'situation', `Innings ${inn}, over ${oo + 1}, ${wkc}${I.wk >= P.nWk - 1 ? '+' : ''} down`, row(P.base, (((inn - 1) * 20 + oo) * P.nWk + wkc) * NC));
    push('bf', 'settled', `Any batter with ${bfName} (${phName})`, row(P.bf, (ph * 9 + bfB) * NC), `${bfName}, ${phName}`);
    if (sbf < P.earlyBf) push('ea', 'settled', `His own way of starting (first ${P.earlyBf} balls)`, b.ea, 'his own way of starting');
    if (I.target !== null) {
      const rrr = (I.target - I.score) * 6.0 / Math.max(I.maxOvers * 6 - I.legal, 1);
      push('chase', 'chase', `Needs ${rrr.toFixed(1)} an over (${phName})`, row(P.chase, (ph * 8 + Math.min(Math.max(bk(P.rrrEdges, rrr), 0), 7)) * NC));
      if (P.chaseHi && rrr >= 20) push('chase_hi', 'chase', `Needs ${rrr >= 24 ? '24 or more' : '20 to 24'} an over: all but gone`, row(P.chaseHi, (ph * 2 + (rrr >= 24 ? 1 : 0)) * NC));
    }
    push('env', 'season', `${C.envKey.replace('|', ' ')}: the level of the season`, C.env, 'the level of the season');
    if (C.envPh) push('env_ph', 'season', `${C.envKey.replace('|', ' ')}: its ${phName}`, C.envPh.length === 2 ? C.envPh[inn - 1][ph] : C.envPh[ph], `its ${phName}`);
    push('v_base', 'ground', 'The ground', C.V.base, 'the ground');
    if (inn === 2) push('v_i2', 'ground', 'The ground when chasing', C.V.i2, 'when chasing');
    if (spin) push('v_spin', 'ground', 'The ground for spin', C.V.spin, 'for spin');
    if (C.cond) {
      push('c_all', 'conditions', 'Pitch and dew', C.cond.all, 'pitch and dew');
      push('c_kind', 'conditions', spin ? 'Pitch for spin' : 'Pitch for pace', spin ? C.cond.spin : C.cond.pace, spin ? 'for spin' : 'for pace');
      push('c_inn', 'conditions', `Innings ${inn}`, inn === 2 ? C.cond.i2 : C.cond.i1, `in innings ${inn}`);
    }
    if (I.shockOn) push('shock', 'day', 'How the day is playing', Array.from(P.shockDir, (d) => I.zs * d));
    push('sub', 'type', `${typeName(w.sub)}`, raw.sub[w.sub]);
    push('sub_ph', 'type', `${typeName(w.sub)} in the ${phName}`, raw.sub_phase[w.sub][ph], `in the ${phName}`);
    if (lh) push('sub_lh', 'type', `${typeName(w.sub)} to a left-hander`, raw.sub_lhb[w.sub], 'to a left-hander');
    push('w_b', 'bowler', wRated ? 'His rating' : 'No rating for him: a typical bowler stands in', w.b, wRated ? 'his rating' : 'no rating: a typical bowler stands in');
    if (ph === 0) push('w_pp', 'bowler', 'His powerplay', w.pp, 'his powerplay');
    if (ph === 2) push('w_de', 'bowler', 'His death overs', w.de, 'his death overs');
    if (lh) push('w_lh', 'bowler', 'Him to left-handers', w.lh, 'to left-handers');
    push('b_b', 'batter', bRated ? 'His rating' : 'No rating for him: a typical middle-order batter stands in', b.b, bRated ? 'his rating' : 'no rating: a typical batter stands in');
    if (ph === 0) push('b_pp', 'batter', 'His powerplay', b.pp, 'his powerplay');
    if (ph === 2) push('b_de', 'batter', 'His death overs', b.de, 'his death overs');
    if (spin) push('b_sp', 'batter', 'Him against spin', b.sp, 'against spin');
    if (b.ty && b.ty[w.sub]) push('b_ty', 'matchup', `Him against ${typeName(w.sub).toLowerCase()}`, b.ty[w.sub], `against ${typeName(w.sub).toLowerCase()}`);
    const h2h = raw.pairs && raw.pairs[S.ids[stk]] && raw.pairs[S.ids[stk]][F.ids[j]];
    if (h2h) push('pair', 'matchup', 'These two, head to head', h2h, 'head to head');
  } else {
    const wkc = I.wk < 9 ? I.wk : 9, inn0 = I.inn - 1, ovb = bl(P.overEdges, I.o);
    const ovLo = P.overEdges[ovb], ovHi = P.overEdges[ovb + 1];
    push('base', 'situation', `Innings ${I.inn}, ${ovHi === ovLo + 1 ? `over ${ovHi}` : `overs ${ovLo + 1}${ovHi == null ? '+' : '–' + ovHi}`}, ${wkc} down`, row(P.base, ((inn0 * P.nOvb + ovb) * 10 + wkc) * NC));
    push('ipw', 'situation', `Innings ${I.inn}, ${phName}, ${wkc} down`, row(P.ipw, ((inn0 * 3 + ph) * 10 + wkc) * NC), phName);
    push('bf', 'settled', `Any batter with ${bfName} (${phName})`, row(P.bf, (ph * P.nBf + bfB) * NC), `${bfName}, ${phName}`);
    if (sbf < P.earlyBf) push('ea', 'settled', `His own way of starting (first ${P.earlyBf} balls)`, b.ea, 'his own way of starting');
    if (!P.isTest) {
      if (I.target !== null) {
        const rrr = (I.target - I.score) * 6.0 / Math.max(I.maxOvers * 6 - I.legal, 1);
        push('chase', 'chase', `Needs ${rrr.toFixed(1)} an over (${phName})`, row(P.chase, (ph * P.nRrr + bk(P.rrrEdges, rrr)) * NC));
      }
    } else {
      const R = raw, wkg = I.wk <= 3 ? 0 : (I.wk <= 6 ? 1 : 2), wkName = ['0-3 down', '4-6 down', '7+ down'][wkg];
      if (I.inn === 1) push('pos', 'position', `First innings at ${I.score} (${wkName})`, row(P.pos12, (bk(R.score1_edges, I.score) * 3 + wkg) * NC));
      else if (I.inn === 2) push('pos', 'position', `Second innings, ${leadText(I.lead0 + I.score)} (${wkName})`, row(P.pos12, ((5 + bk(R.lead2_edges, I.lead0 + I.score)) * 3 + wkg) * NC));
      else if (I.inn === 3) push('pos', 'position', `Third innings, ${leadText(I.lead0 + I.score)} (${wkName})`, row(P.lead3, (bk(R.lead3_edges, I.lead0 + I.score) * 3 + wkg) * NC));
      else {
        const need = I.target - I.score, remO = Math.max(match.avail - match.balls / 6, 1);
        push('pos', 'position', `Fourth innings, ${need} to win (${wkName})`, row(P.need4, (bk(R.need4_edges, need) * 3 + wkg) * NC));
        push('rr4', 'position', `${need} needed with about ${Math.round(remO)} overs of the match left`, row(P.rr4, (bk(R.rr4_edges, need / remO) * 4 + bk(R.rem4_edges, remO)) * NC));
      }
      if (I.wk >= 7 && !S.tl[stk]) push('tail', 'position', 'A recognised batter left with the tail', row(P.tail, (I.wk - 7 > 2 ? 2 : I.wk - 7) * NC));
    }
    const host = C.country && C.country !== '_default' && raw.env[C.country] ? C.country : null;
    push('env', 'host', host ? `Cricket in ${host}` : 'An average host country', C.env.all);
    push('env_ph', 'host', `${host || 'An average host'}: the ${phName}`, C.env.ph[ph], `the ${phName} there`);
    if (spin) push('env_spin', 'host', `${host || 'An average host'}: spin`, C.env.spin, 'spin there');
    push('v_base', 'ground', 'The ground', C.V.base, 'the ground');
    if (spin) push('v_spin', 'ground', 'The ground for spin', C.V.spin, 'for spin');
    if (I.inn > (P.isTest ? 2 : 1)) push('v_late', 'ground', P.isTest ? 'The ground late in the match' : 'The ground when chasing', C.V.late, P.isTest ? 'late in the match' : 'when chasing');
    push('c_all', 'conditions', P.isTest ? 'The pitch' : 'Pitch and dew', C.cond.all, P.isTest ? 'the pitch' : 'pitch and dew');
    push('c_kind', 'conditions', spin ? 'Pitch for spin' : 'Pitch for pace', spin ? C.cond.spin : C.cond.pace, spin ? 'for spin' : 'for pace');
    push('c_inn', 'conditions', `Innings ${I.inn}`, C.cond.inn[I.inn - 1], `in innings ${I.inn}`);
    const ha = raw.ha, batHome = C.home === S.key, bowlHome = C.home === F.key;
    if (ha.edge) {
      const edge = batHome ? 1 : (bowlHome ? -1 : 0);
      if (edge) {
        const v = Z(); plus(v, ha.edge, edge); if (spin) plus(v, ha.edge_spin, edge);
        push('ha', 'home', batHome ? 'The batting side is at home' : 'The bowling side is at home', v);
      }
    } else {
      if (batHome) { const v = Z(); plus(v, ha.bat_home); if (spin) plus(v, ha.bat_home_spin); push('ha_bat', 'home', 'The batting side is at home', v); }
      if (bowlHome) { const v = Z(); plus(v, ha.bowl_home); if (spin) plus(v, ha.bowl_home_spin); push('ha_bowl', 'home', 'The bowling side is at home', v); }
    }
    if (!bowlHome) push('w_aw', 'home', 'This bowler away from home', w.aw, 'this bowler away');
    if (!batHome) push('b_aw', 'home', 'This batter away from home', b.aw, 'this batter away');
    push('shock', 'day', 'How the day is playing', I.shock);
    if (P.isTest) {
      // as the engine has it: the pitch's age at the start of the over, the bowler's work before it
      const clock = I.lio || I.step ? I.ovClock : match.balls, bb = j === I.bowler ? I.ovBB : I.bBalls[j];
      const mob = bl(raw.mo_edges, clock / 6), moLo = raw.mo_edges[mob], moHi = raw.mo_edges[mob + 1];
      const v = row(P.mo, mob * NC); if (spin) plus(v, row(P.mo_spin, mob * NC));
      push('mo', 'wear', `The pitch after ${moLo}${moHi == null ? '+' : '–' + moHi} overs of the match${spin ? ', for spin' : ''}`, v);
      const spk = bl(raw.spell_edges, Math.floor(bb / 6)), spLo = raw.spell_edges[spk], spHi = raw.spell_edges[spk + 1];
      push('spell', 'wear', `A ${spin ? 'spinner' : 'seamer'} with ${spLo}${spHi == null ? '+' : '–' + (spHi - 1)} overs in his legs this innings`, row(P.spell, (spin * raw.spell_edges.length + spk) * NC));
    }
    push('sub', 'type', `${typeName(w.sub)}`, raw.sub[w.sub]);
    push('sub_ph', 'type', `${typeName(w.sub)} ${P.isTest ? 'with' : 'in'} the ${phName}`, raw.sub_phase[w.sub][ph], `${P.isTest ? 'with' : 'in'} the ${phName}`);
    if (lh) push('sub_lh', 'type', `${typeName(w.sub)} to a left-hander`, raw.sub_lhb[w.sub], 'to a left-hander');
    push('w_b', 'bowler', wRated ? 'His rating' : 'No rating for him: a typical bowler of his kind stands in', w.b, wRated ? 'his rating' : 'no rating: a typical bowler of his kind stands in');
    if (ph === 0) push('w_pp', 'bowler', P.isTest ? 'Him with the new ball' : 'His first ten overs', w.pp, P.isTest ? 'with the new ball' : 'his first ten overs');
    if (ph === 2) push('w_de', 'bowler', P.isTest ? 'Him with the old ball' : 'His last ten overs', w.de, P.isTest ? 'with the old ball' : 'his last ten overs');
    if (lh) push('w_lh', 'bowler', 'Him to left-handers', w.lh, 'to left-handers');
    push('b_b', 'batter', bRated ? 'His rating' : 'No rating for him: a typical batter in his place stands in', b.b, bRated ? 'his rating' : 'no rating: a typical batter in his place stands in');
    if (ph === 0) push('b_pp', 'batter', P.isTest ? 'Him against the new ball' : 'His first ten overs', b.pp, P.isTest ? 'against the new ball' : 'his first ten overs');
    if (ph === 2) push('b_de', 'batter', P.isTest ? 'Him against the old ball' : 'His last ten overs', b.de, P.isTest ? 'against the old ball' : 'his last ten overs');
    if (spin) push('b_sp', 'batter', 'Him against spin', b.sp, 'against spin');
    if (b.ty && b.ty[w.sub]) push('b_ty', 'matchup', `Him against ${typeName(w.sub).toLowerCase()}`, b.ty[w.sub], `against ${typeName(w.sub).toLowerCase()}`);
  }

  const logits = Z();
  for (const t of terms) plus(logits, t.v);
  // the laws come last: they overwrite rather than add
  const rules = [];
  if (!P.isTest && I.free) { logits[WICKET] = -50; rules.push('Free hit: he cannot be bowled, caught or leg before'); }
  if (I.step >= 14) { logits[WIDE] = -50; logits[NOBALL] = -50; rules.push('A very long over: the next ball is a legal one'); }
  const probs = softmax(logits);

  // the running total, group by group
  const order = [], seen = {};
  for (const t of terms) if (!seen[t.group]) { seen[t.group] = 1; order.push(t.group); }
  const run = Z(), steps = [];
  for (const g of order) {
    for (const t of terms) if (t.group === g) plus(run, t.v);
    const p = softmax(run), e = expected(P, p);
    steps.push({ group: g, label: GROUPS[g], probs: p, runs: e.runs, wicket: e.wicket });
  }
  if (rules.length) { const e = expected(P, probs); steps.push({ group: 'rule', label: GROUPS.rule, probs, runs: e.runs, wicket: e.wicket, notes: rules }); }

  // what each group is worth here: the ball as it is, against the same ball with that group taken away
  const now = expected(P, probs), law = (lg) => { if (!P.isTest && I.free) lg[WICKET] = -50; if (I.step >= 14) { lg[WIDE] = -50; lg[NOBALL] = -50; } return lg; };
  const groups = order.map((g) => {
    const lg = Z(), own = Z(), mine = terms.filter((t) => t.group === g);
    for (const t of terms) plus(t.group === g ? own : lg, t.v);
    const e = expected(P, softmax(law(lg)));
    return { group: g, label: GROUPS[g], terms: mine, v: own, runs: now.runs - e.runs, wicket: now.wicket - e.wicket, four: now.four - e.four, six: now.six - e.six, dot: now.dot - e.dot };
  });
  return { terms, logits, probs, steps, groups, now, rules, stk, j, rated: { bat: bRated, bowl: wRated }, classes: CLASSES };
}

function leadText(lead) { return lead > 0 ? `${lead} ahead` : (lead < 0 ? `${-lead} behind` : 'level'); }

const TYPES = {
  pace_R: 'Right-arm pace', pace_L: 'Left-arm pace', pace_U: 'Pace', pace_X: 'Pace (an unrated bowler)',
  OB: 'Off spin', LB: 'Leg spin', SLA: 'Slow left-arm', SLW: 'Left-arm wrist spin', spin_U: 'Spin', spin_X: 'Spin (an unrated bowler)',
};
/** a readable name for a bowling subtype code of the published parameters */
export function typeName(sub) { return TYPES[sub] || String(sub); }

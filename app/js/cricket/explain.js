// Why the next ball has the chances it has: the same sum the engine makes, laid out term by term.
//
// Every term is a list of eleven log-odds, one per outcome, measured against a dot ball (whose entry is always 0).
// Adding the terms and taking the softmax gives the chances. This file works each term out again from the published
// tables, on its own, so that the page can show them one at a time; the tests check that they add up to exactly what
// the engine plays.

import { NC, CLASSES, WIDE, NOBALL, BYES, WICKET, RUNOUT, BAT_RUNS, bk, bl, ownEdge, stumpsRow } from './engine.js';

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
  ball: 'This ball of the over',
  settled: 'How long he has been in',
  partner: 'Who he bats with',
  chase: 'The chase',
  position: 'The state of the match',
  clock: 'The time of day',
  season: 'League and season',
  host: 'Host country',
  ground: 'The ground',
  conditions: 'Pitch and dew, as set',
  home: 'Home and away',
  wear: 'Wear and workload',
  type: 'The kind of bowling',
  bowler: 'The bowler himself',
  batter: 'The batter himself',
  matchup: 'Match-up',
  day: 'The day (hidden draws)',
  rule: 'Laws',
};

/** The model's hidden draws, largest things first to smallest: what each is, and how often it is drawn afresh. */
export const DRAWS = {
  d_match: { name: 'The match', every: 'once, for both sides', swing: 'match' },
  d_side: { name: 'The batting side', every: 'once a side, for the whole match', swing: 'side' },
  d_inn: { name: 'This innings', every: 'every innings', swing: 'inn' },
  d_stage: { name: 'This passage of play', every: 'every twenty overs', swing: 'stage' },
  d_short: { name: 'These few overs', every: 'every five overs', swing: 'short' },
  d_bowl: { name: 'The bowler’s day', every: 'once for each bowler, each innings', swing: 'bowl' },
  d_wdoubt: { name: 'What the model cannot know of the bowler', every: 'once a match for each man', swing: 'bowl_doubt' },
  d_spell: { name: 'This spell of his', every: 'every spell', swing: 'spell' },
  d_bat: { name: 'The batter’s day', every: 'once for each batter, each innings', swing: 'bat' },
  d_bdoubt: { name: 'What the model cannot know of the batter', every: 'once a match for each man', swing: 'bat_doubt' },
  d_old: { name: 'How the day is playing', every: 'once a match and once an innings', swing: null },
};
const ROLE = ['a recognised batter', 'a number eight', 'a number nine', 'a number ten', 'a number eleven'];
const span = (lo, hi) => (hi == null ? `${lo}+` : (hi - 1 === lo ? `${lo}` : `${lo}–${hi - 1}`));

/**
 * The terms of the next ball, with `stk` on strike to bowler `j` (the men in place by default).
 * Returns { terms: [{ key, group, label, v, runs, wicket }], logits, probs, p0, steps, groups, now, start, share, rules } or null.
 * `p0` is the eleven chances where the ball starts (the state of the innings alone), and `start` what they mean on the scoreboard.
 * `terms` are in the order the page shows them; `steps` is the running total after each group is added. A term's
 * `runs` and `wicket` are what the ball would lose if that one term were taken away. `start` is the ball with nothing
 * but the state of the innings known, and `share()` gives each other group's share of the gap from there to `now`.
 */
export function explain(match, stk, j) {
  const I = match.cur, P = match.P;
  if (!I || I.end) return null;
  if (stk == null) stk = I.stk;
  if (j == null) j = I.bowler;
  if (stk < 0 || j < 0) return null;
  const nst = stk === I.stk ? I.nst : I.stk;
  const raw = P.raw, C = match.C, S = match.sides[I.bat], F = match.sides[I.fld], b = S.bat[stk], w = F.bowl[j];
  const spin = w.spin ? 1 : 0, lh = b.hand === 'L' ? 1 : 0, ph = I.ph, sbf = I.bf[stk], o = I.o;
  const bRated = !!raw.batters[S.ids[stk]], wRated = !!raw.bowlers[F.ids[j]];
  const terms = [];
  // `short` is the term in a few words, for a one-line summary of its group
  const push = (key, group, label, v, short) => { if (v && v.some((x) => x !== 0)) terms.push({ key, group, label, short: short || label, v: Float64Array.from(v) }); };
  const phName = P.isTest ? ['new ball', 'middle-aged ball', 'old ball'][ph] : (P.isT20 ? ['powerplay', 'middle overs', 'death overs'][ph] : ['first ten overs', 'middle overs', 'last ten overs'][ph]);
  const bfB = bl(P.bfEdges, sbf), bfLo = P.bfEdges[bfB], bfHi = P.bfEdges[bfB + 1];
  const bfName = bfHi == null ? `${bfLo}+ balls faced` : (bfHi - bfLo === 1 ? `${bfLo} ball${bfLo === 1 ? '' : 's'} faced` : `${bfLo}–${bfHi - 1} balls faced`);
  const rrr = I.target !== null ? (I.target - I.score) * 6.0 / Math.max(I.maxOvers * 6 - I.legal, 1) : 0;
  const wih = 10 - I.wk, lastBall = I.inn === 1 && I.maxOvers < 1e6 && I.legal === I.maxOvers * 6 - 1;

  // ---- the state of the innings, and of this ball
  if (P.isT20) {
    const oo = I.maxOvers === 20 ? o : 19, wkc = Math.min(I.wk, P.nWk - 1);
    push('base', 'situation', `Innings ${I.inn}, over ${oo + 1}, ${wkc}${I.wk > wkc ? '+' : ''} down`, row(P.base, (((I.inn - 1) * 20 + oo) * P.nWk + wkc) * NC));
  } else {
    const wkc = I.wk < 9 ? I.wk : 9, inn0 = I.inn - 1, ovb = bl(P.overEdges, o), ovLo = P.overEdges[ovb], ovHi = P.overEdges[ovb + 1];
    push('base', 'situation', `Innings ${I.inn}, ${ovHi === ovLo + 1 ? `over ${ovHi}` : `overs ${ovLo + 1}${ovHi == null ? '+' : '–' + ovHi}`}, ${wkc} down`, row(P.base, ((inn0 * P.nOvb + ovb) * 10 + wkc) * NC));
    push('ipw', 'situation', `Innings ${I.inn}, ${phName}, ${wkc} down`, row(P.ipw, ((inn0 * 3 + ph) * 10 + wkc) * NC), phName);
  }
  if (P.had) push('had', 'ball', `Ball ${I.lio + 1} of the over`, row(P.had, I.lio * NC));
  if (!P.isTest && I.free && P.freeHit) push('free_hit', 'ball', 'A free hit', P.freeHit);
  if (!P.isTest && P.lastBall && lastBall && (!P.isT20 || I.maxOvers === 20)) push('last_ball', 'ball', 'The last ball of the innings', P.lastBall);

  // ---- the man on strike: how long he has been in, what has just happened, who is with him
  push('bf', 'settled', `Any batter with ${bfName} (${phName})`, row(P.bf, (ph * (P.isT20 ? 9 : P.nBf) + bfB) * NC), `${bfName}, ${phName}`);
  if (sbf < P.earlyBf) push('ea', 'settled', `His own way of starting (first ${P.earlyBf} balls)`, b.ea, 'his own way of starting');
  if (P.since && I.since >= 0 && I.since < raw.since_end) {
    const stayed = sbf > I.since, n = I.since;
    // The model keeps no record of who came in when. It reads the striker as the new man unless he has faced more balls
    // than have been bowled since the wicket, so a man who was in before it and has seen little of the strike since is
    // read as new. The page says so where that is the case.
    const came = I.came || [], isNew = came.length > 2 && came[came.length - 1] === stk, proxy = !stayed && !isNew, before = terms.length;
    push('since', 'settled', `${n === 0 ? 'The first ball' : `${n} ${n === 1 ? 'delivery' : 'deliveries'}`} after a wicket: ${stayed ? 'the man who was already in' : proxy ? 'read as the new man' : 'the new man'}`,
      row(P.since, ((stayed ? P.nSince : 0) + bl(raw.since_edges, n)) * NC), stayed ? 'a wicket has just fallen at the other end' : proxy ? 'read as the new man since the last wicket' : 'new to the crease after a wicket');
    if (proxy && terms.length > before) terms[terms.length - 1].note = { kind: 'since', faced: sbf, bowled: n };
  }
  if (P.mark && I.runs[stk] >= raw.mark_edges[0]) {
    const k = bl(raw.mark_edges, I.runs[stk]);
    push('mark', 'settled', `His own score: batters on ${span(raw.mark_edges[k], raw.mark_edges[k + 1])}`, row(P.mark, k * NC), `on ${I.runs[stk]}`);
  }
  if (P.pair) {
    const ga = S.grp[stk], gp = nst >= 0 ? S.grp[nst] : 0;
    if (ga + gp > 0) {
      push('pair', 'partner', `${ROLE[ga].replace(/^a/, 'A')} batting with ${ROLE[gp]}`, row(P.pair, (ga * 5 + gp) * NC), `${ROLE[ga]} with ${ROLE[gp]}`);
      const kind = ga < gp ? (gp >= 3 ? 0 : 1) : (ga > gp ? (ga >= 3 ? 2 : 3) : -1);
      if (kind >= 0) push('farm', 'partner', `${ga < gp ? 'The better batter of the two' : 'The lesser batter of the two'} on strike to ball ${I.lio + 1} of the over`, row(P.farm, (kind * 6 + I.lio) * NC), ga < gp ? 'farming the strike' : 'kept off the strike');
    }
  }

  // ---- the match around him
  if (!P.isTest && I.target !== null) {
    const rbk = P.isT20 ? Math.min(Math.max(bk(P.rrrEdges, rrr), 0), 7) : bk(P.rrrEdges, rrr), nR = P.isT20 ? 8 : P.nRrr;
    push('chase', 'chase', `Needs ${rrr.toFixed(1)} an over (${phName})`, row(P.chase, (ph * nR + rbk) * NC));
    if (P.chaseW) push('chase_w', 'chase', `Chasing with ${wih} ${wih === 1 ? 'wicket' : 'wickets'} in hand`, row(P.chaseW, ((ph * nR + rbk) * 3 + (wih <= 3 ? 0 : (wih <= 6 ? 1 : 2))) * NC), `${wih} in hand`);
    if (P.isT20 && P.chaseHi && rrr >= 20) push('chase_hi', 'chase', `Needs ${rrr >= 24 ? '24 or more' : '20 to 24'} an over: all but gone`, row(P.chaseHi, (ph * 2 + (rrr >= 24 ? 1 : 0)) * NC));
  }
  if (P.isTest) {
    const R = raw, wkg = I.wk <= 3 ? 0 : (I.wk <= 6 ? 1 : 2), wkName = ['0–3 down', '4–6 down', '7 or more down'][wkg], lead = I.lead0 + I.score;
    if (I.inn === 1) push('pos', 'position', `First innings: ${I.score} on the board, ${wkName}`, row(P.pos12, (bk(R.score1_edges, I.score) * 3 + wkg) * NC));
    else if (I.inn === 2) push('pos', 'position', `Second innings: ${leadText(lead)}, ${wkName}`, row(P.pos12, ((5 + bk(R.lead2_edges, lead)) * 3 + wkg) * NC));
    else if (I.inn === 3) {
      if (P.setup) push('setup', 'position', `Setting a target: ${leadText(lead)}, by the time left in the match`, row(P.setup, (bk(R.setup_lead, lead) * (R.setup_left.length + 1) + bk(R.setup_left, Math.max(match.avail - match.balls / 6, 1))) * NC), 'the lead against the time left');
      push('pos', 'position', `Third innings: ${leadText(lead)}, ${wkName}`, row(P.lead3, (bk(R.lead3_edges, lead) * 3 + wkg) * NC));
    } else {
      const need = I.target - I.score, remO = Math.max(match.avail - match.balls / 6, 1);
      push('rr4', 'position', `${need} to win, by the time left in the match`, row(P.rr4, (bk(R.rr4_edges, need / remO) * 4 + bk(R.rem4_edges, remO)) * NC), 'the runs against the time left');
      push('pos', 'position', `Fourth innings: ${need} to win, ${wkName}`, row(P.need4, (bk(R.need4_edges, need) * 3 + wkg) * NC));
    }
    if (I.wk >= 7 && !S.tl[stk]) push('tail', 'position', 'A recognised batter left with the tail', row(P.tail, (I.wk - 7 > 2 ? 2 : I.wk - 7) * NC));
    if (P.stumps) {
      const r = stumpsRow(P, match.balls);
      if (r >= 0) push('stumps', 'clock', ['The last over before stumps', 'The last five overs of the day', 'The last fifteen overs of the day', 'The first five overs of the day'][r], row(P.stumps, r * NC));
    }
  }
  if (P.toss && I.inn === 1 && match.chose >= 0) {
    const k = bl(raw.toss_overs, o), lo = raw.toss_overs[k], hi = raw.toss_overs[k + 1];
    push('toss', 'position', `${match.chose ? 'Batting first by choice' : 'Put in to bat'} (overs ${lo + 1}${hi == null ? ' on' : '–' + hi})`, row(P.toss, (match.chose * raw.toss_overs.length + k) * NC),
      match.chose ? 'chose to bat' : 'put in');
  }

  // ---- where and when
  if (P.isT20) {
    const season = C.envKey.replace('|', ' '), V0 = C.V0 || C.V;
    push('env', 'season', `${season}: the level of the season`, C.env, 'the level of the season');
    if (C.envPh) push('env_ph', 'season', `${season}: its ${phName}`, C.envPh.length === 2 ? C.envPh[I.inn - 1][ph] : C.envPh[ph], `its ${phName}`);
    if (spin && C.envSpin) push('env_spin', 'season', `${season}: spin`, C.envSpin, 'spin that season');
    push('v_base', 'ground', 'The ground', V0.base, 'the ground');
    if (I.inn === 2) push('v_i2', 'ground', 'The ground when chasing', V0.i2, 'when chasing');
    if (spin) push('v_spin', 'ground', 'The ground for spin', V0.spin, 'for spin');
    if (C.cond) {
      push('c_all', 'conditions', 'Pitch and dew', C.cond.all, 'pitch and dew');
      push('c_kind', 'conditions', spin ? 'Pitch for spin' : 'Pitch for pace', spin ? C.cond.spin : C.cond.pace, spin ? 'for spin' : 'for pace');
      push('c_inn', 'conditions', `Innings ${I.inn}`, I.inn === 2 ? C.cond.i2 : C.cond.i1, `in innings ${I.inn}`);
    }
    if (raw.ha && C.home) push('ha', 'home', C.home === S.key ? 'The batting side is at its own ground' : 'The bowling side is at its own ground', raw.ha[(C.home === S.key ? 'bat' : 'bowl') + '_home']);
  } else {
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
    if (C.night && raw.night) { const v = Z(); plus(v, raw.night.all); if (spin) plus(v, raw.night.spin); push('night', 'conditions', 'A day-night match', v, 'day-night'); }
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
    if (raw.own) {
      const oe = ownEdge(raw.own, S.name, F.name, C.country);
      if (oe) {
        const v = Z(), asia = raw.own.asia.indexOf(C.country) >= 0; plus(v, raw.own.edge, oe); if (spin) plus(v, raw.own.edge_spin, oe);
        push('own', 'home', `${asia ? 'In Asia' : 'Outside Asia'}: ${oe > 0 ? 'the batting side is used to these conditions and the bowlers are not' : 'the bowling side is used to these conditions and the batters are not'}`, v, oe > 0 ? 'the batters know these conditions' : 'the bowlers know these conditions');
      }
    }
    if (!bowlHome) push('w_aw', 'home', 'This bowler away from home', w.aw, 'this bowler away');
    if (!batHome) push('b_aw', 'home', 'This batter away from home', b.aw, 'this batter away');
  }

  // ---- wear and workload
  if (P.isTest) {
    // as the engine has it: the pitch's age at the start of the over, the bowler's work before it
    const clock = I.lio || I.step ? I.ovClock : match.balls, bb = j === I.bowler ? I.ovBB : I.bBalls[j];
    const mob = bl(raw.mo_edges, clock / 6), moLo = raw.mo_edges[mob], moHi = raw.mo_edges[mob + 1];
    const v = row(P.mo, mob * NC); if (spin) plus(v, row(P.mo_spin, mob * NC));
    push('mo', 'wear', `The pitch after ${moLo}${moHi == null ? '+' : '–' + moHi} overs of the match${spin ? ', for spin' : ''}`, v);
    const spk = bl(raw.spell_edges, Math.floor(bb / 6)), spLo = raw.spell_edges[spk], spHi = raw.spell_edges[spk + 1];
    push('spell', 'wear', `A ${spin ? 'spinner' : 'seamer'} with ${spLo}${spHi == null ? '+' : '–' + (spHi - 1)} overs in his legs this innings`, row(P.spell, (spin * raw.spell_edges.length + spk) * NC));
  }
  if (P.fresh && I.bBalls[j] < 6) push('fresh', 'wear', I.bBalls[j] ? 'His first over of the innings' : 'His first ball of the innings', row(P.fresh, I.bBalls[j] ? NC : 0), I.bBalls[j] ? 'his first over' : 'his first ball');

  // ---- the bowling, the bowler, the batter
  push('sub', 'type', `${typeName(w.sub)}`, raw.sub[w.sub]);
  push('sub_ph', 'type', `${typeName(w.sub)} ${P.isTest ? 'with' : 'in'} the ${phName}`, raw.sub_phase[w.sub][ph], `${P.isTest ? 'with' : 'in'} the ${phName}`);
  if (lh) push('sub_lh', 'type', `${typeName(w.sub)} to a left-hander`, raw.sub_lhb[w.sub], 'to a left-hander');
  if (P.spin_ov && spin && (!P.isT20 || I.maxOvers === 20)) {
    const n = P.isT20 ? 2 : 5, k = Math.floor(o / n);
    push('spin_ov', 'type', `Spin in overs ${k * n + 1}–${k * n + n} of an innings`, row(P.spin_ov, k * NC), `spin at this stage`);
  }
  const noW = P.isT20 ? 'No rating for him: a typical bowler stands in' : 'No rating for him: a typical bowler of his kind stands in';
  push('w_b', 'bowler', wRated ? 'His rating' : noW, w.b, wRated ? 'his rating' : noW.replace('No rating for him', 'no rating'));
  if (ph === 0) push('w_pp', 'bowler', P.isTest ? 'Him with the new ball' : (P.isT20 ? 'His powerplay' : 'His first ten overs'), w.pp, P.isTest ? 'with the new ball' : (P.isT20 ? 'his powerplay' : 'his first ten overs'));
  if (ph === 2) push('w_de', 'bowler', P.isTest ? 'Him with the old ball' : (P.isT20 ? 'His death overs' : 'His last ten overs'), w.de, P.isTest ? 'with the old ball' : (P.isT20 ? 'his death overs' : 'his last ten overs'));
  if (lh) push('w_lh', 'bowler', 'Him to left-handers', w.lh, 'to left-handers');
  const noB = P.isT20 ? 'No rating for him: a typical middle-order batter stands in' : 'No rating for him: a typical batter in his place stands in';
  push('b_b', 'batter', bRated ? 'His rating' : noB, b.b, bRated ? 'his rating' : noB.replace('No rating for him', 'no rating'));
  if (ph === 0) push('b_pp', 'batter', P.isTest ? 'Him against the new ball' : (P.isT20 ? 'His powerplay' : 'His first ten overs'), b.pp, P.isTest ? 'against the new ball' : (P.isT20 ? 'his powerplay' : 'his first ten overs'));
  if (ph === 2) push('b_de', 'batter', P.isTest ? 'Him against the old ball' : (P.isT20 ? 'His death overs' : 'His last ten overs'), b.de, P.isTest ? 'against the old ball' : (P.isT20 ? 'his death overs' : 'his last ten overs'));
  if (spin) push('b_sp', 'batter', 'Him against spin', b.sp, 'against spin');
  if (b.ty && b.ty[w.sub]) push('b_ty', 'matchup', `Him against ${typeName(w.sub).toLowerCase()}`, b.ty[w.sub], `against ${typeName(w.sub).toLowerCase()}`);
  const h2h = P.isT20 && raw.pairs && raw.pairs[S.ids[stk]] && raw.pairs[S.ids[stk]][F.ids[j]];
  if (h2h) push('h2h', 'matchup', 'These two, head to head', h2h, 'head to head');

  // ---- the day: every draw the model keeps to itself
  const W = I.sw, draw = (key, v, label) => push(key, 'day', label || DRAWS[key].name, v, (label || DRAWS[key].name).toLowerCase());
  if (P.isT20 ? I.shockOn : true) draw('d_old', P.isT20 ? Array.from(P.shockDir, (d) => I.zs * d) : Array.from(P.dirR, (d, c) => I.er * d + I.ew * P.dirW[c]));
  if (W) {
    const jo = j * NC, so = stk * NC, part = (a, at) => Array.from({ length: NC }, (_, c) => a[at + c]);
    const D2 = match.doubt ? match.doubt[I.bat] : null, less = (a, d) => (d ? a.map((x, c) => x - d[c]) : a);
    draw('d_match', match.sw.match);
    draw('d_side', match.sw.side[I.bat]);
    draw('d_inn', W.inn, I.inn > 2 && P.sw.late ? 'This innings, late in the match' : null);
    if (!P.isT20 && match.stageSwing(I)) { const n = raw.stage_overs, k = Math.floor(o / n); draw('d_stage', W.stage, `This passage of play (overs ${k * n + 1}–${k * n + n})`); }
    if (P.sw.short) { const n = raw.short_overs, k = Math.floor(o / n); draw('d_short', W.short, `These ${n === 5 ? 'five' : n} overs (${k * n + 1}–${k * n + n})`); }
    const wd = D2 ? part(D2.bowl, jo) : null, bd = D2 ? part(D2.bat, so) : null;
    draw('d_bowl', less(part(W.bowl, jo), wd));
    if (wd) draw('d_wdoubt', wd);
    if (P.sw.spell && o - W.at[j] <= raw.spell_gap) draw('d_spell', part(W.spell, jo));
    draw('d_bat', less(part(W.bat, so), bd));
    if (bd) draw('d_bdoubt', bd);
  }

  const logits = Z();
  for (const t of terms) plus(logits, t.v);
  // the laws come last: they overwrite rather than add
  const rules = [];
  const law = (lg) => { if (!P.isTest && I.free) lg[WICKET] = -50; if (I.step >= 14) { lg[WIDE] = -50; lg[NOBALL] = -50; } return lg; };
  if (!P.isTest && I.free) rules.push('Free hit: he cannot be bowled, caught or leg before');
  if (I.step >= 14) rules.push('A very long over: the next ball is a legal one');
  law(logits);
  const probs = softmax(logits), now = expected(P, probs);

  // the running total, group by group
  const order = [], seen = {};
  for (const t of terms) if (!seen[t.group]) { seen[t.group] = 1; order.push(t.group); }
  const run = Z(), steps = [];
  for (const g of order) {
    for (const t of terms) if (t.group === g) plus(run, t.v);
    const p = softmax(run), e = expected(P, p);
    steps.push({ group: g, label: GROUPS[g], probs: p, runs: e.runs, wicket: e.wicket });
  }
  if (rules.length) steps.push({ group: 'rule', label: GROUPS.rule, probs, runs: now.runs, wicket: now.wicket, notes: rules });

  // what each term and each group is worth here: the ball as it is, against the same ball with that much taken away
  const raws = Z();
  for (const t of terms) plus(raws, t.v);
  const without = (v) => expected(P, softmax(law(Z().map((_, c) => raws[c] - v[c]))));
  for (const t of terms) { const e = without(t.v); t.runs = now.runs - e.runs; t.wicket = now.wicket - e.wicket; }
  const groups = order.map((g) => {
    const own = Z(), mine = terms.filter((t) => t.group === g);
    for (const t of mine) plus(own, t.v);
    const e = without(own);
    return { group: g, label: GROUPS[g], terms: mine, v: own, runs: now.runs - e.runs, wicket: now.wicket - e.wicket, four: now.four - e.four, six: now.six - e.six, dot: now.dot - e.dot };
  });
  // The sum as a ledger. The state of the innings is where the ball starts: the model's own table for that innings, over and
  // wickets down, with nothing else known. The hidden draws come last: their row is the ball as it is against the same ball
  // without them, which is how the game counts what the day was worth (view.dayWorth). The groups between share out the
  // rest, the ball with no hidden draws against the start. A group's share is what it adds, averaged over every order in
  // which those groups could be added (its Shapley value), so the rows come to exactly the gap between the start and the
  // ball, whichever group is looked at first. Worked out only when the page asks.
  const at = order.indexOf('situation'), dayAt = order.indexOf('day'), rest = groups.filter((_, i) => i !== at && i !== dayAt);
  const p0 = at >= 0 ? softmax(law(Float64Array.from(groups[at].v))) : null, start = p0 ? expected(P, p0) : null;
  let shares = null;
  const share = () => {
    if (shares) return shares;
    const n = rest.length, N = 1 << n, KEYS = ['runs', 'wicket'];
    const val = KEYS.map(() => new Float64Array(N)), size = new Uint8Array(N), all = new Float64Array(N * NC), lg = Z(), p = Z(), base = at >= 0 ? groups[at].v : Z();
    for (let S = 0; S < N; S++) {
      // a set's sum is the sum of the set without its last member, plus that member
      if (S === 0) for (let c = 0; c < NC; c++) all[c] = base[c];
      else { const low = S & -S, v = rest[31 - Math.clz32(low)].v, from = (S ^ low) * NC, to = S * NC; for (let c = 0; c < NC; c++) all[to + c] = all[from + c] + v[c]; size[S] = size[S ^ low] + 1; }
      for (let c = 0; c < NC; c++) lg[c] = all[S * NC + c];
      const e = expected(P, softmax(law(lg), p));
      for (let k = 0; k < KEYS.length; k++) val[k][S] = e[KEYS[k]];
    }
    // the weight of a group joining a set of k others: k! (n-k-1)! / n!
    const wt = new Float64Array(n); let f = 1 / n; wt[0] = f;
    for (let k = 1; k < n; k++) { f *= k / (n - k); wt[k] = f; }
    const out = rest.map(() => ({ runs: 0, wicket: 0 }));
    const R = val[0], Wk = val[1];
    for (let i = 0; i < n; i++) {
      const bit = 1 << i; let r = 0, w = 0;
      for (let S = 0; S < N; S++) { if (S & bit) continue; const k = wt[size[S]], T = S | bit; r += k * (R[T] - R[S]); w += k * (Wk[T] - Wk[S]); }
      out[i].runs = r; out[i].wicket = w;
    }
    shares = groups.map((g, i) => (i === at ? null : i === dayAt ? { runs: g.runs, wicket: g.wicket } : out[rest.indexOf(g)]));
    return shares;
  };
  // how large each kind of draw usually is on a ball like this one: one standard deviation, in runs and in wicket chance
  const gr = Z(), gw = Z(), m = P.exMean, worth = [m.wide_runs, 1 + m.nb_bat, m.bye_runs, 0, m.runout_runs, 0, 1, 2, 3, 4, 6];
  for (let c = 0; c < NC; c++) { gr[c] = probs[c] * (worth[c] - now.runs); gw[c] = probs[c] * ((c === WICKET || c === RUNOUT ? 1 : 0) - now.wicket); }
  for (const t of terms) {
    const d = t.group === 'day' ? DRAWS[t.key] : null, s = d && d.swing && P.sw ? P.sw[swingName(P, I, t.key, d.swing)] : null;
    if (!s) continue;
    let r2 = 0, w2 = 0;
    for (let k = 0; k < s.n; k++) { let a = 0, e = 0; for (let c = 0; c < NC; c++) { a += gr[c] * s.v[k * NC + c]; e += gw[c] * s.v[k * NC + c]; } r2 += a * a; w2 += e * e; }
    t.sd = { runs: Math.sqrt(r2), wicket: Math.sqrt(w2) }; t.every = d.every;
  }
  return { terms, logits, probs, p0, steps, groups, now, start, share, rules, stk, j, rated: { bat: bRated, bowl: wRated }, classes: CLASSES };
}
/** the swing a draw comes from: a Test's later innings and passages have tables of their own */
function swingName(P, I, key, name) {
  if (key === 'd_inn' && I.inn > 2 && P.sw.late) return 'late';
  if (key === 'd_stage' && I.inn > 2 && P.sw.late_stage) return 'late_stage';
  return name;
}

function leadText(lead) { return lead > 0 ? `${lead} ahead` : (lead < 0 ? `${-lead} behind` : 'scores level'); }

const TYPES = {
  pace_R: 'Right-arm pace', pace_L: 'Left-arm pace', pace_U: 'Pace', pace_X: 'Pace (an unrated bowler)',
  OB: 'Off spin', LB: 'Leg spin', SLA: 'Slow left-arm', SLW: 'Left-arm wrist spin', spin_U: 'Spin', spin_X: 'Spin (an unrated bowler)',
};
/** a readable name for a bowling subtype code of the published parameters */
export function typeName(sub) { return TYPES[sub] || String(sub); }
void BYES; void BAT_RUNS;

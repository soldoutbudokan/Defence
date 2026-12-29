// The two choices the rebuilt models learned from scorecards: who bowls the next over, and who walks in at a wicket.
//
// Both are ports of the published simulators (docs/models/ipl/sim.js and docs/models/cricket/sim.js in BeatingAnything,
// which mirror models/*/captain.py and models/*/nextin.py there). A choice is a softmax: every man who may be chosen
// gets a score, the sum of weights the fit found for what a captain can see (a man's usual overs, what he has bowled
// and how it went, the stage of the innings, who is batting), and the chance of each is his share of exp(score).
// The arithmetic is kept in the order the simulators have it, so the same random number picks the same man.
//
// No state and no DOM here; engine.js holds the match and calls in.

const PHASE_T20 = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2];
export const TURN = { OB: 1, SLW: 1, LB: 2, SLA: 2 };      // turns in to a right-hander, or away from him

// ================================================================ T20: who bowls (docs/models/ipl/sim.js)
export const T20_CAP = 4, T20_MOST = 8, T20_WHOLE = [6, 9, 5];
const SAVED = [0, 0, 0, 3, 3, 3, 6, 6, 6, 9, 9, 9, 12, 12, 14, 14, 16, 16, 18, 18];        // the stage an over belongs to, from the fourth on
const STEPS_T20 = [3, 6, 8, 10, 12, 14, 16, 17, 18, 19], FEW_T20 = [6, 10, 14, 17], MAIN_T20 = 3, RESTS_T20 = [4, 6, 9, 13];
const NAMES_T20 = ['share0', 'share1', 'share2', 'cont0', 'cont1', 'cont2', 'back0', 'back1', 'back2', 'left', 'spell2', 'spell3', 'opens', 'opens_spin',
  'opens_usual', 'first_change', 'saved3', 'two3', 'two6', 'two9', 'two16', 'two18', 'saved6', 'saved9', 'saved12', 'saved14', 'saved16', 'saved18', 'must_death',
  'must_want', 'pace_saved8', 'pace_saved12', 'spin_from0', 'spin_from2', 'spin_from4', 'spin_from6', 'spin_from8', 'spin_from10', 'spin_from12', 'spin_from14', 'spin_from16',
  'spin_from18', 'off', 'off_left1', 'off_left2', 'leg_left1', 'leg_left2', 'new_late', 'share_new', 'share_new_late', 'usual_new', 'usual_new_late',
  'usual_cont', 'usual_cont_late', 'usual_back', 'usual_back_late', 'wickets_cont', 'wickets_back', 'dear_cont', 'dear_back', 'hit_cont', 'hit_back',
  'struck', 'fell_cont', 'fell_new'];
STEPS_T20.forEach((a) => {
  NAMES_T20.push('late0_' + a);
  for (let k = 1; k < T20_CAP && k <= (a + 1) / 2; k++) NAMES_T20.push('used' + k + '_' + a, 'late' + k + '_' + a);
});
FEW_T20.forEach((a) => { for (let k = 0; k < T20_CAP - 1; k++) NAMES_T20.push('few' + k + '_' + a); });
RESTS_T20.forEach((k) => { NAMES_T20.push('rest' + k); });
/** what the steps named so add up to, by the over and the overs he has bowled: [o * CAP + used] */
function stepsOf(g, name, starts) {
  const v = [];
  for (let o = 0; o < 20; o++) {
    const a = starts.filter((x) => x <= o).pop();
    let s = 0;
    for (let k = 0; k < T20_CAP; k++) { s += a === undefined ? 0 : g[name + k + '_' + a] || 0; v.push(s); }
  }
  return v;
}
function captainOfT20(raw) {
  const g = {};
  NAMES_T20.forEach((n) => { g[n] = +raw[n] || 0; });
  Object.keys(raw).forEach((n) => { if (NAMES_T20.indexOf(n) < 0) throw new Error('unknown term in sim_params.captain: ' + n); });
  g.share = [g.share0, g.share1, g.share2]; g.cont = [g.cont0, g.cont1, g.cont2]; g.back = [g.back0, g.back1, g.back2];
  g.turn = [[0, 0, 0], [g.off, g.off + g.off_left1, g.off + g.off_left2], [0, g.leg_left1, g.leg_left2]];   // by his turn and the left-handers at the crease
  g.used_at = stepsOf(g, 'used', STEPS_T20); g.late_at = stepsOf(g, 'late', STEPS_T20); g.few_at = stepsOf(g, 'few', FEW_T20);
  g.rest_at = SAVED.map((a, gap) => RESTS_T20.reduce((s, k) => s + (gap >= k ? g['rest' + k] : 0), 0));      // by the overs since his last
  g.saved_at = SAVED.map((a) => (a ? g['saved' + a] / 2 : 0));                  // these four by the over
  g.two_at = SAVED.map((a) => g['two' + a] || 0);
  g.spin_at = SAVED.map((a, o) => g['spin_from' + (o - o % 2)]);
  g.pace_at = SAVED.map((a, o) => (o < 8 || o >= 16 ? 0 : (o < 12 ? g.pace_saved8 : g.pace_saved12) / 2));
  return g;
}
/** A candidate's score. f: {sh, sh0, sh2: his shares of the usual overs in this phase, the first and the last; tot: his
    usual overs a match; used, gap, L: overs bowled, overs since his last (99: none yet), length of the spell that was
    in; wk, conc: his figures; lw, lc: those of his last over; spin; turn; o: the over (from 0); rr: runs an over so
    far; fell: wickets in the over before this one; lefts: left-handers at the crease}. */
function captainScoreT20(g, f) {
  const o = f.o, isNew = f.used === 0, cont = f.gap === 2, back = !isNew && !cont, spin = f.spin > 0, ph = PHASE_T20[o], late = (o - 4) / 16;
  const lsh = Math.log(f.sh + 0.01), usual = Math.log(Math.min(Math.max(f.tot, 0.1), 4)), dear = Math.min(Math.max(f.conc - f.used * f.rr, -15), 25) / 10;
  const at = o * T20_CAP + f.used;
  let s = g.share[ph] * lsh + g.turn[f.turn][f.lefts] + g.left * (Math.min(f.tot, 4) - f.used) / (20 - o) * 4 +
    g.used_at[at] + g.few_at[at] * Math.max(MAIN_T20 - f.tot, 0) / 2 + (isNew ? 0 : g.rest_at[Math.min(f.gap, 19)]);
  if (o <= 1) s += (g.opens + (spin ? g.opens_spin : 0)) * Math.log(f.sh0 + 0.01) + g.opens_usual * usual;
  s += f.sh2 * (g.late_at[at] + g.saved_at[o] * f.used + (f.used === 2 ? g.two_at[o] : 0)) + (spin ? g.spin_at[o] : g.pace_at[o] * f.used);
  if (o >= 12 && o % 2 === 1 && T20_CAP - f.used > (19 - o) / 2) s += g.must_death * f.sh2 + g.must_want * Math.min(Math.max(Math.min(f.tot, 4) - f.used, -1), 3);
  if (isNew) return s + (o < 6 ? g.first_change * o / 6 : 0) + g.new_late * late + (g.share_new + g.share_new_late * late) * lsh + (g.usual_new + g.usual_new_late * late) * usual +
    (f.fell ? g.fell_new : 0);
  if (cont) return s + g.cont[ph] + (f.L >= 2 ? g.spell2 : 0) + (f.L >= 3 ? g.spell3 : 0) + (g.usual_cont + g.usual_cont_late * late) * usual + g.wickets_cont * Math.min(f.wk, 3) + g.dear_cont * dear +
    g.hit_cont * Math.min(f.lc, 25) / 10 + g.struck * Math.min(f.lw, 2) + (f.fell ? g.fell_cont : 0);
  return s + g.back[ph] + (g.usual_back + g.usual_back_late * late) * usual + g.wickets_back * Math.min(f.wk, 3) + g.dear_back * dear + g.hit_back * Math.min(f.lc, 25) / 10;
}

// ================================================================ ODIs and Tests: who bowls (docs/models/cricket/sim.js)
const NAMES = {
  both: ['share0', 'share1', 'share2', 'cont0', 'cont1', 'cont2', 'back0', 'back1', 'back2', 'new_late', 'share_new', 'share_new_late', 'usual_new', 'usual_new_late',
    'usual_cont', 'usual_cont_late', 'usual_back', 'usual_back_late', 'opens', 'opens_usual', 'spin_new', 'wickets_cont', 'wickets_back',
    'struck', 'dear_cont', 'dear_back', 'hit', 'fell_cont', 'fell_new', 'off', 'off_left1', 'off_left2', 'leg_left1', 'leg_left2'],
  odi: ['left', 'spell2', 'spell3', 'spell4', 'spell5', 'spell6', 'spell7', 'used_share', 'to_come', 'must', 'few_0', 'few_10', 'few_20', 'few_30', 'few_40', 'rest_end',
    'last_overs', 'kept25', 'kept35', 'kept40', 'kept45', 'first_change', 'spinner_opens', 'spin_new_later', 'part_timer', 'hold_two', 'two_left', 'one_left', 'spin_stays_late',
    'spin_from0', 'spin_from10', 'spin_from15', 'spin_from30', 'spin_from40', 'spin_from45', 'spin_from48', 'pace_saved30', 'pace_saved35', 'pace_saved40'],
  test: ['pace_spell2', 'pace_spell3', 'pace_spell4', 'pace_spell5', 'pace_spell6', 'pace_spell7', 'spin_cont0', 'spin_cont1', 'spin_cont2', 'spin_spell2',
    'spin_spell4', 'spin_spell6', 'spin_spell11', 'rest', 'spin_rest', 'other_end', 'spin_other_end', 'spin_new_late', 'ball_stays', 'ball_spin',
    'opens_spin', 'load', 'load_later', 'used', 'spin_fourth', 'spin_cont_fourth', 'spin_wear', 'ball_fresh', 'ball_tired', 'spin_from0', 'spin_from5',
    'spin_from10', 'spin_from20', 'spin_from35', 'spin_from55', 'load0', 'load1', 'ball_opener', 'ball_opener_log', 'ball_waits', 'hit_back'],
};
const STAGES = { odi: [0, 10, 15, 30, 40, 45, 48], test: [0, 5, 10, 20, 35, 55] };   // how much a spinner is wanted, by the over (Tests: the ball's age)
// from this over on, the numbers of overs bowled that make a difference; a term's name holds both: used4_35
const STEPS = {
  odi: { 8: [3, 4, 5, 6], 15: [3, 4, 5, 6, 7], 20: [3, 4, 5, 6, 7], 25: [3, 4, 5, 6, 7, 8], 30: [3, 4, 5, 6, 7, 8], 35: [4, 5, 6, 7, 8, 9], 40: [4, 5, 6, 7, 8, 9], 45: [6, 7, 8, 9] },
  test: { 10: [1, 3, 5, 7, 10], 20: [3, 5, 7, 10, 14, 18], 35: [5, 7, 10, 14, 18, 24], 55: [7, 10, 14, 18, 24], 80: [10, 14, 18, 24], 100: [10, 14, 18, 24] },
};
const RESTS = [5, 7, 10, 14, 18, 23, 31, 46], DAY = { 2: 5, 20: 26, 30: 40, 40: 60 };   // overs of rest that make a difference; first overs on a first day
const FEW = { 15: [1, 3, 5], 25: [1, 3, 5], 35: [1, 3, 5] }, MAIN = 7;
function stepNames(name, table) {
  const out = [];
  Object.keys(table).forEach((a) => { table[a].forEach((k) => { out.push(name + k + '_' + a); }); });
  return out;
}
/** what a table of steps adds up to, by the over and the overs he has bowled (`stepAt`) */
function stepTable(g, name, table) {
  const from = Object.keys(table).map(Number), last = from[from.length - 1], v = [];
  let n = 1;
  from.forEach((a) => { table[a].forEach((k) => { n = Math.max(n, k + 1); }); });
  for (let o = 0; o <= last; o++) {
    const a = from.filter((x) => x <= o).pop();
    let s = 0;
    for (let used = 0; used < n; used++) { if (a !== undefined && table[a].indexOf(used) >= 0) s += g[name + used + '_' + a]; v.push(s); }
  }
  return { last, n, v };
}
function stepAt(T, o, used) { return T.v[(o < T.last ? o : T.last) * T.n + (used < T.n ? used : T.n - 1)]; }
NAMES.odi = NAMES.odi.concat(stepNames('used', STEPS.odi), stepNames('late', STEPS.odi), stepNames('few', FEW));
NAMES.test = NAMES.test.concat(stepNames('pace_used', STEPS.test), stepNames('spin_used', STEPS.test), stepNames('opener_used', STEPS.test),
  RESTS.map((k) => 'pace_rest' + k), RESTS.map((k) => 'spin_rest' + k), Object.keys(DAY).map((a) => 'day_new' + a));
function captainOfIntl(raw, isTest) {
  const names = NAMES.both.concat(isTest ? NAMES.test : NAMES.odi), g = {};
  names.forEach((n) => { g[n] = +raw[n] || 0; });
  Object.keys(raw).forEach((n) => { if (names.indexOf(n) < 0) throw new Error('unknown term in sim_params.captain: ' + n); });
  g.share = [g.share0, g.share1, g.share2]; g.cont = [g.cont0, g.cont1, g.cont2]; g.back = [g.back0, g.back1, g.back2];
  g.turn = [[0, 0, 0], [g.off, g.off + g.off_left1, g.off + g.off_left2], [0, g.leg_left1, g.leg_left2]];
  const from = isTest ? STAGES.test : STAGES.odi;
  let v = 0;
  g.spin_at = [];
  for (let a = 0; a < 80; a++) { if (from.indexOf(a) >= 0) v = g['spin_from' + a]; g.spin_at.push(v); }
  if (isTest) {
    const pace = [0], turn = [0];   // what staying on for one more over is worth after a spell of so many
    for (let k = 1; k <= 30; k++) {
      pace.push(pace[k - 1] + (k >= 2 && k <= 7 ? g['pace_spell' + k] : 0));
      turn.push(turn[k - 1] + (k === 2 || k === 4 || k === 6 || k === 11 ? g['spin_spell' + k] : 0));
    }
    g.pace_spell = pace; g.spin_spell = turn; g.spin_cont = [g.spin_cont0, g.spin_cont1, g.spin_cont2];
    g.pace_used = stepTable(g, 'pace_used', STEPS.test); g.spin_used = stepTable(g, 'spin_used', STEPS.test); g.opener_used = stepTable(g, 'opener_used', STEPS.test);
    g.pace_rest = [0]; g.spin_rest_at = [0]; g.day_new = [];
    for (let k = 1; k <= 46; k++) {
      g.pace_rest.push(g.pace_rest[k - 1] + (RESTS.indexOf(k) >= 0 ? g['pace_rest' + k] : 0));
      g.spin_rest_at.push(g.spin_rest_at[k - 1] + (RESTS.indexOf(k) >= 0 ? g['spin_rest' + k] : 0));
    }
    for (let k = 0; k < 60; k++) g.day_new.push(Object.keys(DAY).reduce((s, a) => s + (k >= +a && k < DAY[a] ? g['day_new' + a] : 0), 0));
  } else {
    g.used_at = stepTable(g, 'used', STEPS.odi); g.late_at = stepTable(g, 'late', STEPS.odi); g.few_at = stepTable(g, 'few', FEW);
    g.few_by = [g.few_0, g.few_10, g.few_20, g.few_30, g.few_40]; g.spell_at = [0, 0];
    for (let L = 2; L <= 7; L++) g.spell_at.push(g.spell_at[L - 1] + g['spell' + L]);
  }
  return g;
}
/** A candidate's score. f as for T20, with tot his usual overs a match (Tests: his share of all overs), and for all:
    inn, wt: wickets down, clock: overs of the match so far. */
function captainScoreIntl(isTest, g, f) {
  const o = f.o, isNew = f.used === 0, spin = f.spin > 0, lsh = Math.log(f.sh + 0.01);
  let dear = isNew ? 0 : f.conc - f.used * f.rr, s, ph, cont, back, late, usual;
  if (!isTest) {
    ph = o < 10 ? 0 : (o < 40 ? 1 : 2); cont = f.gap === 2; back = !isNew && !cont;
    late = (o - 10) / 40; usual = Math.log(Math.min(Math.max(f.tot, 0.1), 10));
    const due = Math.min(f.tot, 10) - f.used, few = Math.max(MAIN - f.tot, 0) / 3;
    s = g.left * due / (50 - o) * 5 + g.used_share * f.used / (o + 1) + stepAt(g.used_at, o, f.used) + stepAt(g.late_at, o, f.used) * f.sh2;
    s += (stepAt(g.few_at, o, f.used) + g.few_by[Math.floor(o / 10)]) * few;
    if (cont) s += g.spell_at[Math.min(f.L, 7)];
    if (o >= 20) s += g.to_come * Math.min(Math.max(due, -2), 6);
    if (o >= 30 && o % 2 === 1 && 10 - f.used > (49 - o) / 2) s += g.must;
    if (o <= 1 && spin) s += g.spinner_opens * Math.log(f.sh0 + 0.01);
    if (o >= 40 && back) s += g.rest_end * f.sh2;
    if (o >= 47) s += g.last_overs * f.sh2;
    if (!cont) s += f.sh2 * (o >= 45 ? g.kept45 : (o >= 40 ? g.kept40 : (o >= 35 ? g.kept35 : (o >= 25 && o < 30 ? g.kept25 : 0))));
    if (isNew) s += (o < 10 ? g.first_change * o / 10 : 0) + (spin ? (o < 10 ? g.spin_new : g.spin_new_later) : 0);
    if (f.tot < 4) s += g.part_timer * (f.wt - o / 8) / 3;
    if (f.used === 8) s += o >= 35 && o < 42 ? g.hold_two : (o === 46 || o === 47 ? g.two_left : 0);
    if (f.used === 9 && o >= 48) s += g.one_left;
    if (o >= 30 && o < 45 && !spin) s += (o < 35 ? g.pace_saved30 : (o < 40 ? g.pace_saved35 : g.pace_saved40)) * f.used / 5;
    if (spin) s += g.spin_at[o] + (cont && o >= 45 ? g.spin_stays_late : 0);
    dear = Math.min(Math.max(dear, -20), 30) / 10;
  } else {
    const age = o % 80, ball = o >= 80 && age < 2, load = f.used / (o + 1) - f.tot, L = Math.min(f.L, 30);
    ph = age < 20 ? 0 : (age < 55 ? 1 : 2); cont = f.gap === 2 && !ball; back = !isNew && !cont;
    late = Math.log((o + 1) / 20); usual = Math.log(Math.max(f.tot, 0.002));
    s = (g.load + (o >= 20 ? g.load_later : 0) + (age < 20 ? g.load0 : (age < 55 ? g.load1 : 0))) * load + g.used * Math.min(f.used, 40) / 10;
    s += spin ? stepAt(g.spin_used, o, f.used) : stepAt(g.pace_used, o, f.used) + stepAt(g.opener_used, o, f.used) * f.sh0;
    if (o >= 60 && age >= 70 && !spin) s += g.ball_waits * f.sh0;
    if (isNew && f.inn === 1 && o < 60) s += g.day_new[o];
    if (cont) s += spin ? g.spin_cont[ph] + g.spin_spell[L] + (f.inn === 4 ? g.spin_cont_fourth : 0) : g.pace_spell[L];
    if (back) {
      const rest = Math.log(Math.min(f.gap, 60) / 10);
      s += g.rest * rest + (spin ? g.spin_rest * rest : 0) + (f.gap === 3 ? g.other_end + (spin ? g.spin_other_end : 0) : 0)
        + (spin ? g.spin_rest_at : g.pace_rest)[Math.min(f.gap, 46)] + g.hit_back * Math.min(f.lc, 16) / 10;
    }
    if (isNew && spin) s += g.spin_new + g.spin_new_late * late;
    if (ball) s += (f.gap === 2 ? g.ball_stays + (spin ? 0 : (f.L <= 1 ? g.ball_fresh : (f.L >= 3 ? g.ball_tired : 0))) : 0) + (spin ? g.ball_spin : 0) + g.ball_opener * f.sh0 + g.ball_opener_log * Math.log(f.sh0 + 0.01);
    if (spin) s += (o <= 1 ? g.opens_spin : 0) + (f.inn === 4 ? g.spin_fourth : 0) + g.spin_wear * f.clock / 450 + g.spin_at[age];
    dear = Math.min(Math.max(dear, -40), 40) / 10;
  }
  if (isNew) s += g.new_late * late + (g.share_new + g.share_new_late * late) * lsh + (g.usual_new + g.usual_new_late * late) * usual;
  else s += cont ? (g.usual_cont + g.usual_cont_late * late) * usual : (g.usual_back + g.usual_back_late * late) * usual;
  s += g.share[ph] * lsh + (o <= 1 ? g.opens * Math.log(f.sh0 + 0.01) + g.opens_usual * usual : 0) + g.turn[f.turn][f.lefts];
  const most = isTest ? 6 : 4;
  if (cont) s += g.cont[ph] + g.wickets_cont * Math.min(f.wk, most) + g.struck * Math.min(f.lw, 2) + g.dear_cont * dear + g.hit * Math.min(f.lc, isTest ? 16 : 20) / 10 + (f.fell ? g.fell_cont : 0);
  if (back) s += g.back[ph] + g.wickets_back * Math.min(f.wk, most) + g.dear_back * dear;
  if (isNew && f.fell) s += g.fell_new;
  return s;
}

/** the captain's weights of a parameter file, ready to score with; null if the file has none */
export function captainOf(raw, fmt) {
  if (!raw) return null;
  return fmt === 't20' ? captainOfT20(raw) : captainOfIntl(raw, fmt === 'test');
}
export function captainScore(fmt, g, f) {
  return fmt === 't20' ? captainScoreT20(g, f) : captainScoreIntl(fmt === 'test', g, f);
}
/** Can the men finish an innings with `left` overs to come after j's, nobody bowling two in a row or more than his cap?
    used: overs bowled so far by each of them. */
export function enough(used, j, cap, left) {
  let s = 0;
  for (let k = 0; k < used.length; k++) s += Math.min(cap - used[k] - (k === j ? 1 : 0), k === j ? Math.floor(left / 2) : Math.floor((left + 1) / 2));
  return s >= left;
}

// ================================================================ who comes in next (sim_params.next)
const NEXT = ['nth1', 'nth2', 'nth3', 'nth4', 'nth5', 'nth_more', 'gap1', 'gap2', 'gap3', 'gap_o', 'gap_wk', 'hit', 'hit_o', 'hit_wk', 'hold', 'hold_o', 'hold_wk', 'hold2',
  'opp', 'opp_early', 'soon', 'late', 'late2', 'came', 'came_o', 'came_wk', 'up_first', 'up_five', 'up_due', 'up_loose'];
const EVE = ['eve1', 'eve2', 'eve3', 'eve_wk'];
const EVENINGS = [[76, 88], [165, 177], [240, 268]], TAIL = 7.5;       // overs of a Test near the end of a day; usual places of the bowlers
export function nextOf(raw, fmt) {
  if (!raw) return null;
  const names = fmt === 'test' ? NEXT.concat(EVE) : NEXT, w = {};
  Object.keys(raw.weights).forEach((n) => { if (names.indexOf(n) < 0) throw new Error('unknown term in sim_params.next: ' + n); });
  names.forEach((n) => { w[n] = raw.weights[n] || 0; });
  return { w, of: raw.of, usual: raw.usual };
}
/** which evening of a Test it is with `clock` overs of the match gone: 1 to 3, or 0 */
export function evening(clock) {
  let eve = 0;
  for (let k = 0; k < 3; k++) if (clock >= EVENINGS[k][0] && clock < EVENINGS[k][1]) eve = k + 1;
  return eve;
}
/**
 * The score of the man at place k of the order. D: { place, came, loose: by place in the order; hit, hold: of the man
 * who is there now }. nth: men yet to bat who are due before him; due: the place of the first of them; o: share of
 * the innings gone; wk: wickets down; opp: his hand is not that of the man still in; eve: the evening it is, or 0.
 */
export function nextScore(w, D, k, nth, due, o, wk, opp, eve) {
  const gap = D.place[k] - D.place[due], near = Math.min(gap, 3), came = D.came[k], h = D.hit[k], d = D.hold[k], late = Math.max(o - came, 0);
  let s = (nth === 0 ? 0 : (nth === 1 ? w.nth1 : (nth === 2 ? w.nth2 : (nth === 3 ? w.nth3 : (nth === 4 ? w.nth4 : w.nth5))))) + w.nth_more * Math.max(nth - 5, 0)
    + w.gap1 * Math.min(gap, 1) + w.gap2 * Math.min(Math.max(gap - 1, 0), 2) + w.gap3 * Math.min(Math.max(gap - 3, 0), 5) + near * (w.gap_o * o + w.gap_wk * wk)
    + h * (w.hit + w.hit_o * o + w.hit_wk * wk) + d * (w.hold + w.hold_o * o + w.hold_wk * wk + w.hold2 * d) + (opp ? w.opp + (o < 0.6 ? w.opp_early : 0) : 0)
    + w.soon * Math.max(came - o, 0) + late * (w.late + w.late2 * late) + came * (w.came + w.came_o * o + w.came_wk * wk);
  if (nth) s += (wk === 1 ? w.up_first : 0) + (wk >= 5 ? w.up_five : 0) + w.up_due * D.loose[due] + w.up_loose * D.loose[k];      // ahead of the man who is due
  if (eve && D.place[k] >= TAIL) s += w['eve' + eve] + w.eve_wk * wk;
  return s;
}

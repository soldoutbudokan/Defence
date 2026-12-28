// Blackjack card-counting trainer: pure logic (no DOM).
//
// Hi-Lo counting, true-count conversion, total-dependent basic strategy for
// 4-8 decks (H17/S17, DAS/NDAS, late surrender or none), the Illustrious 18 +
// Fab 4 index plays, and drill generators.
//
// Every strategy cell in CHART is verified against an exact 6-deck expected-value
// calculation in tests/unit/blackjack.test.mjs (see tests/unit/bj-ev.mjs).
//
// Conventions
//   card   {r: 'A'|'2'..'9'|'T'|'J'|'Q'|'K', s: 'S'|'H'|'D'|'C'}
//   up     dealer up-card: a card object or a rank string; J/Q/K are treated as 'T'
//   action 'H' hit · 'S' stand · 'D' double · 'P' split · 'R' surrender
//          (insurance deviation only: 'I' take insurance · 'N' decline)
//   code   chart code: H, S, P as above, plus
//          D  double if allowed, else hit      Ds double if allowed, else stand
//          Ph split if double-after-split is allowed, else hit
//          Rh surrender if allowed, else hit   Rs surrender if allowed, else stand
//          Rp surrender if allowed, else split

import { randInt, pick, shuffle } from './rng.js';

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];
export const SUITS = ['S', 'H', 'D', 'C'];
export const UPS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'A'];
export const DEFAULT_RULES = Object.freeze({ h17: true, das: true, surrender: true });

export const BENCHMARKS = { deckSeconds: { pass: 30, good: 25, expert: 20 } };

const TEN_RANKS = ['T', 'J', 'Q', 'K'];
const withRules = (rules) => ({ ...DEFAULT_RULES, ...(rules || {}) });
const clampLevel = (level) => Math.min(10, Math.max(1, Math.round(Number(level) || 1)));

// ---------------------------------------------------------------------------
// Cards and counting
// ---------------------------------------------------------------------------

export function cardValue(card) {
  const r = card.r;
  if (r === 'A') return 11;
  if (r === 'T' || r === 'J' || r === 'Q' || r === 'K') return 10;
  return Number(r);
}

/** Hi-Lo tag: +1 for 2-6, 0 for 7-9, -1 for tens, faces and aces. */
export function hiLo(card) {
  const v = cardValue(card);
  if (v <= 6) return 1;
  if (v <= 9) return 0;
  return -1;
}

export function runningCount(cards) {
  let n = 0;
  for (const c of cards) n += hiLo(c);
  return n;
}

function orderedDeck() {
  const out = [];
  for (const s of SUITS) for (const r of RANKS) out.push({ r, s });
  return out;
}

export function makeShoe(decks, rng) {
  const out = [];
  for (let d = 0; d < decks; d++) out.push(...orderedDeck());
  return shuffle(rng, out);
}

/**
 * True count = running count / decks remaining.
 * mode 'floor' (default) rounds toward minus infinity (the convention the
 * published index numbers assume), 'trunc' toward zero, 'round' to nearest.
 */
export function trueCount(running, decksRemaining, mode = 'floor') {
  const q = running / decksRemaining;
  const v = mode === 'trunc' ? Math.trunc(q) : mode === 'round' ? Math.round(q) : Math.floor(q);
  return v || 0; // never -0
}

/** Decks left in the shoe, estimated to the nearest `precision` (never below 0.5). */
export function decksRemainingFromDiscards(totalDecks, cardsSeen, precision = 0.5) {
  const exact = (totalDecks * 52 - cardsSeen) / 52;
  const est = Math.round(exact / precision) * precision;
  return Math.max(0.5, est);
}

/** {total, soft, pair, blackjack}. `pair` means two cards of equal value (T+K counts). */
export function handInfo(cards) {
  let hard = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.r === 'A') { aces++; hard += 1; } else hard += cardValue(c);
  }
  const soft = aces > 0 && hard + 10 <= 21;
  const total = soft ? hard + 10 : hard;
  const pair = cards.length === 2 && cardValue(cards[0]) === cardValue(cards[1]);
  const blackjack = cards.length === 2 && total === 21;
  return { total, soft, pair, blackjack };
}

const chartRank = (r) => (r === 'J' || r === 'Q' || r === 'K' ? 'T' : r);
const upRank = (up) => chartRank(typeof up === 'string' ? up : up.r);

// ---------------------------------------------------------------------------
// Basic strategy chart (4-8 decks, total-dependent)
// ---------------------------------------------------------------------------

// Each row lists the ten dealer up-cards in UPS order: 2 3 4 5 6 7 8 9 T A.
const row = (s) => {
  const codes = s.trim().split(/\s+/);
  if (codes.length !== 10) throw new Error('bad chart row: ' + s);
  const o = {};
  UPS.forEach((u, i) => { o[u] = codes[i]; });
  return o;
};
const ALL = (c) => Array(10).fill(c).join(' ');

function buildChart(h17) {
  const hard = {};
  for (const t of [4, 5, 6, 7, 8]) hard[t] = row(ALL('H'));
  hard[9] = row('H D D D D H H H H H');
  hard[10] = row('D D D D D D D D H H');
  hard[11] = row(h17 ? ALL('D') : 'D D D D D D D D D H');
  hard[12] = row('H H S S S H H H H H');
  hard[13] = row('S S S S S H H H H H');
  hard[14] = row('S S S S S H H H H H');
  hard[15] = row(h17 ? 'S S S S S H H H Rh Rh' : 'S S S S S H H H Rh H');
  hard[16] = row('S S S S S H H Rh Rh Rh');
  hard[17] = row(h17 ? 'S S S S S S S S S Rs' : ALL('S'));
  for (const t of [18, 19, 20, 21]) hard[t] = row(ALL('S'));

  const soft = {};
  soft[13] = row('H H H D D H H H H H');
  soft[14] = row('H H H D D H H H H H');
  soft[15] = row('H H D D D H H H H H');
  soft[16] = row('H H D D D H H H H H');
  soft[17] = row('H D D D D H H H H H');
  soft[18] = row(h17 ? 'Ds Ds Ds Ds Ds S S H H H' : 'S Ds Ds Ds Ds S S H H H');
  soft[19] = row(h17 ? 'S S S S Ds S S S S S' : ALL('S'));
  soft[20] = row(ALL('S'));
  soft[21] = row(ALL('S'));

  const pairs = {};
  pairs.A = row(ALL('P'));
  pairs['2'] = row('Ph Ph P P P P H H H H');
  pairs['3'] = row('Ph Ph P P P P H H H H');
  pairs['4'] = row('H H H Ph Ph H H H H H');
  pairs['5'] = row('D D D D D D D D H H');
  pairs['6'] = row('Ph P P P P H H H H H');
  pairs['7'] = row('P P P P P P H H H H');
  pairs['8'] = row(h17 ? 'P P P P P P P P P Rp' : ALL('P'));
  pairs['9'] = row('P P P P P S P P S S');
  pairs.T = row(ALL('S'));
  return { hard, soft, pairs };
}

/**
 * Raw charts (codes not yet resolved for DAS/surrender):
 * CHART.h17 / CHART.s17 → {hard: {4..21}, soft: {13..21}, pairs: {A,2..9,T}}.
 */
export const CHART = { h17: buildChart(true), s17: buildChart(false) };

// What a conditional code becomes when the rule it depends on is not offered.
function resolveForRules(code, rules) {
  if (!rules.das && code === 'Ph') return 'H';
  if (!rules.surrender) {
    if (code === 'Rh') return 'H';
    if (code === 'Rs') return 'S';
    if (code === 'Rp') return 'P';
  }
  return code;
}

/**
 * Chart for a rule set, ready to render. Codes that depend on a rule the table
 * does not offer are resolved (no DAS: Ph→H; no surrender: Rh→H, Rs→S, Rp→P).
 * D and Ds stay, since they depend on the hand (two cards only).
 */
export function chart(rules) {
  const r = withRules(rules);
  const src = r.h17 ? CHART.h17 : CHART.s17;
  const out = {};
  for (const kind of ['hard', 'soft', 'pairs']) {
    out[kind] = {};
    for (const k of Object.keys(src[kind])) {
      out[kind][k] = {};
      for (const u of UPS) out[kind][k][u] = resolveForRules(src[kind][k][u], r);
    }
  }
  return out;
}

// Dealer bust probability (%) by up-card, 6 decks, given no dealer blackjack.
// Verified against the exact calculator in the tests.
const DEALER_BUST = {
  h17: { 2: 36, 3: 38, 4: 40, 5: 42, 6: 44, 7: 26, 8: 24, 9: 23, T: 23, A: 20 },
  s17: { 2: 35, 3: 37, 4: 40, 5: 42, 6: 42, 7: 26, 8: 24, 9: 23, T: 23, A: 17 },
};
export function dealerBustPct(up, rules) {
  const r = withRules(rules);
  return DEALER_BUST[r.h17 ? 'h17' : 's17'][upRank(up)];
}

// Chance (%) that one more card busts a hard total: cards worth more than
// 21 - total, out of 13 ranks.
const HIT_BUST = { 12: 31, 13: 38, 14: 46, 15: 54, 16: 62, 17: 69, 18: 77, 19: 85, 20: 92, 21: 100 };

const upName = (u) => (u === 'T' ? '10' : u === 'A' ? 'an ace' : u);
const upNoun = (u) => (u === 'T' ? '10' : u === 'A' ? 'ace' : u);

function whyHard(t, u, code, action, r, n) {
  const bust = dealerBustPct(u, r);
  const weak = '23456'.includes(u);
  const d = `Dealer ${upNoun(u)}`;
  if (t > 21) return 'The hand is bust.';
  if (code === 'Rh' || code === 'Rs') {
    const fb = code === 'Rh' ? 'hit' : 'stand';
    if (action === 'R') {
      return `Hard ${t} v ${upNoun(u)} wins fewer than 1 hand in 4 however you play it, so giving up half the bet loses less - surrender (if you can't, ${fb}).`;
    }
    return `Surrender is the best play for ${t} v ${upNoun(u)} but isn't available on this hand - ${fb} instead.`;
  }
  if (t <= 8) return `You can't bust hitting ${t}, and it is too weak a total to double - hit.`;
  if (code === 'D') {
    let s;
    if (t === 11 && u === 'A') s = 'When the dealer hits soft 17, doubling 11 against an ace just beats hitting';
    else if (t === 11) s = `11 is the best doubling total: any ten-value card (about 31% of the shoe) makes 21, and ${d.toLowerCase()} busts ~${bust}%`;
    else if (t === 10) s = `10 is a favourite against ${upName(u)}: any ten-value card (about 31% of the shoe) makes 20`;
    else s = `${d} is weak (busts ~${bust}% of the time), so get more money out with 9`;
    return action === 'D' ? `${s} - double.` : `${s}, but you can't double after three or more cards - hit.`;
  }
  if (t === 9) {
    return u === '2'
      ? `9 v 2 falls just short of a double (the 2 busts only ~${bust}%) - hit.`
      : `${d} is too strong to double 9 against - hit.`;
  }
  if (t === 10) return `${d} makes 20 or 21 too often to risk a double on 10 - just hit.`;
  if (t === 11) return 'When the dealer stands on soft 17, hitting 11 against an ace narrowly beats doubling in a 4-8 deck shoe - hit.';
  if (t >= 17) return `Hitting hard ${t} busts ~${HIT_BUST[t]}% of the time - always stand.`;
  // Stiff hands, 12-16.
  if (action === 'S') return `${d} busts ~${bust}% of the time; don't risk busting ${t} (~${HIT_BUST[t]}% if you hit) - stand.`;
  if (weak) return `${d} busts only ~${bust}% of the time, and only a ten-value card (~31%) busts your 12 - hit.`;
  return `${d} busts only ~${bust}% of the time and a standing ${t} wins only when that happens - hit, even though you bust ~${HIT_BUST[t]}% of the time.`;
}

function whySoft(t, u, code, action, r, n) {
  const bust = dealerBustPct(u, r);
  const d = `Dealer ${upNoun(u)}`;
  if (code === 'D') {
    const s = `Soft ${t} can't bust and ${d.toLowerCase()} busts ~${bust}% of the time`;
    return action === 'D' ? `${s} - double to get more money out.` : `${s}, but you can't double after three or more cards - hit.`;
  }
  if (code === 'Ds') {
    if (t === 19) {
      return action === 'D'
        ? `Because the dealer hits soft 17, a 6 busts ~${bust}% of the time - just enough to make doubling soft 19 beat standing.`
        : `Doubling is best here, but you can't double after three or more cards - stand on soft 19.`;
    }
    return action === 'D'
      ? `Soft 18 can't bust and ${d.toLowerCase()} busts ~${bust}% of the time - doubling earns more than standing.`
      : `Doubling is best here, but you can't double after three or more cards - stand on soft 18 against a weak ${upNoun(u)}.`;
  }
  if (t >= 20) return `Soft ${t} is already a winning total - stand.`;
  if (t === 19) return 'Soft 19 is a strong made hand; doubling or hitting only gives value away - stand.';
  if (t === 18) {
    if (action === 'H') return `Soft 18 is an underdog against ${upName(u)}; hitting can't bust it and loses less than standing - hit.`;
    if (u === '2') return `When the dealer stands on soft 17, a 2 (busts only ~${bust}%) is not quite weak enough to double soft 18 - stand.`;
    return u === '7'
      ? "18 beats the dealer's most likely total of 17 - stand."
      : "18 ties the dealer's most likely total of 18 and hitting would not improve it enough - stand.";
  }
  if ('23456'.includes(u)) {
    return `Soft ${t} can't bust and ${t} wins only if the dealer busts, but a ${u} is not weak enough to double against - hit.`;
  }
  return `Soft ${t} can't bust, and ${t} wins only if the dealer busts (~${bust}%) - hit to improve.`;
}

function whyPair(rank, u, code, action, r) {
  const bust = dealerBustPct(u, r);
  const d = `Dealer ${upNoun(u)}`;
  const weak = '23456'.includes(u);
  switch (rank) {
    case 'A':
      return 'Together two aces are a weak soft 12; split, each starts a hand from 11 - always split.';
    case 'T':
      return 'A 20 loses only to a dealer 21 - never break it up, stand.';
    case '5':
      return action === 'D'
        ? `Never split 5s: together they make 10, a favourite to double against ${upName(u)} - double.`
        : `Never split 5s: play them as a hard 10, which is too risky to double against ${upName(u)} - hit.`;
    case '8':
      if (code === 'Rp') {
        return action === 'R'
          ? 'Against an ace when the dealer hits soft 17, a pair of 8s loses slightly less by surrendering than by splitting - surrender (if you can\'t, split).'
          : 'Surrender is marginally best here but is not offered - split: 16 is the worst total and two hands starting from 8 lose less.';
      }
      return weak || u === '7'
        ? `16 is the worst total in the game, while a hand starting from 8 does well against ${upName(u)} - always split.`
        : `16 is the worst total in the game; two hands starting from 8 still lose against ${upName(u)}, but less than hitting, standing or surrendering 16 - always split.`;
    case '9':
      if (action === 'P') {
        return weak
          ? `18 is only a modest favourite, and ${d.toLowerCase()} busts ~${bust}% of the time - two hands starting from 9 earn more, split.`
          : u === '8'
            ? "18 only ties the dealer's most likely total of 18; two hands starting from 9 earn more - split."
            : '18 is an underdog against a 9; two hands starting from 9 lose less - split.';
      }
      return u === '7'
        ? "18 already beats the dealer's most likely total of 17 - stand rather than split."
        : `Splitting 9s puts a second bet out against a strong ${upNoun(u)}; standing on 18 loses less - stand.`;
    case '7':
      return action === 'P'
        ? `14 is a poor total, but a hand starting from 7 holds up against ${upName(u)} - split.`
        : `A hand starting from 7 is an underdog against ${upName(u)}, so don't double your stake - play it as hard 14 and hit.`;
    case '6':
      if (code === 'Ph') {
        return action === 'P'
          ? 'Against a 2, splitting 6s only beats hitting 12 because you may double after the split - split.'
          : 'Against a 2, splitting 6s only pays when you may double after the split; without it, play hard 12 v 2 - hit.';
      }
      return action === 'P'
        ? `12 is a poor total and ${d.toLowerCase()} is weak (busts ~${bust}%) - split and start two hands from 6.`
        : `Two hands starting from 6 lose more against ${upName(u)} than one hard 12 - hit.`;
    case '4':
      if (code === 'Ph') {
        return action === 'P'
          ? `Only against a 5 or 6, and only because you may double after the split, do two hands starting from 4 beat a hard 8 - split.`
          : `Splitting 4s against a ${upNoun(u)} needs double-after-split to pay; without it, hard 8 is better - hit.`;
      }
      return 'Hard 8 is a fair drawing hand; two hands starting from 4 are worse - hit.';
    default: // 2s and 3s
      if (code === 'Ph') {
        return action === 'P'
          ? `Against a ${upNoun(u)}, splitting ${rank}s is worth it only because you may double after the split - split.`
          : `Against a ${upNoun(u)}, splitting ${rank}s needs double-after-split to pay; without it - hit.`;
      }
      return action === 'P'
        ? `A hand starting from ${rank} does better against ${upName(u)} than a hard ${2 * Number(rank)} - split.`
        : `${d} is too strong to put a second bet out on a ${rank} - hit.`;
  }
}

function codeToAction(code, { canDouble, canSurrender }) {
  switch (code) {
    case 'D': return canDouble ? 'D' : 'H';
    case 'Ds': return canDouble ? 'D' : 'S';
    case 'Rh': return canSurrender ? 'R' : 'H';
    case 'Rs': return canSurrender ? 'R' : 'S';
    case 'Rp': return canSurrender ? 'R' : 'P';
    case 'Ph': return 'P'; // only reached when DAS is on (resolveForRules turns it into H otherwise)
    default: return code;
  }
}

/** Stable cell key for a starting hand: 'H16vT', 'S18v6' (A+7), 'P8vA' (8,8). */
export function strategyKey(playerCards, dealerUp) {
  const info = handInfo(playerCards);
  const u = upRank(dealerUp);
  if (info.pair) return `P${chartRank(playerCards[0].r)}v${u}`;
  return `${info.soft ? 'S' : 'H'}${info.total}v${u}`;
}

/**
 * Basic strategy for a hand against a dealer up-card.
 * Two cards: the full first decision. Three or more: hit/stand only (double and
 * surrender no longer apply). Returns {action, code, why, kind, key}.
 */
export function basicStrategy(playerCards, dealerUp, rules) {
  const r = withRules(rules);
  const src = r.h17 ? CHART.h17 : CHART.s17;
  const u = upRank(dealerUp);
  const info = handInfo(playerCards);
  const two = playerCards.length === 2;
  const opts = { canDouble: two, canSurrender: two && r.surrender };

  if (info.total > 21) {
    return { action: 'S', code: 'S', why: 'The hand is bust.', kind: 'hard', key: `H${info.total}v${u}` };
  }
  let kind;
  let rowKey;
  if (two && info.pair) { kind = 'pairs'; rowKey = chartRank(playerCards[0].r); }
  else if (info.soft) { kind = 'soft'; rowKey = info.total; }
  else { kind = 'hard'; rowKey = info.total; }

  const code = resolveForRules(src[kind][rowKey][u], r);
  const action = codeToAction(code, opts);
  const n = playerCards.length;
  let why;
  if (kind === 'pairs') why = whyPair(rowKey, u, src.pairs[rowKey][u], action, r);
  else if (kind === 'soft') why = whySoft(rowKey, u, code, action, r, n);
  else why = whyHard(rowKey, u, src.hard[rowKey][u], action, r, n);
  const key = kind === 'pairs' ? `P${rowKey}v${u}` : `${kind === 'soft' ? 'S' : 'H'}${rowKey}v${u}`;
  return { action, code, why, kind: kind === 'pairs' ? 'pair' : kind, key };
}

// ---------------------------------------------------------------------------
// Index plays: Illustrious 18 + Fab 4 (Hi-Lo, multi-deck; Schlesinger / Wong)
// ---------------------------------------------------------------------------
// Play `atOrAbove` when the floored true count >= index, otherwise `below`.

const dev = (id, set, hand, player, up, s17, h17, atOrAbove, below, note) =>
  ({ id, set, hand, player, up, index: { s17, h17 }, atOrAbove, below, note });
const hardP = (total) => ({ kind: 'hard', total });

export const DEVIATIONS = [
  dev('insurance', 'I18', 'Insurance', { kind: 'insurance' }, 'A', 3, 3, 'I', 'N',
    'Take insurance at +3 or higher: by then more than a third of the remaining cards are tens. The most valuable index of all.'),
  dev('16vT', 'I18', '16vT', hardP(16), 'T', 0, 0, 'S', 'H',
    'Stand on 16 v 10 at any count of 0 or more; hit only when the count is negative.'),
  dev('15vT', 'I18', '15vT', hardP(15), 'T', 4, 4, 'S', 'H',
    'Stand on 15 v 10 at +4 or higher (if surrender is offered, surrender instead - see the Fab 4).'),
  dev('TTv5', 'I18', 'T,Tv5', { kind: 'pair', rank: 'T' }, '5', 5, 5, 'P', 'S',
    'Split tens against a 5 at +5 or higher. The right play, though it marks you as a counter.'),
  dev('TTv6', 'I18', 'T,Tv6', { kind: 'pair', rank: 'T' }, '6', 4, 4, 'P', 'S',
    'Split tens against a 6 at +4 or higher. The right play, though it marks you as a counter.'),
  dev('10vT', 'I18', '10vT', hardP(10), 'T', 4, 4, 'D', 'H',
    'Double 10 against a 10 at +4 or higher.'),
  dev('12v3', 'I18', '12v3', hardP(12), '3', 2, 2, 'S', 'H',
    'Stand on 12 v 3 at +2 or higher.'),
  dev('12v2', 'I18', '12v2', hardP(12), '2', 3, 3, 'S', 'H',
    'Stand on 12 v 2 at +3 or higher.'),
  dev('11vA', 'I18', '11vA', hardP(11), 'A', 1, -1, 'D', 'H',
    'S17: double 11 v ace at +1 or higher. H17: basic strategy already doubles; hit only below -1.'),
  dev('9v2', 'I18', '9v2', hardP(9), '2', 1, 1, 'D', 'H',
    'Double 9 against a 2 at +1 or higher.'),
  dev('10vA', 'I18', '10vA', hardP(10), 'A', 4, 3, 'D', 'H',
    'Double 10 against an ace at +4 or higher (+3 when the dealer hits soft 17).'),
  dev('9v7', 'I18', '9v7', hardP(9), '7', 3, 3, 'D', 'H',
    'Double 9 against a 7 at +3 or higher.'),
  dev('16v9', 'I18', '16v9', hardP(16), '9', 5, 5, 'S', 'H',
    'Stand on 16 v 9 at +5 or higher (some charts print +4).'),
  dev('13v2', 'I18', '13v2', hardP(13), '2', -1, -1, 'S', 'H',
    'Basic strategy stands; hit 13 v 2 when the count drops below -1.'),
  dev('12v4', 'I18', '12v4', hardP(12), '4', 0, 0, 'S', 'H',
    'Basic strategy stands; hit 12 v 4 when the count is negative.'),
  dev('12v5', 'I18', '12v5', hardP(12), '5', -2, -2, 'S', 'H',
    'Basic strategy stands; hit 12 v 5 when the count drops below -2.'),
  dev('12v6', 'I18', '12v6', hardP(12), '6', -1, -3, 'S', 'H',
    'Basic strategy stands; hit 12 v 6 when the count drops below -1 (below -3 when the dealer hits soft 17).'),
  dev('13v3', 'I18', '13v3', hardP(13), '3', -2, -2, 'S', 'H',
    'Basic strategy stands; hit 13 v 3 when the count drops below -2.'),
  dev('sur14vT', 'Fab4', '14vT', hardP(14), 'T', 3, 3, 'R', 'H',
    'Surrender 14 v 10 at +3 or higher.'),
  dev('sur15vT', 'Fab4', '15vT', hardP(15), 'T', 0, 0, 'R', 'H',
    'Basic strategy surrenders; hit 15 v 10 instead when the count is negative.'),
  dev('sur15v9', 'Fab4', '15v9', hardP(15), '9', 2, 2, 'R', 'H',
    'Surrender 15 v 9 at +2 or higher.'),
  dev('sur15vA', 'Fab4', '15vA', hardP(15), 'A', 1, -1, 'R', 'H',
    'S17: surrender 15 v ace at +1 or higher. H17: basic strategy already surrenders; hit only below -1.'),
];

export function deviationIndex(d, rules) {
  return withRules(rules).h17 ? d.index.h17 : d.index.s17;
}

/** The correct play for an index entry at true count `tc` (floored internally). */
export function deviationPlay(d, tc, rules) {
  return Math.floor(tc) >= deviationIndex(d, rules) ? d.atOrAbove : d.below;
}

// ---------------------------------------------------------------------------
// Drill generators
// ---------------------------------------------------------------------------

const randomSuit = (rng) => pick(rng, SUITS);
// A card for a chart rank; 'T' becomes a random ten-value rank.
const cardOfRank = (rng, rank) => ({ r: rank === 'T' ? pick(rng, TEN_RANKS) : rank, s: randomSuit(rng) });
const rankOfValue = (v) => (v === 10 ? 'T' : String(v));

// A two-card, ace-free, non-pair hand with the given hard total (5..19).
function hardHand(rng, total) {
  const comps = [];
  for (let a = 2; a <= 10; a++) {
    const b = total - a;
    if (b > a && b <= 10) comps.push([a, b]);
  }
  const [a, b] = pick(rng, comps);
  return shuffle(rng, [cardOfRank(rng, rankOfValue(a)), cardOfRank(rng, rankOfValue(b))]);
}

/** The same total in three cards, none an ace: too late to double or surrender. */
function hardHand3(rng, total) {
  const comps = [];
  for (let a = 2; a <= 10; a++) for (let b = a; b <= 10; b++) {
    const x = total - a - b;
    if (x >= b && x <= 10) comps.push([a, b, x]);
  }
  return shuffle(rng, pick(rng, comps).map((v) => cardOfRank(rng, rankOfValue(v))));
}

/**
 * Running-count drill. Level 1: 4 cards at 1400 ms each … level 10: 26 cards at
 * 350 ms. From level 5 the cards are shown two at a time.
 * → {cards, groups, answer, msPerCard, level}
 */
export function drillRunning(level, rng) {
  const L = clampLevel(level);
  const paired = L >= 5;
  let n = Math.round(4 + (22 * (L - 1)) / 9);
  if (paired && n % 2) n += 1;
  const msPerCard = Math.round(1400 - (1050 * (L - 1)) / 9);
  const cards = makeShoe(1, rng).slice(0, n);
  const groups = [];
  for (let i = 0; i < n; i += paired ? 2 : 1) groups.push(cards.slice(i, i + (paired ? 2 : 1)));
  return { cards, groups, answer: runningCount(cards), msPerCard, level: L };
}

/**
 * The largest |running count| that `cardsSeen` cards dealt from `totalDecks`
 * decks can produce. Each deck has 20 low cards (+1), 20 high cards (-1) and
 * 12 neutral ones, so the count is at most one per card dealt, at most the 20
 * per deck that exist, and, deep in the shoe, at most the number of cards
 * still undealt (the dealt part must by then contain cards of the other sign).
 */
export function maxRunningCount(totalDecks, cardsSeen) {
  const total = totalDecks * 52;
  const n = Math.min(total, Math.max(0, cardsSeen));
  return Math.max(0, Math.min(n, 20 * totalDecks, total - n));
}

// A running count a player would actually meet: within 2.5 standard
// deviations of zero for that many cards dealt without replacement.
function plausibleRunning(totalDecks, cardsSeen) {
  const total = totalDecks * 52;
  const sd = Math.sqrt((cardsSeen * (40 / 52) * (total - cardsSeen)) / (total - 1));
  return Math.min(maxRunningCount(totalDecks, cardsSeen), Math.ceil(2.5 * sd));
}

/**
 * True-count conversion drill. Every state is one a real shoe can be in:
 * some cards have been dealt (decks remaining is always less than the shoe),
 * the discard tray (`cardsSeen`) agrees with `decksRemaining` at the drill's
 * `precision`, and the running count is reachable from the cards dealt
 * (see maxRunningCount) and not freakishly large for that depth.
 *
 * Levels 1-2: 2 decks; 1, ½ or 1½ decks left; exact division (level 2 adds negatives).
 * Levels 3-4: 6 decks, whole decks left, exact division (level 4 adds negatives).
 * Levels 5-6: 6 or 8 decks, whole decks, inexact division (level 6 adds negatives).
 * Levels 7-8: 6 or 8 decks, half-deck estimates, awkward counts of either sign.
 * Levels 9-10: 6 or 8 decks, quarter-deck estimates, awkward counts of either sign.
 *
 * The answer is trueCount(running, decksRemaining): floored (see trueCount).
 * → {running, totalDecks, cardsSeen, decksRemaining, decksDealt, precision, answer, options?, level}
 */
export function drillTrue(level, rng) {
  const L = clampLevel(level);
  const precision = L >= 9 ? 0.25 : 0.5;
  let totalDecks;
  let rem;
  if (L <= 2) {
    totalDecks = 2;
    rem = pick(rng, L === 1 ? [1, 1, 0.5] : [1, 1, 0.5, 1.5]);
  } else if (L <= 4) {
    totalDecks = 6;
    rem = randInt(rng, 1, 5);
  } else {
    totalDecks = pick(rng, [6, 8]);
    if (L <= 6) rem = randInt(rng, 2, totalDecks - 1);
    else if (L <= 8) {
      // Half-deck resolution; favour a genuine half so the division is awkward.
      const whole = randInt(rng, 1, totalDecks - 1);
      rem = rng() < 0.7 ? whole + 0.5 : whole;
    } else {
      // Quarter-deck resolution: mostly ¼ and ¾, some halves.
      const whole = randInt(rng, 1, totalDecks - 1);
      const r = rng();
      rem = whole + (r < 0.35 ? 0.25 : r < 0.7 ? -0.25 : r < 0.92 ? 0.5 : 0);
    }
  }

  // The discard tray: the dealt decks, give or take a few cards, but never so
  // far off that the estimate would round to a different number of decks.
  const jitter = precision === 0.25 ? 4 : 8;
  const base = Math.round((totalDecks - rem) * 52);
  let cardsSeen = Math.min(totalDecks * 52 - 1, Math.max(1, base + randInt(rng, -jitter, jitter)));
  if (decksRemainingFromDiscards(totalDecks, cardsSeen, precision) !== rem) cardsSeen = base;
  const decksRemaining = decksRemainingFromDiscards(totalDecks, cardsSeen, precision);

  // Running counts this state can show.
  const bound = plausibleRunning(totalDecks, cardsSeen);
  const negatives = L !== 1 && L !== 3 && L !== 5;
  const exact = L <= 4;
  const hi = exact ? bound : Math.min(bound, 30, Math.floor(8 * decksRemaining));
  const lo = !negatives ? (L === 5 ? 1 : 0) : exact ? -bound : -Math.min(bound, 30, Math.floor(6 * decksRemaining));
  const maxQuotient = L <= 2 ? 5 : 6;
  const all = [];
  for (let r = lo; r <= hi; r++) all.push(r);
  const divides = (r) => Number.isInteger(r / decksRemaining);
  let pool;
  if (exact) pool = all.filter((r) => divides(r) && Math.abs(r / decksRemaining) <= maxQuotient);
  else {
    // Prefer counts that do not divide evenly; fall back to any non-zero one.
    pool = all.filter((r) => !divides(r));
    if (!pool.length) pool = all.filter((r) => r !== 0);
  }
  const running = pool.length ? pick(rng, pool) : 0;

  const answer = trueCount(running, decksRemaining);
  const out = {
    running, totalDecks, cardsSeen, decksRemaining, decksDealt: totalDecks - decksRemaining, precision, answer, level: L,
  };
  if (L <= 4) {
    const opts = new Set([answer]);
    for (const c of shuffle(rng, [answer - 1, answer + 1, answer - 2, answer + 2, running, -answer, answer + 3])) {
      if (opts.size >= 4) break;
      opts.add(c || 0);
    }
    out.options = shuffle(rng, [...opts]);
  }
  return out;
}

/**
 * Deck countdown: a full deck with `removed` cards taken out. Count the rest;
 * a balanced deck sums to 0, so the hidden cards' tags total minus the answer.
 * → {cards, removed, answer}
 */
export function drillDeck(rng, removed = 1) {
  const deck = makeShoe(1, rng);
  const k = Math.min(51, Math.max(0, Math.floor(removed)));
  const gone = deck.slice(0, k);
  const cards = deck.slice(k);
  return { cards, removed: gone, answer: runningCount(cards) };
}

// Cells people most often get wrong; served more often as the level rises.
const TRICKY_HARD = new Set([
  'H8v5', 'H8v6', 'H9v2', 'H9v3', 'H9v7', 'H10v9', 'H10vT', 'H10vA', 'H11vT', 'H11vA',
  'H12v2', 'H12v3', 'H12v4', 'H13v2', 'H14vT', 'H15v7', 'H15v9', 'H15vT', 'H15vA',
  'H16v7', 'H16v8', 'H16v9', 'H16vT', 'H16vA', 'H17vA',
]);

/** Every cell the strategy drill can serve at a level: [{key, kind, row, up, code, weight}]. */
export function strategyCells(level, rules) {
  const L = clampLevel(level);
  const r = withRules(rules);
  const ch = chart(r);
  const boost = 1 + 0.5 * (L - 1);
  const cells = [];
  for (let t = 5; t <= 19; t++) {
    for (const up of UPS) {
      const code = ch.hard[t][up];
      const isSur = code[0] === 'R';
      if (isSur && L < 7) continue; // surrender is introduced at level 7
      const key = `H${t}v${up}`;
      let weight = 1;
      if (isSur || TRICKY_HARD.has(key)) weight = boost;
      else if (t <= 7 || t >= 18) weight = 0.25;
      cells.push({ key, kind: 'hard', row: t, up, code, weight });
    }
  }
  if (L >= 4) {
    for (let t = 13; t <= 20; t++) {
      for (const up of UPS) {
        const code = ch.soft[t][up];
        let weight = 1;
        if (code === 'D' || code === 'Ds' || t === 18) weight = boost;
        else if (t === 20) weight = 0.25;
        cells.push({ key: `S${t}v${up}`, kind: 'soft', row: t, up, code, weight });
      }
    }
  }
  if (L >= 7) {
    for (const rank of ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T']) {
      for (const up of UPS) {
        const code = ch.pairs[rank][up];
        let weight = boost;
        if (rank === 'T' || rank === 'A') weight = 0.25;
        else if (rank === '5') weight = 0.5;
        else if (rank === '8' && !'9TA'.includes(up)) weight = 1;
        cells.push({ key: `P${rank}v${up}`, kind: 'pair', row: rank, up, code, weight });
      }
    }
  }
  return cells;
}

/**
 * Basic-strategy drill. Levels 1-3: hard totals; 4-6: + soft hands; 7+: + pairs
 * and surrender cells. `weights` maps a cell key to a multiplier (e.g. to
 * re-serve missed cells; 0 removes a cell).
 * → {player: [card, card], up: card, answer, code, why, key, kind, level}
 */
export function drillStrategy(level, rng, rules, weights) {
  const L = clampLevel(level);
  const r = withRules(rules);
  const cells = strategyCells(L, r);
  const w = cells.map((c) => {
    const m = weights && weights[c.key] !== undefined ? Number(weights[c.key]) : 1;
    return c.weight * (Number.isFinite(m) && m > 0 ? m : 0);
  });
  let total = w.reduce((a, b) => a + b, 0);
  if (!(total > 0)) { w.fill(1); total = w.length; }
  let x = rng() * total;
  let idx = 0;
  for (; idx < cells.length - 1; idx++) {
    x -= w[idx];
    if (x < 0) break;
  }
  const cell = cells[idx];
  let player;
  if (cell.kind === 'hard') player = hardHand(rng, cell.row);
  else if (cell.kind === 'soft') {
    player = shuffle(rng, [cardOfRank(rng, 'A'), cardOfRank(rng, String(cell.row - 11))]);
  } else player = [cardOfRank(rng, cell.row), cardOfRank(rng, cell.row)];
  const up = cardOfRank(rng, cell.up);
  const bs = basicStrategy(player, up, r);
  return { player, up, answer: bs.action, code: bs.code, why: bs.why, key: bs.key, kind: cell.kind, level: L };
}

/** Index entries served at a level: 3 at level 1, two more per level, Fab 4 from level 7 (if surrender is offered). */
export function deviationPool(level, rules) {
  const L = clampLevel(level);
  const r = withRules(rules);
  const i18 = DEVIATIONS.filter((d) => d.set === 'I18');
  const pool = i18.slice(0, Math.min(i18.length, 1 + 2 * L));
  if (L >= 7 && r.surrender) pool.push(...DEVIATIONS.filter((d) => d.set === 'Fab4'));
  return pool;
}

/**
 * Index-play drill. The true count is drawn within 3 of the index so both sides
 * of every index get practised.
 * → {dev, player: [card, card] | null (insurance), up: card, tc, index, answer,
 *    basic, isDeviation, surrenderAllowed, level}
 * `basic` is the basic-strategy play for the hand; `isDeviation` is true when the
 * count makes the right play differ from it. The Illustrious 18 stand-or-hit plays
 * assume surrender is gone. Where the table offers it and the two-card hand would
 * use it, the hand is dealt as three cards, so the question and the table agree.
 */
export function drillDeviation(level, rng, rules) {
  const L = clampLevel(level);
  const r = withRules(rules);
  const d = pick(rng, deviationPool(L, r));
  const index = deviationIndex(d, r);
  const tc = rng() < 0.5 ? index + randInt(rng, 0, 3) : index - randInt(rng, 1, 3);
  const up = cardOfRank(rng, d.up);
  const answer = deviationPlay(d, tc, r);
  let player = null;
  let basic = 'N';
  if (d.player.kind === 'pair') {
    player = [cardOfRank(rng, d.player.rank), cardOfRank(rng, d.player.rank)];
  } else if (d.player.kind === 'hard') {
    player = hardHand(rng, d.player.total);
    if (d.set === 'I18' && basicStrategy(player, up, r).action === 'R') player = hardHand3(rng, d.player.total);
  }
  if (player) basic = basicStrategy(player, up, r).action;
  return { dev: d, player, up, tc, index, answer, basic, isDeviation: answer !== basic, surrenderAllowed: r.surrender && player?.length === 2, level: L };
}

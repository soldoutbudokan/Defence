// Rikken: the rules, as pure functions over one plain object that can be saved
// and picked up again. House rules are Tirth's (soldoutbudokan/RikkenGame):
// Rik beter only as an overcall, the fourth ace is a bid and not forced, the
// called card must come out the first time its suit is led, no forced trumping,
// and the cards are gathered trick by trick and shuffled the way people do.
//
// Cards are numbers: suit * 13 + rank, suits ♠♥♣♦, rank 0 is a two and 12 an ace.

export const SUITS = ['♠', '♥', '♣', '♦'];
export const SUIT_NAME = ['spades', 'hearts', 'clubs', 'diamonds'];
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
export const suit = (c) => Math.floor(c / 13);
export const rank = (c) => c % 13;
export const isRed = (s) => s === 1 || s === 3;
export const cardName = (c) => RANKS[rank(c)] + SUITS[suit(c)];

// In auction order; a bid's number is its place here. `pays` is what each
// opponent pays, `tricks` what the bidder's side needs.
export const BIDS = [
  { id: 'pass', name: 'Pass' },
  { id: 'rik', name: 'Rik', pair: true, names: true, tricks: 8, says: 'You name trump and call an ace. Whoever holds it is your secret partner.' },
  { id: 'beter', name: 'Rik beter', pair: true, tricks: 8, says: 'A rik with hearts as trump. Only over another bid.' },
  { id: 'troela', name: 'Fourth ace', pair: true, tricks: 8, says: 'You hold three aces. The fourth is your partner, and the first card led makes trump.' },
  { id: 'rik9', name: 'Rik 9', pair: true, names: true, tricks: 9, says: 'A rik that needs nine tricks.' },
  { id: 'rik10', name: 'Rik 10', pair: true, names: true, tricks: 10, says: 'A rik that needs ten tricks.' },
  { id: 'rik11', name: 'Rik 11', pair: true, names: true, tricks: 11, says: 'A rik that needs eleven tricks.' },
  { id: 'rik12', name: 'Rik 12', pair: true, names: true, tricks: 12, says: 'A rik that needs twelve tricks.' },
  { id: 'piek', name: 'Piek', exact: true, tricks: 1, pays: 3, says: 'Alone, no trump: take exactly one trick.' },
  { id: 'misere', name: 'Misère', exact: true, tricks: 0, pays: 5, says: 'Alone, no trump: take no tricks at all.' },
  { id: 'abondance', name: 'Abondance', names: true, tricks: 9, pays: 4, over: 1, says: 'Alone, your trump: take nine tricks or more.' },
  { id: 'open', name: 'Open misère', exact: true, tricks: 0, pays: 8, open: true, says: 'A misère with your hand face up after the first trick.' },
  { id: 'slim', name: 'Solo slim', names: true, tricks: 13, pays: 15, says: 'Alone, your trump: take every trick.' },
];
export const BID = Object.fromEntries(BIDS.map((b, k) => [b.id, k]));
const HEARTS = 1, ACE = 12;
const seats = [0, 1, 2, 3];
const aces = (hand) => hand.filter((c) => rank(c) === ACE).length;
const has = (hand, s) => hand.some((c) => suit(c) === s);

// ------------------------------------------------------------ cards and deal

export const freshDeck = () => seats.flatMap((s) => Array.from({ length: 13 }, (_, i) => s * 13 + 12 - i));
// Alternating colours, high to low.
export const sortHand = (hand) => hand.slice().sort((a, b) => suit(a) - suit(b) || b - a);

function riffle(deck, rng) {
  const cut = 20 + Math.floor(rng() * 13), a = deck.slice(0, cut), b = deck.slice(cut), out = [];
  while (a.length || b.length) out.push(...(rng() * (a.length + b.length) < a.length ? a : b).splice(0, 1 + Math.floor(rng() * 3)));
  return out;
}
// Two sloppy riffles and a cut. Tricks stay in clumps, so hands run richer than from a perfect shuffle.
export function shuffle(deck, rng = Math.random) {
  const d = riffle(riffle(deck, rng), rng), cut = 5 + Math.floor(rng() * (d.length - 10));
  return [...d.slice(cut), ...d.slice(0, cut)];
}
export function deal(deck, dealer) {
  const hands = [[], [], [], []]; let at = 0;
  for (const n of [4, 4, 5]) for (let k = 1; k <= 4; k++) { hands[(dealer + k) % 4].push(...deck.slice(at, at + n)); at += n; }
  return hands.map(sortHand);
}

// ----------------------------------------------------------------- the hand
// phase: bid -> declare (trump and called card) -> play <-> trick -> done; or
// bid -> thrown (everyone passed).

export function newHand({ pile, dealer = 0, no = 1, rng = Math.random } = {}) {
  const dealt = deal(shuffle(pile?.length === 52 ? pile : freshDeck(), rng), dealer);
  const first = (dealer + 1) % 4;
  return { v: 1, no, dealer, dealt, hands: dealt.map((h) => h.slice()), phase: 'bid', turn: first, leader: first,
    bids: [], high: 0, highSeat: -1, passed: [false, false, false, false],
    contract: null, trick: [], tricks: [0, 0, 0, 0], plays: [], won: [], result: null };
}
export function nextHand(g, rng = Math.random) {
  return newHand({ pile: [...g.won.flat(), ...g.trick.map((p) => p.c), ...g.hands.flat()], dealer: (g.dealer + 1) % 4, no: g.no + 1, rng });
}

export function legalBids(g, seat) {
  const out = [0];
  for (let k = g.high + 1; k < BIDS.length; k++) {
    if (k === BID.beter && !g.high) continue;
    if (k === BID.troela && aces(g.dealt[seat]) < 3) continue;
    out.push(k);
  }
  return out;
}

export function bid(g, k) {
  const s = g.turn;
  if (g.phase !== 'bid' || !legalBids(g, s).includes(k)) return g;
  const passed = g.passed.slice(), bids = [...g.bids, { s, k }]; let { high, highSeat } = g;
  if (k) { high = k; highSeat = s; } else passed[s] = true;
  const n = { ...g, bids, passed, high, highSeat }, out = passed.filter(Boolean).length;
  if (out === 4) return { ...n, phase: 'thrown', turn: -1 };
  if (high && out === 3 && !passed[highSeat]) {
    n.turn = highSeat;
    if (BIDS[high].names || high === BID.beter) return { ...n, phase: 'declare' };
    return begin(n, { trump: null });
  }
  let t = (s + 1) % 4; while (passed[t]) t = (t + 1) % 4;
  return { ...n, turn: t };
}

// What a rik may call: an ace of a side suit the bidder lacks, or, holding all
// three, a king, and so on down.
export function callable(hand, trump) {
  for (let r = ACE; r >= 0; r--) {
    const c = seats.filter((s) => s !== trump && !hand.includes(s * 13 + r)).map((s) => s * 13 + r);
    if (c.length) return c;
  }
  return [];
}
export function declare(g, { trump, called = null }) {
  const b = BIDS[g.high];
  if (g.phase !== 'declare') return g;
  if (g.high === BID.beter) trump = HEARTS;
  if (!seats.includes(trump) || (b.pair && !callable(g.dealt[g.highSeat], trump).includes(called))) return g;
  return begin(g, { trump, called: b.pair ? called : null });
}
function begin(g, { trump, called = null }) {
  const d = g.highSeat;
  if (g.high === BID.troela) called = seats.map((s) => s * 13 + ACE).find((c) => !g.dealt[d].includes(c)) ?? null;
  const partner = called == null ? null : g.dealt.findIndex((h) => h.includes(called));
  return { ...g, phase: 'play', turn: g.leader, contract: { k: g.high, by: d, trump, called, partner, out: called == null } };
}

export function legalCards(g, seat = g.turn) {
  const hand = g.hands[seat], c = g.contract, led = g.trick.length ? suit(g.trick[0].c) : null;
  const base = led != null && has(hand, led) ? hand.filter((x) => suit(x) === led) : hand.slice();
  if (c.called != null && !c.out && hand.includes(c.called)) {
    if (led === suit(c.called)) return [c.called];
    if (led == null) return base.filter((x) => suit(x) !== suit(c.called) || x === c.called);
  }
  return base;
}
const beats = (a, b, trump) => (suit(a) === suit(b) ? a > b : suit(a) === trump);
export const ahead = (trick, trump) => trick.reduce((best, p) => (beats(p.c, best.c, trump) ? p : best));

export const sideOf = (c) => (c.partner == null ? [c.by] : [c.by, c.partner]);
export const tricksFor = (g) => sideOf(g.contract).reduce((n, s) => n + g.tricks[s], 0);
const TRICKS = 13;
function decided(g) {
  const b = BIDS[g.contract.k], t = tricksFor(g), gone = g.won.length;
  if (gone === TRICKS) return true;
  if (b.exact) return t > b.tricks;
  if (b.id === 'slim') return t < gone;
  return b.id === 'abondance' && t + TRICKS - gone < b.tricks;    // riks play on: every trick still counts
}
export function score(g) {
  const { k, by } = g.contract, b = BIDS[k], t = tricksFor(g), made = b.exact ? t === b.tricks : t >= b.tricks;
  const v = (made ? 1 : -1) * (b.pair ? (made ? t - 7 : b.tricks - t) : b.pays + (made && b.over ? t - b.tricks : 0));
  const side = sideOf(g.contract);
  return { made, tricks: t, points: seats.map((s) => (side.length === 2 ? (side.includes(s) ? 2 * v : -2 * v) : s === by ? 3 * v : -v)) };
}

// Lays a card. A full trick stays on the table (phase 'trick') until swept.
export function play(g, c) {
  if (g.phase !== 'play' || !legalCards(g).includes(c)) return g;
  const s = g.turn, contract = { ...g.contract };
  if (contract.k === BID.troela && contract.trump == null) contract.trump = suit(c);
  if (c === contract.called) contract.out = true;
  const trick = [...g.trick, { s, c }];
  return { ...g, contract, trick, hands: g.hands.map((h, i) => (i === s ? h.filter((x) => x !== c) : h)), plays: [...g.plays, c],
    turn: trick.length === 4 ? -1 : (s + 1) % 4, phase: trick.length === 4 ? 'trick' : 'play' };
}
export function sweep(g) {
  if (g.phase !== 'trick') return g;
  const w = ahead(g.trick, g.contract.trump).s;
  const n = { ...g, won: [...g.won, g.trick.map((p) => p.c)], tricks: g.tricks.map((t, i) => t + (i === w)), trick: [], leader: w, turn: w, phase: 'play' };
  return decided(n) ? { ...n, phase: 'done', turn: -1, contract: { ...n.contract, out: true }, result: score(n) } : n;
}

// ------------------------------------------------------------ what one sees

// An open misère lies face up once the first trick is in.
export const faceUp = (g) => (g.contract && BIDS[g.contract.k].open && g.won.length > 0 ? g.contract.by : null);
// The partner is known to the pair's silent half from the start, and to
// everyone else once the called card is on the table.
export const knownPartner = (g, seat) => (g.contract && (g.contract.out || g.contract.partner === seat) ? g.contract.partner : null);

// Everything a seat may know, and nothing else. The computer players are given
// this and never the game itself.
export function viewOf(g, seat) {
  const c = g.contract, up = faceUp(g);
  return { seat, dealer: g.dealer, hand: g.dealt[seat].slice(), bids: g.bids.map((b) => b.k), won: g.high,
    contract: c && { k: c.k, by: c.by, trump: c.trump, called: c.called, partner: knownPartner(g, seat) },
    plays: g.plays.slice(), faceUp: up != null && up !== seat ? g.hands[up].slice() : [] };
}

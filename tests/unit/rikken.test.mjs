import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as R from '../../app/js/core/rikken.js';
import { loadBrain, readDeclaration } from '../../app/js/core/rikkenai.js';
import { mulberry32 } from '../../app/js/core/rng.js';

const { BID } = R;
// "AS KS 10H" to numbers.
const cards = (t) => t.split(' ').map((x) => 'SHCD'.indexOf(x.at(-1)) * 13 + R.RANKS.indexOf(x.slice(0, -1)));
const card = (t) => cards(t)[0];
const suitRun = (s, from, to) => R.RANKS.slice(R.RANKS.indexOf(from), R.RANKS.indexOf(to) + 1).map((r) => r + s).join(' ');
// Seat 0 leads (seat 3 deals). Every hand is given in full.
function table(hands) {
  const dealt = hands.map((h) => R.sortHand(cards(h)));
  assert.equal(new Set(dealt.flat()).size, 52); dealt.forEach((h) => assert.equal(h.length, 13));
  return { ...R.newHand({ dealer: 3 }), dealt, hands: dealt.map((h) => h.slice()) };
}
const bids = (g, ...k) => k.reduce((x, y) => { const n = R.bid(x, typeof y === 'string' ? BID[y] : y); assert.notEqual(n, x, `bid ${y} refused`); return n; }, g);
const lay = (g, t) => cards(t).reduce((x, c) => { const n = R.play(x, c); assert.notEqual(n, x, `${R.cardName(c)} refused`); return n.phase === 'trick' ? R.sweep(n) : n; }, g);

const FOUR = [
  `${suitRun('S', '7', 'A')} ${suitRun('H', '2', '6')}`,                 // eight spades, five hearts
  `${suitRun('S', '2', '6')} AH 7H 8H ${suitRun('C', '2', '6')}`,
  `KH QH JH 10H 9H ${suitRun('C', '7', 'A')}`,
  `${suitRun('D', '2', 'A')}`,
];

test('the deal: thirteen each, no card twice, clockwise from the dealer', () => {
  const rng = mulberry32(5); let pile = null, long = 0; const N = 1500;
  for (let i = 0; i < N; i++) {
    const g = R.newHand({ pile, dealer: i % 4, rng });
    assert.equal(new Set(g.dealt.flat()).size, 52); g.dealt.forEach((h) => assert.equal(h.length, 13));
    long += g.dealt.filter((h) => [0, 1, 2, 3].some((s) => h.filter((c) => R.suit(c) === s).length >= 7)).length;
    pile = g.dealt.flat().sort((a, b) => (a % 13) - (b % 13));            // tricks of one rank: well mixed suits
  }
  assert.ok(long / N / 4 < 0.12, 'mixed piles stay ordinary');
  const g = R.newHand({ dealer: 2, rng }); assert.equal(g.turn, 3, 'the seat after the dealer starts');
});

test('the auction: higher only, a pass is final, rik beter never opens, the fourth ace needs three aces', () => {
  let g = table(FOUR);
  assert.deepEqual(R.legalBids(g, 0), [0, 1, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'no rik beter to open, no fourth ace on one ace');
  assert.equal(R.bid(g, BID.beter), g);
  g = bids(g, 'rik', 'beter');
  assert.ok(!R.legalBids(g, 2).includes(BID.rik) && !R.legalBids(g, 2).includes(BID.beter));
  g = bids(g, 0, 0); assert.equal(g.turn, 0, 'round to the one still in');
  g = bids(g, 'rik9'); assert.equal(g.turn, 1);
  g = bids(g, 0); assert.equal(g.phase, 'declare'); assert.equal(g.turn, 0);
  assert.equal(bids(table(FOUR), 0, 0, 0, 0).phase, 'thrown');
  const three = table([`AS AH AC ${suitRun('S', '2', 'J')}`, `QS KS ${suitRun('H', '2', 'Q')}`, `KH ${suitRun('C', '2', 'K')}`, suitRun('D', '2', 'A')]);
  assert.ok(R.legalBids(three, 0).includes(BID.troela)); assert.ok(!R.legalBids(three, 3).includes(BID.troela));
});

test('a rik calls an ace it lacks, or a king when it holds all three side aces', () => {
  const h = cards('AS KS QS JS 10S AH AC 2H 3H 2C 3C 2D 3D');
  assert.deepEqual(R.callable(h, 0), [card('AD')]);
  assert.deepEqual(R.callable(cards('KS QS JS 10S 9S AH AC AD 2H 3H 2C 3C KD'), 0), cards('KH KC'));
  assert.equal(R.declare(bids(table(FOUR), 'rik', 0, 0, 0), { trump: 0, called: card('AS') }).phase, 'declare', 'not trump, not one you hold');
});

test('the called ace comes out the first time its suit is led, and can’t be passed over when its holder leads it', () => {
  let g = R.declare(bids(table(FOUR), 'rik', 0, 0, 0), { trump: 0, called: card('AH') });
  assert.equal(g.contract.partner, 1); assert.equal(R.knownPartner(g, 0), null); assert.equal(R.knownPartner(g, 1), 1, 'the partner knows');
  g = R.play(g, card('2H'));
  assert.deepEqual(R.legalCards(g), [card('AH')]);
  g = R.play(g, card('AH')); assert.equal(R.knownPartner(g, 0), 1, 'now everyone knows');
  let k = R.declare(bids(table(FOUR), 'rik', 0, 0, 0), { trump: 0, called: card('AH') });
  k = R.play(R.play(k, card('7S')), card('6S')); k = R.play(R.play(k, card('7C')), card('2D')); k = R.sweep(k);
  const lead1 = { ...k, turn: 1, leader: 1 };
  assert.ok(R.legalCards(lead1).includes(card('AH')) && !R.legalCards(lead1).includes(card('7H')) && R.legalCards(lead1).includes(card('2C')));
});

test('no forced trumping; the highest trump, else the highest of the suit led, takes it', () => {
  let g = R.declare(bids(table(FOUR), 'rik', 0, 0, 0), { trump: 0, called: card('AD') });
  g = lay(g, '7S 2S'); assert.equal(R.legalCards(g).length, 13, 'out of spades: anything goes');
  g = lay(g, '7C AD'); assert.equal(g.leader, 0); assert.deepEqual(g.tricks, [1, 0, 0, 0]);
  assert.equal(R.ahead([{ s: 0, c: card('AH') }, { s: 1, c: card('2S') }, { s: 2, c: card('KH') }, { s: 3, c: card('3S') }], 0).s, 3);
  assert.equal(R.ahead([{ s: 0, c: card('5H') }, { s: 1, c: card('AS') }, { s: 2, c: card('6H') }, { s: 3, c: card('AD') }], null).s, 2);
});

test('scores: every contract, made and missed, adds up to nothing', () => {
  const at = (k, by, partner, tricks) => R.score({ contract: { k: BID[k], by, partner }, tricks }).points;
  assert.deepEqual(at('rik', 0, 2, [5, 2, 3, 3]), [2, -2, 2, -2]);
  assert.deepEqual(at('rik', 0, 2, [8, 1, 3, 1]), [8, -8, 8, -8]);
  assert.deepEqual(at('rik10', 1, 0, [4, 4, 3, 2]), [-4, -4, 4, 4]);
  assert.deepEqual(at('troela', 0, null, [9, 1, 2, 1]), [6, -2, -2, -2]);
  assert.deepEqual(at('piek', 3, null, [4, 4, 4, 1]), [-3, -3, -3, 9]);
  assert.deepEqual(at('piek', 3, null, [5, 4, 4, 0]), [3, 3, 3, -9]);
  assert.deepEqual(at('misere', 0, null, [1, 0, 0, 0]), [-15, 5, 5, 5]);
  assert.deepEqual(at('abondance', 2, null, [1, 1, 11, 0]), [-6, -6, 18, -6]);
  assert.deepEqual(at('abondance', 2, null, [3, 2, 8, 0]), [4, 4, -12, 4]);
  assert.deepEqual(at('open', 0, null, [0, 5, 4, 4]), [24, -8, -8, -8]);
  assert.deepEqual(at('slim', 0, null, [13, 0, 0, 0]), [45, -15, -15, -15]);
});

test('a hand stops as soon as nothing can change', () => {
  const g = bids(table(FOUR), 'misere', 0, 0, 0); assert.equal(g.phase, 'play', 'no trump to name');
  const n = lay(g, '7S 2S 7C 2D'); assert.equal(n.phase, 'done'); assert.equal(n.result.points[0], -15);
  let s = R.declare(bids(table(FOUR), 'slim', 0, 0, 0), { trump: 0 });
  s = lay(s, 'AS 2S 7C 2D'); assert.equal(s.phase, 'play');
});

test('fourth ace: the first card led makes trump, and the last ace is the partner', () => {
  const g = bids(table([`AS AH AC ${suitRun('S', '2', 'J')}`, `QS KS ${suitRun('H', '2', 'Q')}`, `KH ${suitRun('C', '2', 'K')}`, suitRun('D', '2', 'A')]), 'troela', 0, 0, 0);
  assert.equal(g.contract.called, card('AD')); assert.equal(g.contract.partner, 3); assert.equal(g.contract.trump, null);
  assert.equal(R.play(g, card('AH')).contract.trump, 1);
});

test('an open misère lies face up after the first trick, not before', () => {
  let g = bids(table([`${suitRun('S', '2', '8')} ${suitRun('H', '2', '7')}`, `${suitRun('S', '9', 'A')} ${suitRun('H', '8', 'A')}`, suitRun('C', '2', 'A'), suitRun('D', '2', 'A')]), 'open', 0, 0, 0);
  assert.equal(R.viewOf(g, 1).faceUp.length, 0);
  g = lay(g, '2S 9S 2C 2D'); assert.equal(R.viewOf(g, 1).faceUp.length, 12); assert.equal(R.viewOf(g, 0).faceUp.length, 0);
});

// ------------------------------------------------------------- the players
const read = (n) => readFileSync(new URL('../../app/rikken/' + n, import.meta.url));
const brain = await loadBrain(read('rikken.wasm'), new Uint8Array(read('brain.bin')).buffer);
const step = (g, how) => {
  if (g.phase === 'trick') return R.sweep(g);
  const kind = g.phase === 'bid' ? 'bid' : g.phase, { best } = brain.choose(kind, R.viewOf(g, g.turn), how);
  if (kind === 'bid') return R.bid(g, best); if (kind === 'play') return R.play(g, best);
  const d = readDeclaration(best); return R.declare(g, { trump: d.trump, called: R.BIDS[g.high].pair ? R.callable(g.dealt[g.turn], d.trump).find((c) => R.suit(c) === d.suit) : null });
};

test('the players only ever make legal choices, through whole hands', () => {
  const rng = mulberry32(11); let g = R.newHand({ rng }), done = 0;
  while (done < 60) {
    if (g.phase === 'done' || g.phase === 'thrown') {
      if (g.result) { assert.equal(g.result.points.reduce((a, b) => a + b, 0), 0); assert.equal(g.won.flat().length + g.hands.flat().length, 52); }
      done++; g = R.nextHand(g, rng); continue;
    }
    const n = step(g, { samples: done < 6 ? 24 : 0, deals: 40, ms: 1e9 }); assert.notEqual(n, g, `refused in ${g.phase}`); g = n;
  }
});

test('a player’s choice does not depend on cards it can’t see', () => {
  const rng = mulberry32(4); let g = R.newHand({ rng }), checked = 0;
  while (checked < 14) {
    if (g.phase === 'done' || g.phase === 'thrown') { g = R.nextHand(g, rng); continue; }
    if (g.phase !== 'trick' && !(g.phase === 'play' && R.legalCards(g).length === 1)) {
      // The same position with the hidden cards dealt round differently looks the same from here...
      const s = g.turn, others = [0, 1, 2, 3].filter((x) => x !== s), pool = others.flatMap((x) => g.hands[x]).sort(() => rng() - 0.5);
      const hands = g.hands.map((h, x) => (x === s ? h : pool.splice(0, h.length))), dealt = hands.map((h, x) => [...h, ...g.dealt[x].filter((c) => g.plays.includes(c))]);
      const was = R.viewOf(g, s), swapped = R.viewOf({ ...g, hands, dealt: dealt.map((h, x) => (x === s ? g.dealt[s] : h)) }, s);
      if (R.faceUp(g) == null) {
        assert.deepEqual(swapped, was);
        // ...and gets the same answer, given the same dice.
        const kind = g.phase; brain.seed(9); const a = brain.choose(kind, was, { samples: 16, deals: 24, ms: 1e9 }); brain.seed(9); const b = brain.choose(kind, swapped, { samples: 16, deals: 24, ms: 1e9 });
        assert.deepEqual(a, b); checked++;
      }
    }
    g = step(g, { samples: 0 });
  }
});

test('the hidden partner is not in the view', () => {
  const g = R.declare(bids(table(FOUR), 'rik', 0, 0, 0), { trump: 0, called: card('AH') });
  for (const s of [0, 2, 3]) { const v = R.viewOf(g, s); assert.equal(v.contract.partner, null); assert.ok(!JSON.stringify(v).includes('dealt')); }
  assert.equal(R.viewOf(g, 1).contract.partner, 1);
});

test('it takes a sure thing: the last trump draws, a cold slam is bid', () => {
  const slam = table([`${suitRun('S', '4', 'A')} AH AC`, `2S 3S ${suitRun('H', '2', 'Q')}`, `KH ${suitRun('C', '2', 'K')}`, suitRun('D', '2', 'A')]);
  const r = brain.choose('bid', R.viewOf(slam, 0), { samples: 60, deals: 60, ms: 1e9 });
  assert.ok(r.best >= BID.rik10, 'thirteen sure tricks are worth a high bid: ' + R.BIDS[r.best].name);
});

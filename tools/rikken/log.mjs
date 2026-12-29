// New AI against the old "hardest" (RikkenGame), same table: every deal twice, seats swapped.
// Needs a clone of RikkenGame: OLD=/path/to/RikkenGame (default: beside this repo).
// node vsold.mjs deals seed pack samples ms [oldskill]
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as R from '../../app/js/core/rikken.js';
import { readDeclaration } from '../../app/js/core/rikkenai.js';
import { load } from './ai-node.mjs';
import { mulberry32 } from '../../app/js/core/rng.js';
const [,, D, seed, pack, samples, ms, skill = 'hardest'] = process.argv;
const OLD = resolve(process.env.OLD || new URL('../../../RikkenGame', import.meta.url).pathname);
const { loadAI } = await import(pathToFileURL(OLD + '/ai-bench/harness.mjs').href);
const O = loadAI(OLD + '/Rikken.jsx');
const ai = await load(new URL('../../app/rikken/rikken.wasm', import.meta.url), pack); ai.seed(Number(seed) * 77 + 1);
const rng = mulberry32(Number(seed) * 9973 + 5);
const S = 'SHCD'; const oc = (c) => ({ s: S[R.suit(c)], r: R.rank(c) + 2, id: S[R.suit(c)] + (R.rank(c) + 2) }); const nc = (c) => S.indexOf(c.s) * 13 + c.r - 2;
const KEYS = ['pass', ...O.RULES.contracts.map((c) => c.key)]; const opt = { samples: Number(samples), ms: Number(ms) };
let tNew = 0, nNew = 0, tOld = 0, nOld = 0, worst = 0;
function oldGame(g) { const c = g.contract, played = [{}, {}, {}, {}], voids = [{}, {}, {}, {}], ids = new Set(); 
  let lead = (g.dealer + 1) % 4; const all = [...g.won, g.trick.map((p) => p.c)]; all.forEach((t) => { t.forEach((x, i) => { const s = (lead + i) % 4, z = S[R.suit(x)]; ids.add(oc(x).id); played[s][z] = (played[s][z] || 0) + 1; if (R.suit(x) !== R.suit(t[0])) voids[s][S[R.suit(t[0])]] = true; }); if (t.length === 4) lead = R.ahead(t.map((x, i) => ({ s: (lead + i) % 4, c: x })), trumpAt(c, t, g)).s; });
  const trump = c.trump == null ? null : S[c.trump];
  return { hands: g.hands.map((h) => h.map(oc)), trick: g.trick.map((p) => ({ seat: p.s, card: oc(p.c) })), trump, contract: { key: KEYS[c.k], declarer: c.by, trump, called: c.called == null ? null : oc(c.called), partner: c.partner, revealed: c.out, soloTroela: KEYS[c.k] === 'troela' && c.called == null }, playedIds: ids, aiSkill: skill, tricksBySeat: g.tricks, voids, playedCount: played, openHand: R.faceUp(g) }; }
const trumpAt = (c) => c.trump;
let LOG;
function playOut(deck, dealer, isNew) { LOG = { b: [], p: [], t: -1 };
  let g = R.newHand({ pile: null, dealer }); g = { ...g, dealt: deck.map((h) => h.slice()), hands: deck.map((h) => h.slice()) }; const decl = {};
  while (g.phase !== 'done' && g.phase !== 'thrown') {
    if (g.phase === 'trick') { g = R.sweep(g); continue; }
    const s = g.turn, t0 = performance.now(); let n;
    if (isNew(s)) {
      if (g.phase === 'play') { const L = R.legalCards(g); n = R.play(g, L.length === 1 ? L[0] : ai.choose('play', R.viewOf(g, s), opt).best); if (L.length > 1) { const d = performance.now() - t0; tNew += d; nNew++; worst = Math.max(worst, d); } }
      else if (g.phase === 'bid') n = R.bid(g, ai.choose('bid', R.viewOf(g, s), opt).best);
      else { const d = readDeclaration(ai.choose('declare', R.viewOf(g, s), opt).best); n = R.declare(g, { trump: d.trump, called: R.BIDS[g.high].pair ? R.callable(g.dealt[s], d.trump).find((c) => R.suit(c) === d.suit) : null }); }
    } else if (g.phase === 'play') { n = R.play(g, nc(O.aiChooseCard(s, oldGame(g)))); tOld += performance.now() - t0; nOld++; }
    else if (g.phase === 'bid') { const b = O.aiChooseBid(g.dealt[s].map(oc), g.high ? KEYS[g.high] : null); decl[s] = b; n = R.bid(g, KEYS.indexOf(b.key)); }
    else { const b = decl[s]; n = R.declare(g, { trump: b.trump ? S.indexOf(b.trump) : 1, called: b.called ? nc(b.called) : null }); }
    if (g.phase === 'bid') LOG.b.push(g.high === n.high ? 0 : n.high); if (g.phase === 'declare') LOG.t = n.contract.trump; if (g.phase === 'play') LOG.p.push(n.trick.length ? n.trick.at(-1).c : n.won.at(-1).at(-1)); if (n === g) throw new Error('refused: ' + g.phase + ' seat ' + s + ' new ' + isNew(s)); g = n;
  }
  return g;
}
let pile = null, dealer = 0; const until = Date.now() + Number(D) * 1000;
while (Date.now() < until) { const h = R.newHand({ pile, dealer, rng }), g = playOut(h.dealt, dealer, () => false);
  if (g.contract) { const c = g.contract, hist = LOG; console.log([dealer, ...h.dealt.flatMap((x) => x), hist.b.length, ...hist.b, c.k, c.by, hist.t, c.called == null ? -1 : R.suit(c.called), hist.p.length, ...hist.p].join(' ')); }
  pile = [...g.won.flat(), ...g.hands.flat()]; dealer = (dealer + 1) % 4; }

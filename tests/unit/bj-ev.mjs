// Exact composition-dependent blackjack EV calculator, used ONLY by the tests to
// verify the basic-strategy chart in app/js/core/blackjack.js from first principles.
// It deliberately shares no code with the module under test.
//
// Model
//  - Finite shoe (default 6 decks). Ranks are indexed 1..10 (1 = ace, 10 = any ten-value).
//  - The player's cards and the dealer up-card are removed from the shoe.
//  - Dealer peeks under a ten or an ace: every EV is conditional on the dealer NOT
//    having a natural. That conditioning is applied exactly, both to the dealer's
//    hole card and to the player's own draws (the unseen hole card is known not to
//    be an ace/ten, which slightly shifts what the player can draw).
//  - Player options: stand, hit (then optimal hit/stand), double (one card),
//    split (one split only, no resplit, split aces get one card each, double after
//    split only if `das`), late surrender (-0.5).
//  - Split EV = 2 x EV of one split hand played from a shoe with both pair cards and
//    the up-card removed (the two hands are treated as independent; the standard
//    approximation, error far below the gaps we assert on).

export function makeCalc({ decks = 6, h17 = true } = {}) {
  const dealerMemo = new Map();
  const hsMemo = new Map();

  const freshShoe = () => {
    const c = new Array(11).fill(4 * decks);
    c[0] = 0;
    c[10] = 16 * decks;
    return c;
  };
  const count = (c) => { let n = 0; for (let r = 1; r <= 10; r++) n += c[r]; return n; };

  // Dealer final distribution [17,18,19,20,21,bust] given up-card and the unseen
  // shoe `c` (up-card already removed), conditional on no dealer natural.
  function dealerDist(up, c) {
    const key = up + '|' + c.join(',');
    const hit = dealerMemo.get(key);
    if (hit) return hit;
    const inner = new Map();
    const N0 = count(c);
    // rec: distribution of final outcomes from a dealer hand (hard total counting
    // aces as 1, hasAce) with n cards left; `mk` encodes the multiset drawn so far.
    function rec(hard, hasAce, n, mk) {
      const total = hasAce && hard + 10 <= 21 ? hard + 10 : hard;
      const soft = total !== hard;
      if (total > 21) return BUST;
      if (total >= 18 || (total === 17 && !(soft && h17))) return FINAL[total - 17];
      const m = inner.get(mk);
      if (m) return m;
      const out = new Float64Array(6);
      let pow = 1;
      for (let r = 1; r <= 10; r++, pow *= 23) {
        const k = c[r];
        if (k === 0) continue;
        const p = k / n;
        c[r]--;
        const sub = rec(hard + r, hasAce || r === 1, n - 1, mk + pow);
        c[r]++;
        for (let i = 0; i < 6; i++) out[i] += p * sub[i];
      }
      inner.set(mk, out);
      return out;
    }
    const out = new Float64Array(6);
    const forbidden = up === 1 ? 10 : up === 10 ? 1 : 0;
    const denom = N0 - (forbidden ? c[forbidden] : 0);
    let pow = 1;
    for (let r = 1; r <= 10; r++, pow *= 23) {
      if (r === forbidden || c[r] === 0) continue;
      const p = c[r] / denom;
      c[r]--;
      const sub = rec(up + r, up === 1 || r === 1, N0 - 1, pow);
      c[r]++;
      for (let i = 0; i < 6; i++) out[i] += p * sub[i];
    }
    dealerMemo.set(key, out);
    return out;
  }
  const BUST = Float64Array.of(0, 0, 0, 0, 0, 1);
  const FINAL = [0, 1, 2, 3, 4].map((i) => { const a = new Float64Array(6); a[i] = 1; return a; });

  const best = (hard, hasAce) => (hasAce && hard + 10 <= 21 ? hard + 10 : hard);

  function stand(hard, hasAce, c, up) {
    const t = best(hard, hasAce);
    if (t > 21) return -1;
    const d = dealerDist(up, c);
    let ev = d[5];
    for (let i = 0; i < 5; i++) {
      const dt = 17 + i;
      if (dt < t) ev += d[i]; else if (dt > t) ev -= d[i];
    }
    return ev;
  }

  // Probability that the player's next card is rank r, given the unseen shoe c
  // (which still contains the dealer's hole card) and that the hole card is not
  // the rank that would make a dealer natural.
  function drawProbs(c, up) {
    const N = count(c);
    const f = up === 1 ? 10 : up === 10 ? 1 : 0;
    const p = new Array(11).fill(0);
    if (!f) { for (let r = 1; r <= 10; r++) p[r] = c[r] / N; return p; }
    const cf = c[f];
    for (let r = 1; r <= 10; r++) {
      p[r] = r === f ? cf / (N - 1) : (c[r] * (N - cf - 1)) / ((N - cf) * (N - 1));
    }
    return p;
  }

  // Each of these loops over the next card.
  function overDraws(c, up, fn) {
    const p = drawProbs(c, up);
    let ev = 0;
    for (let r = 1; r <= 10; r++) {
      if (p[r] === 0) continue;
      c[r]--;
      ev += p[r] * fn(r);
      c[r]++;
    }
    return ev;
  }

  function hit(hard, hasAce, c, up) {
    return overDraws(c, up, (r) => hitOrStand(hard + r, hasAce || r === 1, c, up));
  }
  function hitOrStand(hard, hasAce, c, up) {
    if (hard > 21) return -1;
    const key = up + '|' + hard + (hasAce ? 'a' : 'h') + '|' + c.join(',');
    const m = hsMemo.get(key);
    if (m !== undefined) return m;
    const s = stand(hard, hasAce, c, up);
    // Hitting a hard/soft 21 can never help.
    const v = best(hard, hasAce) === 21 ? s : Math.max(s, hit(hard, hasAce, c, up));
    hsMemo.set(key, v);
    return v;
  }
  function double(hard, hasAce, c, up) {
    return 2 * overDraws(c, up, (r) => (hard + r > 21 ? -1 : stand(hard + r, hasAce || r === 1, c, up)));
  }
  function split(rank, c, up, das) {
    // c already has both pair cards and the up-card removed.
    return 2 * overDraws(c, up, (r) => {
      const hard = rank + r;
      const ace = rank === 1 || r === 1;
      if (rank === 1) return stand(hard, true, c, up);
      let v = hitOrStand(hard, ace, c, up);
      if (das) v = Math.max(v, double(hard, ace, c, up));
      return v;
    });
  }

  // EVs for the first decision on a two-card hand [a, b] (ranks 1..10) vs up.
  function evs(a, b, up, { das = true } = {}) {
    const c = freshShoe();
    c[a]--; c[b]--; c[up]--;
    const hard = a + b;
    const ace = a === 1 || b === 1;
    const out = {
      S: stand(hard, ace, c, up),
      H: hit(hard, ace, c, up),
      D: double(hard, ace, c, up),
      R: -0.5,
    };
    if (a === b) out.P = split(a, c, up, das);
    return out;
  }

  // Dealer outcome distribution off a full shoe (only the up-card removed).
  function dealerOutcome(up) {
    const c = freshShoe();
    c[up]--;
    return dealerDist(up, c);
  }

  return { evs, dealerOutcome, decks, h17 };
}

// Two-card, ace-free, non-pair compositions of a hard total with their relative
// frequency in a fresh shoe (ten-values are 4x as common as any other rank).
export function hardCompositions(total) {
  const out = [];
  for (let a = 2; a <= 10; a++) {
    const b = total - a;
    if (b <= a || b > 10) continue;
    out.push({ a, b, w: (a === 10 ? 4 : 1) * (b === 10 ? 4 : 1) });
  }
  return out;
}

export function bestAction(ev, allowed) {
  let bestA = null;
  for (const a of allowed) {
    if (ev[a] === undefined) continue;
    if (bestA === null || ev[a] > ev[bestA]) bestA = a;
  }
  return bestA;
}

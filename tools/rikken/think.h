// Choosing a bid or a card. The seat's own view goes in; hidden hands are dealt
// at random again and again so that they fit everything seen, weighed by how
// likely each deal makes the bids and cards the others actually chose, and each
// choice is played out in all of them. Nobody in a playout sees another hand.
#pragma once
#include "rikken.h"
#ifndef TLS
#define TLS
#endif
struct View {
  int seat, dealer; u64 hand;            // what I was dealt
  int nbid; i8 bidSeat[40], bidKey[40];
  int key, decl, trump, calledSuit;      // key 0 while bidding; trump/calledSuit as named, or -1
  int called;                            // the called card, -1 if none
  int nplay; i8 play[52];                // cards in order (who played them follows from the rules)
  int partner;                           // -1 unless I may know
  u64 faceUp;                            // an open misere hand, once shown (what it holds now)
};
struct Tune { float tBid = 1.2f, eBid = .08f, tPlay = 1.f, ePlay = .2f; int worlds = 160, chain = 10, burn = 120; bool usePlay = true, allBids = true; float mix[3] = {600, 200, 30}, z[3] = {5, 5, 3}; };
static TLS Tune tune;
#ifdef TLS_PTR
static TLS const Brain* Wp;
#define W (*Wp)
#else
static Brain W;
#endif
static TLS Rng R{1};
enum { MAXW = 640 };
static TLS u64 world[MAXW][4]; static TLS float weight[MAXW], cum[MAXW]; static TLS int nworld;
static TLS PlayNet::Act pa; static TLS LowNet::Act la; static TLS BidNet::Act ba; static TLS DeclNet::Act da; static TLS Feats ft;

static float expf_(float x) { // e^x, close enough
  if (x < -40) return 0; if (x > 40) x = 40;
  float k = x * 1.44269504f; int i = (int)(k < 0 ? k - .5f : k + .5f); float r = (k - i) * .69314718f;
  float y = 1 + r * (1 + r * (.5f + r * (.16666667f + r * (.04166667f + r * .008333f))));
  union { float f; int n; } u; u.n = (i + 127) << 23; return y * u.f;
}
static float logf_(float x) { union { float f; u32 n; } u; u.f = x; int e = (int)(u.n >> 23) - 127; u.n = (u.n & 0x7fffff) | 0x3f800000; float m = u.f, y = (m - 1) / (m + 1), z = y * y; return e * .69314718f + 2 * y * (1 + z * (.3333333f + z * (.2f + z * (.1428571f + z * .1111f)))); }

static const float* playQ(const Game& g, int s, u64 L) { playFeats(g, s, ft, L); if (lowKey(g.key)) { W.low.fwd(ft, la); return la.o; } W.play.fwd(ft, pa); return pa.o; }
static int bestCard(const Game& g, int s, u64 L) { if (!(L & (L - 1))) return low(L); const float* o = playQ(g, s, L); return argmax(o, L, [&](int c) { return ft.card(c); }); }
static float chance(const float* o, const int* idx, int n, int chosen, float T, float eps) {
  float mx = -1e9f; for (int i = 0; i < n; i++) if (o[idx[i]] > mx) mx = o[idx[i]];
  float sum = 0, me = 0; for (int i = 0; i < n; i++) { float p = expf_((o[idx[i]] - mx) * PTS / T); sum += p; if (idx[i] == chosen) me = p; }
  return (1 - eps) * me / sum + eps / n;
}
static void declareBest(Game& g, int key, int d) {
  int trump = -1, cs = -1;
  if (namesTrump(key) || key == BETER) {
    declFeats(g, d, key, ft); W.decl.fwd(ft, da); u32 L = declLegal(g.hand[d], key, ft);
    int b = argmax(da.o, L, [](int c) { return c; }); int inv[4]; for (int i = 0; i < 4; i++) inv[ft.slot[i]] = i; trump = inv[b >> 2]; cs = inv[b & 3];
  }
  setContract(g, key, d, trump, cs);
}
static int finishPlay(Game& g, int me) { bool end = decided(g); while (!end) { u64 L = legalCards(g, g.turn); end = playCard(g, bestCard(g, g.turn, L)); } int d[4]; score(g, d); return d[me]; }
static int finishAuction(Game& g, int r, int me) {
  while (!r) { bidFeats(g, g.turn, ft); W.bid.fwd(ft, ba); r = makeBid(g, argmax(ba.o, legalBids(g, g.turn), [](int c) { return c; })); }
  if (r == 2) return 0;
  declareBest(g, g.high, g.highSeat); return finishPlay(g, me);
}
// Log-chance that `s`, dealt h, would have bid the way it did.
static float bidLik(const View& v, const u64* deal, u32 seats) {
  Game g; for (int i = 0; i < 4; i++) g.hand[i] = deal[i]; startAuction(g, v.dealer); float l = 0;
  for (int i = 0; i < v.nbid; i++) {
    int s = g.turn, k = v.bidKey[i];
    if (seats >> s & 1) {
      u32 L = legalBids(g, s); if (!(L >> k & 1)) return -1e9f;
      if (L & (L - 1)) { bidFeats(g, s, ft); W.bid.fwd(ft, ba); int ix[13], n = 0; for (int j = 0; j < 13; j++) if (L >> j & 1) ix[n++] = j; l += logf_(chance(ba.o, ix, n, k, tune.tBid, tune.eBid)); }
    }
    makeBid(g, k);
  }
  if (v.key && (seats >> v.decl & 1) && (namesTrump(v.key) || v.key == BETER)) {
    declFeats(g, v.decl, v.key, ft); u32 L = declLegal(deal[v.decl], v.key, ft);
    int a = pairKey(v.key) ? ft.slot[v.trump] * 4 + ft.slot[v.calledSuit] : ft.slot[v.trump] * 5; if (!(L >> a & 1)) return -1e9f;
    W.decl.fwd(ft, da); int ix[16], n = 0; for (int j = 0; j < 16; j++) if (L >> j & 1) ix[n++] = j; l += logf_(chance(da.o, ix, n, a, tune.tBid, tune.eBid));
  }
  return l;
}
// Puts a dealt world back to where the hand stands; the log-chance of the others' cards on the way.
static float replay(const View& v, const u64* deal, Game& g, bool weigh, u32 seats) {
  for (int i = 0; i < 4; i++) g.hand[i] = deal[i]; startAuction(g, v.dealer);
  int r = 0; for (int i = 0; i < v.nbid; i++) r = makeBid(g, v.bidKey[i]);
  if (!v.key) return 0;
  setContract(g, v.key, v.decl, v.trump, v.calledSuit); if (g.called != v.called) return -1e9f;
  float l = 0;
  for (int i = 0; i < v.nplay; i++) {
    int s = g.turn, c = v.play[i]; u64 L = legalCards(g, s); if (!(L & BIT(c))) return -1e9f;
    if (weigh && (seats >> s & 1) && (L & (L - 1))) { const float* o = playQ(g, s, L); int ix[13], n = 0; for (u64 m = L; m; m &= m - 1) ix[n++] = ft.card(low(m)); l += logf_(chance(o, ix, n, ft.card(c), tune.tPlay, tune.ePlay)); }
    playCard(g, c);
  }
  return l;
}

struct Known { u64 fixed[4], bar[4], pool; int need[4]; u32 hidden; };   // bar: cards a seat cannot have been dealt
static void deduce(const View& v, Known& k) {
  const u64 ALL = (1ull << 52) - 1; for (int s = 0; s < 4; s++) k.fixed[s] = k.bar[s] = 0;
  k.fixed[v.seat] = v.hand; k.hidden = 15 & ~(1u << v.seat);
  Game g; for (int i = 0; i < 4; i++) g.hand[i] = ALL; startAuction(g, v.dealer); for (int i = 0; i < v.nbid; i++) makeBid(g, v.bidKey[i]);
  if (v.key) {
    // Follow the cards by the rules alone: who played what, and who ran out of what.
    g.key = v.key; g.decl = v.decl; g.partner = v.partner; g.called = v.called; g.trump = v.trump; g.trumpPending = v.key == TROELA && !v.nplay; g.revealed = true; g.n = 0; g.leader = g.turn = firstSeat(g); g.no = 0; g.key = SLIM;
    if (v.key == TROELA && v.nplay) g.trump = suitOf(v.play[0]);
    bool out = false; u64 seen = 0;
    for (int i = 0; i < v.nplay; i++) {
      int s = g.turn, c = v.play[i]; k.fixed[s] |= BIT(c); seen |= BIT(c); if (c == v.called) out = true;
      if (g.n && suitOf(c) != suitOf(g.trick[0])) k.bar[s] |= SUITM(suitOf(g.trick[0])) & ~k.fixed[s];
      g.trick[g.n++] = c; if (g.n < 4) g.turn = (s + 1) & 3; else { int w = g.mover(winning(g)); g.n = 0; g.leader = g.turn = w; }
    }
    if (v.called >= 0) {
      k.bar[v.decl] |= BIT(v.called);
      if (!out && g.n && suitOf(g.trick[0]) == suitOf(v.called)) for (int i = 0; i < g.n; i++) k.bar[g.mover(i)] |= BIT(v.called);
      if (v.partner >= 0) k.fixed[v.partner] |= BIT(v.called);
      if (v.key == TROELA) k.fixed[v.decl] |= ACES & ~BIT(v.called);
      else for (int r = 12; r > rankOf(v.called); r--) for (int s = 0; s < 4; s++) if (s != v.trump) k.fixed[v.decl] |= BIT(s * 13 + r);
    } else if (v.key == TROELA) k.fixed[v.decl] |= ACES;
    if (v.key == OPEN && v.nplay >= 4 && v.seat != v.decl) { k.fixed[v.decl] |= v.faceUp; k.hidden &= ~(1u << v.decl); }
  }
  for (int i = 0; i < v.nbid; i++) if (v.bidKey[i] == TROELA && !v.key) { /* three aces: left to the weighing */ }
  u64 all = 0; for (int s = 0; s < 4; s++) all |= k.fixed[s]; k.pool = ALL & ~all;
  for (int s = 0; s < 4; s++) k.need[s] = 13 - popc(k.fixed[s]);
}
// One deal that fits: hardest-to-place cards first, seats drawn by how much room they have.
static bool dealWorld(const Known& k, u64* d) {
  for (int tries = 0; tries < 60; tries++) {
    int left[4]; for (int s = 0; s < 4; s++) { d[s] = k.fixed[s]; left[s] = k.need[s]; }
    u8 c[52]; int n = 0; for (int pass = 1; pass <= 3; pass++) { int a = n; for (u64 m = k.pool; m; m &= m - 1) { int x = low(m), can = 0; for (int s = 0; s < 4; s++) can += left[s] > 0 && !(k.bar[s] & BIT(x)); if (can == pass || (pass == 3 && can > 3) || (pass == 1 && !can)) c[n++] = x; } for (int i = n - 1; i > a; i--) { int j = a + R.below(i - a + 1); u8 t = c[i]; c[i] = c[j]; c[j] = t; } }
    bool ok = true;
    for (int i = 0; i < n && ok; i++) { int tot = 0; for (int s = 0; s < 4; s++) if (!(k.bar[s] & BIT(c[i]))) tot += left[s]; if (!tot) { ok = false; break; } int x = R.below(tot), s = 0; for (;; s++) { if (k.bar[s] & BIT(c[i])) continue; if (x < left[s]) break; x -= left[s]; } d[s] |= BIT(c[i]); left[s]--; }
    if (ok) return true;
  }
  return false;
}
static int nth(u64 m, int n) { while (n--) m &= m - 1; return low(m); }
// Fills world[]/weight[] with deals drawn in proportion to how well they explain the bidding, then weighed by the play.
static void imagine(const View& v, int want) {
  Known k; deduce(v, k); nworld = 0; if (want > MAXW) want = MAXW;
  u32 hid = 0; for (int s = 0; s < 4; s++) if (k.hidden >> s & 1) hid |= 1u << s;
  int free_ = popc(k.pool); int chains = 4, per = (want + chains - 1) / chains;
  float best = -1e30f;
  for (int ch = 0; ch < chains; ch++) {
    u64 d[4]; if (!dealWorld(k, d)) continue;
    float ls[4]; for (int s = 0; s < 4; s++) ls[s] = hid >> s & 1 ? bidLik(v, d, 1u << s) : 0; // each seat's bids depend on its own cards alone
    int steps = v.nbid && free_ > 1 ? tune.burn : 0, thin = steps ? tune.chain : 0;
    for (int i = 0; i < per; i++) {
      if (!steps) { if (!dealWorld(k, d)) break; }
      else for (int q = 0; q < (i ? thin : steps); q++) {
        int a = R.below(4), b = (a + 1 + R.below(3)) & 3; u64 ma = d[a] & k.pool & ~k.bar[b], mb = d[b] & k.pool & ~k.bar[a]; if (!ma || !mb) continue;
        // One card for one card, or two for two; the way back is as likely as the way there only if the counts match, so correct for them.
        u64 x[4] = {d[0], d[1], d[2], d[3]}; int na = popc(ma), nb = popc(mb); u64 ca = BIT(nth(ma, R.below(na))), cb = BIT(nth(mb, R.below(nb)));
        x[a] ^= ca | cb; x[b] ^= ca | cb;
        float ratio = (float)(na * nb) / (popc(x[a] & k.pool & ~k.bar[b]) * popc(x[b] & k.pool & ~k.bar[a]));
        float la_ = hid >> a & 1 ? bidLik(v, x, 1u << a) : 0, lb_ = hid >> b & 1 ? bidLik(v, x, 1u << b) : 0, l = ls[a] + ls[b], l2 = la_ + lb_; if (l2 < -1e8f && l > -1e8f) continue;
        if (l < -1e8f || l2 >= l + 20 || R.unit() < ratio * expf_(l2 - l)) { d[a] = x[a]; d[b] = x[b]; ls[a] = la_; ls[b] = lb_; }
      }
      Game g; float w = replay(v, d, g, tune.usePlay && v.nplay > 0, hid); if (w < -1e8f) continue;
      if (w > best) best = w; for (int s = 0; s < 4; s++) world[nworld][s] = d[s]; weight[nworld++] = w;
    }
  }
  for (int i = 0; i < nworld; i++) weight[i] = expf_(weight[i] - best);
}
static float ess() { float a = 0, b = 0; for (int i = 0; i < nworld; i++) { a += weight[i]; b += weight[i] * weight[i]; } return b > 0 ? a * a / b : 0; }

// ------------------------------------------------ one decision, in instalments
static TLS View V; static TLS int cand[64], ncand, alive, done, order_[MAXW]; static TLS double tot[64]; static TLS double tw; static TLS int drawn[MAXW], ndraw;
static void resample(int n) { // systematic: every draw then counts the same
  float s = 0; for (int i = 0; i < nworld; i++) { s += weight[i]; cum[i] = s; }
  float u = R.unit() / n; int j = 0; ndraw = 0; for (int i = 0; i < n && nworld; i++) { float x = (u + (float)i / n) * s; while (j < nworld - 1 && cum[j] < x) j++; drawn[ndraw++] = j; }
  for (int i = ndraw - 1; i > 0; i--) { int q = R.below(i + 1), t = drawn[i]; drawn[i] = drawn[q]; drawn[q] = t; }
}
// kind 0 bid, 1 declare, 2 card
static TLS int kind;
static float tryIn(const u64* d, int c) {
  Game g; replay(V, d, g, false, 0);
  if (kind == 0) { int r = makeBid(g, c); return finishAuction(g, r, V.seat); }
  if (kind == 1) { setContract(g, V.key, V.seat, c >> 2, pairKey(V.key) ? c & 3 : -1); return finishPlay(g, V.seat); }
  if (playCard(g, c)) { int s[4]; score(g, s); return s[V.seat]; }
  return finishPlay(g, V.seat);
}
static void mySeat(Game& g) { // the position as I see it: other hands stay empty
  u64 d[4] = {0, 0, 0, 0}; for (int i = 0; i < 4; i++) g.hand[i] = d[i]; g.hand[V.seat] = V.hand; startAuction(g, V.dealer);
  for (int i = 0; i < V.nbid; i++) makeBid(g, V.bidKey[i]); if (!V.key || kind == 1) return;
  g.key = V.key; g.decl = V.decl; g.trump = V.trump; g.called = V.called; g.trumpPending = V.key == TROELA; g.revealed = V.called < 0;
  g.partner = V.called < 0 ? -1 : V.partner >= 0 ? V.partner : (V.seat + ((((V.decl - V.seat) & 3) == 1) ? 2 : 1)) & 3; // unknown: a stand-in the networks never look at
  g.n = 0; g.leader = g.turn = firstSeat(g); g.no = 0;
  for (int i = 0; i < V.nplay; i++) { int key = g.key; g.key = RIK; g.hand[g.turn] |= BIT(V.play[i]); playCard(g, V.play[i]); g.key = key; }
  if (V.key == OPEN && V.nplay >= 4 && V.seat != V.decl) g.hand[V.decl] = V.faceUp;
}
static TLS float prior[64]; static TLS bool wide = false; // wide: weigh every option evenly, to judge a choice already made
static TLS float got[64][MAXW];
static int thinkStart(int k) {
  kind = k; Game g; mySeat(g); ncand = 0; const float* o; float mx = -1e9f; float q[64];
  if (k == 0) { bidFeats(g, V.seat, ft); W.bid.fwd(ft, ba); u32 L = legalBids(g, V.seat); for (int i = 0; i < 13; i++) if (L >> i & 1) { q[ncand] = ba.o[i]; cand[ncand++] = i; } }
  else if (k == 1) { declFeats(g, V.seat, V.key, ft); W.decl.fwd(ft, da); u32 L = declLegal(V.hand, V.key, ft); int inv[4]; for (int i = 0; i < 4; i++) inv[ft.slot[i]] = i; for (int i = 0; i < 16; i++) if (L >> i & 1) { q[ncand] = da.o[i]; cand[ncand++] = inv[i >> 2] * 4 + (pairKey(V.key) ? inv[i & 3] : 0); } }
  else { u64 L = legalCards(g, V.seat); o = playQ(g, V.seat, L); for (u64 m = L; m; m &= m - 1) { q[ncand] = o[ft.card(low(m))]; cand[ncand++] = low(m); } }
  for (int i = 1; i < ncand; i++) for (int j = i; j > 0 && q[j] > q[j - 1]; j--) { float t = q[j]; q[j] = q[j - 1]; q[j - 1] = t; int c = cand[j]; cand[j] = cand[j - 1]; cand[j - 1] = c; }
  mx = q[0]; int keep = 0; static const float GAP[3] = {5, 3, 4}; static const int MOST[3] = {5, 6, 8};
  while (keep < ncand && (wide || (k == 0 && tune.allBids) || // the networks have seen too few freak hands to rule a bid out unseen
     (keep < MOST[k] && (mx - q[keep]) * PTS < GAP[k]))) keep++;
  for (int i = 0; i < ncand; i++) { tot[i] = 0; prior[i] = q[i] * PTS; } alive = keep; done = 0; nworld = 0; ndraw = 0;
  return alive;
}
// The network's own opinion counts as tune.mix playouts, until the playouts plainly disagree
// with it: then it is a hand unlike those it learned from, and the playouts win. Bids lean on the
// network hardest: matches showed that playouts alone bid a little worse than it does.
static float worthOf(int i) { float n = (float)done, p = prior[i]; if (n < 1) return p; float d = (float)tot[i] / n - p, t = tune.z[kind], z = d * d * n / (64 * t * t), m = tune.mix[kind] / (1 + z * z); return p + d * n / (n + m); }
static int nplan;
static void thinkWorlds(int samples) { nplan = samples; imagine(V, tune.worlds); resample(samples); }
// Plays out up to n more worlds; false once finished.
static bool thinkMore(int n) {
  while (n-- > 0 && done < ndraw && alive > 1) {
    const u64* d = world[drawn[done]]; for (int i = 0; i < alive; i++) { float x = tryIn(d, cand[i]); tot[i] += x; if (wide) got[i][done] = x; } done++;
    if (!wide && (done == ndraw / 6 || done == ndraw / 3 || done == ndraw * 2 / 3)) { // look harder only at what is still in the running
      float w[64]; for (int i = 0; i < alive; i++) w[i] = worthOf(i);
      for (int i = 1; i < alive; i++) for (int j = i; j > 0 && w[j] > w[j - 1]; j--) { double t = tot[j]; tot[j] = tot[j - 1]; tot[j - 1] = t; int c = cand[j]; cand[j] = cand[j - 1]; cand[j - 1] = c; float p = prior[j]; prior[j] = prior[j - 1]; prior[j - 1] = p; p = w[j]; w[j] = w[j - 1]; w[j - 1] = p; }
      int most = done == ndraw / 6 ? 5 : done == ndraw / 3 ? 3 : 2; if (alive > most) alive = most;
    }
  }
  return done < ndraw && alive > 1;
}
static int thinkBest() { int b = 0; float bv = -1e30f; for (int i = 0; i < alive; i++) { float v = worthOf(i); if (v > bv) { bv = v; b = i; } } return cand[b]; }

// Rikken: rules, what a seat can see, and the networks that choose for it.
// One source for the trainer (native) and the app (WebAssembly), so what is
// measured is what ships. No library calls: it also builds freestanding.
#pragma once
#include <stdint.h>
typedef uint64_t u64; typedef uint32_t u32; typedef int8_t i8; typedef uint8_t u8;

// Cards are suit * 13 + rank, suits S H C D, rank 0 = two .. 12 = ace.
enum { S_ = 0, H_ = 1, C_ = 2, D_ = 3 };
#define BIT(c) (1ull << (c))
#define SUITM(s) (0x1fffull << ((s) * 13))
static inline int suitOf(int c) { return c / 13; }
static inline int rankOf(int c) { return c % 13; }
static inline int popc(u64 x) { return __builtin_popcountll(x); }
static inline int low(u64 x) { return __builtin_ctzll(x); }
static inline int high(u64 x) { return 63 - __builtin_clzll(x); }
static const u64 ACES = BIT(12) | BIT(25) | BIT(38) | BIT(51);

// Contracts in auction order. 0 is pass.
enum { PASS, RIK, BETER, TROELA, RIK9, RIK10, RIK11, RIK12, PIEK, MISERE, ABON, OPEN, SLIM, NKEY };
static const i8 TARGET[NKEY] = {0, 8, 8, 8, 9, 10, 11, 12, 1, 0, 9, 0, 13};
static const i8 VALUE[NKEY] = {0, 0, 0, 0, 0, 0, 0, 0, 3, 5, 4, 8, 15};
static inline bool pairKey(int k) { return k >= RIK && k <= RIK12; }          // plays with a partner
static inline bool lowKey(int k) { return k == PIEK || k == MISERE || k == OPEN; }
static inline bool namesTrump(int k) { return k == RIK || (k >= RIK9 && k <= RIK12) || k == ABON || k == SLIM; }

struct Rng { u64 s; u64 next() { s ^= s << 13; s ^= s >> 7; s ^= s << 17; return s * 0x2545F4914F6CDD1Dull; }
  u32 below(u32 n) { return (u32)(((next() >> 32) * (u64)n) >> 32); }
  float unit() { return (float)(next() >> 40) * (1.0f / 16777216.0f); } };

struct Game {
  u64 hand[4];          // what each seat holds now
  u64 played[4];        // what each seat has played
  u64 led[4];           // of those, the ones it led
  i8 bid[4];            // highest bid made, 0 = none
  bool passed[4];
  i8 dealer, high, highSeat, turn;
  i8 key, decl, partner, called, trump;   // partner/called -1 = none; trump -1 = none (yet)
  bool revealed, trumpPending;
  i8 trick[4]; i8 n, leader, no;          // cards in this trick by order, how many, who led, tricks done
  i8 tricks[4];
  u8 voids[4];                            // suits a seat has shown it is out of
  i8 mover(int k) const { return (i8)((leader + k) & 3); }
};

static inline int firstSeat(const Game& g) { return (g.dealer + 1) & 3; }
static inline void startAuction(Game& g, int dealer) {
  for (int s = 0; s < 4; s++) { g.played[s] = g.led[s] = 0; g.bid[s] = 0; g.passed[s] = false; g.tricks[s] = 0; g.voids[s] = 0; }
  g.dealer = dealer; g.high = 0; g.highSeat = -1; g.turn = firstSeat(g);
  g.key = 0; g.decl = g.partner = g.called = g.trump = -1; g.revealed = true; g.trumpPending = false;
  g.n = 0; g.leader = firstSeat(g); g.no = 0;
}
static inline u32 legalBids(const Game& g, int s) {
  u32 m = 1;
  for (int k = g.high + 1; k < NKEY; k++) {
    if (k == BETER && !g.high) continue;
    if (k == TROELA && popc(g.hand[s] & ACES) < 3) continue;
    m |= 1u << k;
  }
  return m;
}
// 0 = carry on, 1 = someone won it, 2 = everyone passed
static inline int makeBid(Game& g, int k) {
  int s = g.turn;
  if (k == PASS) g.passed[s] = true; else { g.high = k; g.highSeat = s; g.bid[s] = k; }
  int out = 0; for (int i = 0; i < 4; i++) out += g.passed[i];
  if (out == 4) return 2;
  if (g.high && out == 3 && !g.passed[g.highSeat]) return 1;
  int t = (s + 1) & 3; while (g.passed[t]) t = (t + 1) & 3;
  g.turn = t; return 0;
}
// The card a rik calls in suit s: an ace, or the next card down that some side
// suit is missing when the bidder holds all three side aces.
static inline u32 callable(u64 hand, int trump, int* rank) {
  for (int r = 12; r >= 0; r--) {
    u32 m = 0;
    for (int s = 0; s < 4; s++) if (s != trump && !(hand & BIT(s * 13 + r))) m |= 1u << s;
    if (m) { *rank = r; return m; }
  }
  return 0;
}
static inline void setContract(Game& g, int key, int decl, int trump, int calledSuit) {
  g.key = key; g.decl = decl; g.partner = g.called = -1; g.trump = trump; g.revealed = true; g.trumpPending = false;
  if (key == TROELA) {
    g.trump = -1; g.trumpPending = true;
    u64 miss = ACES & ~g.hand[decl];
    if (miss) g.called = low(miss);
  } else if (pairKey(key)) {
    if (key == BETER) g.trump = H_;
    int r = 12; callable(g.hand[decl], g.trump, &r);
    g.called = calledSuit * 13 + r;
  }
  if (g.called >= 0) { g.revealed = false; for (int s = 0; s < 4; s++) if (g.hand[s] & BIT(g.called)) g.partner = s; }
  g.n = 0; g.leader = firstSeat(g); g.turn = g.leader; g.no = 0;
}
static inline u64 legalCards(const Game& g, int s) {
  u64 h = g.hand[s], base = h;
  if (g.n) { u64 f = h & SUITM(suitOf(g.trick[0])); if (f) base = f; }
  if (g.called >= 0 && !g.revealed && (h & BIT(g.called))) {
    int cs = suitOf(g.called);
    if (g.n) { if (suitOf(g.trick[0]) == cs) return BIT(g.called); }
    else return base & (~SUITM(cs) | BIT(g.called));
  }
  return base;
}
static inline bool beats(int c, int b, int trump) {
  int cs = suitOf(c), bs = suitOf(b);
  if (cs == bs) return c > b;
  return cs == trump;
}
static inline int winning(const Game& g) { // order index of the card ahead
  int b = 0; for (int i = 1; i < g.n; i++) if (beats(g.trick[i], g.trick[b], g.trump)) b = i; return b;
}
static inline int declTricks(const Game& g) { return g.tricks[g.decl] + (g.partner >= 0 ? g.tricks[g.partner] : 0); }
static inline bool decided(const Game& g) {
  if (g.no >= 13) return true;
  int d = declTricks(g);
  if (g.key == MISERE || g.key == OPEN) return d > 0;
  if (g.key == PIEK) return d > 1;
  if (g.key == SLIM) return d < g.no;
  if (g.key == ABON) return d + 13 - g.no < 9;
  return false;
}
static inline void score(const Game& g, int* d) {
  int t = declTricks(g), goal = TARGET[g.key];
  bool made = lowKey(g.key) ? t == goal : t >= goal;
  int v = pairKey(g.key) ? (made ? t - 7 : goal - t) : VALUE[g.key] + (made && g.key == ABON ? t - 9 : 0);
  if (!made) v = -v;
  for (int s = 0; s < 4; s++) {
    if (g.partner >= 0) d[s] = (s == g.decl || s == g.partner) ? 2 * v : -2 * v;
    else d[s] = s == g.decl ? 3 * v : -v;
  }
}
// Returns true when that card ended the hand.
static inline bool playCard(Game& g, int c) {
  int s = g.turn;
  g.hand[s] &= ~BIT(c); g.played[s] |= BIT(c);
  if (!g.n) g.led[s] |= BIT(c);
  else if (suitOf(c) != suitOf(g.trick[0])) g.voids[s] |= 1 << suitOf(g.trick[0]);
  if (g.trumpPending) { g.trump = suitOf(c); g.trumpPending = false; }
  if (c == g.called) g.revealed = true;
  g.trick[g.n++] = c;
  if (g.n < 4) { g.turn = (s + 1) & 3; return false; }
  int w = g.mover(winning(g));
  g.tricks[w]++; g.no++; g.n = 0; g.leader = g.turn = w;
  return decided(g);
}

// ------------------------------------------------------------- what is seen
// Suits are renamed before a network sees them (trump first, then the called
// suit, then the seat's own longest), so it learns each idea once, not four times.
static inline void sortSuits(u64 h, int* order, int n) {
  for (int i = 1; i < n; i++) for (int j = i; j > 0; j--) {
    u64 a = (h >> (order[j - 1] * 13)) & 0x1fff, b = (h >> (order[j] * 13)) & 0x1fff;
    int pa = popc(a), pb = popc(b);
    if (pb > pa || (pb == pa && b > a)) { int t = order[j]; order[j] = order[j - 1]; order[j - 1] = t; } else break;
  }
}
struct Feats { int16_t ix[260]; int n; i8 slot[4]; // slot[suit] = renamed suit
  void add(int i) { ix[n++] = i; }
  void cards(int base, u64 m) { while (m) { int c = low(m); m &= m - 1; ix[n++] = base + slot[c / 13] * 13 + c % 13; } }
  int card(int c) const { return slot[c / 13] * 13 + c % 13; } };

enum { NB_IN = 52 + 4 + 4 + 4 * 14 + 13 + 5 + 4 * 14 + 4 * 6, NB_OUT = 13 };
static inline void bidFeats(const Game& g, int s, Feats& f) {
  int o[4] = {0, 1, 2, 3}; u64 h = g.hand[s]; sortSuits(h, o, 4);
  for (int i = 0; i < 4; i++) f.slot[o[i]] = i;
  f.n = 0; int b = 0;
  f.cards(b, h); b += 52;
  f.add(b + f.slot[H_]); b += 4;
  f.add(b + ((s - firstSeat(g)) & 3)); b += 4;
  for (int r = 0; r < 4; r++) { int q = (s + r) & 3; f.add(b + r * 14 + g.bid[q]); if (g.passed[q]) f.add(b + r * 14 + 13); } b += 56;
  f.add(b + g.high); b += 13;
  f.add(b + popc(h & ACES)); b += 5;
  for (int i = 0; i < 4; i++) f.add(b + i * 14 + popc(h & SUITM(o[i]))); b += 56;
  for (int i = 0; i < 4; i++) { int lo = (int)((h >> (o[i] * 13)) & 0x1fff); f.add(b + i * 6 + (lo ? (low(lo) > 4 ? 4 : low(lo)) : 5)); }
}
// Naming trump and calling a card: outputs trump * 4 + called suit (renamed), and
// for the solo contracts trump * 5.
enum { ND_IN = 52 + 4 + 13 + 4 + 3 * 14 + 4 * 14, ND_OUT = 16 };
static inline void declFeats(const Game& g, int s, int key, Feats& f) {
  int o[4] = {0, 1, 2, 3}; u64 h = g.hand[s]; sortSuits(h, o, 4);
  for (int i = 0; i < 4; i++) f.slot[o[i]] = i;
  f.n = 0; int b = 0;
  f.cards(b, h); b += 52;
  f.add(b + f.slot[H_]); b += 4;
  f.add(b + key); b += 13;
  f.add(b + ((s - firstSeat(g)) & 3)); b += 4;
  for (int r = 1; r < 4; r++) f.add(b + (r - 1) * 14 + g.bid[(s + r) & 3]); b += 42;
  for (int i = 0; i < 4; i++) f.add(b + i * 14 + popc(h & SUITM(o[i])));
}
static inline u32 declLegal(u64 hand, int key, const Feats& f) { // over renamed outputs
  u32 m = 0;
  for (int t = 0; t < 4; t++) {
    if (key == BETER && t != H_) continue;
    if (!pairKey(key)) { m |= 1u << (f.slot[t] * 5); continue; }
    int r; u32 c = callable(hand, t, &r);
    for (int s = 0; s < 4; s++) if (c >> s & 1) m |= 1u << (f.slot[t] * 4 + f.slot[s]);
  }
  return m;
}

enum { NP_CARDS = 52 * 16, NP_IN = NP_CARDS + 12 + 13 + 4 + 5 + 4 + 56 + 13 + 4 + 8 + 14 + 56 + 56 + 56, NP_OUT = 52 };
// `mine` is the seat's hand; nothing here may read another seat's cards, except
// a hand that lies face up.
static inline void playFeats(const Game& g, int s, Feats& f, u64 legal) {
  u64 mine = g.hand[s], orig = mine | g.played[s];
  int o[4], n = 0; bool used[4] = {false, false, false, false};
  bool low_ = lowKey(g.key);
  if (g.trump >= 0) { o[n++] = g.trump; used[g.trump] = true; }
  int cs = g.called >= 0 ? suitOf(g.called) : -1;
  if (cs >= 0 && !used[cs]) { o[n++] = cs; used[cs] = true; }
  int st = n; for (int i = 0; i < 4; i++) if (!used[i]) o[n++] = i;
  sortSuits(orig, o + st, 4 - st);
  for (int i = 0; i < 4; i++) f.slot[o[i]] = i;
  f.n = 0; int b = 0;
  u64 all = 0; for (int r = 0; r < 4; r++) all |= g.played[r];
  u64 unseen = ((1ull << 52) - 1) & ~all & ~mine;
  bool faceUp = g.key == OPEN && g.no >= 1;
  f.cards(b, mine); b += 52;
  for (int r = 0; r < 4; r++, b += 52) f.cards(b, g.played[(s + r) & 3]);
  for (int r = 0; r < 4; r++, b += 52) f.cards(b, g.led[(s + r) & 3]);
  for (int i = 0; i < g.n; i++) f.add(b + (((g.mover(i) - s) & 3) - 1) * 52 + f.card(g.trick[i])); b += 156;
  if (faceUp && s != g.decl) f.cards(b, g.hand[g.decl]); b += 52;
  u64 top = 0, ahead = 0;
  for (int i = 0; i < 4; i++) { u64 u = unseen & SUITM(i), m = mine & SUITM(i); if (u) { u64 t = ~((BIT(high(u)) << 1) - 1); m &= t; } top |= m; }
  int win = g.n ? winning(g) : -1;
  if (g.n) for (u64 m = legal; m; m &= m - 1) if (beats(low(m), g.trick[win], g.trump)) ahead |= BIT(low(m));
  f.cards(b, top); b += 52; f.cards(b, ahead); b += 52; f.cards(b, legal); b += 52;
  for (int r = 1; r < 4; r++) for (int i = 0; i < 4; i++) if (g.voids[(s + r) & 3] >> o[i] & 1) f.add(b + (r - 1) * 4 + i); b += 12;
  f.add(b + g.key); b += 13;
  f.add(b + ((g.decl - s) & 3)); b += 4;
  bool know = g.partner >= 0 && (g.revealed || g.partner == s);
  f.add(b + (know ? (g.partner - s) & 3 : 4)); b += 5;
  f.add(b + (g.called < 0 ? 0 : rankOf(g.called) == 12 ? 1 : 2)); if (g.trumpPending) f.add(b + 3); b += 4;
  for (int r = 0; r < 4; r++) f.add(b + r * 14 + g.tricks[(s + r) & 3]); b += 56;
  f.add(b + g.no); b += 13;
  f.add(b + g.n); b += 4;
  if (g.n) {
    int w = g.mover(win); f.add(b + ((w - s) & 3)); // who is ahead, and whose side they are on, if known
    bool me = s == g.decl || s == g.partner, sideKnown = know || g.partner < 0 || w == g.decl;
    bool them = w == g.decl || w == g.partner;
    f.add(b + 4 + (!sideKnown ? 2 : me == them ? 0 : 1));
  } else f.add(b + 7); b += 8;
  f.add(b + (know || g.partner < 0 ? declTricks(g) : g.tricks[g.decl])); b += 14;
  for (int r = 0; r < 4; r++) f.add(b + r * 14 + g.bid[(s + r) & 3]); b += 56;
  for (int i = 0; i < 4; i++) f.add(b + i * 14 + popc(unseen & SUITM(o[i]))); b += 56;
  for (int i = 0; i < 4; i++) f.add(b + i * 14 + popc(mine & SUITM(o[i])));
  (void)low_;
}

// ------------------------------------------------------------------ networks
// Sparse input -> A -> B -> C -> one value for the position plus one per action.
template <int IN, int A, int B, int C, int OUT> struct Net {
  enum { nin = IN, na = A, nb = B, nc = C, nout = OUT };
  alignas(64) float w1[IN][A], b1[A], w2[A][B], b2[B], w3[B][C], b3[C], w4[C][OUT + 16], b4[OUT + 16]; // [OUT] is the shared value
  struct Act { alignas(64) float a[A], b[B], c[C], o[OUT + 16]; };
  void fwd(const Feats& f, Act& t) const {
    for (int j = 0; j < A; j++) t.a[j] = b1[j];
    for (int i = 0; i < f.n; i++) { const float* w = w1[f.ix[i]]; for (int j = 0; j < A; j++) t.a[j] += w[j]; }
    for (int j = 0; j < A; j++) t.a[j] = t.a[j] > 0 ? t.a[j] : 0;
    layer<A, B>(t.a, w2, b2, t.b); layer<B, C>(t.b, w3, b3, t.c);
    for (int j = 0; j < OUT + 16; j++) t.o[j] = b4[j];
    for (int i = 0; i < C; i++) { float x = t.c[i]; if (x == 0) continue; for (int j = 0; j < OUT + 16; j++) t.o[j] += x * w4[i][j]; }
    for (int j = 0; j < OUT; j++) t.o[j] += t.o[OUT];
  }
  template <int M, int N> static void layer(const float* x, const float (*w)[N], const float* b, float* y) {
    for (int j = 0; j < N; j++) y[j] = b[j];
    for (int i = 0; i < M; i++) { float v = x[i]; if (v == 0) continue; const float* r = w[i]; for (int j = 0; j < N; j++) y[j] += v * r[j]; }
    for (int j = 0; j < N; j++) y[j] = y[j] > 0 ? y[j] : 0;
  }
};
typedef Net<NB_IN, 256, 64, 64, NB_OUT> BidNet;
typedef Net<ND_IN, 128, 64, 32, ND_OUT> DeclNet;
typedef Net<NP_IN, 512, 128, 128, NP_OUT> PlayNet;
typedef Net<NP_IN, 256, 128, 64, NP_OUT> LowNet;
struct Brain { BidNet bid; DeclNet decl; PlayNet play; LowNet low; };
#define PTS 8.0f   // network outputs are points / 8

template <class O> static inline int argmax(const float* o, u64 legal, O map) {
  int best = -1; float bv = -1e30f;
  for (u64 m = legal; m; m &= m - 1) { int c = low(m); float v = o[map(c)]; if (v > bv) { bv = v; best = c; } }
  return best;
}

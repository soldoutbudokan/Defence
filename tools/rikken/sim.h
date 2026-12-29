#pragma once
#include "rikken.h"
#include <string.h>
// The table's own deck: gathered trick by trick, two sloppy riffles, one cut, dealt 4-4-5.
struct Table { u8 deck[52]; int dealer; };
static void freshDeck(u8* d) { int k = 0; for (int s = 0; s < 4; s++) for (int r = 12; r >= 0; r--) d[k++] = s * 13 + r; }
static void riffle(u8* d, Rng& R) {
  int cut = 20 + R.below(13); u8 o[52]; int n = 0, i = 0, j = cut;
  while (i < cut || j < 52) {
    int l = cut - i, r = 52 - j; bool A = R.unit() * (l + r) < l; int ch = 1 + R.below(3);
    if (A) for (int k = 0; k < ch && i < cut; k++) o[n++] = d[i++]; else for (int k = 0; k < ch && j < 52; k++) o[n++] = d[j++];
  }
  memcpy(d, o, 52);
}
static void dealOut(Table& T, u64* hand, Rng& R) {
  riffle(T.deck, R); riffle(T.deck, R);
  int cut = 5 + R.below(42); u8 o[52]; for (int i = 0; i < 52; i++) o[i] = T.deck[(i + cut) % 52];
  memcpy(T.deck, o, 52);
  for (int s = 0; s < 4; s++) hand[s] = 0;
  static const int P[3] = {4, 4, 5}; int k = 0;
  for (int p = 0; p < 3; p++) for (int q = 0; q < 4; q++) for (int c = 0; c < P[p]; c++) hand[(T.dealer + 1 + q) & 3] |= BIT(o[k++]);
}
static int pileHand(u8* d, int k, u64 h) { for (int s = 0; s < 4; s++) for (int r = 12; r >= 0; r--) if (h & BIT(s * 13 + r)) d[k++] = s * 13 + r; return k; }

static inline int mapDecl(int key, u32 legal, const float* o, int* called, const Feats& f) { // -> trump suit
  int best = -1; float bv = -1e30f; for (u32 m = legal; m; m &= m - 1) { int i = __builtin_ctz(m); if (o[i] > bv) { bv = o[i]; best = i; } }
  int inv[4]; for (int s = 0; s < 4; s++) inv[f.slot[s]] = s;
  *called = pairKey(key) ? inv[best & 3] : -1; return inv[best >> 2];
}

// Self-play training: every seat plays the current networks, and each choice
// is pulled towards the points that seat went on to score.
#include "sim.h"
#include <thread>
#include <vector>
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <string>
#include <chrono>
#include <barrier>
using namespace std;

template <class N> struct Grad { N g; };
template <class N> struct Sample { Feats f; typename N::Act t; int act; int seat; };

template <class N> static void backward(const N& w, N& g, Sample<N>& s, float target) {
  enum { A = N::na, B = N::nb, C = N::nc, O = N::nout };
  float e = s.t.o[s.act] - target; // d(0.5 e^2)
  alignas(64) float gc[C], gb[B], ga[A];
  g.b4[s.act] += e; g.b4[O] += e;
  for (int i = 0; i < C; i++) { float x = s.t.c[i]; if (x > 0) { g.w4[i][s.act] += e * x; g.w4[i][O] += e * x; gc[i] = e * (w.w4[i][s.act] + w.w4[i][O]); } else gc[i] = 0; }
  for (int j = 0; j < C; j++) g.b3[j] += gc[j];
  for (int i = 0; i < B; i++) { float x = s.t.b[i]; if (x > 0) { float d = 0; for (int j = 0; j < C; j++) { g.w3[i][j] += x * gc[j]; d += w.w3[i][j] * gc[j]; } gb[i] = d; } else gb[i] = 0; }
  for (int j = 0; j < B; j++) g.b2[j] += gb[j];
  for (int i = 0; i < A; i++) { float x = s.t.a[i]; if (x > 0) { float d = 0; for (int j = 0; j < B; j++) { g.w2[i][j] += x * gb[j]; d += w.w2[i][j] * gb[j]; } ga[i] = d; } else ga[i] = 0; }
  for (int j = 0; j < A; j++) g.b1[j] += ga[j];
  for (int k = 0; k < s.f.n; k++) { float* r = g.w1[s.f.ix[k]]; for (int j = 0; j < A; j++) r[j] += ga[j]; }
}

template <class N> static void init(N& n, Rng& R) {
  float* p = (float*)&n; for (size_t i = 0; i < sizeof(N) / 4; i++) p[i] = 0;
  auto fill = [&](float* q, size_t m, float s) { for (size_t i = 0; i < m; i++) { float u = 0; for (int k = 0; k < 6; k++) u += R.unit() - .5f; q[i] = u * 1.41f * s; } };
  fill(&n.w1[0][0], (size_t)N::nin * N::na, 0.08f); fill(&n.w2[0][0], N::na * N::nb, sqrtf(2.f / N::na)); fill(&n.w3[0][0], N::nb * N::nc, sqrtf(2.f / N::nb));
  fill(&n.w4[0][0], N::nc * (N::nout + 16), 0.02f);
}

struct Buf { vector<Sample<BidNet>> b; vector<Sample<DeclNet>> d; vector<Sample<PlayNet>> p; vector<Sample<LowNet>> l; int nb, nd, np, nl; };
struct Knobs { float epsPlay, epsBid, tBid, forced; };

template <class N> static int pick(const N& net, Sample<N>& s, u64 legal, float eps, Rng& R) {
  if (R.unit() < eps) { int k = R.below(popc(legal)); u64 m = legal; while (k--) m &= m - 1; return low(m); }
  int best = low(legal); for (u64 m = legal; m; m &= m - 1) if (s.t.o[low(m)] > s.t.o[best]) best = low(m);
  return best;
}
template <class N> static void playMove(const N& net, vector<Sample<N>>& v, int& n, Game& g, u64 legal, float eps, Rng& R, int& c) {
  if ((int)v.size() <= n) v.resize(n + 256);
  Sample<N>& s = v[n++]; s.seat = g.turn;
  playFeats(g, g.turn, s.f, legal); net.fwd(s.f, s.t);
  u64 ren = 0; int back[52]; for (u64 m = legal; m; m &= m - 1) { int x = low(m), y = s.f.card(x); ren |= BIT(y); back[y] = x; }
  s.act = pick(net, s, ren, eps, R); c = back[s.act];
}

// How promising a hand looks for a contract: only used to choose who declares
// in practice hands, so rare contracts get rehearsed.
static float knack(u64 h, int key, Rng& R) {
  float best = -1e9;
  if (lowKey(key)) {
    float x = 0; for (int s = 0; s < 4; s++) { int m = (h >> (s * 13)) & 0x1fff; int k = 0; for (int r = 0; r < 13; r++) if (m >> r & 1) { float gap = r - 2.2f * k; if (gap > 0) x -= gap; k++; } }
    if (key == PIEK && (h & (ACES | ACES >> 1))) x += 8;
    best = x;
  } else for (int s = 0; s < 4; s++) {
    if (key == BETER && s != H_) continue;
    float x = popc(h & SUITM(s)) * 2.2f; int m = (h >> (s * 13)) & 0x1fff; x += 1.5f * (m >> 12 & 1) + 1.2f * (m >> 11 & 1) + .8f * (m >> 10 & 1);
    x += 2 * popc(h & ACES & ~SUITM(s)) + popc(h & (ACES >> 1) & ~SUITM(s)); if (x > best) best = x;
  }
  return best + R.unit() * 2;
}

static void playHand(const Brain& W, Table& T, Rng& R, const Knobs& K, Buf& B, long* stat) {
  Game g; dealOut(T, g.hand, R); startAuction(g, T.dealer);
  bool forced = R.unit() < K.forced; int nb0 = B.nb, nd0 = B.nd, np0 = B.np, nl0 = B.nl;
  if (forced) {
    static const int keys[16] = {PIEK, PIEK, PIEK, MISERE, MISERE, MISERE, OPEN, OPEN, OPEN, ABON, ABON, SLIM, SLIM, RIK9, RIK11, TROELA};
    int key = keys[R.below(16)], tries = 1 + R.below(12), bs = 0; float bk = -1e9; u64 bh[4];
    for (int t = 0; t < tries; t++) {
      if (t) { u8 save[52]; memcpy(save, T.deck, 52); dealOut(T, g.hand, R); }
      for (int s = 0; s < 4; s++) { if (key == TROELA && popc(g.hand[s] & ACES) < 3) continue; float k = knack(g.hand[s], key, R); if (k > bk) { bk = k; bs = s; memcpy(bh, g.hand, 32); } }
    }
    if (bk < -1e8) key = RIK9, bs = 0; else memcpy(g.hand, bh, 32);
    g.bid[bs] = key; g.high = key; g.highSeat = bs; for (int s = 0; s < 4; s++) g.passed[s] = s != bs;
  } else {
    int r = 0;
    while (!r) {
      if ((int)B.b.size() <= B.nb) B.b.resize(B.nb + 256);
      Sample<BidNet>& s = B.b[B.nb++]; s.seat = g.turn; bidFeats(g, g.turn, s.f); W.bid.fwd(s.f, s.t);
      u32 L = legalBids(g, g.turn);
      if (R.unit() < K.epsBid) { // an odd bid now and then, likelier the closer it was
        float w[13], sum = 0, mx = -1e9; for (int k = 0; k < 13; k++) if (L >> k & 1) mx = fmaxf(mx, s.t.o[k]);
        bool uni = R.unit() < .25f;
        for (int k = 0; k < 13; k++) { w[k] = L >> k & 1 ? (uni ? 1 : expf((s.t.o[k] - mx) * PTS / K.tBid)) : 0; sum += w[k]; }
        float x = R.unit() * sum; int k = 0; while (k < 12 && (x -= w[k]) > 0) k++; while (!(L >> k & 1)) k--; s.act = k;
      } else s.act = pick(W.bid, s, L, 0, R);
      r = makeBid(g, s.act);
    }
    if (r == 2) {
      for (int i = nb0; i < B.nb; i++) B.b[i].seat = 4;
      int k = 0; for (int s = 0; s < 4; s++) k = pileHand(T.deck, k, g.hand[s]);
      for (int i = nb0; i < B.nb; i++) B.b[i].t.o[NB_OUT] = 0; // target slot
      T.dealer = (T.dealer + 1) & 3; stat[0]++; return;
    }
  }
  int key = g.high, d = g.highSeat, trump = -1, called = -1;
  if (namesTrump(key) || key == BETER) {
    if ((int)B.d.size() <= B.nd) B.d.resize(B.nd + 64);
    Sample<DeclNet>& s = B.d[B.nd++]; s.seat = d; declFeats(g, d, key, s.f); W.decl.fwd(s.f, s.t);
    s.act = pick(W.decl, s, declLegal(g.hand[d], key, s.f), K.epsPlay * 2, R);
    int inv[4]; for (int i = 0; i < 4; i++) inv[s.f.slot[i]] = i; trump = inv[s.act >> 2]; called = inv[s.act & 3];
  }
  setContract(g, key, d, trump, called);
  u8 pile[52]; int np = 0; bool end = false;
  while (!end) {
    u64 L = legalCards(g, g.turn); int c;
    if (popc(L) == 1) c = low(L);
    else if (lowKey(key)) playMove(W.low, B.l, B.nl, g, L, K.epsPlay, R, c);
    else playMove(W.play, B.p, B.np, g, L, K.epsPlay, R, c);
    pile[np++] = c; end = playCard(g, c);
  }
  int del[5]; score(g, del); del[4] = 0;
  auto put = [&](auto& v, int a, int b) { for (int i = a; i < b; i++) v[i].act |= (del[v[i].seat] + 128) << 8; }; // target rides along
  put(B.b, nb0, B.nb); put(B.d, nd0, B.nd); put(B.p, np0, B.np); put(B.l, nl0, B.nl);
  for (int s = 0; s < 4; s++) np = pileHand(pile, np, g.hand[s]);
  memcpy(T.deck, pile, 52); T.dealer = (T.dealer + 1) & 3; stat[0]++;
  if (!forced) { stat[key]++; stat[16 + key] += del[d] > 0; stat[32 + key] += del[d]; }
}

struct Opt { vector<float> m, v; long t = 0; };
static void adam(float* w, float* e, float* const* g, int T, float* m, float* v, size_t a, size_t b, float lr, float c1, float c2, float inv, float ema) {
  for (size_t i = a; i < b; i++) {
    float x = 0; for (int t = 0; t < T; t++) { x += g[t][i]; g[t][i] = 0; }
    x *= inv; m[i] = .9f * m[i] + .1f * x; v[i] = .999f * v[i] + .001f * x * x;
    w[i] -= lr * (m[i] * c1) / (sqrtf(v[i] * c2) + 1e-6f); e[i] += ema * (w[i] - e[i]);
  }
}

int main(int argc, char** argv) {
  const char* out = argv[1]; double hours = atof(argv[2]); const char* in = argc > 3 ? argv[3] : nullptr; float lr0 = argc > 4 ? atof(argv[4]) : 1e-3f;
  int TH = argc > 5 ? atoi(argv[5]) : 4; int HPT = argc > 6 ? atoi(argv[6]) : 32;
  Rng R{88172645463325252ull ^ (u64)time(0) << 20};
  Brain* W = new Brain, *E = new Brain; init(W->bid, R); init(W->decl, R); init(W->play, R); init(W->low, R);
  if (in) { FILE* f = fopen(in, "rb"); if (!f || fread(W, sizeof(Brain), 1, f) != 1) return 1; fclose(f); }
  memcpy(E, W, sizeof(Brain));
  size_t P = sizeof(Brain) / 4; float* m = (float*)calloc(P, 4), *v = (float*)calloc(P, 4);
  vector<Brain*> G(TH); vector<Buf*> B(TH); vector<Table> T(TH); vector<Rng> RR(TH);
  vector<array<long, 64>> st(TH);
  for (int i = 0; i < TH; i++) { G[i] = new Brain; memset(G[i], 0, sizeof(Brain)); B[i] = new Buf; freshDeck(T[i].deck); T[i].dealer = i & 3; RR[i].s = R.next() | 1; st[i].fill(0); }
  auto t0 = chrono::steady_clock::now(); auto el = [&] { return chrono::duration<double>(chrono::steady_clock::now() - t0).count(); };
  long step = 0; bool stop = false; float frac = 0; double nextLog = 60; Knobs K; float lr = lr0; vector<int> cnt(TH); float invN = 1, c1, c2;
  vector<array<double, 8>> loss(TH); for (auto& l : loss) l.fill(0);
  auto setK = [&] { frac = el() / (hours * 3600); lr = lr0 * (frac < .5f ? 1 : powf(.02f, (frac - .5f) * 2)); float a = frac < .15f ? 1 : frac < .7f ? .5f : .2f; K = {.05f * a, .20f * a, 3.0f, .22f}; };
  setK();
  size_t offB = 0, offD = offsetof(Brain, decl) / 4, offP = offsetof(Brain, play) / 4, offL = offsetof(Brain, low) / 4; size_t off[5] = {offB, offD, offP, offL, P}; float inv[4];
  vector<array<int, 4>> ns(TH);
  barrier b1(TH, [&]() noexcept { for (int k = 0; k < 4; k++) { int n = 0; for (auto& x : ns) n += x[k]; inv[k] = n ? 1.0f / n : 0; } step++; c1 = 1 / (1 - powf(.9f, step)); c2 = 1 / (1 - powf(.999f, step)); });
  barrier b2(TH, [&]() noexcept {
    double t = el(); setK(); stop = t > hours * 3600;
    if (t > nextLog || stop) {
      nextLog = t + 300; long s[64] = {0}; for (auto& x : st) for (int i = 0; i < 64; i++) { s[i] += x[i]; x[i] = 0; } double l[8] = {0}; for (auto& x : loss) { for (int i = 0; i < 8; i++) l[i] += x[i]; x.fill(0); }
      printf("%.2fh step %ld hands %ld lr %.1e loss bid %.3f decl %.3f play %.3f low %.3f |", t / 3600, step, s[0], lr, l[0] / l[1], l[2] / l[3], l[4] / l[5], l[6] / l[7]);
      static const char* nm[13] = {"", "rik", "bet", "4th", "r9", "r10", "r11", "r12", "piek", "mis", "abo", "open", "slim"};
      for (int k = 1; k < 13; k++) if (s[k]) printf(" %s %.1f%% %.0f%% %.1f", nm[k], 100. * s[k] / s[0], 100. * s[16 + k] / s[k], (double)s[32 + k] / s[k]);
      printf("\n"); fflush(stdout);
      FILE* f = fopen((string(out) + ".tmp").c_str(), "wb"); fwrite(E, sizeof(Brain), 1, f); fclose(f); rename((string(out) + ".tmp").c_str(), out);
    }
  });
  auto work = [&](int id) {
    while (!stop) {
      Buf& b = *B[id]; b.nb = b.nd = b.np = b.nl = 0;
      for (int h = 0; h < HPT; h++) playHand(*W, T[id], RR[id], K, b, st[id].data());
      auto bk = [&](auto& v, int n, auto& w, auto& g, int li) { for (int i = 0; i < n; i++) { auto& s = v[i]; float y; if (s.seat == 4) y = 0; else { y = ((s.act >> 8) - 128) / PTS; s.act &= 255; } float e = s.t.o[s.act] - y; loss[id][li] += e * e; loss[id][li + 1]++; backward(w, g, s, y); } };
      bk(b.b, b.nb, W->bid, G[id]->bid, 0); bk(b.d, b.nd, W->decl, G[id]->decl, 2); bk(b.p, b.np, W->play, G[id]->play, 4); bk(b.l, b.nl, W->low, G[id]->low, 6);
      ns[id] = {b.nb, b.nd, b.np, b.nl};
      b1.arrive_and_wait();
      vector<float*> gp; for (auto* g : G) gp.push_back((float*)g);
      float ema = 1.0f / min<long>(step, 4000);
      for (int k = 0; k < 4; k++) { size_t a = off[k], len = off[k + 1] - off[k]; size_t x = a + len * id / TH, y = a + len * (id + 1) / TH; if (inv[k] > 0) adam((float*)W, (float*)E, gp.data(), TH, m, v, x, y, lr, c1, c2, inv[k], ema); }
      b2.arrive_and_wait();
    }
  };
  vector<thread> th; for (int i = 0; i < TH; i++) th.emplace_back(work, i); for (auto& t : th) t.join();
}

// Two settings at one table, each deal played twice with the seats swapped.
#define TLS thread_local
#define TLS_PTR
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string>
#include <thread>
#include <vector>
#include <mutex>
#include <map>
#include "sim.h"
#include "think.h"
using namespace std;
struct Side { string brain; int samples = 0, bidSamples = 0; Tune t; float mix = 0; };
static map<string, Brain*> brains;
static Side parse(const char* a) { Side s; string x = a; size_t p; vector<string> v; while ((p = x.find(',')) != string::npos) { v.push_back(x.substr(0, p)); x = x.substr(p + 1); } v.push_back(x); s.brain = v[0];
  for (size_t i = 1; i < v.size(); i++) { string k = v[i].substr(0, v[i].find('=')); float f = atof(v[i].c_str() + k.size() + 1); if (k == "n") s.samples = f; if (k == "b") s.bidSamples = f; if (k == "w") s.t.worlds = f; if (k == "tp") s.t.tPlay = f; if (k == "ep") s.t.ePlay = f; if (k == "tb") s.t.tBid = f; if (k == "eb") s.t.eBid = f; if (k == "up") s.t.usePlay = f; if (k == "ch") s.t.chain = f; if (k == "burn") s.t.burn = f; if (k == "mix") s.mix = f; if (k == "ab") s.t.allBids = f; if (k == "mb") s.t.mix[0] = f; if (k == "zb") s.t.z[0] = f; if (k == "mp") s.t.mix[2] = f; if (k == "zp") s.t.z[2] = f; }
  if (!brains.count(s.brain)) { Brain* b = new Brain; FILE* f = fopen(s.brain.c_str(), "rb"); if (!f || fread(b, sizeof(Brain), 1, f) != 1) exit(1); fclose(f); brains[s.brain] = b; } return s; }
static thread_local const Brain* cur = nullptr;
static void use(const Side& s) { const Brain* b = brains[s.brain]; Wp = b; tune = s.t; }
static int decide(int k, int n) { if (thinkStart(k) > 1 && n) { thinkWorlds(n); thinkMore(1 << 30); } return thinkBest(); }
static int hand(const Side* who[4], u64* deal, int dealer, int* out, u8* pile, long* st, double* tm) {
  Game g; memcpy(g.hand, deal, 32); startAuction(g, dealer); View v; v.dealer = dealer; v.nbid = v.nplay = 0; v.key = 0; v.decl = v.trump = v.calledSuit = v.called = v.partner = -1; v.faceUp = 0;
  auto see = [&](int s) { V = v; V.seat = s; V.hand = deal[s]; if (g.key) { V.partner = g.called >= 0 && (g.revealed || g.partner == s) ? g.partner : -1; if (g.key == OPEN && g.no >= 1) V.faceUp = g.hand[g.decl]; if (g.key == TROELA) V.trump = g.trump; } use(*who[s]); };
  int r = 0;
  while (!r) { int s = g.turn; see(s); int k; k = decide(0, who[s]->bidSamples); v.bidSeat[v.nbid] = s; v.bidKey[v.nbid++] = k; r = makeBid(g, k); }
  if (r == 2) { for (int i = 0; i < 4; i++) out[i] = 0; int k = 0; for (int s = 0; s < 4; s++) k = pileHand(pile, k, deal[s]); return 0; }
  int d = g.highSeat, key = g.high; v.key = key; v.decl = d; int trump = -1, cs = -1;
  if (namesTrump(key) || key == BETER) { see(d); int a = decide(1, who[d]->bidSamples); trump = a >> 2; cs = pairKey(key) ? a & 3 : -1; }
  setContract(g, key, d, trump, cs); v.trump = g.trump; v.calledSuit = cs; v.called = g.called; int np = 0; bool end = false;
  while (!end) { int s = g.turn; u64 L = legalCards(g, s); int c; if (L & (L - 1)) { see(s); c = decide(2, who[s]->samples); if (!(L & BIT(c))) { printf("ILLEGAL\n"); exit(1); } } else c = low(L); v.play[v.nplay++] = c; pile[np++] = c; end = playCard(g, c); }
  score(g, out); for (int s = 0; s < 4; s++) np = pileHand(pile, np, g.hand[s]); return key;
}
int main(int c, char** a) {
  Side A = parse(a[1]), B = parse(a[2]); int deals = atoi(a[3]), TH = c > 4 ? atoi(a[4]) : 4; u64 sd = c > 5 ? atoll(a[5]) : 1; mutex mu; double s1 = 0, s2 = 0; long n = 0; long ks[2][13] = {{0}}; double kp[2][13] = {{0}};
  vector<thread> th; int next = 0;
  for (int t = 0; t < TH; t++) th.emplace_back([&, t] { Table T; freshDeck(T.deck); T.dealer = t & 3; R.s = (sd * 7919 + t * 104729 + 12345) * 0x9E3779B97F4A7C15ull | 1; Rng dr{(sd * 31 + t) * 0xD1342543DE82EF95ull | 1}; for (int i = 0; i < 20; i++) dr.next(), R.next();
    while (true) { { lock_guard<mutex> l(mu); if (next++ >= deals) return; } u64 deal[4]; dealOut(T, deal, dr); double sum = 0;
      for (int q = 0; q < 2; q++) { const Side* who[4]; for (int s = 0; s < 4; s++) who[s] = ((s + q) & 1) ? &B : &A; int o[4]; int k = hand(who, deal, T.dealer, o, T.deck, 0, 0); sum += q ? o[1] + o[3] : o[0] + o[2]; lock_guard<mutex> l(mu); if (k) { int ds = V.decl; int side = ((ds + q) & 1); ks[side][k]++; kp[side][k] += o[ds]; } }
      T.dealer = (T.dealer + 1) & 3; lock_guard<mutex> l(mu); sum /= 4; s1 += sum; s2 += sum * sum; n++; } });
  for (auto& t : th) t.join(); double m = s1 / n, se = sqrt((s2 / n - m * m) / n);
  printf("A - B, points per hand per player: %+.3f +/- %.3f (%ld deals x2)\n", m, se, n);
  static const char* nm[13] = {"", "rik", "bet", "4th", "r9", "r10", "r11", "r12", "piek", "mis", "abo", "open", "slim"};
  for (int s = 0; s < 2; s++) { printf("%c:", s ? 'B' : 'A'); for (int k = 1; k < 13; k++) if (ks[s][k]) printf(" %s %ld %.1f", nm[k], ks[s][k], kp[s][k] / ks[s][k]); printf("\n"); }
}

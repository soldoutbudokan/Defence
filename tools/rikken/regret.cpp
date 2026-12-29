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
#include <chrono>
#include "sim.h"
#include "think.h"
using namespace std;
struct Side { string brain; int samples = 0, bidSamples = 0; Tune t; float mix = 30; };
static map<string, Brain*> brains;
static Side parse(const char* a) { Side s; string x = a; size_t p; vector<string> v; while ((p = x.find(',')) != string::npos) { v.push_back(x.substr(0, p)); x = x.substr(p + 1); } v.push_back(x); s.brain = v[0];
  for (size_t i = 1; i < v.size(); i++) { string k = v[i].substr(0, v[i].find('=')); float f = atof(v[i].c_str() + k.size() + 1); if (k == "n") s.samples = f; if (k == "b") s.bidSamples = f; if (k == "w") s.t.worlds = f; if (k == "tp") s.t.tPlay = f; if (k == "ep") s.t.ePlay = f; if (k == "tb") s.t.tBid = f; if (k == "eb") s.t.eBid = f; if (k == "up") s.t.usePlay = f; if (k == "ch") s.t.chain = f; if (k == "burn") s.t.burn = f; if (k == "mix") s.mix = f; if (k == "ab") s.t.allBids = f; if (k == "cut") s.t.cut = f; }
  if (!brains.count(s.brain)) { Brain* b = new Brain; FILE* f = fopen(s.brain.c_str(), "rb"); if (!f || fread(b, sizeof(Brain), 1, f) != 1) exit(1); fclose(f); brains[s.brain] = b; } return s; }
static thread_local const Brain* cur = nullptr;
static void use(const Side& s) { const Brain* b = brains[s.brain]; Wp = b; tune = s.t; }
struct Var { string name; int n; float mix, z; Tune t; double sum[3] = {0,0,0}, sq[3] = {0,0,0}; };
static vector<Var> vars; static long seen[3]; static mutex mv; static float want[3] = {.15f, .3f, .03f};
static int decide(int k, int) {
  tune = Tune(); wide = false; done = 0; int na = thinkStart(k), pick = thinkBest(); if (ncand < 2 || R.unit() > want[k]) return pick; (void)na;
  float ref[64]; for (float& x : ref) x = -1e9f;
  tune.worlds = 640; wide = true; thinkStart(k); thinkWorlds(640); thinkMore(1 << 30); if (!done) return pick;
  float top = -1e9f; for (int i = 0; i < ncand; i++) { ref[cand[i]] = tot[i] / done; top = fmaxf(top, ref[cand[i]]); } wide = false;
  vector<double> reg; for (auto& v : vars) { tune = v.t; mixK = v.mix; trustZ = v.z; int c; if (thinkStart(k) > 1 && v.n) { thinkWorlds(v.n); thinkMore(1 << 30); } c = thinkBest(); reg.push_back(top - ref[c]); }
  lock_guard<mutex> l(mv); seen[k]++; for (size_t i = 0; i < vars.size(); i++) { double d = reg[i]; vars[i].sum[k] += d; double e = d - reg[0]; vars[i].sq[k] += e * e; }
  tune = Tune(); done = 0; return pick;
}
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
int main(int c, char** a) { // regret brain seconds threads seed variant... : points lost per choice against a much deeper look
  Side A = parse(a[1]); double secs = atof(a[2]); int TH = atoi(a[3]); u64 sd = atoll(a[4]);
  for (int i = 5; i < c; i++) { Side s = parse((string(a[1]) + "," + a[i]).c_str()); Var v; v.name = a[i]; v.n = s.samples; v.mix = s.mix; v.z = s.bidSamples ? s.bidSamples : 3; v.t = s.t; vars.push_back(v); }
  vector<thread> th; auto t0 = chrono::steady_clock::now();
  for (int t = 0; t < TH; t++) th.emplace_back([&, t] { Table T; freshDeck(T.deck); T.dealer = t & 3; R.s = (sd * 7919 + t * 104729 + 12345) * 0x9E3779B97F4A7C15ull | 1; Rng dr{(sd * 31 + t) * 0xD1342543DE82EF95ull | 1}; for (int i = 0; i < 20; i++) { dr.next(); R.next(); }
    while (chrono::duration<double>(chrono::steady_clock::now() - t0).count() < secs) { u64 deal[4]; dealOut(T, deal, dr); const Side* who[4] = {&A, &A, &A, &A}; int o[4]; hand(who, deal, T.dealer, o, T.deck, 0, 0); T.dealer = (T.dealer + 1) & 3; } });
  for (auto& t : th) t.join(); printf("%-34s bid(%ld) declare(%ld) play(%ld): lost per choice, +/- against the first\n", "", seen[0], seen[1], seen[2]);
  for (auto& v : vars) { printf("%-34s", v.name.c_str()); for (int k = 0; k < 3; k++) { double n = seen[k] ? seen[k] : 1, m = v.sum[k] / n, e = (v.sum[k] - vars[0].sum[k]) / n; printf(" %.3f+-%.3f ", m, sqrt(fmax(0, v.sq[k] / n - e * e) / n)); } printf("\n"); }
}

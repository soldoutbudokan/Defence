// How well the engine guesses who holds what, on recorded hands (log.mjs):
// posterior brain games.log every variant...   average log2 loss per hidden card, lower is better.
#include "duel_parts.h"
#include <fstream>
#include <sstream>
struct Rec { int dealer; u64 deal[4]; vector<int> bids; int key, decl, trump, cs; vector<int> play; };
int main(int c, char** a) {
  parse(a[1]); vector<Rec> rs; { ifstream f(a[2]); string l; while (getline(f, l)) { istringstream s(l); Rec r; s >> r.dealer; for (int i = 0; i < 4; i++) { r.deal[i] = 0; for (int j = 0; j < 13; j++) { int x; s >> x; r.deal[i] |= BIT(x); } } int n, x; s >> n; while (n--) { s >> x; r.bids.push_back(x); } s >> r.key >> r.decl >> r.trump >> r.cs >> n; while (n-- > 0) { s >> x; r.play.push_back(x); } if (s) rs.push_back(r); } }
  int every = atoi(a[3]); vector<Side> vs; for (int i = 4; i < c; i++) vs.push_back(parse((string(a[1]) + "," + a[i]).c_str()));
  struct Sum { double l[3] = {0, 0, 0}, h[3] = {0, 0, 0}, e = 0; long n[3] = {0, 0, 0}, m = 0; }; vector<Sum> out(vs.size()); mutex mu; int next = 0; vector<thread> th;
  for (int t = 0; t < 4; t++) th.emplace_back([&, t] { R.s = 991 + t * 7777; for (int i = 0; i < 20; i++) R.next();
    while (true) { int q; { lock_guard<mutex> l(mu); q = next++; } if (q >= (int)rs.size()) return; Rec& r = rs[q];
      for (size_t w = 0; w < vs.size(); w++) { use(vs[w]); Sum S;
        Game g; memcpy(g.hand, r.deal, 32); startAuction(g, r.dealer); View v; v.dealer = r.dealer; v.nbid = v.nplay = 0; v.faceUp = 0; v.partner = -1;
        for (int b : r.bids) { v.bidSeat[v.nbid] = g.turn; v.bidKey[v.nbid++] = b; makeBid(g, b); }
        v.key = r.key; v.decl = r.decl; v.trump = r.key == BETER ? 1 : r.key == TROELA ? -1 : r.trump; v.calledSuit = r.key == TROELA ? -1 : r.cs; setContract(g, r.key, r.decl, v.trump, v.calledSuit); v.called = g.called;
        for (int i = 0; i < (int)r.play.size(); i++) { int s = g.turn;
          if ((i + q) % every == 0 && i < 40) { View u = v; u.seat = s; u.hand = r.deal[s]; u.partner = g.called >= 0 && (g.revealed || g.partner == s) ? g.partner : -1; if (r.key == OPEN && g.no >= 1) u.faceUp = g.hand[r.decl]; if (r.key == TROELA) u.trump = g.trump;
            Wp = brains[vs[w].brain]; tune = vs[w].t; imagine(u, tune.worlds); int ph = i < 4 ? 0 : i < 20 ? 1 : 2; double tw = 0; for (int k = 0; k < nworld; k++) tw += weight[k];
            for (int o = 0; o < 4; o++) if (o != s) for (u64 m = g.hand[o]; m; m &= m - 1) { u64 bit = m & -m; double p = 0; for (int k = 0; k < nworld; k++) if (world[k][o] & bit) p += weight[k]; p = tw > 0 ? p / tw : 0; p = .97 * p + .01; S.l[ph] -= log2(p); S.n[ph]++; }
            S.e += ess(); S.m++; }
          v.play[v.nplay++] = r.play[i]; if (playCard(g, r.play[i])) break; }
        lock_guard<mutex> l(mu); for (int k = 0; k < 3; k++) { out[w].l[k] += S.l[k]; out[w].n[k] += S.n[k]; } out[w].e += S.e; out[w].m += S.m; } } });
  for (auto& x : th) x.join(); printf("%-30s trick1  tricks2-5  later   worlds that count (%zu hands)\n", "", rs.size());
  for (size_t w = 0; w < vs.size(); w++) printf("%-30s %.4f  %.4f  %.4f   %.0f\n", a[4 + w], out[w].l[0] / out[w].n[0], out[w].l[1] / out[w].n[1], out[w].l[2] / out[w].n[2], out[w].e / out[w].m);
}

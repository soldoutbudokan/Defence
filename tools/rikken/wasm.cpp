// The table's opponents, as WebAssembly. JavaScript hands over only what the
// seat could see (app/js/rikken/ai.js); nothing about hidden hands crosses over.
#include "rikken.h"
#define EX(n) extern "C" __attribute__((export_name(#n)))
extern "C" void* memset(void* d, int c, __SIZE_TYPE__ n) { char* p = (char*)d; while (n--) *p++ = c; return d; }
extern "C" void* memcpy(void* d, const void* s, __SIZE_TYPE__ n) { char* p = (char*)d; const char* q = (const char*)s; while (n--) *p++ = *q++; return d; }
#include "think.h"
static int io[256];
static float reals[128];
EX(brain) void* brain_() { return &W; }
EX(brainSize) int brainSize_() { return sizeof(Brain); }
EX(io) int* io_() { return io; }
EX(reals) float* reals_() { return reals; }
EX(seed) void seed_(u32 a) { R.s = ((u64)(a | 1) << 21) ^ 88172645463325252ull; for (int i = 0; i < 9; i++) R.next(); }
// io: kind, seat, dealer, key, decl, trump, calledSuit, called, partner, nbid, nplay, nhand, nface, then the lists in that order
EX(wide) void wide_(int on) { wide = on; }
EX(start) int start_() {
  int* p = io; int k = *p++; V.seat = *p++; V.dealer = *p++; V.key = *p++; V.decl = *p++; V.trump = *p++; V.calledSuit = *p++; V.called = *p++; V.partner = *p++;
  V.nbid = *p++; V.nplay = *p++; int nh = *p++, nf = *p++; V.hand = V.faceUp = 0;
  for (int i = 0; i < V.nbid; i++) V.bidKey[i] = *p++;
  for (int i = 0; i < V.nplay; i++) V.play[i] = *p++;
  while (nh--) V.hand |= BIT(*p++);
  while (nf--) V.faceUp |= BIT(*p++);
  return thinkStart(k);
}
EX(worlds) int worlds_(int deals, int samples) { tune.worlds = deals; thinkWorlds(samples); return ndraw; }
EX(more) int more_(int n) { return thinkMore(n); }
EX(best) int best_() { // the choice; every option considered goes to io, its worth in points to reals
  io[0] = alive; io[1] = ncand; io[2] = done;
  for (int i = 0; i < ncand; i++) { io[3 + i] = cand[i]; reals[i] = i < alive ? ((float)tot[i] + mixK * prior[i]) / (done + mixK) : prior[i]; }
  int b = thinkBest();
  if (wide && done > 1) { // how far each option trails the best one, and how sure that is
    int j = 0; while (cand[j] != b) j++;
    for (int i = 0; i < alive; i++) { double a = 0, q = 0; for (int k = 0; k < done; k++) { double x = got[j][k] - got[i][k]; a += x; q += x * x; } a /= done; reals[64 + i] = __builtin_sqrtf((float)((q / done - a * a) / (done - 1))); }
  }
  return b;
}

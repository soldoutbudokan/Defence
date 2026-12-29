// Forecasts by playing the match out: from the ball about to be bowled, the model plays the rest of the match many
// times over, both sides on its own captaincy, and the futures are counted. Nothing here is a formula for a win
// probability: it is the same engine the game runs on, run forward.

const MAXRUNS = 1024;

/** A count of futures. Plain data, so it can cross from a worker. */
export function newTally() {
  return { n: 0, A: 0, B: 0, draw: 0, tie: 0, sup: 0, inn: 0, scores: [], wk: new Array(11).fill(0), ends: {}, stk: [], nst: [], overs: [], by: { A: [], B: [] }, has: false };
}

/** play one future out and count it. xray: keep the day's hidden draws as they are; otherwise draw them afresh. */
export function rollOnce(match, seed, xray, T) {
  const m = match.fork(seed);
  if (!xray) m.reshock(m.rng);
  m.settle();
  const I = m.cur, at = I ? m.innings.length - 1 : -1, stk = I ? I.stk : -1, nst = I ? I.nst : -1;
  let guard = 0;
  while (!m.done) {
    if (m.need || ++guard > 60000) throw new Error('a forecast stopped mid-match');
    m.ball();
  }
  const r = m.result;
  T.n++;
  if (r.winner) T[r.winner]++; else if (r.by === 'tie') T.tie++; else T.draw++;
  if (r.tie) T.sup++;
  if (r.winner && (r.by === 'runs' || r.by === 'wickets')) T.by[r.winner].push(r.by === 'runs' ? r.margin : -r.margin);
  if (I) {
    const F = m.innings[at];
    T.has = true;
    T.scores.push(Math.min(F.score, MAXRUNS)); T.wk[Math.min(F.wk, 10)]++;
    T.ends[F.end] = (T.ends[F.end] || 0) + 1;
    T.overs.push(F.legal);
    if (stk >= 0) T.stk.push(F.runs[stk]);
    if (nst >= 0) T.nst.push(F.runs[nst]);
  }
  if (m.P.isTest) T.inn += r.by === 'innings' ? 1 : 0;
  return T;
}

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const x = (sorted.length - 1) * q, lo = Math.floor(x), hi = Math.ceil(x);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (x - lo);
}
function spread(list) {
  if (!list.length) return null;
  const s = list.slice().sort((a, b) => a - b);
  let sum = 0;
  for (const x of s) sum += x;
  return { lo: quantile(s, 0.05), q1: quantile(s, 0.25), mid: quantile(s, 0.5), q3: quantile(s, 0.75), hi: quantile(s, 0.95), mean: sum / s.length, min: s[0], max: s[s.length - 1], sorted: s };
}
/** counts in bins of a round width that gives about `want` bars */
export function histogram(sorted, want = 24) {
  if (!sorted || !sorted.length) return [];
  const lo = sorted[0], hi = sorted[sorted.length - 1], span = Math.max(hi - lo, 1);
  const widths = [1, 2, 5, 10, 20, 25, 50, 100];
  let w = widths[widths.length - 1];
  for (const x of widths) if (span / x <= want) { w = x; break; }
  const a = Math.floor(lo / w) * w, bins = [];
  for (let x = a; x <= hi; x += w) bins.push({ x0: x, x1: x + w, n: 0 });
  for (const v of sorted) bins[Math.min(bins.length - 1, Math.floor((v - a) / w))].n++;
  return bins;
}

/** what a tally says, for the page: chances, the spread of the innings in progress, and the two men at the crease */
export function summarise(T) {
  if (!T || !T.n) return null;
  const n = T.n, p = (x) => x / n;
  const out = { n, A: p(T.A), B: p(T.B), draw: p(T.draw), tie: p(T.tie), sup: p(T.sup), innings: p(T.inn) };
  out.se = Math.sqrt(Math.max(out.A * (1 - out.A), 0.0001) / n);          // one standard error on a chance near this size
  if (T.has) {
    out.score = spread(T.scores);
    out.allOut = (T.ends.allout || 0) / n;
    out.ends = T.ends;
    out.stk = T.stk.length ? spread(T.stk) : null;
    out.nst = T.nst.length ? spread(T.nst) : null;
    out.balls = spread(T.overs);
  }
  out.byA = T.by.A.length ? T.by.A : null; out.byB = T.by.B.length ? T.by.B : null;
  return out;
}

const mix = (seed, i) => ((seed >>> 0) + Math.imul(i + 1, 0x9e3779b1)) >>> 0;

/**
 * Runs forecasts a slice at a time so that whatever hosts it (a worker, or the page itself) can still listen.
 * post(msg) receives { id, n, of, done, tally } as each job advances.
 */
export class Roller {
  constructor(post, { slice = 14, pause, now } = {}) {
    this.post = post; this.slice = slice; this.jobs = []; this.running = false;
    this.pause = pause || (() => new Promise((r) => setTimeout(r, 0)));
    this.now = now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  }
  /** job = { id, match, n, seed, xray, prio } - the highest prio runs first; of equal prio, the one least far on (so
      two asked together are counted side by side), and of those the newest */
  add(job) {
    this.jobs.push({ ...job, tally: newTally(), i: 0, sent: 0, seq: (this.seq = (this.seq || 0) + 1) });
    if (!this.running) this.pump();
  }
  cancel(id) { this.jobs = this.jobs.filter((j) => j.id !== id); }
  cancelAll(keep) { this.jobs = this.jobs.filter((j) => keep && keep(j)); }
  async pump() {
    this.running = true;
    try {
      while (this.jobs.length) {
        let job = this.jobs[0];
        for (const j of this.jobs) if (j.prio > job.prio || (j.prio === job.prio && (j.i < job.i || (j.i === job.i && j.seq > job.seq)))) job = j;
        const t0 = this.now();
        try {
          do { rollOnce(job.match, mix(job.seed, job.i), job.xray, job.tally); job.i++; } while (job.i < job.n && this.now() - t0 < this.slice);
        } catch (e) {
          this.cancel(job.id);
          this.post({ id: job.id, error: String(e && e.message || e) });
          continue;
        }
        const done = job.i >= job.n, t = this.now();
        if (done || t - job.sent > 90) { job.sent = t; this.post({ id: job.id, n: job.i, of: job.n, done, tally: job.tally }); }
        if (done) this.cancel(job.id);
        await this.pause();
      }
    } finally { this.running = false; }
  }
}

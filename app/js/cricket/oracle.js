// Asks for forecasts. They are worked out on another thread where the browser allows one, and in the page, a little
// at a time, where it does not.

import { Roller, summarise } from './forecast.js';
import { Match } from './engine.js';

export class Oracle {
  constructor() { this.w = null; this.mode = 'none'; this.sent = {}; this.jobs = new Map(); this.n = 0; this.local = null; }
  start(D) {
    if (this.mode === 'none') {
      try {
        this.w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
        this.w.onmessage = (e) => this.got(e.data);
        this.w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); this.fallback(); };
        this.mode = 'worker';
      } catch { this.fallback(); }
    }
    if (this.mode === 'worker' && !this.sent[D.fmt]) { this.sent[D.fmt] = 1; this.w.postMessage({ type: 'model', fmt: D.fmt, raw: D.raw }); }
  }
  /** n futures from a state (Match.snapshot()). cb(summary, done) is called as the count grows. Returns an id for cancel. */
  ask(D, state, { n, xray = false, prio = 0, seed = 1 }, cb) {
    this.start(D);
    const id = ++this.n;
    this.jobs.set(id, { cb, D, state, n, xray, prio, seed });
    if (this.mode === 'worker') this.w.postMessage({ type: 'run', id, fmt: D.fmt, state, n, seed, xray, prio });
    else this.local.add({ id, match: Match.fromJSON(D.P, state), n, seed, xray, prio });
    return id;
  }
  cancel(id) {
    if (!this.jobs.delete(id)) return;
    if (this.mode === 'worker') this.w.postMessage({ type: 'cancel', id }); else if (this.local) this.local.cancel(id);
  }
  cancelAll() { for (const id of [...this.jobs.keys()]) this.cancel(id); }
  get busy() { return this.jobs.size; }
  got(msg) {
    if (msg.type === 'model') return;
    const j = this.jobs.get(msg.id);
    if (!j) return;
    if (msg.error) { this.jobs.delete(msg.id); j.cb(null, true, msg.error); return; }
    if (msg.done) this.jobs.delete(msg.id);
    j.cb(summarise(msg.tally), !!msg.done);
  }
  /** no worker to be had: the same work in the page, in short turns */
  fallback() {
    if (this.mode === 'local') return;
    this.mode = 'local';
    try { if (this.w) this.w.terminate(); } catch { /* it never started */ }
    this.w = null;
    this.local = new Roller((msg) => this.got(msg), { slice: 7, pause: () => new Promise((r) => setTimeout(r, 14)) });
    for (const [id, j] of this.jobs) this.local.add({ id, match: Match.fromJSON(j.D.P, j.state), n: j.n, seed: j.seed, xray: j.xray, prio: j.prio });
  }
  stop() { this.cancelAll(); try { if (this.w) this.w.terminate(); } catch { /* gone already */ } this.w = null; this.mode = 'none'; this.sent = {}; }
}

// The forecasts' own thread: the page hands over the model parameters once, then matches to play out.
import { prepare, Match } from './engine.js';
import { Roller } from './forecast.js';

const models = {};
// a zero-delay turn of the event loop, so that a cancel can be heard between slices
const ch = new MessageChannel();
let wake = null;
ch.port1.onmessage = () => { const w = wake; wake = null; if (w) w(); };
const pause = () => new Promise((r) => { wake = r; ch.port2.postMessage(0); });

const roller = new Roller((msg) => self.postMessage(msg), { pause });

self.onmessage = (e) => {
  const d = e.data;
  try {
    if (d.type === 'model') { models[d.fmt] = prepare(d.raw); self.postMessage({ type: 'model', fmt: d.fmt }); }
    else if (d.type === 'run') roller.add({ id: d.id, match: Match.fromJSON(models[d.fmt], d.state), n: d.n, seed: d.seed, xray: d.xray, prio: d.prio || 0 });
    else if (d.type === 'cancel') roller.cancel(d.id);
  } catch (err) {
    self.postMessage({ id: d.id, error: String(err && err.message || err) });
  }
};

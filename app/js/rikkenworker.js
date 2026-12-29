// Thinks on its own thread, so the table never stutters while a player ponders.
import { loadBrain } from './core/rikkenai.js';

const get = async (path) => { const r = await fetch(new URL(path, import.meta.url)); if (!r.ok) throw new Error(`${path}: ${r.status}`); return r.arrayBuffer(); };
const brain = Promise.all([get('../rikken/rikken.wasm'), get('../rikken/brain.bin')]).then(([w, b]) => loadBrain(w, b));
brain.catch(() => {});

self.onmessage = async ({ data: { id, kind, view, how } }) => {
  try { self.postMessage({ id, ok: (await brain).choose(kind, view, how) }); }
  catch (e) { self.postMessage({ id, bad: String(e?.message || e) }); }
};

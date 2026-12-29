import { readFileSync } from 'node:fs';
import { loadBrain } from '/home/claude/defence/app/js/core/rikkenai.js';
export const load = (wasm, pack) => loadBrain(readFileSync(wasm), new Uint8Array(readFileSync(pack)).buffer);

import { readFileSync } from 'node:fs';
import { loadBrain } from '../../app/js/core/rikkenai.js';
export const load = (wasm, pack) => loadBrain(readFileSync(wasm), new Uint8Array(readFileSync(pack)).buffer);

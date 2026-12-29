// Shrinks trained weights for shipping: every matrix row group keeps its own scale, one byte a weight.
import { readFileSync, writeFileSync } from 'node:fs';
const [,, src, out] = process.argv;
const b = readFileSync(src); const f = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
const G = 64; const n = f.length; const groups = Math.ceil(n / G);
const scale = new Float32Array(groups), q = new Int8Array(n);
for (let g = 0; g < groups; g++) { let m = 0; for (let i = g * G; i < Math.min(n, g * G + G); i++) m = Math.max(m, Math.abs(f[i])); if (m < 1e-6) m = 0; scale[g] = m / 127; for (let i = g * G; i < Math.min(n, g * G + G); i++) q[i] = m ? Math.round(f[i] / scale[g]) : 0; }
writeFileSync(out, Buffer.concat([Buffer.from(scale.buffer), Buffer.from(q.buffer)]));
console.log(n, 'weights', groups * 4 + n, 'bytes');

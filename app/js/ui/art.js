// The picture on each card. Every card is a small poster: one of eight colour
// sets and one of fifteen flat drawings, picked by the card's own id so it
// always looks the same, and by its neighbours so no two in a row match.
// Drawings are plain shapes in three layers; the layers move at different
// speeds while a card is dragged (see deck.js).

import { html } from './h.js';
import { mulberry32 } from '../core/rng.js';

// bg, a and b are the poster's tones, c its darkest. `on` is the text colour.
export const PALETTES = [
  { id: 'cobalt', bg: '#2b46ff', a: '#8fa4ff', b: '#ffcf33', c: '#0d1c9e', on: '#ffffff', hi: '#ffcf33' },
  { id: 'sun', bg: '#ffc933', a: '#ff8a1f', b: '#fff3c4', c: '#c25a00', on: '#231600', hi: '#ffffff' },
  { id: 'rose', bg: '#ff9ccf', a: '#ff4b9f', b: '#ffffff', c: '#a30d5b', on: '#38001f', hi: '#ffffff' },
  { id: 'pine', bg: '#00714d', a: '#2fc78c', b: '#ffd84a', c: '#00402b', on: '#ffffff', hi: '#ffd84a' },
  { id: 'coral', bg: '#ff6a45', a: '#ffb59c', b: '#ffe169', c: '#b32a0b', on: '#2c0800', hi: '#ffffff' },
  { id: 'sky', bg: '#79d2ff', a: '#1f8fff', b: '#ffffff', c: '#0b4fa8', on: '#04233d', hi: '#ffffff' },
  { id: 'grape', bg: '#43207a', a: '#9a63ff', b: '#ff9ccf', c: '#260d4d', on: '#ffffff', hi: '#ffc0e0' },
  { id: 'lime', bg: '#b9ec4d', a: '#45b53a', b: '#ffffff', c: '#1c6b22', on: '#122a08', hi: '#ffffff' },
];

const BY_TOPIC = {
  ai: ['dots', 'fan', 'weights', 'ribbons', 'orbit'], forecasting: ['fan', 'dots', 'ribbons', 'bars'],
  markets: ['book', 'dice', 'fan', 'bars'], sports: ['pitch', 'arc', 'dots', 'orbit'], finance: ['bars', 'book', 'ribbons'],
  software: ['branch', 'weights', 'stairs', 'keyhole'], science: ['orbit', 'rings', 'ribbons', 'dots'], health: ['pills', 'rings', 'ribbons'],
  econ: ['ribbons', 'bars', 'arches', 'book'], games: ['dice', 'weights', 'stairs'], security: ['keyhole', 'rings', 'weights'],
  startups: ['stairs', 'arc', 'bars'], history: ['arches', 'rings', 'pills'],
};
const ALL = ['dots', 'fan', 'weights', 'ribbons', 'orbit', 'book', 'pitch', 'arc', 'bars', 'branch', 'stairs', 'rings', 'pills', 'keyhole', 'arches', 'dice'];

export function hash(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return (h ^ (h >>> 15)) >>> 0;
}

// Dresses a run of cards. A card keeps its look unless the one before it, or
// the one before that, has already taken it.
export function dress(cards) {
  const out = new Map();
  const cols = [], arts = [];
  for (const c of cards) {
    const h = hash(c.id);
    let k = (h >>> 5) % PALETTES.length, n = 0;
    while (cols.slice(-4).includes(k) && n++ < PALETTES.length) k = (k + 3) % PALETTES.length;
    const pool = BY_TOPIC[c.topic] || ALL;
    let m = (h >>> 11) % pool.length; n = 0;
    while (arts.slice(-Math.min(3, pool.length - 1)).includes(pool[m]) && n++ < pool.length) m = (m + 1) % pool.length;
    cols.push(k); arts.push(pool[m]);
    out.set(c.id, { pal: PALETTES[k], art: pool[m], seed: h });
  }
  return out;
}

export const paletteOf = (name) => PALETTES[(hash(String(name).toLowerCase()) >>> 5) % PALETTES.length];

const f = (n) => Math.round(n * 10) / 10;
const circle = (x, y, r, fill, extra = '') => `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${fill}" ${extra}/>`;
const ring = (x, y, r, w, stroke, extra = '') => `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="none" stroke="${stroke}" stroke-width="${f(w)}" ${extra}/>`;
const rect = (x, y, w, h, r, fill, extra = '') => `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(r)}" fill="${fill}" ${extra}/>`;
const path = (d, fill, extra = '') => `<path d="${d}" fill="${fill}" ${extra}/>`;
const line = (d, stroke, w, extra = '') => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
const pick = (r, a) => a[Math.floor(r() * a.length)];
const between = (r, a, b) => a + r() * (b - a);
const A = 'var(--pa)', B = 'var(--pb)', C = 'var(--pc)', BG = 'var(--pbg)';

// Each drawing returns three layers, back to front, on a 400 by 300 sheet.
// The middle 400 by 170 is what a long card shows, so the subject sits there.
const DRAW = {
  // A halftone field: two soft lobes on a grid of dots.
  dots(r) {
    const x1 = between(r, 60, 170), y1 = between(r, 70, 200), x2 = between(r, 250, 370), y2 = between(r, 80, 230), s = between(r, 62, 84);
    const back = [], front = [];
    for (let j = -1; j < 13; j++) for (let i = -1; i < 17; i++) {
      const x = i * 26 + (j % 2 ? 13 : 0), y = j * 25;
      const v = Math.exp(-((x - x1) ** 2 + (y - y1) ** 2) / (2 * s * s)), w = Math.exp(-((x - x2) ** 2 + (y - y2) ** 2) / (2 * s * s * 1.2));
      const q = 1.6 + 11.2 * Math.min(1, v + w);
      (w > v && w > 0.42 ? front : back).push(circle(x, y, q, w > v && w > 0.42 ? B : A));
    }
    return ['', back.join(''), front.join('')];
  },
  // A forecast: one known line, then bands that widen.
  fan(r) {
    const y0 = between(r, 130, 180), x0 = between(r, 120, 155), end = between(r, 40, 110), dir = pick(r, [-1, 1]);
    const mid = y0 + dir * end * 0.55;
    const band = (k) => { const hi = mid - 34 * k - 14, lo = mid + 34 * k + 14; return `M${f(x0)} ${f(y0)}C${f(x0 + 90)} ${f(y0 - 6 * k)} 300 ${f(hi + 10)} 420 ${f(hi)}L420 ${f(lo)}C300 ${f(lo - 10)} ${f(x0 + 90)} ${f(y0 + 6 * k)} ${f(x0)} ${f(y0)}Z`; };
    let d = `M-20 ${f(y0 + between(r, -40, 40))}`, x = -20;
    while (x < x0 - 30) { x += between(r, 18, 28); d += `L${f(Math.min(x, x0 - 22))} ${f(y0 + between(r, -34, 34))}`; }
    return [path(band(4), C, 'opacity=".35"') + path(band(3), C, 'opacity=".55"'), path(band(2), A, 'opacity=".75"') + path(band(1), A),
      line(d + `L${f(x0)} ${f(y0)}`, B, 7) + line(`M${f(x0)} ${f(y0)}C${f(x0 + 90)} ${f(y0)} 300 ${f(mid)} 420 ${f(mid)}`, B, 7, 'stroke-dasharray="1 15"') + circle(x0, y0, 13, B) + circle(x0, y0, 5.5, C)];
  },
  // A matrix of weights, a few of them lit.
  weights(r) {
    const s = 44, back = [], mid = [], front = [];
    const hx = Math.floor(between(r, 2, 7)), hy = Math.floor(between(r, 2, 5));
    for (let j = 0; j < 7; j++) for (let i = 0; i < 10; i++) {
      const x = i * s - 18, y = j * s - 4, on = i === hx || j === hy;
      if (i === hx && j === hy) front.push(rect(x - 5, y - 5, 48, 48, 14, B));
      else if (on) mid.push(rect(x, y, 38, 38, 10, A, `opacity="${pick(r, [1, 1, .75, .55])}"`));
      else back.push(rect(x, y, 38, 38, 10, C, `opacity="${pick(r, [.16, .28, .42, .6])}"`));
    }
    return [back.join(''), mid.join(''), front.join('')];
  },
  ribbons(r) {
    const cols = [C, A, B, A, C], amp = between(r, 26, 44), ph = r() * 6, out = [];
    cols.forEach((c, k) => {
      let d = '';
      for (let x = -40; x <= 440; x += 20) { const y = 62 + k * 40 + Math.sin(x / 74 + ph + k * 0.5) * amp; d += `${d ? 'L' : 'M'}${x} ${f(y)}`; }
      out.push(line(d, c, k === 2 ? 26 : 32));
    });
    return [out[0] + out[4], out[1] + out[3], out[2]];
  },
  orbit(r) {
    const cx = between(r, 150, 250), cy = between(r, 130, 165), R = between(r, 58, 72), t = between(r, -28, -12);
    const sat = r() * Math.PI * 2;
    const el = (k, w, c) => `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(R * k)}" ry="${f(R * k * 0.3)}" fill="none" stroke="${c}" stroke-width="${w}" transform="rotate(${f(t)} ${f(cx)} ${f(cy)})"/>`;
    const id = 'o' + Math.floor(r() * 1e9).toString(36);
    const stars = Array.from({ length: 12 }, () => circle(between(r, 0, 400), between(r, 10, 290), pick(r, [2, 3, 4.5]), A)).join('');
    const p = (k, a) => { const x = Math.cos(a) * R * k, y = Math.sin(a) * R * k * 0.3, q = t * Math.PI / 180; return [cx + x * Math.cos(q) - y * Math.sin(q), cy + x * Math.sin(q) + y * Math.cos(q)]; };
    const [sx, sy] = p(2.35, sat);
    // The rings pass behind the planet, then in front of it.
    return [stars + el(1.8, 13, A) + el(2.35, 5, A) + (Math.sin(sat) > 0 ? '' : circle(sx, sy, 13, C)), circle(cx, cy, R, B) + `<clipPath id="${id}b"><circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R)}"/></clipPath><g clip-path="url(#${id}b)">${circle(cx - R * 0.45, cy + R * 0.4, R * 1.1, C, 'opacity=".22"')}</g>`,
      `<clipPath id="${id}"><rect x="-300" y="${f(cy)}" width="1000" height="400" transform="rotate(${f(t)} ${f(cx)} ${f(cy)})"/></clipPath><g clip-path="url(#${id})">${el(1.8, 13, A)}${el(2.35, 5, A)}</g>${Math.sin(sat) > 0 ? circle(sx, sy, 13, C) : ''}`];
  },
  // An order book: bids and offers stepping toward the price.
  book(r) {
    const mid = between(r, 175, 225), l = [], q = [];
    let h = 34; for (let x = mid - 30; x > -40; x -= 30) { l.push(rect(x, 262 - h, 25, 90 + h, 6, A)); h += between(r, 4, 32); }
    h = 34; for (let x = mid + 8; x < 420; x += 30) { q.push(rect(x, 262 - h, 25, 90 + h, 6, C)); h += between(r, 4, 32); }
    return [q.join(''), l.join(''), line(`M${f(mid + 1.5)} 40L${f(mid + 1.5)} 290`, B, 5, 'stroke-dasharray="1 13"') + circle(mid + 1.5, 176, 17, B)];
  },
  // Half a pitch and a few shots.
  pitch(r) {
    const s = `stroke="${A}" stroke-width="6" fill="none"`;
    const field = `<g transform="rotate(${f(between(r, -9, -3))} 200 150)"><rect x="-60" y="30" width="520" height="330" ${s}/><rect x="95" y="30" width="210" height="104" ${s}/><rect x="152" y="30" width="96" height="42" ${s}/><path d="M150 134a58 58 0 0 0 100 0" ${s}/>${circle(200, 106, 5, A)}</g>`;
    const shots = [], ends = [];
    for (let i = 0; i < 4; i++) { const x = 40 + i * 95 + between(r, -18, 18), y = between(r, 205, 268), tx = between(r, 170, 232); shots.push(line(`M${f(x)} ${f(y)}Q${f((x + tx) / 2 + between(r, -40, 40))} ${f(y - 110)} ${f(tx)} 34`, i === 2 ? B : C, i === 2 ? 7 : 4, i === 2 ? '' : 'stroke-dasharray="1 11"')); ends.push(circle(x, y, i === 2 ? 15 : 9, i === 2 ? B : C)); }
    return [field, shots.join(''), ends.join('')];
  },
  // One long arc of a ball, frame by frame.
  arc(r) {
    const x0 = between(r, 10, 50), x1 = between(r, 325, 355), top = between(r, 46, 70), n = 9, back = [], front = [];
    for (let i = 0; i < n; i++) { const t = i / (n - 1), x = x0 + (x1 - x0) * t, y = 236 - (236 - top) * (1 - (2 * t - 1) ** 2); const last = i === n - 1; (last ? front : back).push(circle(x, y, last ? 30 : 9 + i * 1.9, last ? B : A, last ? '' : `opacity="${f(0.35 + i * 0.075)}"`)); }
    return [rect(-20, 262, 440, 60, 0, C), back.join(''), front.join('')];
  },
  bars(r) {
    const n = 8, hot = Math.floor(between(r, 3, 7)), back = [], front = [];
    let h = between(r, 60, 100);
    for (let i = 0; i < n; i++) { h = Math.max(46, Math.min(205, h + between(r, -46, 62))); const v = i === hot ? Math.max(h, 190) : h; (i === hot ? front : back).push(rect(8 + i * 49, 268 - v, 38, v + 60, 19, i === hot ? B : i % 2 ? C : A)); }
    return [line('M-20 78L420 78M-20 138L420 138M-20 198L420 198', C, 3, 'opacity=".35"'), back.join(''), front.join('')];
  },
  // Branches that split and merge.
  branch(r) {
    const y = [76, 150, 224], a = between(r, 48, 70), b = between(r, 305, 340), w = 13;
    const sp = (x, y0, y1) => `M${f(x)} ${y0}C${f(x + 42)} ${y0} ${f(x + 18)} ${y1} ${f(x + 60)} ${y1}`;
    const l0 = line(sp(a, y[1], y[2]) + `L${f(b - 90)} ${y[2]}` + sp(b - 90, y[2], y[1]).replace('M', 'M'), C, w) + line(sp(a + 50, y[1], y[0]) + 'L430 76', A, w);
    const l1 = line(`M-20 ${y[1]}L430 ${y[1]}`, B, w);
    const nodes = [[a, 1], [a + 50, 1], [b - 30, 1]].map(([x, k]) => circle(x, y[k], 16, B) + circle(x, y[k], 7, BG)).join('')
      + [[a + 84, 2], [b - 112, 2]].map(([x, k]) => circle(x, y[k], 14, C) + circle(x, y[k], 5.5, BG)).join('') + [[a + 165, 0], [b + 40, 0]].map(([x, k]) => circle(x, y[k], 14, A) + circle(x, y[k], 5.5, BG)).join('');
    return [l0, l1, nodes];
  },
  stairs(r) {
    const n = 6, out = [[], [], []], w = 72, dir = pick(r, [0, 1]);
    for (let i = 0; i < n; i++) { const k = dir ? n - 1 - i : i, x = -16 + i * w, h = 34 + k * 34, y = 282 - h, dx = 22, dy = 15; const hot = k === n - 2;
      out[hot ? 2 : 1].push((hot ? path(`M${x} ${y}l${dx} ${-dy}h${w}l${-dx} ${dy}z`, B) : path(`M${x} ${y}l${dx} ${-dy}h${w}l${-dx} ${dy}z`, A)) + rect(x, y, w, h + 40, 0, C, hot ? '' : `opacity="${f(0.55 + k * 0.07)}"`)); }
    out[0].push(circle(dir ? 300 : 100, 84, 34, B));
    return out.map((x) => x.join(''));
  },
  // Two sources, crossing waves.
  rings(r) {
    const x1 = between(r, 90, 140), x2 = between(r, 260, 310), y1 = between(r, 120, 180), y2 = between(r, 120, 180), a = [], b = [];
    for (let k = 1; k < 9; k++) { a.push(ring(x1, y1, k * 27, 7, C, `opacity="${f(1 - k * 0.09)}"`)); b.push(ring(x2, y2, k * 27, 7, A, `opacity="${f(1 - k * 0.09)}"`)); }
    return [a.join(''), b.join(''), circle(x1, y1, 14, B) + circle(x2, y2, 14, B)];
  },
  pills(r) {
    const out = [[], [], []], hot = [2, 1];
    for (let j = 0; j < 5; j++) for (let i = 0; i < 6; i++) { const x = i * 84 - 24 + (j % 2 ? 42 : 0), y = 18 + j * 62, h = i === hot[0] && j === hot[1]; const g = `transform="rotate(${h ? -38 : -38} ${x} ${y})"`;
      const half = r() < 0.5; out[h ? 2 : j % 2 ? 1 : 0].push(`<g ${g}>${rect(x - 34, y - 14, 68, 28, 14, h ? B : A)}${h ? path(`M${x} ${y - 14}h20a14 14 0 0 1 0 28h-20z`, C) : half ? path(`M${x} ${y - 14}h20a14 14 0 0 1 0 28h-20z`, C, 'opacity=".6"') : ''}</g>`); }
    return out.map((x) => x.join(''));
  },
  keyhole(r) {
    const cx = between(r, 170, 230), cy = 150, back = [];
    for (let k = 7; k > 0; k--) { const gap = between(r, 30, 80), s = r() * 360, R = 44 + k * 23, L = 2 * Math.PI * R; back.push(ring(cx, cy, R, 11, k % 3 === 0 ? A : C, `stroke-linecap="round" stroke-dasharray="${f(L * (1 - gap / 360))} ${f(L)}" transform="rotate(${f(s)} ${f(cx)} ${cy})"`)); }
    return [back.slice(0, 4).join(''), back.slice(4).join(''), circle(cx, cy, 44, B) + circle(cx, cy - 9, 12, C) + path(`M${f(cx - 6)} ${cy - 4}h12l5 28h-22z`, C)];
  },
  arches(r) {
    const out = [[], [], []], off = between(r, -40, 0), hot = pick(r, [1, 2]);
    const arch = (x, y, w, c) => path(`M${f(x)} 330V${f(y + w / 2)}a${f(w / 2)} ${f(w / 2)} 0 0 1 ${f(w)} 0V330z`, c);
    for (let i = 0; i < 4; i++) { const x = off + i * 122, y = 62; out[0].push(arch(x, y, 112, i % 2 ? A : C)); out[1].push(arch(x + 17, y + 26, 78, i % 2 ? C : A)); out[i === hot ? 2 : 1].push(arch(x + 34, y + 54, 44, i === hot ? B : BG)); }
    return out.map((x) => x.join(''));
  },
  dice(r) {
    const P = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, 1], [-1, 1], [1, -1]], 5: [[-1, -1], [1, 1], [-1, 1], [1, -1], [0, 0]], 6: [[-1, -1], [1, 1], [-1, 1], [1, -1], [-1, 0], [1, 0]] };
    const die = (x, y, s, c, p) => { const n = Math.floor(between(r, 1, 7)); return `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(between(r, -24, 24))})">${rect(-s / 2, -s / 2, s, s, s * 0.22, c)}${P[n].map(([a, b]) => circle(a * s * 0.25, b * s * 0.25, s * 0.085, p)).join('')}</g>`; };
    return [die(62, 76, 74, C, A) + die(352, 226, 84, C, A), die(318, 92, 92, A, C) + die(88, 214, 88, A, C), die(200, 150, 122, B, C)];
  },
};

const cache = new Map();
function markup(kind, seed) {
  const key = kind + seed;
  if (!cache.has(key)) {
    const layers = (DRAW[kind] || DRAW.dots)(mulberry32(seed || 1));
    cache.set(key, layers.map((l, i) => `<g class="lay l${i}">${l}</g>`).join(''));
  }
  return cache.get(key);
}

export function Art({ kind, seed }) {
  return html`<svg class="art" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: markup(kind, seed) }}></svg>`;
}
export const paletteVars = (p) => ({ '--pbg': p.bg, '--pa': p.a, '--pb': p.b, '--pc': p.c, '--pon': p.on, '--phi': p.hi });
export const ART_KINDS = Object.keys(DRAW);

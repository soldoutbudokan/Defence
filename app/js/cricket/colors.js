// Team colours, and the check that two of them can share a chart.
//
// Each side has a first colour and a second. Two sides keep their first colours when those are far enough apart for
// every kind of colour vision; if not, one of them takes its second, as a side does with a change strip; if that
// fails too, the second side takes whichever colour of the palette is farthest from the first side's.
// "Far enough" is measured the way the palette validator measures it: distance in OKLab (x100), unsimulated and under
// simulated protanopia and deuteranopia (Machado, Oliveira and Fernandes 2009, severity 1). The ten colours were
// searched for together, so that each clears 3:1 against the paper card, the dark card and the scoreboard, and so that
// every pair but near neighbours (red and crimson, orange and gold) passes that test.

const HUES = {
  blue: '#2266e9', red: '#d4220d', crimson: '#de2f71', pink: '#f24c9e', orange: '#dd7712', gold: '#bf8907',
  green: '#237c53', teal: '#0ca0c1', purple: '#a07bfd', magenta: '#ab3db0',
};
export const FALLBACK = ['#2266e9', '#dd7712'];
export const HUE_LIST = Object.values(HUES);

// first and second colour of every side the models know, by the names the data uses
const TEAM = {
  'Chennai Super Kings': ['gold', 'blue'], 'Delhi Capitals': ['blue', 'red'], 'Gujarat Titans': ['teal', 'gold'], 'Kolkata Knight Riders': ['purple', 'gold'],
  'Lucknow Super Giants': ['teal', 'orange'], 'Mumbai Indians': ['blue', 'gold'], 'Punjab Kings': ['red', 'gold'], 'Rajasthan Royals': ['pink', 'blue'],
  'Royal Challengers Bengaluru': ['red', 'gold'], 'Sunrisers Hyderabad': ['orange', 'red'],
  India: ['blue', 'orange'], Australia: ['gold', 'green'], England: ['blue', 'red'], 'South Africa': ['green', 'gold'], 'West Indies': ['crimson', 'gold'],
  Pakistan: ['green', 'gold'], 'New Zealand': ['teal', 'blue'], 'Sri Lanka': ['blue', 'gold'], Afghanistan: ['blue', 'red'], Bangladesh: ['green', 'red'],
  Zimbabwe: ['red', 'gold'], 'United States of America': ['blue', 'red'], Ireland: ['green', 'blue'], 'World XI': ['purple', 'teal'],
  Italy: ['blue', 'green'], Scotland: ['purple', 'blue'], Namibia: ['blue', 'red'], Netherlands: ['orange', 'blue'], Nepal: ['red', 'blue'],
  'United Arab Emirates': ['magenta', 'blue'], Kuwait: ['blue', 'gold'], Canada: ['red', 'gold'], Oman: ['red', 'green'], Uganda: ['gold', 'red'], Jersey: ['red', 'blue'],
};

const MACHADO = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
};
const s2lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lin = (h) => { h = h.replace('#', ''); return [0, 2, 4].map((i) => s2lin(parseInt(h.slice(i, i + 2), 16) / 255)); };
function oklab([r, g, b]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}
function simulate(rgb, kind) {
  const M = MACHADO[kind], cl = (c) => Math.max(0, Math.min(1, c));
  return [0, 1, 2].map((i) => cl(M[i][0] * rgb[0] + M[i][1] * rgb[1] + M[i][2] * rgb[2]));
}
/** distance between two colours in OKLab x100; kind: undefined (normal vision), 'protan' or 'deutan' */
export function deltaE(h1, h2, kind) {
  const a = oklab(kind ? simulate(lin(h1), kind) : lin(h1)), b = oklab(kind ? simulate(lin(h2), kind) : lin(h2));
  return 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
export function luminance(h) { const [r, g, b] = lin(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
export function contrast(a, b) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
/** can these two stand side by side as series? normal vision 15 apart, the weaker of the two simulations 8 apart */
export function apart(a, b) { return deltaE(a, b) >= 15 && Math.min(deltaE(a, b, 'protan'), deltaE(a, b, 'deutan')) >= 8; }

const INK_LIGHT = '#ffffff', INK_DARK = '#0b1220';
/** the ink for text set on a fill: white where it reads well enough, else near-black */
export function inkOn(fill) { return contrast(INK_LIGHT, fill) >= 4.4 ? INK_LIGHT : (contrast(INK_DARK, fill) > contrast(INK_LIGHT, fill) ? INK_DARK : INK_LIGHT); }

export function teamHues(name) { return (TEAM[name] || ['blue', 'orange']).map((k) => HUES[k]); }
/** the colours two sides wear against each other: { A, B, inkA, inkB, own: [bool, bool] } - own says whether each kept its first colour */
export function matchColors(nameA, nameB) {
  const a = teamHues(nameA), b = teamHues(nameB);
  const tries = [[a[0], b[0], true, true], [a[0], b[1], true, false], [a[1], b[0], false, true], [a[1], b[1], false, false]];
  for (const [x, y, ownA, ownB] of tries) if (apart(x, y)) return { A: x, B: y, inkA: inkOn(x), inkB: inkOn(y), own: [ownA, ownB] };
  let far = FALLBACK[1], best = -1;
  for (const h of HUE_LIST) { const d = Math.min(deltaE(a[0], h) / 15, deltaE(a[0], h, 'protan') / 8, deltaE(a[0], h, 'deutan') / 8); if (d > best) { best = d; far = h; } }
  return { A: a[0], B: far, inkA: inkOn(a[0]), inkB: inkOn(far), own: [true, false] };
}
/** a side on its own (lists, pickers): its first colour */
export function teamColor(name) { const c = teamHues(name)[0]; return { bg: c, fg: inkOn(c) }; }
export const TEAM_NAMES = Object.keys(TEAM);

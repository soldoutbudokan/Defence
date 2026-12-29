// The shield. It is the logo, and it has a pair of eyes: they say how things
// are going before any words do.

import { html } from './h.js';

const BODY = 'M50 5C62 13 76 17 90 18c3 0 5 2 5 5v31c0 25-17 43-41 53-3 1-5 1-8 0C22 97 5 79 5 54V23c0-3 2-5 5-5 14-1 28-5 40-13z';
// Lids are drawn in the shield's own colour, over the eyes: [y, tilt] each.
const MOODS = {
  calm: { lid: null, look: [0, 0] },
  side: { look: [5.5, 1] },
  happy: { arcs: true },
  sleep: { shut: true },
  flat: { lid: [-10, 0], look: [0, 2] },
  cross: { lid: [-13, 16], look: [0, 1] },
  furious: { lid: [-9, 25], look: [0, 2] },
};

export function Shield({ mood = 'calm', class: cls = '', still = false }) {
  const m = MOODS[mood] || MOODS.calm;
  const eye = (x, dir) => (m.arcs ? html`<path d=${`M${x - 11} 55c3-11 19-11 22 0`} fill="none" stroke="#fff" stroke-width="7.500" stroke-linecap="round" />`
    : m.shut ? html`<path d=${`M${x - 10} 52c4 7 16 7 20 0`} fill="none" stroke="#fff" stroke-width="6.500" stroke-linecap="round" />`
      : html`<g>
          <ellipse cx=${x} cy="50" rx="12.500" ry="15.500" fill="#fff" />
          <circle class="pupil" cx=${x + m.look[0]} cy=${51 + m.look[1]} r="6.800" fill="#0f1220" />
          <circle cx=${x + m.look[0] + 2.4} cy=${48.5 + m.look[1]} r="2.100" fill="#fff" />
          ${m.lid ? html`<rect x=${x - 16} y=${50 + m.lid[0] - 15} width="32" height="15" rx="2" fill=${dir > 0 ? 'var(--shield)' : 'color-mix(in srgb, #000 10%, var(--shield))'} transform=${`rotate(${dir * m.lid[1]} ${x} ${50 + m.lid[0]})`} />` : null}
        </g>`);
  return html`<svg class=${'shield ' + mood + (still ? ' still ' : ' ') + cls} viewBox="0 0 100 112" aria-hidden="true">
    <path d=${BODY} fill="var(--shield)" /><path d="M50 5C62 13 76 17 90 18c3 0 5 2 5 5v31c0 25-17 43-41 53-1.300.500-2.700.700-4 .700z" fill="#000" opacity=".1" />
    <g class="eyes">${eye(32, 1)}${eye(68, -1)}</g></svg>`;
}

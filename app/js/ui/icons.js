import { html } from './h.js';

const S = (d, extra = '') => html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: d + extra }}></svg>`;

export const I = {
  logo: () => html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.2 20 5v6.6c0 4.7-3.2 8.4-8 10.2-4.8-1.800-8-5.500-8-10.200V5z" fill="currentColor"/><path d="M8.300 12.400l2.600 2.600 4.900-5.400" fill="none" stroke="var(--desk)" stroke-width="2.300" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  deck: () => S('<rect x="5" y="3" width="14" height="18" rx="3"/><path d="M9 8h6M9 12h6M9 16h3"/>'),
  train: () => S('<path d="M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12"/>'),
  people: () => S('<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.300 2.700-5.500 6-5.500s6 2.200 6 5.500"/><circle cx="17.500" cy="9" r="2.400"/><path d="M16.500 14.600c2.700.2 4.500 2 4.500 4.900"/>'),
  score: () => S('<path d="M5 20V11M12 20V4M19 20v-6"/>'),
  gear: () => S('<circle cx="12" cy="12" r="3"/><path d="M12 2.500v3M12 18.500v3M2.500 12h3M18.500 12h3M5.300 5.300l2.100 2.100M16.600 16.600l2.100 2.100M5.300 18.700l2.100-2.100M16.600 7.400l2.100-2.100"/>'),
  flame: () => html`<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.600 2c.4 3.400-1.400 5-3 6.800C8 10.600 6.500 12.400 6.500 15a5.500 5.500 0 0 0 11 0c0-1.900-.8-3.300-1.700-4.500-.3 1.300-.9 2.100-1.800 2.600.5-3.600-.3-7.500-1.400-11.100z"/></svg>`,
  up: () => S('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  left: () => S('<path d="M19 12H5M11 6l-6 6 6 6"/>'),
  right: () => S('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  ext: () => S('<path d="M14 5h5v5M19 5l-8 8M11 6H7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-4"/>'),
  cloud: () => S('<path d="M7 18.500a4.500 4.500 0 0 1-.6-8.960A6 6 0 0 1 18 10.700a4 4 0 0 1-.5 7.800z"/><path d="M9.300 13.600l2 2 3.600-3.900"/>'),
  cloudoff: () => S('<path d="M7 18.500a4.500 4.500 0 0 1-.6-8.960A6 6 0 0 1 18 10.700a4 4 0 0 1-.5 7.800z" stroke-dasharray="3 3.500"/>'),
  check: () => S('<path d="M5 12.500l4.500 4.500L19 7"/>'),
  x: () => S('<path d="M6 6l12 12M18 6L6 18"/>'),
  speaker: () => S('<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z"/><path d="M15.500 9a4.500 4.500 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>'),
  brain: () => S('<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3.200 3.200 0 0 0 2 5 3 3 0 0 0 6 0V7a3 3 0 0 0-3-3zM15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3.200 3.200 0 0 1-2 5 3 3 0 0 1-6 0"/>'),
  cards: () => S('<rect x="3.500" y="5" width="11" height="15" rx="2.200" transform="rotate(-8 9 12.500)"/><rect x="10" y="4" width="11" height="15" rx="2.200" transform="rotate(8 15.500 11.500)"/>'),
  fr: () => S('<path d="M4 6h10M9 4v2M6 6c.5 4 3.500 7 7 8M12 6c-.5 4-3.500 7-8 8M13 20l4-9 4 9M14.500 17h5"/>'),
  bulb: () => S('<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.500 10.900c.6.500 1 1.200 1 2V16h5v-.1c0-.8.4-1.500 1-2A6 6 0 0 0 12 3z"/>'),
  mute: () => S('<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5"/>'),
  trash: () => S('<path d="M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13"/>'),
  plus: () => S('<path d="M12 5v14M5 12h14"/>'),
  lock: () => S('<rect x="5" y="10.500" width="14" height="10" rx="2.500"/><path d="M8 10.500V8a4 4 0 0 1 8 0v2.500"/>'),
  shield: () => S('<path d="M12 3l7 2.500v6c0 4.300-2.900 7.500-7 9.500-4.100-2-7-5.200-7-9.500v-6z"/>'),
  bolt: () => html`<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.500 2 5 13.500h5.500L9.500 22 19 10h-6z"/></svg>`,
  snow: () => S('<path d="M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9"/>'),
  back: () => S('<path d="M9 14l-4-4 4-4M5 10h9a5 5 0 0 1 0 10h-3"/>'),
};

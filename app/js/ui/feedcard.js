import { html, useEffect, useLayoutEffect, useRef, useState } from './h.js';
import { I } from './icons.js';
import { Art, paletteVars, PALETTES } from './art.js';
import { topicLabel } from '../data/topics.js';
import { domainOf } from '../core/prefs.js';
import { ago } from '../core/dates.js';

const TYPE = { paper: 'Paper', blog: 'Blog', news: 'News', hn: 'Hacker News', x: 'X post', release: 'Release', data: 'Data', video: 'Talk', thread: 'Thread' };
const OPEN = { paper: 'Read the paper', blog: 'Read the post', news: 'Read the article', hn: 'Open the discussion', x: 'Open the post', release: 'Read the notes', data: 'See the data', video: 'Watch the talk', thread: 'Open the thread' };
export const SURE = [null, 'Unverified', 'Early', 'Probably right', 'Well established'];
const SHORT = { ai: 'AI', forecasting: 'Forecasting', markets: 'Betting markets', sports: 'Sports', finance: 'Finance', software: 'Software', science: 'Science', health: 'Health', econ: 'Economics', games: 'Games', security: 'Security', startups: 'Companies', history: 'History' };

// Only https links are ever made clickable; everything from the feed agent is
// rendered as text.
export const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null);

// Text steps down in size until the card fits this screen. Only when the
// smallest step still overflows does the text scroll.
const STEPS = ['', 'dense', 'dense dense2', 'dense dense2 dense3'];

export function FeedCard({ card, look, onRate, onOpen, onBack, mark }) {
  const url = safeUrl(card.url);
  const dom = card.domain || domainOf(card.url);
  const lvl = card.sure?.level;
  const name = card.account ? '@' + String(card.account).replace(/^@/, '') : card.sourceName || dom || 'Unknown source';
  const [step, setStep] = useState(0);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState(false);     // on a small phone the reasons are cut to a line or two until tapped
  const sc = useRef(null);
  useLayoutEffect(() => {
    const el = sc.current; if (!el) return undefined;
    const fit = () => {
      const over = el.scrollHeight - el.clientHeight;
      if (over > 2 && step < 3) { setStep(step + 1); return; }
      setMore(over > 4 && el.scrollTop + el.clientHeight < el.scrollHeight - 8);
    };
    fit();
    const ro = new ResizeObserver(fit); ro.observe(el);
    document.fonts?.ready.then(fit);
    el.addEventListener('scroll', fit, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener('scroll', fit); };
  }, [step, card.id]);
  const d = look || { pal: PALETTES[0], art: 'dots', seed: 1 };
  return html`
    <article class=${'feed ' + STEPS[step] + (open ? ' open' : '')} style=${paletteVars(d.pal)}>
     <div class="feed-scroll" data-scroll ref=${sc}>
      <div class="poster">
        <div class="pic"><${Art} kind=${d.art} seed=${d.seed} /></div>
        <div class="by">
          <span class="who"><i>${(name.replace(/^@/, '')[0] || '?').toUpperCase()}</i><span><b>${name}</b><small>${TYPE[card.sourceType] || 'Link'}${card.publishedAt ? ` · ${ago(card.publishedAt, Date.now())}` : ''}</small></span></span>
          <span class="topic">${SHORT[card.topic] || topicLabel(card.topic)}</span>
        </div>
        <h2>${card.title}</h2>
      </div>
      <div class="text" onClick=${() => setOpen(true)}>
        <p class="point">${card.point}</p>
        ${card.why && html`<div class="why"><span class="label">Why it’s worth your time</span><p>${card.why}</p></div>`}
        ${lvl ? html`
          <div class=${'sure s' + lvl} title="How sure are we">
            <span class="pips" aria-hidden="true">${[1, 2, 3, 4].map((n) => html`<i class=${n <= lvl ? 'on' : ''}></i>`)}</span>
            <span><b>${SURE[lvl]}.</b> ${card.sure.note}</span>
          </div>` : null}
      </div>
     </div>
      ${more ? html`<span class="more-hint" aria-hidden="true">more ↓</span>` : null}
      ${url ? html`<div class="src-row">
        <a class="source" href=${url} target="_blank" rel="noopener noreferrer" onClick=${onOpen} data-nodrag>
          <span class="dom"><b>${OPEN[card.sourceType] || 'Open the source'}</b><small>${dom}${card.via ? `, via ${card.via}` : ''}</small></span><${I.ext} />
        </a><${CopyButton} text=${[card.title, card.point, url].join('\n\n')} /></div>` : html`<div class="source"><span class="dom"><b>No link</b><small>Source link missing</small></span></div>`}
    </article>
    <${RateButtons} ...${{ onRate, onBack, mark }} />`;
}

// The whole card as text. Selecting by hand works too; this is the quick way on a phone.
export function CopyButton({ text }) {
  const [said, setSaid] = useState('');
  useEffect(() => { if (!said) return undefined; const t = setTimeout(() => setSaid(''), 1600); return () => clearTimeout(t); }, [said]);
  const copy = async () => { try { await navigator.clipboard.writeText(text); setSaid('Copied'); } catch { setSaid('Couldn’t copy'); } };
  return html`<button class=${'copy' + (said ? ' said' : '')} onClick=${copy} data-nodrag aria-label="Copy this card">${said ? html`<span role="status">${said}</span>` : html`<${I.copy} />`}</button>`;
}

export function RateButtons({ onRate, onBack, mark }) {
  return html`
    <div class="actions">
      <button class="act rewind" onClick=${onBack} disabled=${!onBack} aria-label="Go back to the last card"><${I.back} /></button>
      <button class=${'act slop' + (mark === 'slop' ? ' was' : '')} aria-pressed=${mark ? mark === 'slop' : null} onClick=${() => onRate('slop')} aria-label="Mark as slop"><${I.sweep} />Slop</button>
      <button class="act skip" onClick=${() => onRate('skip')} aria-label="Skip"><${I.next} /></button>
      <button class=${'act alpha' + (mark === 'alpha' ? ' was' : '')} aria-pressed=${mark ? mark === 'alpha' : null} onClick=${() => onRate('alpha')} aria-label="Mark as alpha"><${I.bolt} />Alpha</button>
    </div>
    <div class="stamp alpha"><i><${I.bolt} /></i>Alpha</div>
    <div class="stamp slop"><i><${I.sweep} /></i>Slop</div>`;
}

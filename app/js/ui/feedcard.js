import { html } from './h.js';
import { I } from './icons.js';
import { topicLabel } from '../data/topics.js';
import { domainOf } from '../core/prefs.js';
import { ago } from '../core/dates.js';

export const TONES = {
  ai: '#7c6cf0', forecasting: '#2f9e8f', markets: '#d08a1c', sports: '#3c8ad9', finance: '#4a9d5b',
  software: '#5b7fa6', science: '#c2577a', health: '#d9604c', econ: '#8a7a3c', games: '#9b59c6',
  security: '#b8534b', startups: '#d0752c', history: '#8b6b4f',
};

const TYPE = { paper: 'Paper', blog: 'Blog', news: 'News', hn: 'Hacker News', x: 'X post', release: 'Release', data: 'Data', video: 'Talk', thread: 'Thread' };
const OPEN = { paper: 'Read the paper', blog: 'Read the post', news: 'Read the article', hn: 'Open the discussion', x: 'Open the post', release: 'Read the release notes', data: 'See the data', video: 'Watch the talk', thread: 'Open the thread' };
export const SURE = [null, 'Early signal', 'Contested', 'Probably right', 'Well established'];

// Only https links are ever made clickable; everything from the feed agent is
// rendered as text.
export const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null);

export function FeedCard({ card, onRate, onOpen }) {
  const url = safeUrl(card.url);
  const dom = card.domain || domainOf(card.url);
  const now = Date.now();
  const lvl = card.sure?.level;
  // Long cards get tighter type before they get a scroll.
  const len = [card.title, card.point, card.why, card.sure?.note].reduce((n, t) => n + String(t || '').length, 0);
  const dense = len > 620 ? 'dense2' : len > 430 ? 'dense' : '';
  return html`
    <div class="stamp alpha">Alpha</div>
    <div class="stamp slop">Slop</div>
    <div class="stamp skip">Skip</div>
    <article class=${'feed ' + dense}>
     <div class="feed-scroll" data-scroll>
      <div class="meta">
        <span class="chip" style=${{ '--tone': TONES[card.topic] }}>${topicLabel(card.topic)}</span>
        ${card.account && html`<span class="chip acct">@${String(card.account).replace(/^@/, '')}</span>`}
        <span>${TYPE[card.sourceType] || 'Link'}</span>
        ${card.publishedAt ? html`<span>· ${ago(card.publishedAt, now)}</span>` : null}
      </div>
      <h2>${card.title}</h2>
      <p class="point">${card.point}</p>
      ${card.why && html`<div class="why"><span class="label">Why it’s worth your time</span><p>${card.why}</p></div>`}
      ${lvl ? html`
        <div class="sure" title="How sure are we">
          <span class="pips" aria-hidden="true">${[1, 2, 3, 4].map((n) => html`<i class=${n <= lvl ? 'on' : ''}></i>`)}</span>
          <span><b>${SURE[lvl]}.</b> ${card.sure.note}</span>
        </div>` : null}
     </div>
      ${url ? html`
        <a class="source" href=${url} target="_blank" rel="noopener noreferrer" onClick=${onOpen} data-nodrag>
          <span class="dom">${card.sourceName || dom}<small>${card.via || (card.sourceName ? dom : OPEN[card.sourceType] || 'Open the source')}</small></span>
          <${I.ext} />
        </a>` : html`<div class="source"><span class="dom">${card.sourceName || 'No link'}<small>Source link missing</small></span></div>`}
    </article>
    <div class="actions">
      <button class="act slop" onClick=${() => onRate('slop')} aria-label="Mark as slop"><${I.left} />Slop<span class="kbd">←</span></button>
      <button class="act skip" onClick=${() => onRate('skip')} aria-label="Skip"><${I.up} /></button>
      <button class="act alpha" onClick=${() => onRate('alpha')} aria-label="Mark as alpha"><span class="kbd">→</span>Alpha<${I.right} /></button>
    </div>`;
}

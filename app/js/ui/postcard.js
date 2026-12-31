// A post from X, whole and word for word. The person is the headline here, so
// the colour is a band behind them and the words get the page.

import { html, useLayoutEffect, useRef, useState } from './h.js';
import { I } from './icons.js';
import { Art, paletteVars, PALETTES } from './art.js';
import { safeUrl, RateButtons, CopyButton } from './feedcard.js';
import { ago } from '../core/dates.js';

const KIND = { post: 'Post', quote: 'Quote', thread: 'Thread', repost: 'Repost', reply: 'Reply' };

export function PostCard({ card, look, onRate, onOpen, onBack, mark }) {
  const d = look || { pal: PALETTES[0], art: 'dots', seed: 1 };
  const url = safeUrl(card.url), link = card.link && safeUrl(card.link.url) ? card.link : null;
  const [more, setMore] = useState(false);
  const sc = useRef(null);
  useLayoutEffect(() => {
    const el = sc.current; if (!el) return undefined;
    const fit = () => setMore(el.scrollHeight - el.clientHeight > 4 && el.scrollTop + el.clientHeight < el.scrollHeight - 8);
    fit();
    const ro = new ResizeObserver(fit); ro.observe(el);
    document.fonts?.ready.then(fit);
    el.addEventListener('scroll', fit, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener('scroll', fit); };
  }, [card.id]);
  const n = (card.text || '').length + (card.quoted ? 80 : 0) + (card.context || []).reduce((a, c) => a + 60 + c.text.length / 2, 0);
  const size = n <= 110 ? 'xl' : n <= 240 ? 'l' : n <= 480 ? 'm' : 's';
  return html`
    <article class=${'feed post ' + size} style=${paletteVars(d.pal)}>
      <div class="poster">
        <div class="pic"><${Art} kind=${d.art} seed=${d.seed} /></div>
        <div class="by">
          <span class="who"><i>${(card.author[0] || '?').toUpperCase()}</i><span><b>${card.authorName || card.author}</b><small>@${card.author} · ${ago(card.publishedAt, Date.now())}</small></span></span>
          <span class="topic">${card.account ? (card.parts ? `Thread of ${card.parts}` : KIND[card.kind] || 'Post') : card.feed === 'following' ? 'X, Following' : card.feed === 'foryou' ? 'X, For you' : 'From your X home'}</span>
        </div>
      </div>
      <div class="feed-scroll" data-scroll ref=${sc}>
        <div class="text">
          ${card.kind === 'repost' && card.account ? html`<p class="reposted">@${card.account} reposted this</p>` : null}
          ${card.kind === 'reply' ? html`<div class="answers"><p class="reposted">Replying to ${card.replyTo ? '@' + card.replyTo : 'a post'}${card.context ? '' : ', whose post X didn’t show'}</p>
            ${(card.context || []).map((c) => html`<blockquote class="quoted"><b>@${c.author}</b><p>${c.text}</p></blockquote>`)}</div>` : null}
          ${card.text ? html`<p class="words">${card.text}</p>` : null}
          ${card.quoted ? html`<blockquote class="quoted"><b>@${card.quoted.author || 'unknown'}</b><p>${card.quoted.text}</p></blockquote>` : null}
          ${card.media ? html`<p class="reposted">${card.media === 1 ? 'Has a picture or video' : `Has ${card.media} pictures or videos`}. Open the post to see ${card.media === 1 ? 'it' : 'them'}.</p>` : null}
          ${link ? html`<a class="linked" href=${safeUrl(link.url)} target="_blank" rel="noopener noreferrer" onClick=${onOpen} data-nodrag><span><b>${link.title || 'Open the link'}</b><small>${link.domain}</small></span><${I.ext} /></a>` : null}
        </div>
      </div>
      ${more ? html`<span class="more-hint" aria-hidden="true">more ↓</span>` : null}
      ${url ? html`<div class="src-row"><a class="source" href=${url} target="_blank" rel="noopener noreferrer" onClick=${onOpen} data-nodrag><span class="dom"><b>Open the post</b><small>x.com</small></span><${I.ext} /></a><${CopyButton} text=${[card.text, card.quoted ? `@${card.quoted.author || 'unknown'}: ${card.quoted.text}` : '', url].filter(Boolean).join('\n\n')} /></div>` : null}
    </article>
    <${RateButtons} ...${{ onRate, onBack, mark }} />`;
}

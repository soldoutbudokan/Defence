// What your accounts saw: the daily digest. It is a card at the top of the feed
// when there is a new one, and stays readable from the end card after that.

import { html } from './h.js';
import { safeUrl } from './feedcard.js';
import { ago, clockTime } from '../core/dates.js';
import { Avatar } from './controls.js';
import * as model from '../core/model.js';
import { I } from './icons.js';

const HOW = 'https://github.com/soldoutbudokan/Defence/blob/main/docs/x-reader.md';

export function DigestBody({ d }) {
  const quiet = (d.accounts || []).filter((a) => !(a.lines || []).length);
  const names = (list) => list.map((a) => '@' + a.handle).join(', ');
  const missed = quiet.filter((a) => a.error), still = quiet.filter((a) => !a.error);
  return html`
    ${d.status && d.status !== 'ok' ? html`<div class="banner">${d.statusNote || 'The X reader had trouble on its last run. Showing what it got.'}</div>` : null}
    ${(d.clusters || []).map((c) => html`
      <div class="cluster"><span class="label">${c.accounts.length} of them on the same thing</span>
        <p>${c.topic}</p><small>${c.accounts.map((a) => '@' + a).join(', ')}</small>${c.note ? html`<br /><small>${c.note[0].toUpperCase() + c.note.slice(1)}</small>` : null}</div>`)}
    ${d.whatsNew ? html`<div><span class="label">New since yesterday</span><p class="fresh">${d.whatsNew}</p></div>` : null}
    <div>${(d.accounts || []).filter((a) => (a.lines || []).length).map((a) => html`
      <div class="digest-item">
        <div class="who"><${Avatar} name=${a.handle} />@${a.handle}<small>${a.read ? `${a.read} posts read` : ''}</small></div>
        ${a.lines.map((l) => html`<p>${l.isNew ? html`<span class="newtag">new</span> ` : null}${l.text}${safeUrl(l.url) ? html`<a href=${safeUrl(l.url)} target="_blank" rel="noopener noreferrer" data-nodrag>post ↗</a>` : null}</p>`)}
      </div>`)}</div>
    ${still.length ? html`<p class="note">Nothing today from ${names(still)}.</p>` : null}
    ${missed.length ? html`<p class="note">Couldn’t read ${names(missed)} this time.</p>` : null}`;
}

export function DigestCard({ slot, next }) {
  const d = slot.digest;
  return html`
    <div class="drill digest" style=${{ '--tone': '#0f1220', '--tone-on': '#ffffff' }}>
      <div class="drill-head"><div class="badge"><${I.people} /></div><div><div class="name">What your accounts saw</div><div class="sub">Read ${ago(d.generatedAt, Date.now())}</div></div></div>
      <div class="drill-body" data-scroll><${DigestBody} d=${d} /></div>
      <div class="drill-foot"><button class="btn" onClick=${next}>On to the feed</button></div>
    </div>`;
}

// One plain line on what the X reader last did, and what it is waiting for.
export function ReaderStatus({ now = Date.now() }) {
  const r = model.readerState(now);
  if (!r) return null;
  const next = r.next > now ? `after ${clockTime(r.next)}, once your browser is open` : 'as soon as your browser is open';
  const [text, link] = !r.browser ? [r.kind === 'blocked'
    ? 'X refuses the reader on GitHub, so your computer’s browser does the reading. Turn it on in the Defence extension.'
    : 'Not reading yet. The Defence extension reads your accounts from your computer’s browser.', 'How to turn it on'] : {
    read: [`Read ${r.read} of ${r.total} accounts ${ago(r.at, now)}. Next read ${next}.`],
    empty: [`Ran ${ago(r.at, now)} and got no posts. X may have changed its pages. It tries again ${next}.`, 'Check the setup'],
    blocked: [`X refused to load for it ${ago(r.at, now)}, so it stopped.`, 'What this means'],
    slow: [`X asked it to slow down. It tries again ${next}.`],
    auth: ['X asked for a login. Sign in to X with your burner in the browser that has the extension.'],
  }[r.kind];
  return html`<p class="hint" id="reader"><b>X reader.</b> ${text} ${link ? html`<a href=${HOW} target="_blank" rel="noopener noreferrer">${link}</a>` : null}</p>`;
}

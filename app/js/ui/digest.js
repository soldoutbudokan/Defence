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
  const next = `around ${clockTime(r.next)}`;
  const [text, link] = {
    never: [`Hasn’t run yet. It needs two cookies from your burner, saved once in your private repository. Already added them? The first read is ${next}.`, 'How to connect it'],
    read: [`Read ${r.read} of ${r.total} accounts ${ago(r.at, now)}. Next read ${next}.`],
    empty: [`Ran ${ago(r.at, now)} and got no posts. X may have changed its pages, or the cookies may have expired. It tries again ${next}.`, 'Check the setup'],
    blocked: [`X refused to load for it ${ago(r.at, now)}, so there are no posts from your accounts. New cookies are unlikely to help.`, 'What this means'],
    slow: [`X asked it to slow down. Your cookies are probably fine. It tries again ${next}.`],
    auth: ['X wants the burner to log in again. Save two new cookies and it picks up from there.', 'How to replace them'],
  }[r.kind];
  return html`<p class="hint" id="reader"><b>X reader.</b> ${text} ${link ? html`<a href=${HOW} target="_blank" rel="noopener noreferrer">${link}</a>` : null}</p>`;
}

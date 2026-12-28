// What your accounts saw: the daily digest, overlaps, and what is new.

import { html, useEffect, useStore } from './h.js';
import * as model from '../core/model.js';
import { safeUrl } from './feedcard.js';
import { ago, dayKey, monthDay } from '../core/dates.js';
import { AccountEditor, Avatar } from './controls.js';
import { Shield } from './mascot.js';

export function AccountsView() {
  useStore();
  const all = model.digests();
  const d = all[0];
  const today = dayKey(Date.now());
  useEffect(() => { if (d && d.date === today && !model.today().digestSeen) model.bumpDay({ digestSeen: 1 }); }, [d?.date]);
  const now = Date.now();

  return html`
    <div class="view"><div class="col">
      <h1>What your accounts saw</h1>
      <p class="sub">${d ? `${d.date === today ? 'Today' : monthDay(d.date)}${d.generatedAt ? `, read ${ago(d.generatedAt, now)}` : ''}` : 'Read in depth twice a day'}</p>

      ${!d ? html`<div class="panel"><div class="empty"><${Shield} mood="side" /><b>No digest yet.</b><br />It needs your burner’s login once: add its two cookies to your private repository, and this fills in twice a day with a line or two per account.<br /><br /><a href="https://github.com/soldoutbudokan/Defence/blob/main/docs/x-reader.md" target="_blank" rel="noopener noreferrer">How to connect the X reader</a></div></div>` : html`
        ${d.status && d.status !== 'ok' ? html`<div class="banner">${d.statusNote || 'The X reader had trouble on its last run. Showing what it got.'}</div>` : null}
        ${(d.clusters || []).map((c) => html`
          <div class="cluster"><span class="label">${c.accounts.length} of them on the same thing</span>
            <p>${c.topic}</p><small>${c.accounts.map((a) => '@' + a).join(', ')}</small>${c.note ? html`<br /><small>${c.note[0].toUpperCase() + c.note.slice(1)}</small>` : null}</div>`)}
        ${d.whatsNew ? html`<div class="panel"><h3>New since yesterday</h3><p class="hint" style="font-size:15px;color:var(--ink-2)">${d.whatsNew}</p></div>` : null}
        <div class="panel" style="gap:0">
          ${(d.accounts || []).map((a) => html`
            <div class="digest-item">
              <div class="who"><${Avatar} name=${a.handle} />@${a.handle}<small>${a.read ? `${a.read} posts read` : ''}</small></div>
              ${(a.lines || []).length ? a.lines.map((l) => html`<p>${l.isNew ? html`<span class="newtag">new</span> ` : null}${l.text}${safeUrl(l.url) ? html`<a href=${safeUrl(l.url)} target="_blank" rel="noopener noreferrer">post ↗</a>` : null}</p>`)
                : html`<p class="nothing">${a.error ? 'Couldn’t be read this time.' : 'Nothing today.'}</p>`}
            </div>`)}
        </div>`}

      <div class="panel"><h3>Your accounts</h3>
        <p class="hint">The alpha rate is the share of an account’s cards you marked alpha. Muted accounts are still listed but not read.</p>
        <${AccountEditor} withStats />
      </div>
      ${all.length > 1 ? html`<p class="note" style="padding:0 4px">Earlier digests kept: ${all.slice(1, 6).map((x) => monthDay(x.date)).join(', ')}.</p>` : null}
    </div></div>`;
}

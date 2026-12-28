// Desktop side column: today at a glance.

import { html, useNow } from './h.js';
import * as model from '../core/model.js';
import { clockTime } from '../core/dates.js';
import { Budget } from './app.js';
import { Week } from './endcard.js';
import { I } from './icons.js';

export function Aside({ lock, day, st, due, goto }) {
  const now = useNow(1000);
  const p = model.profile();
  const up = model.nextUp(now);
  const next = !up || up.at <= now ? '' : up.kind === 'cards' ? ` More cards at ${clockTime(up.at)}.` : ` Next look for cards about ${clockTime(up.at)}.`;
  const digest = model.digests()[0];
  const mins = Math.round(day.activeMs / 60000);
  return html`
    <div class="panel">
      <div class="row" style="min-height:0"><h3 class="grow">Today</h3><${Budget} lock=${lock} day=${day} limits=${p.limits} /></div>
      <div class="meter brand"><i style=${{ width: Math.min(100, (mins / p.limits.dayMin) * 100) + '%' }}></i></div>
      <p class="hint">${mins} of ${p.limits.dayMin} minutes, ${day.visits} ${day.visits === 1 ? 'visit' : 'visits'}.${next}</p>
    </div>
    <div class="panel"><${Week} now=${now} />
      <div class="stats"><div class="stat gold"><div class="v">${day.alpha}${day.feedSeen ? html`<small> of ${day.feedSeen}</small>` : null}</div><div class="k">alpha today</div></div>
        <div class="stat"><div class="v">${due}</div><div class="k">${due === 1 ? 'fact due' : 'facts due'}</div></div></div>
    </div>
    ${digest ? html`
      <div class="panel">
        <h3>What your accounts saw</h3>
        ${(digest.clusters || []).slice(0, 1).map((c) => html`<div class="cluster"><span class="label">${c.accounts.length} on the same thing</span><p style="font-size:14px">${c.topic}</p></div>`)}
        ${(digest.accounts || []).filter((a) => a.lines?.length).slice(0, 3).map((a) => html`<p class="hint" style="color:var(--ink-2)"><b>@${a.handle}</b> ${a.lines[0].text}</p>`)}
        <button class="btn small quiet" onClick=${() => goto('accounts')}>Open the digest</button>
      </div>` : null}`;
}

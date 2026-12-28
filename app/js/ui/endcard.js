import { html, useEffect, useNow, useStore } from './h.js';
import * as store from '../core/store.js';
import * as model from '../core/model.js';
import { clockTime, ago } from '../core/dates.js';
import { labelFeature } from '../core/prefs.js';
import { I } from './icons.js';
import { safeUrl } from './feedcard.js';

// The end of the deck. It says so plainly, says when the next refresh is, and
// offers nothing else to scroll.
export function EndCard({ fresh, onReload, played, held, goto }) {
  useStore();
  const now = useNow(1000);
  const d = model.today(now);
  const meta = model.feedMeta();
  const next = model.nextRefreshAt(now);
  const up = model.nextUp(now);
  const left = Math.max(0, next - now);
  const mm = Math.floor(left / 60000), ss = Math.floor((left % 60000) / 1000);
  const newFeed = fresh ? fresh.feedCount : 0;
  const hasNew = newFeed > 0;
  const over = model.heldOver(now);
  const alone = store.status.mode === 'local' && !model.allCards().length && !meta?.lastRunAt;
  const trouble = store.status.mode === 'github' && store.status.sync === 'error';
  // When the countdown runs out, look for what the agent has written since.
  useEffect(() => { const t = setTimeout(() => store.refresh(), Math.max(0, next - Date.now()) + 1500); return () => clearTimeout(t); }, [next]);
  const st = model.streakStatus();
  const drillN = d.srs + d.french + d.count + d.games;
  const drillRight = d.srsRight + d.frenchRight + d.countRight + d.gamesRight;
  const emptyRun = meta && meta.lastRunAt && meta.lastAdded === 0;
  const stale = up?.kind === 'late' && now - up.at > 3 * 3600 * 1000;
  const q = model.queued(now);
  const soon = q.filter((t) => t === q[0]).length;
  const nextLabel = over
    ? `until the next round at ${clockTime(next)}. ${over} more ${over === 1 ? 'card is' : 'cards are'} held for later rounds, ten at most each time.`
    : q.length
    ? `until ${soon} more ${soon === 1 ? 'card' : 'cards'}, at ${clockTime(next)}`
    : up?.kind === 'look'
      ? `until the next look for cards, about ${clockTime(next)}. It may find nothing worth showing.`
      : null;
  const never = !meta?.lastRunAt && !model.ratings().length;

  // What was worth keeping today: the alpha, as a short list to come back to.
  const day0 = new Date(now).setHours(0, 0, 0, 0);
  const kept = model.ratings().filter((r) => r.r === 'alpha' && r.at >= day0 && r.title).sort((a, b) => b.at - a.at).slice(0, 6);

  return html`
    <div class="end" data-scroll>
      <h2>${alone && !played ? 'No feed on this device yet.' : over ? 'That’s this round.' : hasNew ? 'New cards.' : played ? 'You’re caught up.' : never ? 'No feed yet.' : 'Nothing new.'}</h2>
      <p class="lede">${hasNew
        ? `${newFeed} ${newFeed === 1 ? 'card is' : 'cards are'} ready.`
        : over
          ? 'Ten cards a round is the cap. Close it; the rest will keep.'
        : played
          ? alone ? 'That was the warm-up. Cards arrive once this device is connected to your feed.' : 'That was everything worth showing. Close this and go do the thing.'
          : alone
            ? 'Connect it once and your cards, ratings and progress follow you here. Drills work without it, under Train.'
          : never
            ? 'The feed agent hasn’t run yet, so there are no cards. Drills are under Train.'
          : emptyRun
            ? 'The last refresh found nothing good enough, so it added nothing.'
            : 'You’ve seen every card there is. Nothing has come in since.'}</p>

      ${hasNew
        ? html`<button class="btn" onClick=${onReload}>Show ${newFeed}</button>`
        : alone
          ? html`<button class="btn" onClick=${() => goto?.('settings')}>Connect your feed</button>`
        : nextLabel
          ? html`<div class="next"><span class="t">${mm}:${String(ss).padStart(2, '0')}</span><span class="l">${nextLabel}</span></div>`
          : html`<div class="next"><span class="l">${up?.kind === 'looking' ? `A look for new cards started about ${clockTime(up.at)}. Anything worth showing will appear here.`
            : up ? `The ${clockTime(up.at)} look for new cards is late. Anything it finds will appear here.`
              : 'New cards appear here when there is something worth showing.'}</span></div>`}

      <div class="stats">
        <div class="stat gold"><div class="v">${d.alpha}</div><div class="k">alpha today</div></div>
        <div class="stat"><div class="v">${d.feedSeen}</div><div class="k">cards seen today</div></div>
        <div class="stat"><div class="v">${drillN ? Math.round((100 * drillRight) / drillN) + '%' : '–'}</div><div class="k">${drillN} drill answers</div></div>
        <div class="stat"><div class="v">${Math.round(d.activeMs / 60000)}<small style="font-size:14px"> / ${model.profile().limits.dayMin} min</small></div><div class="k">used today</div></div>
      </div>

      ${kept.length ? html`
        <div class="kept">
          <span class="label">Today’s alpha</span>
          ${kept.map((r) => { const u = safeUrl(r.url); return u
            ? html`<a href=${u} target="_blank" rel="noopener noreferrer" data-nodrag>${r.title}<${I.ext} /></a>`
            : html`<span>${r.title}</span>`; })}
        </div>` : null}

      ${trouble ? html`<div class="banner">Not syncing: ${store.status.error} <button class="link" onClick=${() => goto?.('settings')}>Fix it in Settings</button></div>` : null}
      ${held?.length ? html`<p class="note">${held.length} ${held.length === 1 ? 'card was' : 'cards were'} held back for matching what you mark as slop (${[...new Set(held.map((h) => labelFeature(h.because)))].slice(0, 3).join(', ')}).</p>` : null}
      ${!played && d.checks > 1 ? html`<p class="note">You’ve opened this ${d.checks} times today with nothing new waiting. ${up && up.at > now ? `It won’t change before ${clockTime(up.at)}.` : 'Checking again won’t change that.'}</p>` : null}
      <p class="note">
        ${st.n > 0 ? html`${st.n}-day streak${st.doneToday ? ', kept for today' : ''}. ` : null}
        ${meta?.lastRunAt ? html`Feed last refreshed ${ago(meta.lastRunAt, now)}${meta.lastAdded != null ? ` (${meta.lastAdded} added${meta.lastRejected ? `, ${meta.lastRejected} rejected` : ''})` : ''}.` : alone ? null : html`The feed agent hasn’t reported in yet.`}
        ${stale ? ' The refresh schedule may be paused.' : ''}
      </p>
    </div>`;
}

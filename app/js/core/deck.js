// Builds the finite deck for one refresh window.
//
// A deck is: the unseen feed cards that survived ranking (capped), with one
// drill slot after every two of them. Each drill type can be played at most
// once per window in the deck, so the deck always ends. When there is
// nothing new, the deck is just the drills not yet done this window, and
// then the "caught up" card.

export const WINDOW_MS = 20 * 60 * 1000;
export const MAX_FEED = 10;
export const DRILL_ORDER = ['srs', 'french', 'count', 'game'];

export const windowId = (now) => Math.floor(now / WINDOW_MS);
export const nextWindowAt = (now) => (windowId(now) + 1) * WINDOW_MS;

// opts: {feed: Card[] (ranked, unseen), now, drills: {srs: bool,...},
//        done: {srs: 1,...} for this window, srsDue: number, gameId}
export function buildDeck(opts) {
  const { feed = [], drills = {}, done = {}, srsDue = 0 } = opts;
  const cards = feed.slice(0, MAX_FEED);
  const pending = DRILL_ORDER.filter((k) => drills[k] !== false && !done[k] && (k !== 'srs' || srsDue > 0));
  const out = [];
  let di = 0;
  cards.forEach((c, i) => {
    out.push({ type: 'feed', key: 'feed:' + c.id, card: c });
    if ((i + 1) % 2 === 0 && di < pending.length) out.push(drillSlot(pending[di++], opts));
  });
  // No feed cards, or fewer than needed to place every drill: put the rest
  // after the news so the deck still ends on the caught-up card.
  while (di < pending.length) out.push(drillSlot(pending[di++], opts));
  return { slots: out, feedCount: cards.length, overflow: Math.max(0, feed.length - cards.length) };
}

function drillSlot(kind, opts) {
  const w = windowId(opts.now);
  const slot = { type: kind, key: `${kind}:${w}` };
  if (kind === 'game') slot.game = opts.gameId;
  if (kind === 'count') slot.stage = opts.countStage;
  return slot;
}

// Which brain game comes next: rotate, so the same one never repeats.
export function nextGame(order, lastId) {
  const i = order.indexOf(lastId);
  return order[(i + 1) % order.length];
}

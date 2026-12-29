// Builds the finite deck for one refresh window.
//
// A deck is: the unseen feed cards that survived ranking (capped per window),
// with one drill slot after every two of them. Each drill type can be played
// at most once per window in the deck, so the deck always ends. When there
// is nothing new the deck is empty and goes straight to the end card; the
// one exception is the first visit of the day, which gets a warm-up round.

export const WINDOW_MS = 20 * 60 * 1000;
export const MAX_FEED = 10;
export const DRILL_ORDER = ['srs', 'french', 'count', 'game'];

export const windowId = (now) => Math.floor(now / WINDOW_MS);
export const nextWindowAt = (now) => (windowId(now) + 1) * WINDOW_MS;

// opts: {feed: Card[] (ranked, unseen), now, drills: {srs: bool,...},
//        done: {srs: 1,...} for this window, srsDue: number, gameId}
export function buildDeck(opts) {
  const { feed = [], drills = {}, done = {}, srsDue = 0, shownThisWindow = 0, digest = null, warmup = false, rotate = 0 } = opts;
  // At most MAX_FEED cards in any one 20-minute window, however large the
  // backlog: the rest wait for the next window instead of a "show more".
  const cards = feed.slice(0, Math.max(0, MAX_FEED - shownThisWindow));
  // Start from a different drill each time so a short deck does not always
  // offer the same one.
  const order = DRILL_ORDER.map((_, i) => DRILL_ORDER[(i + rotate) % DRILL_ORDER.length]);
  let pending = order.filter((k) => drills[k] !== false && !done[k] && (k !== 'srs' || srsDue > 0));
  // Drills ride along with cards: one for every two cards (at least one).
  // With no cards there are none, except the day's first warm-up round, so
  // an empty refresh is never a fresh reason to stay.
  if (!cards.length) pending = warmup ? pending : [];
  else pending = pending.slice(0, Math.max(1, Math.ceil(cards.length / 2)));
  const out = digest ? [{ type: 'digest', key: 'digest:' + digest.generatedAt, digest }] : [];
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

// Release clock: the feed shows new cards on a UTC-aligned 20-minute clock (:00, :20, :40).
export const WINDOW_MS = 1200000;
export const windowOf = (ms) => Math.floor(ms / WINDOW_MS);
export const windowStart = (ms) => windowOf(ms) * WINDOW_MS;

/**
 * Assigns `addedAt` (the release time) to accepted cards, best first.
 *
 * - If nothing is already released/scheduled in the current window, the first `perWindow` cards are
 *   released immediately (`addedAt = now`). Otherwise nothing is released now.
 * - The rest go to the following windows (addedAt = window start), at most `perWindow` per window
 *   counting `queuedTimes`, and never further than `horizonWindows` windows ahead.
 * - Cards that do not fit come back in `deferred`; they are not stored and may be re-found later.
 *
 * `queuedTimes`: addedAt of existing cards from the start of the current window onwards
 * (i.e. both already released in this window and scheduled for later).
 * `horizonWindows` default: the windows strictly before the one containing `nextRunAt`
 * (the next run fills its own window), or 2 when `nextRunAt` is not given.
 *
 * @returns {{ cards: object[], deferred: object[] }}
 */
export function scheduleReleases(cards, { now, queuedTimes = [], perWindow = 2, horizonWindows, nextRunAt } = {}) {
  if (!Number.isFinite(now)) throw new TypeError('scheduleReleases: now is required');
  const per = Number.isInteger(perWindow) && perWindow > 0 ? perWindow : 2;
  const cur = windowOf(now);
  let horizon = horizonWindows;
  if (!Number.isInteger(horizon) || horizon < 0) {
    horizon = Number.isFinite(nextRunAt) ? Math.max(0, windowOf(nextRunAt) - cur - 1) : 2;
  }
  horizon = Math.min(horizon, 72);

  const used = new Map();
  for (const t of Array.isArray(queuedTimes) ? queuedTimes : []) {
    if (!Number.isFinite(t)) continue;
    const w = windowOf(t);
    if (w >= cur) used.set(w, (used.get(w) || 0) + 1);
  }

  const sorted = (Array.isArray(cards) ? cards : [])
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (b.c.score ?? 0) - (a.c.score ?? 0) || a.i - b.i)
    .map((x) => x.c);

  const out = [];
  const deferred = [];
  // The current window is only usable when it is empty.
  const free = new Map();
  free.set(cur, (used.get(cur) || 0) === 0 ? per : 0);
  for (let w = cur + 1; w <= cur + horizon; w++) free.set(w, Math.max(0, per - (used.get(w) || 0)));

  for (const card of sorted) {
    let placed = false;
    for (let w = cur; w <= cur + horizon; w++) {
      const left = free.get(w) || 0;
      if (left <= 0) continue;
      free.set(w, left - 1);
      out.push({ ...card, addedAt: w === cur ? now : w * WINDOW_MS });
      placed = true;
      break;
    }
    if (!placed) deferred.push(card);
  }
  return { cards: out, deferred };
}

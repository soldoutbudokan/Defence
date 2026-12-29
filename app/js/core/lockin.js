// Lock in mode: a pure state machine over one "day" record.
//
// Time counts only while the page is visible and the player has touched it
// recently. It accumulates across every visit and device in the day, so the
// 20-minute refresh cannot become a new reason to keep checking: the daily
// budget is spent the same whether it goes in one sitting or twelve.
//
// Design notes from the reading:
//  - A one-tap dismiss is what makes Screen Time limits useless, so ignoring
//    a limit always costs effort (a hold, then typing), and the effort and
//    the bluntness both rise each time. (LocknType, CHI 2019: a typing task
//    turned away 47.5% of opens; one sec, PNAS 2023: a delay plus an explicit
//    way out ended 36% of attempts.)
//  - Each ignore buys less time than the one before.

import { dayKey } from './dates.js';

export const DEFAULT_LIMITS = { visitMin: 10, dayMin: 40, harshness: 'firm' };
export const VISIT_GAP_MS = 15 * 60 * 1000;   // away this long = a new visit
export const IDLE_MS = 60 * 1000;             // no input this long = not counted
export const MAX_TICK_MS = 5000;              // a single tick never adds more

export function newDay(key) {
  return {
    date: key, activeMs: 0, visits: 0, visitMs: 0, lastSeen: 0,
    ignores: 0, visitIgnores: 0, graceUntil: 0, checks: 0, intercepts: 0,
    locks: 0, closedAfterLock: 0,
    feedSeen: 0, alpha: 0, slop: 0, skipped: 0, opened: 0,
    srs: 0, srsRight: 0, french: 0, frenchRight: 0, count: 0, countRight: 0,
    games: 0, gamesRight: 0, xp: 0, drillSlots: {},
    rikken: 0, rikkenUp: 0, rikkenDown: 0, rikkenChoices: 0, rikkenGood: 0,
  };
}

// Everything that is simply counted. Each device keeps its own count, and the
// total is their sum: with one shared number, two devices merging would have to
// guess, and three interceptions here and two there came out as four.
export const COUNTED = ['visits', 'ignores', 'dayIgnores', 'checks', 'intercepts', 'locks', 'closedAfterLock', 'opened', 'overruled', 'drillsDone', 'srsNew',
  'srs', 'srsRight', 'french', 'frenchRight', 'count', 'countRight', 'games', 'gamesRight', 'xp',
  'rikken', 'rikkenUp', 'rikkenDown', 'rikkenChoices', 'rikkenGood'];
const FROM = 'from:';
const flat = (d) => { const o = {}; for (const k of COUNTED) o[k] = d?.[k] || 0; for (const [k, v] of Object.entries(d?.interceptFrom || {})) o[FROM + k] = v || 0; return o; };

// Credits what changed since `prev` to this device.
export function countByDevice(prev, day, dev) {
  const was = flat(prev), is = flat(day);
  const by = { ...(prev?.counts || {}) };
  if (prev && !prev.counts) by.earlier = Object.fromEntries(Object.entries(was).filter(([, v]) => v));
  const mine = { ...(by[dev] || {}) };
  for (const [k, v] of Object.entries(is)) if (v > (was[k] || 0)) mine[k] = (mine[k] || 0) + v - (was[k] || 0);
  by[dev] = mine;
  return { ...day, counts: by };
}
// Two copies of a day: each device's own counts only ever grow, so take the
// larger of each and add the devices up.
export function mergeCounts(a, b) {
  const A = a.counts || { earlier: flat(a) }, B = b.counts || { earlier: flat(b) };
  const counts = {}, sum = {};
  for (const dev of new Set([...Object.keys(A), ...Object.keys(B)])) {
    counts[dev] = {};
    for (const k of new Set([...Object.keys(A[dev] || {}), ...Object.keys(B[dev] || {})])) {
      const v = Math.max(A[dev]?.[k] || 0, B[dev]?.[k] || 0);
      if (v) { counts[dev][k] = v; sum[k] = (sum[k] || 0) + v; }
    }
  }
  const out = { counts, interceptFrom: {} };
  for (const k of COUNTED) out[k] = sum[k] || 0;
  for (const [k, v] of Object.entries(sum)) if (k.startsWith(FROM)) out.interceptFrom[k.slice(FROM.length)] = v;
  return out;
}

export function ensureDay(day, now) {
  const key = dayKey(now);
  if (!day || day.date !== key) return newDay(key);
  return { ...newDay(key), ...day };
}

// Called when the page becomes visible. Starts a new visit if the player was
// away long enough; otherwise the old visit (and its limit) carries on.
export function arrive(day, now) {
  const d = ensureDay(day, now);
  const away = now - (d.lastSeen || 0);
  if (!d.visits || away > VISIT_GAP_MS) {
    d.visits += 1;
    d.visitMs = 0;
    d.visitIgnores = 0;
    if (d.graceUntil && d.activeMs < d.graceUntil) d.graceUntil = 0;
    d.newVisit = true;
  } else {
    d.newVisit = false;
  }
  // `lastSeen` marks the last moment of use. Merely looking at the page (to
  // find it still locked, say) is not use, so it must not push back the
  // moment the visit is considered over.
  if (d.newVisit) d.lastSeen = now;
  return d;
}

// `dev` names the device doing the counting. Each device keeps its own slice
// of the day so that two devices' records can be merged by adding them up,
// not by keeping whichever happened to be larger.
export function tick(day, now, dtMs, dev = 'this') {
  const d = ensureDay(day, now);
  const dt = Math.max(0, Math.min(MAX_TICK_MS, dtMs));
  d.byDev = { ...(d.byDev || (d.activeMs ? { earlier: d.activeMs } : {})) };
  d.byDev[dev] = (d.byDev[dev] || 0) + dt;
  d.activeMs = Object.values(d.byDev).reduce((a, b) => a + b, 0);
  d.visitMs += dt;
  d.lastSeen = now;
  return d;
}

const HARSH = {
  // Even the gentle setting never gives a one-tap dismiss, and every setting
  // ends the visit after enough ignores: only the number of chances differs.
  gentle: { grace: [5, 3, 2, 1, 1, 0.5], holdS: [2, 3, 4, 6, 8, 10], typeAfter: 4, hardStopAfter: 6, dayIgnores: 2 },
  firm:   { grace: [2, 1, 1, 0.5], holdS: [3, 5, 8, 10], typeAfter: 2, hardStopAfter: 4, dayIgnores: 1 },
  brutal: { grace: [1, 0.5], holdS: [6, 10], typeAfter: 1, hardStopAfter: 2, dayIgnores: 0 },
};

export const PHRASES = [
  'I am choosing to stay',
  'I would rather scroll than do the thing',
  'I am ignoring my own limit again',
  'This is not where the alpha is',
  'I have been here too long and I know it',
  'I will close this as soon as I finish typing',
];

export function status(day, limits = DEFAULT_LIMITS) {
  const h = HARSH[limits.harshness] || HARSH.firm;
  const visitLimit = limits.visitMin * 60000;
  const dayLimit = limits.dayMin * 60000;
  const overDay = day.activeMs >= dayLimit;
  const overVisit = day.visitMs >= visitLimit;
  const inGrace = day.graceUntil > 0 && day.activeMs < day.graceUntil;
  const reason = overDay ? 'day' : overVisit ? 'visit' : null;
  const level = day.ignores;                       // escalation for copy
  const step = Math.min(reason === 'day' ? day.ignores : day.visitIgnores, h.grace.length - 1);
  const dayIgnoresUsed = day.dayIgnores || 0;
  const canIgnore = reason === 'day'
    ? dayIgnoresUsed < h.dayIgnores
    : day.visitIgnores < h.hardStopAfter;
  return {
    locked: !!reason && !inGrace,
    reason, inGrace, level, canIgnore,
    graceMin: h.grace[step],
    holdMs: h.holdS[Math.min(step, h.holdS.length - 1)] * 1000,
    mustType: day.ignores >= h.typeAfter || reason === 'day',
    phrase: PHRASES[Math.min(day.ignores, PHRASES.length - 1)],
    visitLeftMs: Math.max(0, visitLimit - day.visitMs),
    dayLeftMs: Math.max(0, dayLimit - day.activeMs),
    graceLeftMs: inGrace ? day.graceUntil - day.activeMs : 0,
    visitFrac: Math.min(1, day.visitMs / visitLimit),
    dayFrac: Math.min(1, day.activeMs / dayLimit),
    warn: !reason && (visitLimit - day.visitMs <= 60000 || dayLimit - day.activeMs <= 120000),
  };
}

// The player chose to stay. Grants a shrinking grace window.
export function ignore(day, limits = DEFAULT_LIMITS) {
  const st = status(day, limits);
  if (!st.locked || !st.canIgnore) return day;
  const d = { ...day };
  d.ignores += 1;
  d.visitIgnores += 1;
  if (st.reason === 'day') d.dayIgnores = (d.dayIgnores || 0) + 1;
  d.graceUntil = d.activeMs + st.graceMin * 60000;
  return d;
}

// Blunter each time it is ignored. {min} = minutes today, {n} = ignores,
// {visits} = visits today, {limit} = the limit that was hit.
const COPY = {
  gentle: [
    ['That\u2019s your {limit} minutes.', 'Good stopping point. Time to lock in on the real thing.'],
    ['Still here.', 'You set this limit for a reason. Wrap it up.'],
    ['Time to go.', 'Whatever comes in next will still be here tomorrow. Close it and lock in.'],
    ['This is drifting.', '{min} minutes today and {n} limits ignored. Each one buys you less.'],
    ['You\u2019re stalling.', 'Whatever you\u2019re putting off is still there. Go and start it.'],
    ['Last one.', 'One more ignore and this visit ends on its own.'],
    ['Visit over.', '{n} ignores. Come back after a proper break.'],
  ],
  firm: [
    ['Lock in.', '{limit} minutes are up. You came for the alpha and you have it.'],
    ['Lock in. Again.', 'You already ignored this once. Nothing on the next card beats the thing you\u2019re avoiding.'],
    ['You\u2019re scrolling.', '{min} minutes today, {n} limits ignored. This is the Twitter habit wearing a nicer shirt.'],
    ['Lock your ass in.', 'You\u2019ve ignored your own limit {n} times today. Nobody is making you do this. Last chance.'],
    ['Done. Out.', '{min} minutes. {n} ignores. This visit is over; go do the work.'],
  ],
  brutal: [
    ['Lock in.', 'Time\u2019s up. Leave.'],
    ['Lock your ass in.', 'You set {limit} minutes and blew through it. Last chance.'],
    ['Get out.', '{min} minutes, {n} ignores. You are procrastinating and you know it. This visit is over.'],
  ],
};

export function lockCopy(day, limits = DEFAULT_LIMITS) {
  const st = status(day, limits);
  const set = COPY[limits.harshness] || COPY.firm;
  // The last line of each set is the hard stop; it is only ever shown when
  // there really is no extension left.
  const i = st.reason === 'visit' && !st.canIgnore ? set.length - 1 : Math.min(day.ignores, set.length - 2);
  const [title, body] = set[i];
  const fill = (s) => s
    .replace('{min}', Math.round(day.activeMs / 60000))
    .replace('{n}', day.ignores)
    .replace('{visits}', day.visits)
    .replace('{limit}', st.reason === 'day' ? limits.dayMin : limits.visitMin)
    .replace(/\b1 minutes\b/g, '1 minute');
  let t = fill(title), b = fill(body);
  if (st.reason === 'visit' && !st.canIgnore) b += ' It opens again after 15 minutes away.';
  if (st.reason === 'day') {
    b = fill('That\u2019s all {limit} minutes for today across {visits} visits. ') + (st.canIgnore ? 'Come back tomorrow.' : 'The feed is shut until tomorrow.');
    if (day.ignores === 0) t = limits.harshness === 'gentle' ? 'Done for today.' : 'Day\u2019s budget spent.';
  }
  return { title: t, body: b };
}

// A check is opening the app when there was nothing new to see.
export function noteCheck(day) { return { ...day, checks: day.checks + 1 }; }

// A limit may always be tightened. It may only be loosened on a day when no
// limit has been ignored and none is currently hit: otherwise "raise the
// limit" would be the cheapest way past the lock.
export function mayLoosen(day, limits = DEFAULT_LIMITS) {
  const st = status(day, limits);
  return !day.ignores && !st.reason && !st.inGrace;
}
const RANK = { gentle: 0, firm: 1, brutal: 2 };
export function isLooser(next, cur) {
  return next.visitMin > cur.visitMin || next.dayMin > cur.dayMin || (RANK[next.harshness] ?? 1) < (RANK[cur.harshness] ?? 1);
}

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
  };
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
  d.lastSeen = now;
  return d;
}

export function tick(day, now, dtMs) {
  const d = ensureDay(day, now);
  const dt = Math.max(0, Math.min(MAX_TICK_MS, dtMs));
  d.activeMs += dt;
  d.visitMs += dt;
  d.lastSeen = now;
  return d;
}

const HARSH = {
  gentle: { grace: [5, 3, 2, 1], holdS: [0, 2, 3, 4], typeAfter: 99, hardStopAfter: 99, dayIgnores: 99 },
  firm:   { grace: [2, 1, 1, 0.5], holdS: [3, 5, 8, 10], typeAfter: 2, hardStopAfter: 99, dayIgnores: 3 },
  brutal: { grace: [1, 0.5], holdS: [6, 10], typeAfter: 1, hardStopAfter: 2, dayIgnores: 0 },
};

export const PHRASES = [
  'I am choosing to stay',
  'I would rather scroll than do the thing',
  'I am ignoring my own limit again',
  'This is not where the alpha is',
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
    ['That\u2019s your {limit} minutes.', 'Good stopping point. The feed will still be finite later.'],
    ['Still here.', 'You set this limit for a reason. Wrap it up.'],
    ['Time to go.', 'Nothing new is coming for a while. Close it.'],
    ['Enough for now.', 'You\u2019ve had {min} minutes today.'],
  ],
  firm: [
    ['Lock in.', '{limit} minutes are up. You came for the alpha and you have it.'],
    ['Lock in. Again.', 'You already ignored this once. Nothing on the next card beats the thing you\u2019re avoiding.'],
    ['You\u2019re scrolling.', '{min} minutes today, {n} limits ignored. This is the Twitter habit wearing a nicer shirt.'],
    ['Close it.', 'You\u2019ve ignored your own limit {n} times today. Nobody is making you do this.'],
    ['Seriously.', '{min} minutes. {n} ignores. Put the phone down and go do the work.'],
  ],
  brutal: [
    ['Lock in.', 'Time\u2019s up. Leave.'],
    ['Lock your ass in.', 'You set {limit} minutes and blew through it. Go.'],
    ['Pathetic.', '{min} minutes, {n} ignores. You are procrastinating and you know it.'],
    ['Get out.', 'There is nothing here for you today. The work is elsewhere.'],
  ],
};

export function lockCopy(day, limits = DEFAULT_LIMITS) {
  const st = status(day, limits);
  const set = COPY[limits.harshness] || COPY.firm;
  const [title, body] = set[Math.min(day.ignores, set.length - 1)];
  const fill = (s) => s
    .replace('{min}', Math.round(day.activeMs / 60000))
    .replace('{n}', day.ignores)
    .replace('{visits}', day.visits)
    .replace('{limit}', st.reason === 'day' ? limits.dayMin : limits.visitMin);
  let t = fill(title), b = fill(body);
  if (st.reason === 'day') {
    b = fill('That\u2019s all {limit} minutes for today across {visits} visits. ') + (st.canIgnore ? 'Come back tomorrow.' : 'The feed is shut until tomorrow.');
    if (day.ignores === 0) t = limits.harshness === 'gentle' ? 'Done for today.' : 'Day\u2019s budget spent.';
  }
  return { title: t, body: b };
}

// A check is opening the app when there was nothing new to see.
export function noteCheck(day) { return { ...day, checks: day.checks + 1 }; }

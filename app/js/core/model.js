// The app's verbs. Everything the UI does to saved state goes through here.

import * as store from './store.js';
import * as lockin from './lockin.js';
import * as adaptive from './adaptive.js';
import * as prefs from './prefs.js';
import * as fsrs from './fsrs.js';
import { dayKey, addDays, weekOf } from './dates.js';
import { buildDeck, windowId, nextWindowAt, nextGame, WINDOW_MS, MAX_FEED } from './deck.js';
import { GAME_ORDER } from './games.js';
import { TOPICS, DEFAULT_TOPICS, SUGGESTED_ACCOUNTS } from '../data/topics.js';

export const COUNT_STAGES = [
  { id: 'running', name: 'Running count', blurb: 'Keep the Hi-Lo count as cards go by.', short: 'Hi-Lo, card by card' },
  { id: 'true', name: 'True count', blurb: 'Divide by the decks left in the shoe.', short: 'Count ÷ decks left' },
  { id: 'speed', name: 'Deck countdown', blurb: 'A full deck against the clock.', short: 'Against the clock' },
  { id: 'strategy', name: 'Basic strategy', blurb: 'The right play for every hand.', short: 'The right play' },
  { id: 'deviations', name: 'Deviations', blurb: 'When the count changes the play.', short: 'The count decides' },
];

export const DEFAULT_PROFILE = {
  onboarded: false,
  topics: DEFAULT_TOPICS,
  accounts: SUGGESTED_ACCOUNTS.slice(0, 7).map((a) => ({ handle: a.handle, muted: false })),
  limits: { ...lockin.DEFAULT_LIMITS },
  french: { on: true, level: 'A2' },
  count: { on: true, unlocked: 1, rules: { h17: true, das: true, surrender: true }, decks: 6 },
  games: { on: true },
  srs: { on: true },
  look: 'light',
  sound: true,
  haptics: true,
  instead: '',
};

const FRENCH_START = { A1: 1.5, A2: 3.5, B1: 6, B2: 8.5 };

export function profile() {
  const p = store.get('state/profile') || {};
  return {
    ...DEFAULT_PROFILE, ...p,
    limits: { ...DEFAULT_PROFILE.limits, ...(p.limits || {}) },
    french: { ...DEFAULT_PROFILE.french, ...(p.french || {}) },
    count: { ...DEFAULT_PROFILE.count, ...(p.count || {}), rules: { ...DEFAULT_PROFILE.count.rules, ...(p.count?.rules || {}) } },
    games: { ...DEFAULT_PROFILE.games, ...(p.games || {}) },
    srs: { ...DEFAULT_PROFILE.srs, ...(p.srs || {}) },
  };
}
export function saveProfile(patch) {
  const next = { ...profile(), ...patch };
  store.set('state/profile', next);
  return next;
}
export function setFrenchLevel(level) {
  const p = profile();
  saveProfile({ french: { ...p.french, level } });
  // Re-seat the adaptive skill at the chosen band; it adapts from there.
  const pr = progress();
  pr.skills = { ...pr.skills, french: { ...adaptive.newSkill(FRENCH_START[level] || 3.5), xp: pr.skills.french?.xp || 0, best: pr.skills.french?.best || {}, at: Date.now() } };
  saveProgress(pr);
}
export const isOnboarded = () => !!store.get('state/profile')?.onboarded;

// ------------------------------------------------------------------ progress

export function progress() {
  const p = store.get('state/progress') || {};
  return { skills: {}, streak: { n: 0, last: '', best: 0, freezes: 0 }, xp: 0, lastGame: '', seenFr: [], weakFr: {}, weakBj: {}, ...p };
}

export function skill(id) {
  const p = progress();
  if (p.skills[id]) return p.skills[id];
  let start = 3;
  if (id === 'french') start = FRENCH_START[profile().french.level] || 3.5;
  if (id.startsWith('count:')) start = 2;
  return adaptive.newSkill(start);
}

function saveProgress(p) { store.set('state/progress', p); }

// Records one answered drill item. Returns what the UI needs to celebrate.
export function answer(skillId, correct, part = '') {
  const p = progress();
  const before = skill(skillId);
  const res = adaptive.update(before, correct, undefined, part);
  p.skills = { ...p.skills, [skillId]: { ...res.state, at: Date.now() } };
  p.xp += res.gained;
  const streakEvent = touchStreak(p);
  saveProgress(p);
  const kind = skillId.split(':')[0];
  const dayField = { french: 'french', count: 'count', game: 'games', srs: 'srs' }[kind];
  if (dayField) bumpDay({ [dayField]: 1, [dayField + 'Right']: correct ? 1 : 0, xp: res.gained });
  return { ...res, streakEvent, before };
}

// One hand of Rikken: points won or lost, and how many of the player's choices
// matched the best one. Points up and down are counted apart, because a day's
// counters only ever grow.
export function rikkenHand({ points, choices, good }) {
  const p = progress(), gained = 5 + good;
  const s = p.skills.rikken || { hands: 0, points: 0, choices: 0, good: 0 };
  p.skills = { ...p.skills, rikken: { hands: s.hands + 1, points: s.points + points, choices: s.choices + choices, good: s.good + good, at: Date.now() } };
  p.xp += gained;
  const streakEvent = touchStreak(p);
  saveProgress(p);
  bumpDay({ rikken: 1, rikkenUp: Math.max(0, points), rikkenDown: Math.max(0, -points), rikkenChoices: choices, rikkenGood: good, xp: gained });
  return { gained, streakEvent };
}
export const rikkenTotals = () => progress().skills.rikken || null;

// The player says a typed answer marked wrong was in fact right (a valid
// phrasing the checker does not know). Re-scores that one answer.
export function overrule(skillId, before, part = '') {
  const p = progress();
  const wrong = adaptive.update(before, false, undefined, part);
  const right = adaptive.update(before, true, undefined, part);
  p.skills = { ...p.skills, [skillId]: { ...right.state, at: Date.now() } };
  p.xp += right.gained - wrong.gained;
  saveProgress(p);
  const kind = skillId.split(':')[0];
  const dayField = { french: 'french', count: 'count', game: 'games', srs: 'srs' }[kind];
  if (dayField) bumpDay({ [dayField + 'Right']: 1, xp: right.gained - wrong.gained, overruled: 1 });
  return right;
}

export function best(skillId, key, value, lowerIsBetter = false) {
  const p = progress();
  const s = { ...skill(skillId) };
  const r = adaptive.recordBest(s, key, value, lowerIsBetter);
  if (r) { p.skills = { ...p.skills, [skillId]: { ...s, at: Date.now() } }; saveProgress(p); }
  return r;
}

// A counting stage opens the next once it is solid: level 4.5 or more, with 80%
// right over at least the last 12 answers. Returns the stage it opened.
export function unlockNextStage(stageId) {
  const p = profile();
  const idx = COUNT_STAGES.findIndex((s) => s.id === stageId);
  if (idx < 0 || idx + 1 !== p.count.unlocked || idx + 1 >= COUNT_STAGES.length) return null;
  const s = skill('count:' + stageId);
  if (s.recent.length < 12 || adaptive.accuracy(s, 12) < 0.8 || s.skill < 4.5) return null;
  saveProfile({ count: { ...p.count, unlocked: idx + 2 } });
  return COUNT_STAGES[idx + 1];
}

// Items answered wrong come back sooner; getting them right lets them fade.
export function noteWeak(field, key, ok) {
  const p = progress();
  const w = { ...(p[field] || {}) };
  if (!ok) w[key] = Math.min(5, (w[key] || 1) + 1.5);
  else if (w[key]) { w[key] *= 0.55; if (w[key] < 1.2) delete w[key]; }
  p[field] = w;
  saveProgress(p);
}
export function noteSeenFrench(ids) {
  const p = progress();
  p.seenFr = [...(p.seenFr || []), ...ids].slice(-70);
  saveProgress(p);
}

// The daily streak: any rated card or finished drill keeps it. A freeze is
// earned every 7 days (two at most) and is spent automatically on a miss.
function touchStreak(p) {
  const today = dayKey(Date.now());
  const s = { ...p.streak };
  if (s.last === today) return null;
  let event = 'kept';
  if (!s.last) { s.n = 1; event = 'started'; }
  else {
    let gap = 0, d = s.last;
    while (d !== today && gap < 400) { d = addDays(d, 1); gap++; }
    const missed = gap - 1;
    if (missed <= 0) s.n += 1;
    else if (missed <= s.freezes) { s.freezes -= missed; s.n += 1; event = 'frozen'; }
    else { const had = s.n; s.n = 1; event = had ? 'restarted' : 'started'; }
  }
  if (s.n > 0 && s.n % 7 === 0 && s.freezes < 2) { s.freezes += 1; event = 'freeze-earned'; }
  s.last = today;
  s.best = Math.max(s.best || 0, s.n);
  p.streak = s;
  return { event, n: s.n };
}

export function streakStatus() {
  const s = progress().streak;
  const today = dayKey(Date.now());
  const alive = s.last === today || s.last === addDays(today, -1) || (s.last && s.freezes > 0 && s.last === addDays(today, -2));
  return { n: alive ? s.n : 0, doneToday: s.last === today, freezes: s.freezes, best: s.best || 0 };
}

// ----------------------------------------------------------------------- day

export function today(now = Date.now()) {
  const key = dayKey(now);
  return lockin.ensureDay(store.get('days/' + key), now);
}
let lastDayWrite = 0;
export function saveDay(day, opts = {}) {
  const now = Date.now();
  const { newVisit, ...rest } = day;
  const clean = lockin.countByDevice(store.get('days/' + rest.date), rest, store.deviceId());
  // Time ticks are frequent; write them through at most every 20 s.
  const urgent = opts.urgent || now - lastDayWrite > 20000;
  if (urgent) lastDayWrite = now;
  store.set('days/' + clean.date, clean, { silent: opts.silent, delay: urgent ? 300 : 20000 });
}
export function bumpDay(patch, opts = { urgent: true }) {
  const d = today();
  for (const [k, v] of Object.entries(patch)) d[k] = (d[k] || 0) + v;
  saveDay(d, opts);
  return d;
}
export const lockStatus = () => lockin.status(today(), profile().limits);
export const lockCopy = () => lockin.lockCopy(today(), profile().limits);
export const mayLoosenLimits = () => lockin.mayLoosen(today(), profile().limits);
// Returns false (and changes nothing) when the change would loosen a limit on
// a day it has already been hit or ignored.
export function setLimits(patch) {
  const cur = profile().limits; const next = { ...cur, ...patch };
  if (lockin.isLooser(next, cur) && !mayLoosenLimits()) return false;
  saveProfile({ limits: next });
  return true;
}
export function ignoreLock() { const d = lockin.ignore(today(), profile().limits); saveDay(d, { urgent: true }); return d; }
export function arrive(now = Date.now()) { const d = lockin.arrive(today(now), now); saveDay(d, { urgent: true }); return d; }
export function tick(now, dt) { const d = lockin.tick(today(now), now, dt, store.deviceId()); saveDay(d, { silent: true }); return d; }

export function logIntercept(from) {
  const d = today();
  d.intercepts += 1;
  d.interceptFrom = { ...(d.interceptFrom || {}), [from]: ((d.interceptFrom || {})[from] || 0) + 1 };
  saveDay(d, { urgent: true });
}

// ---------------------------------------------------------------------- feed

export function allCards() { return store.list('cards').map(([id, c]) => ({ id, ...c })); }
export function ratings() { return store.list('ratings').map(([id, r]) => ({ id, ...r })); }
export function prefModel() { return prefs.buildModel(ratings()); }

export const MAX_AGE_MS = 4 * 24 * 3600 * 1000;   // stale news is not shown late

// One key per story, however its link is spelled: host without www/m, path
// without index.html or a trailing slash, no query or fragment, lower case;
// papers by their arXiv id whichever site serves them.
export function storyKey(card) {
  const u = String(card?.url || '');
  // Release notes often live on one rolling page: each version is its own story.
  const ver = card?.sourceType === 'release' ? (String(card.title || '').match(/\bv?(\d+\.\d+(?:\.\d+)*)\b/) || [])[1] : null;
  if (ver) { try { const x = new URL(u); return `rel:${x.hostname.toLowerCase()}${x.pathname.toLowerCase()}#${ver}`; } catch { /* fall through */ } }
  const ax = u.match(/(?:arxiv\.org|alphaxiv\.org|ar5iv\.(?:org|labs\.arxiv\.org)|huggingface\.co\/papers)\/(?:abs\/|pdf\/|html\/)?(\d{4}\.\d{4,5})/i);
  if (ax) return 'arxiv:' + ax[1];
  try {
    const x = new URL(u);
    const host = x.hostname.toLowerCase().replace(/^(www|m|mobile|old|amp)\./, '');
    const keep = ['id', 'v', 'p'].map((k) => (x.searchParams.has(k) ? k + '=' + x.searchParams.get(k) : '')).filter(Boolean).join('&');
    const path = x.pathname.toLowerCase().replace(/\/(index\.(html?|php))?$/, '').replace(/\.html?$/, '');
    return host + path + (keep ? '?' + keep : '');
  } catch { return 'id:' + card?.id; }
}

// Posts from X in the shape of a card. `posts` are everything the chosen
// accounts wrote; `home` are the few the agent picked from the X home page.
const asCard = (id, d, chosen) => ({
  ...d, id, post: true, sourceType: 'x', domain: 'x.com', publishedAt: d.at, addedAt: d.capturedAt,
  title: (d.text || d.quoted?.text || d.link?.title || 'Post').replace(/\s+/g, ' ').slice(0, 90),
  ...(chosen ? {} : { account: undefined, by: d.author }),
});
export function homePicks() { return store.list('home').map(([id, d]) => asCard(id, d, false)); }
// Newest first, a reply giving way to posts up to six hours older, and not the same person twice running while someone else waits.
const rank = (c) => c.publishedAt - (c.kind === 'reply' ? 6 * 3600000 : 0);
export function accountPosts(now = Date.now()) {
  const on = new Set(profile().accounts.filter((a) => !a.muted).map((a) => a.handle.toLowerCase()));
  const left = store.list('posts').map(([id, d]) => asCard(id, d, true))
    .filter((c) => on.has(String(c.account).toLowerCase()) && now - c.addedAt < MAX_AGE_MS && c.author)
    .sort((a, b) => rank(b) - rank(a) || (a.id < b.id ? 1 : -1));
  const out = [];
  while (left.length) {
    const last = out[out.length - 1]?.account;
    const i = left.findIndex((c) => c.account !== last);
    out.push(...left.splice(Math.max(0, i), 1));
  }
  return out;
}

export function unseenFeed(now = Date.now()) {
  const rated = new Set(store.list('ratings').map(([id]) => id));
  // Stories already rated under another id or link are not shown again.
  const seenStories = new Set(store.list('ratings').map(([, r]) => (r.url ? storyKey({ ...r, sourceType: (r.f || []).includes('type:release') ? 'release' : undefined }) : null)).filter(Boolean));
  // Topics narrow what is found by searching; an account you chose is wanted whatever it is about.
  const topics = new Set(profile().topics);
  const muted = new Set(profile().accounts.filter((a) => a.muted).map((a) => a.handle.toLowerCase()));
  const taken = new Set();
  const fresh = [...allCards(), ...homePicks()]
    .filter((c) => !rated.has(c.id)
      && (c.addedAt || 0) <= now
      && (now - (c.addedAt || 0)) < MAX_AGE_MS
      && (c.account || !c.topic || topics.has(c.topic))
      && !(c.account && muted.has(String(c.account).toLowerCase().replace(/^@/, ''))))
    .sort((a, b) => (b.score || 0) - (a.score || 0) || (a.addedAt || 0) - (b.addedAt || 0) || String(a.id).localeCompare(String(b.id)))
    .filter((c) => {
      const k = storyKey(c);
      if (seenStories.has(k) || taken.has(k)) return false;
      taken.add(k);
      return true;
    });
  const picked = prefs.rank(prefModel(), fresh);
  // Posts by chosen accounts are never held back or ranked away: all of them
  // come, turn about with the agent's picks.
  const posts = accountPosts(now).filter((c) => {
    const k = storyKey(c);
    if (rated.has(c.id) || seenStories.has(k) || taken.has(k)) return false;
    taken.add(k);
    return true;
  });
  // Three queues taking turns, so a long X home page never buries the agent's cards or the accounts.
  const lanes = [picked.shown.filter((c) => !c.post), posts, picked.shown.filter((c) => c.post)];
  const shown = [];
  for (let i = 0; i < Math.max(...lanes.map((l) => l.length)); i++) for (const l of lanes) shown.push(...l.slice(i, i + 1));
  return { shown, held: picked.held };
}

export function rateCard(card, r, opened = false) {
  if (store.get('ratings/' + card.id)) return false;
  store.set('ratings/' + card.id, { r, at: Date.now(), f: prefs.featuresOf(card), opened, title: card.title, url: card.url });
  // Passing over a card is not a day kept.
  const p = progress(); const ev = r === 'skip' ? null : touchStreak(p); if (ev) saveProgress(p);
  const d = today(); const w = String(windowId(Date.now()));
  d.feedWin = { w, n: (d.feedWin?.w === w ? d.feedWin.n : 0) + 1 };
  saveDay(d, { silent: true });
  recount();
  return ev;
}
// Every card passed, newest first, with its content while that is still kept.
export function passed() {
  const get = (id) => { const c = store.get('cards/' + id); if (c) return { id, ...c }; const p = store.get('posts/' + id); if (p) return asCard(id, p, true); const h = store.get('home/' + id); return h ? asCard(id, h, false) : null; };
  return ratings().sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1)).map((r) => ({ ...r, card: get(r.id) }));
}
// A change of mind about a card already passed. It keeps its place and its
// day, so the list reads the same everywhere and no day is counted twice.
export function rerate(card, r) {
  const was = store.get('ratings/' + card.id);
  if (!was || was.r === r) return null;
  store.set('ratings/' + card.id, { ...was, r, f: prefs.featuresOf(card) });
  const from = new Date(was.at).setHours(0, 0, 0, 0);
  if (from === new Date().setHours(0, 0, 0, 0)) recount();
  else {
    const path = 'days/' + dayKey(was.at), d = store.get(path);
    if (d) { const c = tally(from, new Date(from).setHours(24, 0, 0, 0)); store.set(path, { ...d, ...c }, { silent: true }); }
  }
  const p = progress(); const ev = r === 'skip' ? null : touchStreak(p); if (ev) saveProgress(p);
  return { was: was.r, ev };
}
function tally(from, to = Infinity) {
  const c = { alpha: 0, slop: 0, skip: 0 };
  for (const [, r] of store.list('ratings')) if (r.at >= from && r.at < to && c[r.r] != null) c[r.r] += 1;
  return { feedSeen: c.alpha + c.slop + c.skip, alpha: c.alpha, slop: c.slop, skipped: c.skip };
}
export function unrate(cardId) {
  const r = store.get('ratings/' + cardId);
  if (!r) return;
  store.remove('ratings/' + cardId);
  const d = today();
  if (d.feedWin?.n > 0) { d.feedWin = { ...d.feedWin, n: d.feedWin.n - 1 }; saveDay(d, { silent: true }); }
  recount();
}
// Today's card counts are whatever today's ratings say; they are never
// counted separately, so an undo cannot be resurrected by a merge.
export function recount(now = Date.now()) {
  const d = today(now); const from = new Date(now).setHours(0, 0, 0, 0);
  const next = tally(from);
  if (Object.keys(next).every((k) => d[k] === next[k])) return;
  saveDay({ ...d, ...next }, { silent: true });
}
export function noteOpened() { bumpDay({ opened: 1 }); }

export function feedMeta() { return store.get('meta/feed') || null; }

// What is coming next, and when: held-over cards, cards already found and
// queued, or the agent's next look. `late` is a look that should have finished by
// now. Null when nothing is known, so no screen has to invent a time.
const RUN_TAKES_MS = 12 * 60000;
export function nextUp(now = Date.now()) {
  const q = queued(now);
  const over = heldOver(now) ? nextWindowAt(now) : Infinity;
  if (q.length || over < Infinity) return { at: Math.min(q[0] ?? Infinity, over), kind: 'cards' };
  const at = feedMeta()?.nextRunAt;
  if (!at) return null;
  if (at > now) return { at, kind: 'look' };
  return { at, kind: now - at < RUN_TAKES_MS ? 'looking' : 'late' };
}
// When to look again: that time, or the next 20-minute mark.
export function nextRefreshAt(now = Date.now()) {
  const n = nextUp(now);
  return n && n.at > now ? n.at : nextWindowAt(now);
}

// Release times of cards the agent has already vetted but that are held for a
// later 20-minute mark. Soonest first.
export function queued(now = Date.now()) {
  const rated = new Set(store.list('ratings').map(([id]) => id));
  return allCards().filter((c) => (c.addedAt || 0) > now && !rated.has(c.id)).map((c) => c.addedAt).sort((a, b) => a - b);
}

// Cards that are ready but over this window's cap: they come next window.
export function heldOver(now = Date.now()) {
  const d = today(now); const w = String(windowId(now));
  const n = d.feedWin?.w === w ? d.feedWin.n : 0;
  return Math.max(0, unseenFeed(now).shown.length - Math.max(0, MAX_FEED - n));
}

export function currentDeck(now = Date.now()) {
  const p = profile();
  const { shown, held } = unseenFeed(now);
  const d = today(now);
  const w = String(windowId(now));
  const done = d.drillSlots?.[w] || {};
  const pr = progress();
  const deck = buildDeck({
    feed: shown, now, done,
    shownThisWindow: d.feedWin?.w === w ? d.feedWin.n : 0,
    digest: newDigest(now),
    warmup: !(d.drillsDone || 0) && !(d.feedSeen || 0),
    rotate: d.drillsDone || 0,
    drills: { srs: p.srs.on, french: p.french.on, count: p.count.on, game: p.games.on },
    srsDue: dueFacts(now).length,
    gameId: nextGame(GAME_ORDER, pr.lastGame),
  });
  return { ...deck, held, window: w };
}

// Skipped by a swipe and then undone: it is waiting again.
export function unmarkDrill(kind) {
  const d = today(); const w = String(windowId(Date.now()));
  if (!d.drillSlots?.[w]?.[kind]) return;
  const { [kind]: gone, ...left } = d.drillSlots[w];
  d.drillSlots = { ...d.drillSlots, [w]: gone > 1 ? { ...left, [kind]: gone - 1 } : left };
  saveDay(d, { urgent: true });
}

// `again`: the second showing of a drill that was skipped, already counted for this window.
export function markDrillDone(kind, gameId, skipped = false, again = false) {
  const d = today();
  const w = String(windowId(Date.now()));
  // Keep only this window and the previous one.
  const keep = {};
  for (const k of Object.keys(d.drillSlots || {})) if (Number(k) >= Number(w) - 1) keep[k] = d.drillSlots[k];
  keep[w] = { ...(keep[w] || {}), [kind]: (Number(keep[w]?.[kind]) || 0) + (again ? 0 : 1) };
  d.drillSlots = keep;
  if (!skipped) d.drillsDone = (d.drillsDone || 0) + 1;
  saveDay(d, { urgent: true });
  if (kind === 'game' && gameId) { const p = progress(); p.lastGame = gameId; saveProgress(p); }
}

// ----------------------------------------------------------------------- srs

const CHUNK = 120;

function everyFact() {
  const out = [];
  const st = {}, cut = {};
  for (const [, doc] of store.list('srsState')) { Object.assign(st, doc.st || {}); Object.assign(cut, doc.cut || {}); }
  for (const [chunk, doc] of store.list('srsFacts')) {
    for (const [id, f] of Object.entries(doc.facts || {})) out.push({ id, chunk, ...f, srs: st[id] || fsrs.newCard(), cut: cut[id] > 0 ? cut[id] : 0 });
  }
  return out;
}
export const facts = () => everyFact().filter((f) => !f.cut);
export const factCount = () => facts().length;

// A deleted fact is marked, not erased: it can be put back, and importing the
// same export again does not bring it back. The mark is when it was deleted, or
// minus when it was put back, so two devices agree on the later of the two.
export const deletedFacts = () => everyFact().filter((f) => f.cut).sort((a, b) => b.cut - a.cut);
function markCut(fact, on) {
  const path = 'srsState/' + fact.chunk;
  const doc = store.get(path) || { st: {} };
  // Always later than the mark it replaces, even within a millisecond.
  const at = Math.max(Date.now(), Math.abs(doc.cut?.[fact.id] || 0) + 1);
  store.set(path, { ...doc, cut: { ...doc.cut, [fact.id]: on ? at : -at } });
}
export const deleteFact = (fact) => markCut(fact, true);
export const restoreFact = (fact) => markCut(fact, false);

// A subject is the first part of a deck name: 'History › Rome' is in History.
// A paused one stops coming up; its facts and their schedule stay as they are.
export const subjectOf = (deck) => String(deck || '').split(' › ')[0] || 'No deck';
export const isPaused = (fact, p = profile()) => (p.srs.paused || []).includes(subjectOf(fact.c));
export function pauseSubject(subject, on) {
  const p = profile();
  const rest = (p.srs.paused || []).filter((s) => s !== subject);
  saveProfile({ srs: { ...p.srs, paused: on ? [...rest, subject] : rest } });
}

export const NEW_PER_DAY = 30;
const NEW_EVERY = 3; // one new fact after every so many reviews

// Turn about between the decks the facts came from, so one big deck does not
// crowd out the small ones. Keeps the order inside each deck.
export function mixDecks(list, start = 0) {
  const by = new Map();
  for (const f of list) { const k = f.c || ''; if (!by.has(k)) by.set(k, []); by.get(k).push(f); }
  const decks = [...by.keys()].sort().map((k) => by.get(k));
  const out = [];
  for (let i = 0; out.length < list.length; i++) { const f = decks[(i + start) % decks.length].shift(); if (f) out.push(f); }
  return out;
}

// Not now: it stays due and comes back in a later round today, unscored.
export const SKIP_REST_MS = 30 * 60000;
export function skipFact(fact, now = Date.now()) {
  const d = today(now);
  d.srsSkips = { ...d.srsSkips, [fact.id]: now };
  saveDay(d, { silent: true });
}

export function dueFacts(now = Date.now()) {
  const d = today(now);
  const p = profile();
  const all = facts().filter((f) => !isPaused(f, p) && !(now - (d.srsSkips?.[f.id] || 0) < SKIP_REST_MS));
  const due = mixDecks(all.filter((f) => f.srs.reps > 0 && fsrs.isDue(f.srs, now)).sort((a, b) => a.srs.due - b.srs.due), d.srs || 0);
  const newLeft = Math.max(0, NEW_PER_DAY - (d.srsNew || 0));
  const fresh = mixDecks(all.filter((f) => !f.srs.reps), d.srs || 0).slice(0, newLeft);
  const out = [];
  while (due.length || fresh.length) out.push(...due.splice(0, NEW_EVERY), ...fresh.splice(0, 1));
  return out;
}

export function reviewFact(fact, rating, now = Date.now()) {
  const next = fsrs.review(fact.srs, rating, now);
  const path = 'srsState/' + fact.chunk;
  const doc = store.get(path) || { st: {} };
  store.set(path, { ...doc, st: { ...doc.st, [fact.id]: next } });
  if (!fact.srs.reps) bumpDay({ srsNew: 1 });
  const p = progress();
  const before = skill('srs');
  const res = adaptive.update(before, rating > 1);
  p.skills = { ...p.skills, srs: { ...res.state, at: Date.now() } };
  p.xp += res.gained;
  const streakEvent = touchStreak(p);
  saveProgress(p);
  bumpDay({ srs: 1, srsRight: rating > 1 ? 1 : 0, xp: res.gained });
  return { next, gained: res.gained, streakEvent, state: res.state };
}

// Imports facts (from RemNote or pasted text). Existing ids keep their
// schedule, so importing the same export twice changes nothing.
export function importFacts(cards) {
  const known = everyFact();
  const have = new Set(known.map((f) => f.id));
  const text = (c) => `${String(c.f ?? c.front ?? '').trim().toLowerCase()}\u0001${String(c.b ?? c.back ?? '').trim().toLowerCase()}`;
  const haveText = new Set(known.map(text));
  const fresh = cards.filter((c) => { const t = text(c); if (have.has(c.id) || haveText.has(t)) return false; have.add(c.id); haveText.add(t); return true; });
  let chunks = store.list('srsFacts').map(([id, doc]) => ({ id, n: Object.keys(doc.facts || {}).length }));
  let i = 0;
  while (i < fresh.length) {
    let target = chunks.find((c) => c.n < CHUNK);
    if (!target) { target = { id: 'c' + String(chunks.length).padStart(3, '0'), n: 0 }; chunks.push(target); }
    const take = fresh.slice(i, i + (CHUNK - target.n));
    const fdoc = store.get('srsFacts/' + target.id) || { facts: {} };
    const sdoc = store.get('srsState/' + target.id) || { st: {} };
    const f2 = { ...fdoc.facts }, s2 = { ...sdoc.st };
    for (const c of take) {
      f2[c.id] = { f: c.front, b: c.back, k: c.kind, c: c.context || '' };
      if (c.srs && c.srs.reps) s2[c.id] = c.srs;
    }
    store.set('srsFacts/' + target.id, { facts: f2 });
    store.set('srsState/' + target.id, { ...sdoc, st: s2 });
    target.n += take.length;
    i += take.length;
  }
  return { added: fresh.length, skipped: cards.length - fresh.length };
}

export function deleteAllFacts() {
  for (const [id] of store.list('srsFacts')) store.remove('srsFacts/' + id);
  for (const [id] of store.list('srsState')) store.remove('srsState/' + id);
}

// ------------------------------------------------------------------ accounts

export function accountRows() {
  const stats = prefs.accountStats(ratings());
  return profile().accounts.map((a) => ({ ...a, stats: stats[a.handle.toLowerCase()] || { shown: 0, alpha: 0, slop: 0, rate: null } }));
}
// Accepts "@name", "name", or a profile or post link on x.com / twitter.com
// (with or without https, www, mobile or m).
export const cleanHandle = (h) => String(h).trim().replace(/^(https?:\/\/)?((www|mobile|m)\.)?(x|twitter)\.com\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '');
const NOT_HANDLES = new Set(['i', 'home', 'explore', 'search', 'notifications', 'messages', 'settings', 'hashtag', 'intent', 'share', 'compose', 'login', 'logout', 'signup', 'tos', 'privacy', 'jobs', 'about', 'download']);
export const validHandle = (h) => /^[A-Za-z0-9_]{1,15}$/.test(h) && !NOT_HANDLES.has(h.toLowerCase());
/** As many as the X reader gets through in one read (MAX_ACCOUNTS in pipeline/x/assemble.mjs). */
export const MAX_ACCOUNTS = 40;
export function addAccount(raw) {
  const handle = cleanHandle(raw);
  if (!validHandle(handle)) return { error: 'That doesn\u2019t look like an X handle.' };
  const p = profile();
  if (p.accounts.some((a) => a.handle.toLowerCase() === handle.toLowerCase())) return { error: 'Already on your list.' };
  if (p.accounts.length >= MAX_ACCOUNTS) return { error: `${MAX_ACCOUNTS} is the most one read can get through. Remove one first.` };
  saveProfile({ accounts: [...p.accounts, { handle, muted: false }] });
  return { ok: true };
}
export function removeAccount(handle) { saveProfile({ accounts: profile().accounts.filter((a) => a.handle !== handle) }); }
export function toggleMute(handle) { saveProfile({ accounts: profile().accounts.map((a) => (a.handle === handle ? { ...a, muted: !a.muted } : a)) }); }

/**
 * What the X reader last did. The browser extension reads at most every eleven hours, while the
 * person's browser is open. The older reader on GitHub (still possible to run by hand) has no `by`.
 */
export function readerState(now = Date.now()) {
  const r = store.get('reader/x');
  const day = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
  const browser = r?.by === 'browser';
  const next = browser ? r.at + 11 * 3600000 : [11, 23, 35].map((h) => day + (h * 60 + 23) * 60000).find((t) => t > now);
  if (!r || !Number.isFinite(r.at)) return { kind: 'never', next };
  const kind = r.status === 'auth' ? 'auth' : r.status === 'blocked' && !r.read ? 'blocked' : r.read > 0 ? 'read' : r.status === 'rate-limited' ? 'slow' : 'empty';
  return { kind, next, browser, at: r.at, read: r.read || 0, total: r.total || 0 };
}
export function digests() { return store.list('digests').map(([id, d]) => ({ id, ...d })).sort((a, b) => (a.date < b.date ? 1 : -1)); }

// ---------------------------------------------------------------- scoreboard

export function week(offset = 0, now = Date.now()) {
  const keys = weekOf(addDays(dayKey(now), offset * 7));
  const days = keys.map((k) => ({ key: k, ...(store.get('days/' + k) || lockin.newDay(k)) }));
  const sum = (f) => days.reduce((a, d) => a + (d[f] || 0), 0);
  return {
    keys, days,
    minutes: sum('activeMs') / 60000,
    intercepts: sum('intercepts'), visits: sum('visits'), ignores: sum('ignores'),
    feedSeen: sum('feedSeen'), alpha: sum('alpha'), slop: sum('slop'), skipped: sum('skipped'),
    srs: sum('srs'), srsRight: sum('srsRight'),
    french: sum('french'), frenchRight: sum('frenchRight'),
    count: sum('count'), countRight: sum('countRight'),
    games: sum('games'), gamesRight: sum('gamesRight'),
    rikken: sum('rikken'), rikkenPoints: sum('rikkenUp') - sum('rikkenDown'), rikkenChoices: sum('rikkenChoices'), rikkenGood: sum('rikkenGood'),
    xp: sum('xp'), activeDays: days.filter((d) => d.activeMs > 0).length,
  };
}

export { TOPICS, WINDOW_MS, adaptive };

// The digest worth showing: from the last day, with something in it.
export function latestDigest(now = Date.now()) {
  const d = digests()[0];
  if (!d || !d.generatedAt || now - d.generatedAt > 30 * 3600000) return null;
  return d.whatsNew || (d.clusters || []).length || (d.accounts || []).some((a) => (a.lines || []).length) ? d : null;
}
export function newDigest(now = Date.now()) { const d = latestDigest(now); return d && d.generatedAt > (progress().digestAt || 0) ? d : null; }
export function markDigestSeen(d) { const p = progress(); p.digestAt = Math.max(p.digestAt || 0, d.generatedAt); saveProgress(p); }

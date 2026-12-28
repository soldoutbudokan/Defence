// French exercise engine: answer checking, tile building and exercise
// generation. Pure data in, pure data out — no DOM.

import { SENTENCES, VOCAB } from '../data/french.js';
import { pick, shuffle } from './rng.js';

export const LEVELS = ['A1', 'A2', 'B1', 'B2'];

/** Continuous skill 1–10 → level band. */
export function levelFromSkill(skill) {
  const x = Number.isFinite(skill) ? skill : 1;
  if (x < 2.5) return 'A1';
  if (x < 5) return 'A2';
  if (x < 7.5) return 'B1';
  return 'B2';
}

// ───────────────────────── text helpers ─────────────────────────

/** Lowercase, trim, collapse spaces, straighten apostrophes, drop final punctuation. */
export function normalize(s) {
  return String(s ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u2019\u2018\u02bc\u0060\u00b4]/g, "'")
    .replace(/[\u00a0\u202f\u2009]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s.?!…:;,]+$/u, '');
}

export function stripAccents(s) {
  return String(s ?? '')
    .replace(/œ/g, 'oe').replace(/Œ/g, 'OE')
    .replace(/æ/g, 'ae').replace(/Æ/g, 'AE')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC');
}

// Comparison key: normalize, then ignore internal punctuation (a missing
// comma in a dictation is not a French mistake worth failing).
function key(s) {
  return normalize(s).replace(/[,;:!?.…«»"()]/g, ' ').replace(/\s+/g, ' ').trim();
}
// Looser key: no accents, hyphens read as spaces ("peux tu" ~ "peux-tu").
function looseKey(s) {
  return stripAccents(key(s)).replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
}

function candidates(item) {
  return [item.fr, ...(item.alt || [])];
}

/** Damerau-Levenshtein (optimal string alignment) distance. */
export function editDistance(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev2 = null;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, prev2[j - 2] + 1);
      }
      cur.push(d);
    }
    prev2 = prev;
    prev = cur;
  }
  return prev[n];
}

// Every word form that occurs anywhere in the content (distractor tiles
// included: they are real words chosen as near-misses). A "typo" that lands
// on one of these is far more likely a grammar or vocabulary error.
let lexicon = null;
function getLexicon() {
  if (!lexicon) {
    lexicon = new Set();
    const add = (text) => { for (const w of looseKey(text).split(' ')) if (w) lexicon.add(w); };
    for (const it of SENTENCES) { add(it.fr); (it.alt || []).forEach(add); (it.distract || []).forEach(add); }
    for (const it of VOCAB) add(it.fr);
  }
  return lexicon;
}

// A forgivable typo: same number of words, exactly one word differs, by one
// edit, inside a word of ≥ 5 letters, the typed word is not itself a real
// word, and the slip is not in the last two letters (French endings carry
// the grammar: parle/parles/parlent, allé/allée, petit/petite).
function isTypoOf(input, target) {
  const a = looseKey(input), b = looseKey(target);
  if (b.length < 12) return false;
  const wa = a.split(' '), wb = b.split(' ');
  if (wa.length !== wb.length) return false;
  let diff = -1;
  for (let i = 0; i < wb.length; i++) {
    if (wa[i] !== wb[i]) {
      if (diff !== -1) return false;
      diff = i;
    }
  }
  if (diff === -1) return false;
  const typed = wa[diff], want = wb[diff];
  if (want.length < 5) return false;
  if (editDistance(typed, want) !== 1) return false;
  if (getLexicon().has(typed)) return false;
  let p = 0;
  while (p < typed.length && p < want.length && typed[p] === want[p]) p++;
  let sfx = 0;
  while (sfx < typed.length - p && sfx < want.length - p &&
         typed[typed.length - 1 - sfx] === want[want.length - 1 - sfx]) sfx++;
  return sfx >= 2;
}

/**
 * Check a typed answer.
 * @returns {{ok:boolean, exact:boolean, accentOnly:boolean, typo:boolean, best:string}}
 */
export function checkTyped(input, item) {
  const cands = candidates(item);
  const k = key(input);
  const res = (ok, exact, accentOnly, typo, best) => ({ ok, exact, accentOnly, typo, best });
  if (!k) return res(false, false, false, false, item.fr);
  for (const c of cands) if (key(c) === k) return res(true, true, false, false, c);
  const lk = looseKey(input);
  for (const c of cands) if (looseKey(c) === lk) return res(true, false, true, false, c);
  for (const c of cands) if (isTypoOf(input, c)) return res(true, false, false, true, c);
  // Wrong: show the accepted rendering closest to what was typed.
  let best = item.fr, bestD = Infinity;
  for (const c of cands) {
    const d = editDistance(lk, looseKey(c));
    if (d < bestD) { bestD = d; best = c; }
  }
  return res(false, false, false, false, best);
}

const EDGE_PUNCT = /^[\s,.;:!?…«»"()]+|[\s,.;:!?…«»"()]+$/gu;

/**
 * Split a sentence into tiles. Elided forms ("J'ai", "qu'il") and hyphenated
 * forms ("Peux-tu", "Est-ce") stay whole; punctuation is dropped.
 */
export function tokenize(fr) {
  return String(fr ?? '')
    .replace(/[\u00a0\u202f]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(EDGE_PUNCT, ''))
    .filter(Boolean);
}

export function wordCount(fr) {
  return tokenize(fr).length;
}

/** Check an ordered list of tiles against the sentence and its alts. */
export function checkBuilt(tiles, item) {
  const k = key((tiles || []).join(' '));
  if (!k) return false;
  return candidates(item).some((c) => key(c) === k);
}

// ───────────────────────── item selection ─────────────────────────

const byLevel = (list) => {
  const m = { A1: [], A2: [], B1: [], B2: [] };
  for (const it of list) m[it.level].push(it);
  return m;
};
const SENT_BY_LEVEL = byLevel(SENTENCES);
const VOCAB_BY_LEVEL = byLevel(VOCAB);
const BY_ID = new Map([...SENTENCES, ...VOCAB].map((it) => [it.id, it]));

export function itemById(id) {
  return BY_ID.get(id) || null;
}

function weakWeight(ctx, id) {
  const w = ctx && ctx.weak;
  if (!w) return 0;
  const val = typeof w.get === 'function' ? w.get(id) : w[id];
  return Number.isFinite(val) && val > 0 ? Math.min(val, 5) : 0;
}

function weightedPick(rng, entries) {
  let total = 0;
  for (const e of entries) total += e.w;
  let r = rng() * total;
  for (const e of entries) {
    r -= e.w;
    if (r < 0) return e.item;
  }
  return entries[entries.length - 1].item;
}

// Pick an item at the skill's level. Items in ctx.avoid are skipped (unless
// nothing else is left); items in ctx.weak are several times more likely,
// and weak items from lower levels stay in the pool so they come back.
function chooseItem(grouped, skill, rng, ctx) {
  const level = levelFromSkill(skill);
  const li = LEVELS.indexOf(level);
  const avoid = (ctx && ctx.avoid) || new Set();
  const build = (useAvoid) => {
    const entries = [];
    for (const it of grouped[level]) {
      if (useAvoid && avoid.has(it.id)) continue;
      entries.push({ item: it, w: 1 + 4 * weakWeight(ctx, it.id) });
    }
    for (let i = 0; i < li; i++) {
      for (const it of grouped[LEVELS[i]]) {
        const w = weakWeight(ctx, it.id);
        if (!w || (useAvoid && avoid.has(it.id))) continue;
        entries.push({ item: it, w: 3 * w });
      }
    }
    return entries;
  };
  let entries = build(true);
  if (!entries.length) entries = build(false);
  return weightedPick(rng, entries);
}

function overlap(a, b) {
  const A = new Set(tokenize(normalize(a)));
  const B = new Set(tokenize(normalize(b)));
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter || 1);
}

// Three same-level sentences of similar length that differ noticeably from
// the answer and from each other.
function sentenceOptions(item, rng) {
  const n = wordCount(item.fr);
  const own = new Set(candidates(item).map(key));
  const pool = shuffle(rng, SENT_BY_LEVEL[item.level].filter((o) => o.id !== item.id && !own.has(key(o.fr))));
  const chosen = [];
  for (const [span, maxOverlap] of [[1, 0.34], [2, 0.34], [3, 0.5], [99, 1]]) {
    for (const o of pool) {
      if (chosen.length >= 3) break;
      if (chosen.includes(o)) continue;
      if (Math.abs(wordCount(o.fr) - n) > span) continue;
      if (overlap(o.fr, item.fr) >= maxOverlap) continue;
      if (chosen.some((c) => overlap(c.fr, o.fr) >= maxOverlap || key(c.fr) === key(o.fr))) continue;
      chosen.push(o);
    }
    if (chosen.length >= 3) break;
  }
  return shuffle(rng, [item.fr, ...chosen.map((c) => c.fr)]);
}

function vocabOptions(item, frToEn, rng) {
  const show = (o) => (frToEn ? o.en : o.fr);
  const answer = show(item);
  const li = LEVELS.indexOf(item.level);
  const others = VOCAB.filter((o) => o.id !== item.id && o.en !== item.en && o.fr !== item.fr);
  const tiers = [
    others.filter((o) => o.pos === item.pos && o.level === item.level),
    others.filter((o) => o.pos === item.pos && Math.abs(LEVELS.indexOf(o.level) - li) === 1),
    others.filter((o) => o.pos === item.pos),
    others,
  ];
  const seen = new Set([normalize(answer)]);
  const out = [];
  const push = (text) => {
    const k = normalize(text);
    if (out.length >= 3 || seen.has(k)) return;
    seen.add(k);
    out.push(text);
  };
  // The classic wrong meaning of a faux ami is the best distractor there is.
  if (frToEn && item.trap) push(item.trap);
  for (const tier of tiers) {
    for (const o of shuffle(rng, tier)) push(show(o));
    if (out.length >= 3) break;
  }
  return shuffle(rng, [answer, ...out]);
}

function lowerFirst(s) {
  return s ? s[0].toLowerCase() + s.slice(1) : s;
}

function buildTiles(item, rng) {
  const answerTokens = tokenize(item.fr);
  // The sentence-initial capital would give the first tile away.
  if (answerTokens.length) answerTokens[0] = lowerFirst(answerTokens[0]);
  const distract = new Set(item.distract || []);
  const all = [...answerTokens, ...(item.distract || [])];
  const target = answerTokens.join('\u0001');
  const solved = (tiles) => tiles.filter((t) => !distract.has(t)).join('\u0001') === target;
  let tiles = shuffle(rng, all);
  for (let i = 0; i < 20 && solved(tiles); i++) tiles = shuffle(rng, all);
  if (solved(tiles)) {
    // Deterministic fallback: reverse the real tokens in place.
    const idx = tiles.map((t, i) => (distract.has(t) ? -1 : i)).filter((i) => i >= 0);
    const rev = idx.map((i) => tiles[i]).reverse();
    idx.forEach((i, k) => { tiles[i] = rev[k]; });
  }
  return { tiles, answerTokens };
}

// ───────────────────────── exercises ─────────────────────────

export const KINDS = ['listen', 'recall', 'build', 'vocab'];

/**
 * Make one exercise as plain data.
 * @param {'listen'|'recall'|'build'|'vocab'} kind
 * @param {number} skill 1–10
 * @param {() => number} rng
 * @param {{avoid?: Set<string>, weak?: Map<string, number>|Record<string, number>}} [ctx]
 */
export function makeExercise(kind, skill, rng, ctx = {}) {
  const level = levelFromSkill(skill);
  if (kind === 'vocab') {
    const item = chooseItem(VOCAB_BY_LEVEL, skill, rng, ctx);
    const frToEn = skill < 5;
    return {
      kind, level: item.level, item,
      direction: frToEn ? 'fr-en' : 'en-fr',
      prompt: frToEn ? item.fr : item.en,
      options: vocabOptions(item, frToEn, rng),
      answer: frToEn ? item.en : item.fr,
    };
  }
  if (!KINDS.includes(kind)) throw new Error(`Unknown French exercise kind: ${kind}`);
  const item = chooseItem(SENT_BY_LEVEL, skill, rng, ctx);
  if (kind === 'build') {
    const { tiles, answerTokens } = buildTiles(item, rng);
    return { kind, level: item.level, item, prompt: item.en, tiles, answerTokens, answer: item.fr };
  }
  const mode = skill < 4 ? 'choose' : 'type';
  const ex = { kind, level: item.level, item, mode, answer: item.fr };
  if (kind === 'listen') ex.say = item.fr;
  else ex.prompt = item.en;
  if (mode === 'choose') ex.options = sentenceOptions(item, rng);
  return ex;
}

/** Check any answer against an exercise made by makeExercise. */
export function checkExercise(ex, response) {
  if (ex.kind === 'build') {
    const ok = checkBuilt(response, ex.item);
    return { ok, exact: ok, accentOnly: false, typo: false, best: ex.item.fr };
  }
  if (ex.kind === 'vocab' || ex.mode === 'choose') {
    const ok = normalize(response) === normalize(ex.answer);
    return { ok, exact: ok, accentOnly: false, typo: false, best: ex.answer };
  }
  return checkTyped(response, ex.item);
}

const clampSkill = (x) => Math.max(1, Math.min(10, x));

/**
 * A short burst of three exercises, recognition → production:
 * listen (a little below the skill), recall or vocab, then build (at skill).
 */
export function pickBurst(skill, rng, ctx = {}) {
  const sk = clampSkill(Number.isFinite(skill) ? skill : 1);
  const avoid = new Set(ctx.avoid || []);
  const local = { ...ctx, avoid };
  const out = [];
  const add = (kind, s) => {
    const ex = makeExercise(kind, s, rng, local);
    avoid.add(ex.item.id);
    out.push(ex);
  };
  add('listen', clampSkill(sk - 1.5));
  add(pick(rng, ['recall', 'vocab']), clampSkill(sk - 0.75));
  add('build', sk);
  return out;
}

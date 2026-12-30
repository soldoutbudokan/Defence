// French exercise engine: answer checking, tile building and exercise
// generation. Pure data in, pure data out — no DOM.

import { SENTENCES, VOCAB } from '../data/french.js';
import { PRESS, SOURCES } from '../data/press.js';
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

/**
 * Lowercase, trim, collapse spaces, straighten apostrophes and dashes, close
 * up "j' ai", drop final punctuation.
 */
export function normalize(s) {
  return String(s ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u2019\u2018\u02bc\u0060\u00b4\u2032]/g, "'")
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, '-')
    .replace(/[\u00a0\u202f\u2009]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(\p{L})' (?=\p{L})/gu, "$1'")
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

// ── numbers ──
const UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze',
  'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const TENS = { 2: 'vingt', 3: 'trente', 4: 'quarante', 5: 'cinquante', 6: 'soixante' };

/** A whole number 0–999 999 spelled out in French ("quatre-vingt-onze"). */
export function numberToFrench(n) {
  n = Math.trunc(Number(n));
  if (!Number.isFinite(n) || n < 0 || n > 999999) return String(n);
  if (n < 20) return UNITS[n];
  if (n < 70) {
    const t = Math.floor(n / 10), u = n % 10;
    if (u === 0) return TENS[t];
    return u === 1 ? `${TENS[t]} et un` : `${TENS[t]}-${UNITS[u]}`;
  }
  if (n < 80) return n === 71 ? 'soixante et onze' : `soixante-${UNITS[n - 60]}`;
  if (n < 100) return n === 80 ? 'quatre-vingts' : `quatre-vingt-${UNITS[n - 80]}`;
  if (n < 1000) {
    const h = Math.floor(n / 100), r = n % 100;
    const head = h === 1 ? 'cent' : `${UNITS[h]} cent`;
    if (r === 0) return h === 1 ? 'cent' : `${head}s`;
    return `${head} ${numberToFrench(r)}`;
  }
  const k = Math.floor(n / 1000), r = n % 1000;
  const head = k === 1 ? 'mille' : `${numberToFrench(k).replace(/cents$/, 'cent').replace(/vingts$/, 'vingt')} mille`;
  return r === 0 ? head : `${head} ${numberToFrench(r)}`;
}

// Digits → words, so "6" and "six" compare equal. Clock times first:
// "18 h", "18h", "18 h 30", "18h30", "18:30" → "dix-huit heures (trente)".
function spellNumbers(s) {
  const hours = (h, m) => {
    const hh = Number(h);
    const head = hh === 1 ? 'une heure' : `${numberToFrench(hh)} heures`;
    return m && Number(m) ? `${head} ${numberToFrench(Number(m))}` : head;
  };
  return s
    .replace(/(?<![\d\p{L}])(\d{1,2}) ?(?:h|:) ?(\d{2})(?![\d\p{L}])/gu, (_, h, m) => hours(h, m))
    .replace(/(?<![\d\p{L}])(\d{1,2}) ?h(?![\p{L}\d])/gu, (_, h) => hours(h))
    .replace(/(?<![\d\p{L}])1 (?=heure(?!\p{L}))/gu, 'une ')
    .replace(/(?<![\d\p{L}])(\d+) ?min(?![\p{L}\d])/gu, '$1 minutes')
    .replace(/(?<![\d\p{L}])1 ?er(?![\p{L}\d])/gu, 'premier')
    .replace(/(?<![\d\p{L}])1 ?(?:re|ère)(?![\p{L}\d])/gu, 'première')
    .replace(/(?<![\d\p{L}.,])\d{1,6}(?![\d\p{L}]|[.,]\d)/gu, (d) => numberToFrench(Number(d)));
}

// Spoken contractions written out, so both spellings compare equal:
// "t'as" = "tu as", "y a" = "il y a" (only where "il" is simply dropped).
function expandContractions(s) {
  return s
    .replace(/(^|[\s,;:.!?…(«"])t'(as|es|avais|étais|etais|auras|aurais|seras|serais|iras|allais)(?![\p{L}'-])/gu, '$1tu $2')
    .replace(/(^|[,;:.!?…] ?)y (a|avait|aura|aurait|en a)(?![\p{L}'-])/gu, '$1il y $2');
}

// Spelling variants that are the same word.
const SAME_WORD = [
  [/(?<![\p{L}'-])clef(s?)(?![\p{L}'-])/gu, 'clé$1'],
  [/(?<![\p{L}'-])weekend(s?)(?![\p{L}'-])/gu, 'week-end$1'],
  [/(?<![\p{L}'-])(?:email|e-mail)(s?)(?![\p{L}'-])/gu, 'mail$1'],
  [/(?<![\p{L}'-])okay(?![\p{L}'-])/gu, 'ok'],
  [/(?<![\p{L}'-])(?:çà)(?![\p{L}'-])/gu, 'ça'],
];

// Comparison key: normalize, spell out numbers, write out contractions, then
// ignore internal punctuation (a missing comma is not a French mistake worth
// failing). The ligature œ is not on most keyboards: "soeur" is "sœur".
function key(s) {
  let k = normalize(s).replace(/œ/g, 'oe').replace(/æ/g, 'ae');
  k = expandContractions(spellNumbers(k));
  for (const [re, to] of SAME_WORD) k = k.replace(re, to);
  return k.replace(/[,;:!?.…«»"()]/g, ' ').replace(/ -+ /g, ' ').replace(/\s+/g, ' ').trim();
}
// Hyphens read as spaces ("peux tu" ~ "peux-tu", "week end" ~ "week-end").
function hyphenKey(k) {
  return k.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
}
// Looser key: no accents either.
function looseKey(s) {
  return stripAccents(hyphenKey(key(s)));
}

function candidates(item) {
  return [item.fr, ...(item.alt || [])];
}

// ── optional "ne" ──
// Dropping "ne" is normal in speech. It is accepted for a sentence only when
// its data already accepts it (one rendering is another minus its "ne");
// then it is accepted in every rendering of that sentence.
const NEGATORS = /(?:^| )(?:pas|plus|rien|jamais|personne|aucun|aucune|que|ni|guère|nulle)(?: |$)|(?:^| )qu'/;
function dropNe(k) {
  return k.split(' ').filter((w) => w !== 'ne').map((w) => w.replace(/^n'/, '').replace(/^(qu|lorsqu|puisqu)'on n'/, "$1'on ")).join(' ');
}
const hasNe = (k) => /(?:^| )(?:ne |n')/.test(k);

const itemCache = new WeakMap();
// Everything checkTyped needs about an item, computed once:
// [{text, k (key), informal}] with ne-less variants added where allowed.
function prepared(item) {
  let p = itemCache.get(item);
  if (p) return p;
  const cands = candidates(item);
  const keys = cands.map(key);
  const keySet = new Set(keys);
  const neOptional = keys.some((k) => hasNe(k) && dropNe(k) !== k && keySet.has(dropNe(k)));
  const informalItem = (item.tags || []).includes('informal');
  const list = [];
  const seen = new Map();
  const add = (text, k, informal) => {
    // Renderings that compare equal ("clés" / "clefs") share one entry.
    const had = seen.get(k);
    if (had) {
      if (!had.texts.includes(text)) had.texts.push(text);
      had.informal = had.informal || informal;
      return;
    }
    const entry = { text, texts: [text], k, h: hyphenKey(k), loose: stripAccents(hyphenKey(k)), informal };
    seen.set(k, entry);
    list.push(entry);
  };
  // A rendering that has dropped its "ne" (or is tagged so) is informal:
  // "j'sais pas" style spellings are accepted against those only.
  const neLess = (k) => !hasNe(k) && NEGATORS.test(k);
  cands.forEach((text, i) => add(text, keys[i], informalItem || (neOptional && neLess(keys[i]))));
  if (neOptional) {
    cands.forEach((text, i) => {
      if (!hasNe(keys[i])) return;
      // Each "ne" may be dropped on its own.
      const words = keys[i].split(' ');
      const spots = words.map((w, j) => (w === 'ne' || w.startsWith("n'") ? j : -1)).filter((j) => j >= 0);
      for (let mask = 1; mask < 1 << Math.min(spots.length, 4); mask++) {
        const out = words.map((w, j) => {
          const at = spots.indexOf(j);
          if (at < 0 || at > 3 || !(mask & (1 << at))) return w;
          return w === 'ne' ? '' : w.slice(2);
        }).filter(Boolean).join(' ');
        add(text, out, true);
      }
    });
  }
  // "il y a" is often written "y a" in the middle of a sentence too
  // ("il est parti y a dix minutes"); the start-of-clause case is in key().
  for (const c of [...list]) {
    const short = c.k.replace(/(^| )il y (?=(?:a|avait|aura|aurait|en a)(?: |$))/g, '$1y ');
    if (short !== c.k) for (const text of c.texts) add(text, short, c.informal);
  }
  p = { list, neOptional };
  itemCache.set(item, p);
  return p;
}

// The ways a typed answer may be read. Each is {k, informalOnly}.
function readings(input) {
  const k = key(input);
  const out = [{ k, informalOnly: false }];
  // "1" was spelled "un"; before a feminine noun it is "une".
  if (/\d/.test(normalize(input)) && /(?:^| )un(?: |$)/.test(k)) {
    const digits = normalize(input).replace(/(?<![\d\p{L}])1(?![\d\p{L}])/gu, 'une');
    const k2 = key(digits);
    if (k2 !== k) out.push({ k: k2, informalOnly: false });
  }
  // "j'sais", "j'suis", "j'peux": the dropped e of "je" before a consonant.
  for (const r of [...out]) {
    const j = r.k.replace(/(^| )j'(?=[bcdfgjklmnpqrstvwxz])/g, '$1je ').replace(/(^| )chais(?= )/g, '$1je sais');
    if (j !== r.k) out.push({ k: j, informalOnly: true });
  }
  return out;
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
// Both arguments are loose keys.
function isTypoOf(a, b) {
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

// Accent slips are ignored, with one exception: é at the end of a word is a
// syllable of its own, so "je mangé" for "je mange" is another tense, not a slip.
// Leaving the accent off when typing always passes; a word tile was picked over
// the right one, so there the missing é counts too (`picked`).
// Both arguments are hyphen keys that are equal once their accents are gone.
const SOUNDED_E = /é(?:es|e|s)?$/;
function changesWord(answer, want, picked = false) {
  const a = answer.split(' '), b = want.split(' ');
  return a.some((w, i) => {
    const v = b[i];
    if (v === undefined || w === v || v.length < 4) return false;
    const plain = (x) => /(?:ees|ee|es|e)$/.test(x);
    return (SOUNDED_E.test(w) && plain(v)) || (picked && SOUNDED_E.test(v) && plain(w));
  });
}

/**
 * Check a typed answer against the sentence and its accepted renderings.
 *
 * Accepted as the same answer: capitals, punctuation, spacing, apostrophe and
 * dash styles; digits for spelled numbers and "h" clock times (6 = six,
 * 18 h = dix-huit heures); œ typed as oe; "t'as" for "tu as" and "y a" for
 * "il y a"; a dropped "ne" where the sentence's data already allows one.
 * Accepted with a flag: a missing hyphen (`hyphen`), missing or wrong accents
 * (`accentOnly`), one slip inside a long word (`typo`).
 *
 * `opts.tiles` is the set of word tiles on offer when the answer was built from
 * them: no typo is possible then, and the correction shown is one they can make.
 *
 * @returns {{ok:boolean, exact:boolean, accentOnly:boolean, typo:boolean, hyphen:boolean, best:string}}
 */
export function checkTyped(input, item, { tiles = null } = {}) {
  const res = (ok, exact, accentOnly, typo, best, hyphen = false) => ({ ok, exact, accentOnly, typo, hyphen, best });
  const reads = readings(input);
  // Of renderings that compare equal, show the one spelled as it was typed.
  const typedAs = normalize(input);
  const shown = (c) => c.texts.find((t) => normalize(t) === typedAs) || c.text;
  if (!reads[0].k) return res(false, false, false, false, item.fr);
  const { list } = prepared(item);
  const usable = (r, c) => !r.informalOnly || c.informal;
  for (const r of reads) for (const c of list) if (usable(r, c) && c.k === r.k) return res(true, true, false, false, shown(c));
  for (const r of reads) {
    const h = hyphenKey(r.k);
    for (const c of list) if (usable(r, c) && c.h === h) return res(true, false, false, false, c.text, true);
  }
  for (const r of reads) {
    const h = hyphenKey(r.k), l = stripAccents(h);
    for (const c of list) if (usable(r, c) && c.loose === l && !changesWord(h, c.h, !!tiles)) return res(true, false, true, false, c.text);
  }
  if (!tiles) for (const r of reads) {
    const l = stripAccents(hyphenKey(r.k));
    for (const c of list) if (usable(r, c) && isTypoOf(l, c.loose)) return res(true, false, false, true, c.text);
  }
  // Wrong: show the accepted rendering closest to what was typed.
  const lk = stripAccents(hyphenKey(reads[0].k));
  let best = item.fr, bestD = Infinity;
  for (const c of list) {
    if (tiles && !canBuild(c.text, tiles)) continue;
    // The length difference is a floor on the distance: skip hopeless ones.
    if (Math.abs(lk.length - c.loose.length) >= bestD) continue;
    const d = editDistance(lk, c.loose);
    if (d < bestD) { bestD = d; best = c.text; }
  }
  return res(false, false, false, false, best);
}

// Word-level edit distance, capped: 0, 1 or 2 (meaning "2 or more").
function wordDistance(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let x = a.length - 1, y = b.length - 1;
  while (x >= i && y >= i && a[x] === b[y]) { x--; y--; }
  // What is left between the common prefix and suffix.
  const restA = x - i + 1, restB = y - i + 1;
  if (restA === 0 && restB === 0) return 0;
  return restA <= 1 && restB <= 1 ? 1 : 2;
}

/**
 * Was a rejected answer close enough that the learner may plausibly be right
 * (so the UI can offer "I was right")? True when, against any accepted
 * rendering, the answer differs by one word (changed, missing or extra) or
 * by a small edit distance (at most 3 characters and 15% of the length), or
 * is mostly the same words in another order.
 * False for an empty answer or one that is nowhere near.
 */
export function nearMiss(typed, item) {
  if (!item) return false;
  const reads = readings(typed);
  if (!reads[0].k) return false;
  const { list } = prepared(item);
  for (const r of reads) {
    const l = stripAccents(hyphenKey(r.k));
    const words = l.split(' ');
    for (const c of list) {
      if (wordDistance(words, c.loose.split(' ')) <= 1) return true;
      const limit = Math.min(3, Math.max(1, Math.floor(c.loose.length * 0.15)));
      if (Math.abs(l.length - c.loose.length) <= limit && editDistance(l, c.loose) <= limit) return true;
      // The same words in another order, or all but one or two of them.
      const theirs = c.loose.split(' ');
      const same = theirs.filter((w) => words.includes(w)).length;
      if (theirs.length >= 4 && same >= 0.7 * Math.max(theirs.length, words.length)) return true;
    }
  }
  return false;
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

// Can this sentence be laid with these tiles, each used once?
function canBuild(text, tiles) {
  const left = tiles.map(normalize);
  return tokenize(text).every((t) => {
    const i = left.indexOf(normalize(t));
    if (i < 0) return false;
    left.splice(i, 1);
    return true;
  });
}

/**
 * Mark a sentence laid with tiles, by the same rules as a typed one (any
 * accepted rendering, accents forgiven). Returns what checkTyped returns.
 */
export function gradeBuilt(tiles, item) {
  return checkTyped((tiles || []).join(' '), item, { tiles: [...tokenize(item.fr), ...(item.distract || [])] });
}
export function checkBuilt(tiles, item) {
  return gradeBuilt(tiles, item).ok;
}

// Words that have a masculine and a feminine form and stand before their noun.
const MASC = ['un', 'le', 'ce', 'mon', 'ton', 'son'];
const FEM = ['une', 'la', 'cette', 'ma', 'ta', 'sa'];

/**
 * What is wrong with a rejected answer, in a sentence or null when it is too
 * far off for that. `best` is the accepted rendering closest to it.
 * @returns {string|null}
 */
export function explainSlip(answer, best) {
  const a = tokenize(answer), b = tokenize(best);
  if (!a.length || !b.length) return null;
  const same = (x, y) => normalize(x) === normalize(y) ||
    (stripAccents(normalize(x)) === stripAccents(normalize(y)) && !changesWord(normalize(x), normalize(y), true));
  const q = (w) => `“${w}”`;
  // Inside a sentence the capital of its first word says nothing.
  const low = (list, i) => (i === 0 ? lowerFirst(list[i]) : list[i]);
  if (a.length === b.length) {
    const off = b.map((w, i) => (same(a[i], w) ? -1 : i)).filter((i) => i >= 0);
    if (!off.length) return null;
    const sorted = (list) => list.map(normalize).sort().join(' ');
    if (sorted(a) === sorted(b)) return 'Right words, wrong order.';
    if (off.length > 2) return null;
    if (off.length === 1) {
      const i = off[0], x = normalize(a[i]), y = normalize(b[i]);
      const beforeConsonant = b[i + 1] && !/^[aeiouyh]/.test(stripAccents(normalize(b[i + 1])));
      if (beforeConsonant && FEM.indexOf(x) >= 0 && FEM.indexOf(x) === MASC.indexOf(y)) return `${q(x)} is the feminine form. Here it’s ${q(y)}.`;
      if (beforeConsonant && MASC.indexOf(x) >= 0 && MASC.indexOf(x) === FEM.indexOf(y)) return `${q(x)} is the masculine form. Here it’s ${q(y)}.`;
    }
    return `${off.map((i) => `${q(low(b, i))}, not ${q(low(a, i))}`).join('; ')}.`;
  }
  // One word too many or too few.
  if (Math.abs(a.length - b.length) !== 1) return null;
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < short.length && same(long[i], short[i])) i++;
  if (!short.slice(i).every((w, k) => same(long[i + 1 + k], w))) return null;
  const word = low(long, i);
  return long === a ? `${q(word)} doesn’t belong here.` : `${q(word)} is missing.`;
}

// ───────────────────────── item selection ─────────────────────────

const byLevel = (list) => {
  const m = { A1: [], A2: [], B1: [], B2: [] };
  for (const it of list) m[it.level].push(it);
  return m;
};
const SENT_BY_LEVEL = byLevel(SENTENCES);
const VOCAB_BY_LEVEL = byLevel(VOCAB);
// Sentences from articles start at A2, so a beginner gets those.
const PRESS_BY_LEVEL = byLevel(PRESS);
PRESS_BY_LEVEL.A1 = PRESS_BY_LEVEL.A2;
const BY_ID = new Map([...SENTENCES, ...VOCAB, ...PRESS].map((it) => [it.id, it]));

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

// Pairs of words that are easy to tell apart by ear and change the meaning.
const OPPOSITES = [['gauche', 'droite'], ['chaud', 'froid'], ['matin', 'soir'], ['demain', 'hier'], ['boire', 'manger'], ['toujours', 'jamais'], ['grand', 'petit'], ['avant', 'après'], ['ouvert', 'fermé'], ['plus', 'moins'], ['arriver', 'partir'], ['midi', 'soir'], ['frère', 'sœur'], ['bon', 'mauvais'], ['facile', 'difficile'], ['jour', 'nuit'], ['premier', 'dernier'], ['été', 'hiver'], ['père', 'mère']];
const FORMS = [['ma', 'mon'], ['mes', 'mon'], ['ce', 'cette'], ['cet', 'cette']];
const pairIn = (list, a, b) => list.some((p) => p.includes(a) && p.includes(b) && a !== b);
const opposite = (a, b) => pairIn(OPPOSITES, a, b);

/**
 * The sentence with one word changed for one of its wrong tiles: "Tournez à
 * droite au feu". Only swaps a learner might really make (the opposite word, or
 * another form of the same one) and never one that is itself an accepted answer.
 * For listening only opposites count: other forms often sound the same.
 */
export function nearSentences(item, byEar = false) {
  const words = String(item.fr).split(' ');
  const out = [];
  const bare = (w) => stripAccents(w.toLowerCase().replace(EDGE_PUNCT, ''));
  for (const d of item.distract || []) {
    let best = null;
    words.forEach((w, i) => {
      const core = w.replace(EDGE_PUNCT, '');
      if (!core || /['\u2019-]/.test(core) || core.toLowerCase() === d.toLowerCase()) return;
      const a = bare(w), b = bare(d);
      const opp = opposite(core.toLowerCase(), d.toLowerCase());
      const form = !byEar && a[0] === b[0] && Math.min(a.length, b.length) >= 2 && (pairIn(FORMS, a, b) || editDistance(a, b) <= (Math.min(a.length, b.length) <= 4 ? 1 : 2));
      const cost = opp ? 0 : form ? 1 + editDistance(a, b) : Infinity;
      if (cost < Infinity && (!best || cost < best.cost)) best = { i, core, cost };
    });
    if (!best) continue;
    const put = /^\p{Lu}/u.test(best.core) ? d[0].toUpperCase() + d.slice(1) : d;
    const text = words.map((w, i) => (i === best.i ? w.replace(best.core, () => put) : w)).join(' ');
    if (!checkTyped(text, item).ok && !out.includes(text)) out.push(text);
  }
  return out;
}

// Three wrong options that take some French to rule out: up to two are the
// sentence itself with one word changed, the rest are the real sentences at this
// level that share most with it. Telling them apart by one known word is not enough.
function sentenceOptions(item, rng, byEar = false) {
  const n = wordCount(item.fr);
  const own = new Set(candidates(item).map(key));
  const near = shuffle(rng, nearSentences(item, byEar)).slice(0, 2);
  const others = shuffle(rng, SENT_BY_LEVEL[item.level].filter((o) => o.id !== item.id && !own.has(key(o.fr))))
    .map((o) => ({ fr: o.fr, like: overlap(o.fr, item.fr) - Math.abs(wordCount(o.fr) - n) * 0.06 + (/\?\s*$/.test(o.fr) === /\?\s*$/.test(item.fr) ? 0.12 : 0) }))
    .sort((x, y) => y.like - x.like).slice(0, 6);
  const out = [...near];
  for (const o of shuffle(rng, others)) { if (out.length >= 3) break; if (!out.some((x) => key(x) === key(o.fr))) out.push(o.fr); }
  return shuffle(rng, [item.fr, ...out]);
}

// ── vocabulary distractors ──
// Two entries "conflict" when a learner could defend either as the answer to
// the other's prompt: same French or English, a shared word in their English
// glosses (toujours "always; still" / encore "still; again"), or a shared
// `syn` group in the data. Conflicting entries are never offered together.
const GLOSS_STOP = new Set(['the', 'to', 'of', 'and', 'for', 'one', 'not']);

/** The meaning-bearing words of an English gloss (brackets included). */
export function glossWords(en) {
  return new Set(String(en ?? '').toLowerCase().split(/[^a-zé']+/).filter((w) => w.length > 2 && !GLOSS_STOP.has(w)));
}

const glossCache = new Map();
const wordsOf = (en) => {
  let w = glossCache.get(en);
  if (!w) glossCache.set(en, (w = glossWords(en)));
  return w;
};
const shares = (A, B) => { for (const x of A) if (B.has(x)) return true; return false; };

const normCache = new Map();
const norm = (t) => {
  let n = normCache.get(t);
  if (n === undefined) normCache.set(t, (n = normalize(t)));
  return n;
};

/** True when two vocabulary entries must not appear as options of one question. */
export function vocabConflict(a, b) {
  if (!a || !b) return false;
  if (a === b || a.id === b.id) return false;
  if (norm(a.fr) === norm(b.fr) || norm(a.en) === norm(b.en)) return true;
  if (a.syn && b.syn && a.syn.some((g) => b.syn.includes(g))) return true;
  return shares(wordsOf(a.en), wordsOf(b.en));
}

// The entries that may sit next to `item`, worked out once per item.
const compatibleCache = new Map();
function compatibleWith(item) {
  let list = compatibleCache.get(item.id);
  if (!list) compatibleCache.set(item.id, (list = VOCAB.filter((o) => o.id !== item.id && !vocabConflict(o, item))));
  return list;
}

/**
 * Four options for a vocabulary question, shuffled; exactly one is right.
 * No two options conflict (see vocabConflict). The one deliberate exception
 * is a faux ami's `trap` (the tempting wrong English meaning), which is
 * offered next to the answer on purpose; nothing else may overlap the trap.
 */
export function vocabOptions(item, frToEn, rng) {
  const show = (o) => (frToEn ? o.en : o.fr);
  const answer = show(item);
  const li = LEVELS.indexOf(item.level);
  const others = compatibleWith(item);
  const tiers = [
    others.filter((o) => o.pos === item.pos && o.level === item.level),
    others.filter((o) => o.pos === item.pos && Math.abs(LEVELS.indexOf(o.level) - li) === 1),
    others.filter((o) => o.pos === item.pos),
    others,
  ];
  const seen = new Set([norm(answer)]);
  const out = [];
  const chosen = [];
  // The classic wrong meaning of a faux ami is the best distractor there is.
  let trapWords = null;
  if (frToEn && item.trap && !seen.has(norm(item.trap))) {
    seen.add(norm(item.trap));
    out.push(item.trap);
    trapWords = wordsOf(item.trap);
  }
  for (const tier of tiers) {
    for (const o of shuffle(rng, tier)) {
      if (out.length >= 3) break;
      const text = show(o);
      if (seen.has(norm(text))) continue;
      if (trapWords && shares(trapWords, wordsOf(o.en))) continue;
      if (chosen.some((c) => vocabConflict(c, o))) continue;
      seen.add(norm(text));
      chosen.push(o);
      out.push(text);
    }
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

export const KINDS = ['listen', 'recall', 'build', 'vocab', 'press'];

/** Listening skill at which "type what you hear" starts; below it, pick from four. */
export const DICTATION_FROM = 7.5;
const DICTATION_EASE = 3;

/**
 * Make one exercise as plain data.
 * @param {'listen'|'recall'|'build'|'vocab'|'press'} kind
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
  if (kind === 'press') {
    const item = chooseItem(PRESS_BY_LEVEL, skill, rng, ctx);
    return { kind, level: item.level, item, source: SOURCES[item.src], options: shuffle(rng, [item.gap, ...item.wrong]), answer: item.gap };
  }
  if (!KINDS.includes(kind)) throw new Error(`Unknown French exercise kind: ${kind}`);
  // Typing a sentence from its sound alone is the hardest thing here. It waits
  // for the top band, and then starts over with easier sentences.
  const mode = skill < (kind === 'listen' ? DICTATION_FROM : 4) ? 'choose' : 'type';
  const dictation = kind === 'listen' && mode === 'type';
  const item = chooseItem(SENT_BY_LEVEL, dictation ? skill - DICTATION_EASE : skill, rng, ctx);
  if (kind === 'build') {
    const { tiles, answerTokens } = buildTiles(item, rng);
    return { kind, level: item.level, item, prompt: item.en, tiles, answerTokens, answer: item.fr };
  }
  const ex = { kind, level: item.level, item, mode, answer: item.fr };
  if (kind === 'listen') ex.say = item.fr;
  else ex.prompt = item.en;
  if (mode === 'choose') ex.options = sentenceOptions(item, rng, kind === 'listen');
  return ex;
}

/** Check any answer against an exercise made by makeExercise. */
export function checkExercise(ex, response) {
  if (ex.kind === 'build') {
    return gradeBuilt(response, ex.item);
  }
  if (ex.kind === 'vocab' || ex.kind === 'press' || ex.mode === 'choose') {
    const ok = normalize(response) === normalize(ex.answer);
    return { ok, exact: ok, accentOnly: false, typo: false, hyphen: false, best: ex.answer };
  }
  return checkTyped(response, ex.item);
}

const clampSkill = (x) => Math.max(1, Math.min(10, x));

/**
 * A short burst of three exercises, recognition → production:
 * listen (a little below the skill), recall, vocab or a gap in a sentence from an article, then build (at skill).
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
  // Each kind is asked at its own level once there is one; before that, the
  // easier kinds start a little under the overall level.
  const at = (kind, ease) => (Number.isFinite(ctx.skills?.[kind]) ? clampSkill(ctx.skills[kind]) : clampSkill(sk - ease));
  add('listen', at('listen', 1.5));
  const mid = pick(rng, ['recall', 'vocab', 'press']);
  add(mid, at(mid, 0.75));
  add('build', at('build', 0));
  return out;
}

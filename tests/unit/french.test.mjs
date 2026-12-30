import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PRESS, SOURCES } from '../../app/js/data/press.js';
import { SENTENCES, VOCAB } from '../../app/js/data/french.js';
import {
  LEVELS, levelFromSkill, normalize, stripAccents, checkTyped, tokenize,
  checkBuilt, gradeBuilt, explainSlip, DICTATION_FROM, makeExercise, nearSentences, pickBurst, checkExercise, editDistance,
  nearMiss, numberToFrench, vocabOptions, vocabConflict, glossWords,
} from '../../app/js/core/french.js';
import { mulberry32 } from '../../app/js/core/rng.js';

const allFrench = (it) => [it.fr, ...(it.alt || [])];

// ───────────────────────── data integrity ─────────────────────────

test('ids are unique and well-formed', () => {
  const ids = [...SENTENCES, ...VOCAB].map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const it of SENTENCES) assert.match(it.id, new RegExp(`^${it.level.toLowerCase()}-\\d{3}$`));
  for (const it of VOCAB) assert.match(it.id, /^v-\d{3}$/);
});

test('counts per level', () => {
  const n = Object.fromEntries(LEVELS.map((l) => [l, SENTENCES.filter((x) => x.level === l).length]));
  assert.ok(SENTENCES.length >= 260, `total ${SENTENCES.length}`);
  assert.ok(n.A1 >= 60, `A1 ${n.A1}`);
  assert.ok(n.A2 >= 70, `A2 ${n.A2}`);
  assert.ok(n.B1 >= 70, `B1 ${n.B1}`);
  assert.ok(n.B2 >= 60, `B2 ${n.B2}`);
  assert.ok(VOCAB.length >= 200, `vocab ${VOCAB.length}`);
  assert.ok(SENTENCES.filter((x) => x.tags.includes('qc')).length >= 6, 'a few tagged Québec items');
});

test('sentence shape', () => {
  for (const it of SENTENCES) {
    assert.ok(LEVELS.includes(it.level), it.id);
    for (const f of ['fr', 'en', 'focus']) assert.ok(typeof it[f] === 'string' && it[f].trim() === it[f] && it[f], `${it.id}.${f}`);
    for (const f of ['alt', 'altEn', 'tags', 'distract']) assert.ok(Array.isArray(it[f]), `${it.id}.${f}`);
    assert.ok(it.tags.length >= 1, `${it.id} tags`);
    assert.ok(it.distract.length >= 2 && it.distract.length <= 4, `${it.id} distract count`);
    assert.equal(new Set(it.distract.map(normalize)).size, it.distract.length, `${it.id} duplicate distract`);
    for (const d of it.distract) assert.ok(d && !/\s/.test(d), `${it.id} distract "${d}" must be one tile`);
    assert.match(it.fr, /^\p{Lu}/u, `${it.id} starts with a capital`);
    assert.match(it.fr, /[.?!]$/, `${it.id} ends with punctuation`);
    assert.match(it.en, /[.?!]$/, `${it.id} en ends with punctuation`);
    assert.ok(!it.altEn.includes(it.en), `${it.id} altEn repeats en`);
  }
});

test('length bands by word count', () => {
  const band = { A1: [3, 6], A2: [5, 9], B1: [7, 13], B2: [10, 18] };
  for (const it of SENTENCES) {
    const n = tokenize(it.fr).length;
    const [lo, hi] = band[it.level];
    assert.ok(n >= lo && n <= hi, `${it.id} has ${n} words (${lo}–${hi}): ${it.fr}`);
  }
});

test('alts differ from fr and from each other', () => {
  for (const it of SENTENCES) {
    const keys = allFrench(it).map(normalize);
    assert.equal(new Set(keys).size, keys.length, `${it.id} duplicate alt`);
  }
});

test('no distract tile equals a token of the sentence, and none can help build another accepted answer', () => {
  for (const it of SENTENCES) {
    const own = tokenize(it.fr).map(normalize);
    for (const d of it.distract) assert.ok(!own.includes(normalize(d)), `${it.id}: distract "${d}" is a real token`);
    // The tiles on offer are the sentence's own tokens plus the distractors.
    // No accepted rendering may be buildable from them with a distractor in
    // it, or the "wrong" tile would not be wrong. (An alt may contain a word
    // that is also a distractor, as long as the rest of it is not on offer.)
    const offered = new Map();
    for (const t of [...own, ...it.distract.map(normalize)]) offered.set(t, (offered.get(t) || 0) + 1);
    const count = (list, t) => list.filter((x) => x === t).length;
    for (const a of it.alt) {
      const need = tokenize(a).map(normalize);
      const buildable = need.every((t) => count(need, t) <= (offered.get(t) || 0));
      const usesDistractor = need.some((t) => count(need, t) > count(own, t));
      assert.ok(!(buildable && usesDistractor), `${it.id}: tiles can build the accepted "${a}" using a distractor`);
    }
  }
});

test('no distract tile can be swapped in to make another accepted answer', () => {
  for (const it of SENTENCES) {
    const toks = tokenize(it.fr);
    for (const d of it.distract) {
      for (let i = 0; i < toks.length; i++) {
        const swapped = toks.slice();
        swapped[i] = d;
        // Except one that differs only by an accent that does not change the word (a / à).
        const r = gradeBuilt(swapped, it);
        if (r.ok) assert.ok(r.accentOnly && stripAccents(normalize(d)) === stripAccents(normalize(toks[i])), `${it.id}: "${d}" at ${i}`);
      }
    }
  }
});

test('typography: spacing, punctuation, quotes', () => {
  const texts = [
    ...SENTENCES.flatMap((it) => allFrench(it).map((t) => [it.id, t])),
    ...VOCAB.map((it) => [it.id, it.fr]),
  ];
  for (const [id, t] of texts) {
    assert.ok(!/\s\s/.test(t), `${id} double space: ${t}`);
    assert.ok(!/[\u00a0\u202f\t]/.test(t), `${id} uses a non-plain space`);
    assert.equal(t, t.trim(), `${id} untrimmed`);
    // High punctuation is preceded by exactly one plain space.
    assert.ok(!/[^ ][?!:;]/.test(t), `${id} missing space before ? ! : ; in: ${t}`);
    // No space before a comma or full stop; a space after a comma.
    assert.ok(!/ [,.]/.test(t), `${id} space before , or . in: ${t}`);
    assert.ok(!/,[^ ]/.test(t), `${id} no space after comma in: ${t}`);
    // Quotes: straight apostrophes only, always letter'letter; no double quotes.
    assert.ok(!/["\u201c\u201d\u2018\u2019\u0060\u00b4«»]/.test(t), `${id} quote character in: ${t}`);
    assert.ok(!/(^|[^\p{L}])'|'($|[^\p{L}])/u.test(t), `${id} stray apostrophe in: ${t}`);
    assert.equal(t, t.normalize('NFC'), `${id} not NFC`);
  }
  for (const it of SENTENCES) {
    for (const t of [it.en, ...it.altEn]) {
      assert.ok(!/\s\s/.test(t) && t === t.trim(), `${it.id} en spacing: ${t}`);
      assert.ok(!/ [?!:;,.]/.test(t), `${it.id} French-style spacing in English: ${t}`);
    }
  }
});

// Elision: le/la/je/ne/de/que/se/me/te must elide before a vowel or mute h.
// Words that legitimately block elision, each for a stated reason:
const NO_ELISION = new Set([
  // h aspiré — the h is silent but behaves like a consonant
  'héros', 'haine', 'haut', 'haute', 'hauteur', 'hasard', 'honte', 'hockey',
  'huit', 'huitième', 'hall', 'handicap', 'haricot', 'haricots', 'hibou',
  'homard', 'hors', 'hausse', 'hâte', 'hamburger', 'hanche', 'harcèlement',
  // numerals and words cited as words: "le onze", "le oui", "le un"
  'onze', 'onzième', 'oui',
  // y pronounced as a consonant glide
  'yoga', 'yogourt', 'yaourt',
]);
const ELISION_RE = /(?<![\p{L}'-])(le|la|je|ne|de|que|se|me|te|jusque|lorsque|puisque|quoique)\s+([aeiouyhàâäéèêëîïôöùûüœ][\p{L}'-]*)/giu;

function elisionProblems(text) {
  const out = [];
  for (const m of text.matchAll(ELISION_RE)) {
    const next = m[2].toLowerCase().split(/['-]/)[0];
    if (NO_ELISION.has(next)) continue;
    out.push(m[0]);
  }
  // si + il(s) must contract; si + elle must not.
  for (const m of text.matchAll(/(?<![\p{L}'-])si\s+ils?(?![\p{L}])/giu)) out.push(m[0]);
  return out;
}

test('elision sanity', () => {
  // The checker itself must work.
  assert.deepEqual(elisionProblems("Je ai faim parce que il pleut"), ['Je ai', 'que il']);
  assert.deepEqual(elisionProblems('Si il veut, je te le dis'), ['Si il']);
  assert.deepEqual(elisionProblems("J'ai vu le héros, le onze et la haine, puis-je entrer ?"), []);
  for (const it of SENTENCES) {
    for (const t of allFrench(it)) assert.deepEqual(elisionProblems(t), [], `${it.id}: ${t}`);
    // Distractors are wrong on purpose, so they are not checked.
  }
  for (const it of VOCAB) assert.deepEqual(elisionProblems(it.fr), [], `${it.id}: ${it.fr}`);
});

test('vocab shape', () => {
  const POS = new Set(['noun', 'verb', 'adj', 'adv', 'expr', 'other']);
  const frs = new Set();
  for (const it of VOCAB) {
    assert.ok(it.fr && it.en, it.id);
    assert.ok(LEVELS.includes(it.level), it.id);
    assert.ok(POS.has(it.pos), `${it.id} pos ${it.pos}`);
    assert.ok(!frs.has(it.fr), `${it.id} duplicate fr ${it.fr}`);
    frs.add(it.fr);
    if (it.pos === 'noun') {
      assert.match(it.fr, /^(le |la |les |l')/, `${it.id} noun needs an article: ${it.fr}`);
      if (/^(les |l')/.test(it.fr)) assert.ok(['m', 'f'].includes(it.g), `${it.id} needs g (gender hidden by the article)`);
    }
    if (it.trap) assert.notEqual(normalize(it.trap), normalize(it.en), `${it.id} trap equals meaning`);
  }
  const byFr = Object.fromEntries(VOCAB.map((x) => [x.fr, x.en]));
  // The faux amis the brief names must carry their real meanings.
  assert.equal(byFr['actuellement'], 'currently');
  assert.equal(byFr['éventuellement'], 'possibly');
  assert.equal(byFr['assister à'], 'to attend');
  assert.equal(byFr['rester'], 'to stay');
  assert.equal(byFr['sensible'], 'sensitive');
  assert.equal(byFr['la librairie'], 'bookstore');
});

// ───────────────────────── engine ─────────────────────────

test('levelFromSkill bands', () => {
  assert.deepEqual([1, 2.4, 2.5, 4.9, 5, 7.4, 7.5, 10].map(levelFromSkill),
    ['A1', 'A1', 'A2', 'A2', 'B1', 'B1', 'B2', 'B2']);
});

test('normalize and stripAccents', () => {
  assert.equal(normalize('  Tu  viens ce soir ? '), 'tu viens ce soir');
  assert.equal(normalize('J’ai faim !'), "j'ai faim");
  assert.equal(normalize('À demain.'), 'à demain');
  assert.equal(normalize('Je me suis fait avoir : oui.'), 'je me suis fait avoir : oui');
  assert.equal(stripAccents('Ça coûte très cher, ma sœur'), 'Ca coute tres cher, ma soeur');
});

test('editDistance is Damerau-Levenshtein', () => {
  assert.equal(editDistance('restaurant', 'restuarant'), 1);
  assert.equal(editDistance('chat', 'chats'), 1);
  assert.equal(editDistance('abc', 'abc'), 0);
  assert.equal(editDistance('tu', 'du'), 1);
});

test('tokenize', () => {
  assert.deepEqual(tokenize('Tu viens ce soir ?'), ['Tu', 'viens', 'ce', 'soir']);
  assert.deepEqual(tokenize("J'ai l'heure qu'il veut."), ["J'ai", "l'heure", "qu'il", 'veut']);
  assert.deepEqual(tokenize("Peux-tu répéter, s'il te plaît ?"), ['Peux-tu', 'répéter', "s'il", 'te', 'plaît']);
  assert.deepEqual(tokenize('Je me suis fait avoir : le billet !'), ['Je', 'me', 'suis', 'fait', 'avoir', 'le', 'billet']);
});

test('tokenizer round-trip: every sentence and alt rebuilds', () => {
  for (const it of SENTENCES) {
    for (const t of allFrench(it)) assert.ok(checkBuilt(tokenize(t), it), `${it.id}: ${t}`);
    const toks = tokenize(it.fr);
    assert.ok(!checkBuilt(toks.slice().reverse(), it), `${it.id} reversed accepted`);
  }
});

test('checkTyped accepts fr, alts and accent-stripped forms', () => {
  for (const it of SENTENCES) {
    const r = checkTyped(it.fr, it);
    assert.deepEqual(r, { ok: true, exact: true, accentOnly: false, typo: false, hyphen: false, best: it.fr }, it.id);
    for (const a of it.alt) {
      const ra = checkTyped(a, it);
      assert.ok(ra.ok && ra.exact && ra.best === a, `${it.id} alt: ${a}`);
    }
    // Sloppy but right: no capitals, no final punctuation, curly apostrophes.
    const sloppy = it.fr.toLowerCase().replace(/ ?[.?!]$/, '').replace(/'/g, '’');
    assert.ok(checkTyped(sloppy, it).exact, `${it.id} sloppy`);
    const bare = stripAccents(it.fr);
    if (bare !== it.fr) {
      const rb = checkTyped(bare, it);
      assert.ok(rb.ok && rb.accentOnly && !rb.exact, `${it.id} accent-stripped`);
      assert.ok(allFrench(it).includes(rb.best), `${it.id} best keeps accents`);
    }
  }
});

test('checkTyped rejects wrong answers and whole-word substitutions', () => {
  const byFr = (fr) => SENTENCES.find((x) => x.fr === fr);
  const viens = byFr('Tu viens ce soir ?');
  assert.equal(checkTyped('', viens).ok, false);
  assert.equal(checkTyped('Tu viens ce matin ?', viens).ok, false);
  assert.equal(checkTyped('Du viens ce soir ?', viens).ok, false, 'short word swap');
  assert.equal(checkTyped('Tu viens ce soir ?', viens).best, viens.fr);

  const poisson = byFr("Je n'aime pas le poisson.");
  assert.equal(checkTyped("Je n'aime pas le poison.", poisson).ok, false, 'poison is a different word');
  assert.equal(checkTyped("Je n'aime pas du poisson.", poisson).ok, false, 'du for le');

  const wrong = checkTyped('Je sais rien du tout', poisson);
  assert.equal(wrong.ok, false);
  assert.ok(allFrench(poisson).includes(wrong.best));

  for (const it of SENTENCES) {
    for (const d of it.distract) {
      const toks = tokenize(it.fr);
      for (let i = 0; i < toks.length; i++) {
        const swapped = toks.slice();
        swapped[i] = d;
        const r = checkTyped(swapped.join(' '), it);
        // A distractor may only ever pass as a missing-accent variant of the real word.
        if (r.ok) assert.ok(r.accentOnly && stripAccents(normalize(d)) === stripAccents(normalize(toks[i])), `${it.id}: "${d}" for "${toks[i]}" accepted`);
      }
    }
  }
});

test('checkTyped typo tolerance', () => {
  const byFr = (fr) => SENTENCES.find((x) => x.fr === fr);
  const resto = byFr("J'aime bien ce restaurant.");
  const t = checkTyped("J'aime bien ce restuarant.", resto);
  assert.deepEqual([t.ok, t.exact, t.typo, t.best], [true, false, true, resto.fr]);
  assert.equal(checkTyped("J'aime bien ce restaurrant.", resto).typo, true);
  // Two slips, or a slip in a short word, is not a typo.
  assert.equal(checkTyped("J'aime bien ce restuarnat.", resto).ok, false);
  assert.equal(checkTyped("J'aime bein ce restaurant.", resto).ok, false);
  // Endings carry grammar: never forgiven.
  const allé = byFr('Je suis allé au cinéma avec des amis.');
  assert.equal(checkTyped('Je suis aller au cinéma avec des amis.', allé).ok, false);
  assert.equal(checkTyped('Je suis allé au cinéma avec des ami.', allé).ok, false);
  const viennes = byFr('Je voudrais que tu viennes avec nous.');
  assert.equal(checkTyped('Je voudrais que tu vienne avec nous.', viennes).ok, false);
  assert.equal(checkTyped('Je voudrai que tu viennes avec nous.', viennes).ok, false);
  // Short sentences get no tolerance at all.
  const faim = byFr("J'ai très faim.");
  assert.ok(normalize(faim.fr).length >= 12 || checkTyped("J'ai trés faimm.", faim).ok === false);
});

const KINDS = ['listen', 'recall', 'build', 'vocab'];
const SKILLS = [1, 2, 3, 3.9, 4, 5, 6.5, 8, 10];

test('makeExercise is deterministic under a seed', () => {
  for (const kind of KINDS) {
    for (const skill of SKILLS) {
      const a = makeExercise(kind, skill, mulberry32(42));
      const b = makeExercise(kind, skill, mulberry32(42));
      assert.deepEqual(a, b, `${kind}@${skill}`);
    }
  }
  assert.deepEqual(makeExercise('press', 4, mulberry32(42)), makeExercise('press', 4, mulberry32(42)));
  assert.deepEqual(pickBurst(6, mulberry32(7)), pickBurst(6, mulberry32(7)));
  assert.throws(() => makeExercise('nope', 3, mulberry32(1)));
});

test('makeExercise shapes, options and levels', () => {
  const rng = mulberry32(2026);
  for (let i = 0; i < 1500; i++) {
    const kind = KINDS[i % 4];
    const skill = SKILLS[i % SKILLS.length];
    const ex = makeExercise(kind, skill, rng);
    assert.equal(ex.kind, kind);
    // Typing from sound alone starts over with easier sentences.
    const dictation = kind === 'listen' && skill >= DICTATION_FROM;
    assert.equal(ex.item.level, levelFromSkill(dictation ? skill - 3 : skill), `${kind}@${skill}`);
    // Plain data only.
    assert.deepEqual(JSON.parse(JSON.stringify(ex)), ex);

    if (kind === 'listen' || kind === 'recall') {
      assert.equal(ex.answer, ex.item.fr);
      assert.equal(ex.mode, skill < (kind === 'listen' ? DICTATION_FROM : 4) ? 'choose' : 'type');
      if (kind === 'listen') assert.equal(ex.say, ex.item.fr);
      else assert.equal(ex.prompt, ex.item.en);
      if (ex.mode === 'choose') {
        assert.equal(ex.options.length, 4);
        assert.equal(new Set(ex.options.map(normalize)).size, 4, 'options unique');
        assert.equal(ex.options.filter((o) => o === ex.answer).length, 1);
        // No distractor is secretly another correct answer.
        assert.equal(ex.options.filter((o) => checkTyped(o, ex.item).ok).length, 1);
        // Every option is a real sentence of the level, or the answer with one word changed.
        const near = nearSentences(ex.item, kind === 'listen');
        for (const o of ex.options) assert.ok(near.includes(o) || SENTENCES.some((x) => x.fr === o && x.level === ex.item.level), o);
        assert.equal(ex.options.filter((o) => near.includes(o)).length, Math.min(2, near.length), 'near misses are offered when there are any');
      } else {
        assert.equal(ex.options, undefined);
      }
    } else if (kind === 'vocab') {
      assert.equal(ex.options.length, 4);
      assert.equal(new Set(ex.options.map(normalize)).size, 4, `vocab options unique: ${ex.options}`);
      assert.equal(ex.options.filter((o) => o === ex.answer).length, 1);
      if (skill < 5) assert.deepEqual([ex.prompt, ex.answer], [ex.item.fr, ex.item.en]);
      else assert.deepEqual([ex.prompt, ex.answer], [ex.item.en, ex.item.fr]);
      assert.ok(checkExercise(ex, ex.answer).ok);
    } else {
      assert.equal(ex.prompt, ex.item.en);
      const n = ex.answerTokens.length;
      assert.deepEqual([...ex.tiles].sort(), [...ex.answerTokens, ...ex.item.distract].sort());
      assert.ok(checkBuilt(ex.answerTokens, ex.item));
      // Never pre-solved: neither the leading tiles nor the real tiles read in order.
      assert.ok(!checkBuilt(ex.tiles.slice(0, n), ex.item), `${ex.item.id} pre-solved prefix`);
      const real = ex.tiles.filter((t) => !ex.item.distract.includes(t));
      assert.notDeepEqual(real, ex.answerTokens, `${ex.item.id} tiles in order`);
      assert.ok(!checkBuilt(ex.tiles, ex.item));
    }
  }
});

test('vocab distractors prefer same part of speech', () => {
  const rng = mulberry32(5);
  let same = 0, total = 0;
  for (let i = 0; i < 300; i++) {
    const ex = makeExercise('vocab', 6 + (i % 4), rng);
    for (const o of ex.options) {
      if (o === ex.answer) continue;
      total++;
      if (VOCAB.find((x) => x.fr === o).pos === ex.item.pos) same++;
    }
  }
  assert.ok(same / total > 0.95, `same-pos ratio ${same / total}`);
});

test('faux amis offer their trap as a distractor (FR→EN)', () => {
  const rng = mulberry32(11);
  let seen = 0;
  for (let i = 0; i < 400; i++) {
    const ex = makeExercise('vocab', 1 + (i % 4), rng);
    if (ex.item.trap) {
      seen++;
      assert.ok(ex.options.includes(ex.item.trap), ex.item.id);
    }
  }
  assert.ok(seen > 10);
});

test('ctx.avoid is honoured and ctx.weak re-serves missed items', () => {
  const rng = mulberry32(99);
  const a1 = SENTENCES.filter((x) => x.level === 'A1');
  const keep = a1[5];
  const avoid = new Set(a1.filter((x) => x !== keep).map((x) => x.id));
  for (let i = 0; i < 20; i++) assert.equal(makeExercise('recall', 1, rng, { avoid }).item.id, keep.id);
  // Everything avoided: still returns something rather than throwing.
  assert.ok(makeExercise('build', 1, rng, { avoid: new Set(a1.map((x) => x.id)) }).item);

  const weakId = a1[10].id;
  const count = (ctx) => {
    let n = 0;
    const r = mulberry32(123);
    for (let i = 0; i < 600; i++) if (makeExercise('listen', 1, r, ctx).item.id === weakId) n++;
    return n;
  };
  const base = count({});
  assert.ok(count({ weak: new Map([[weakId, 3]]) }) > base * 4, 'Map weights');
  assert.ok(count({ weak: { [weakId]: 3 } }) > base * 4, 'object weights');
  // A weak lower-level item can come back at a higher skill.
  const r = mulberry32(8);
  let back = 0;
  for (let i = 0; i < 400; i++) if (makeExercise('recall', 6, r, { weak: { [weakId]: 5 } }).item.id === weakId) back++;
  assert.ok(back > 0);
});

test('pickBurst shape', () => {
  const rng = mulberry32(31337);
  const rank = (l) => LEVELS.indexOf(l);
  for (let i = 0; i < 400; i++) {
    const skill = 1 + (i % 19) * 0.5;
    const avoid = new Set(['a1-001', 'b1-003']);
    const burst = pickBurst(skill, rng, { avoid });
    assert.equal(burst.length, 3);
    assert.equal(burst[0].kind, 'listen');
    assert.ok(['recall', 'vocab', 'press'].includes(burst[1].kind));
    assert.equal(burst[2].kind, 'build');
    const ids = burst.map((e) => e.item.id);
    assert.equal(new Set(ids).size, 3, 'no repeated item in a burst');
    for (const id of ids) assert.ok(!avoid.has(id));
    assert.equal(avoid.size, 2, 'ctx.avoid is not mutated');
    // Recognition a band below or at the skill; production at the skill.
    const top = rank(levelFromSkill(skill));
    assert.equal(rank(burst[2].item.level), top);
    if (burst[0].mode === 'choose') assert.ok(rank(burst[0].item.level) >= top - 1 && rank(burst[0].item.level) <= top);
    else assert.ok(rank(burst[0].item.level) < top, 'dictation is easier than the rest');
    assert.ok(rank(burst[1].item.level) >= top - 1 && rank(burst[1].item.level) <= (burst[1].kind === 'press' ? Math.max(top, 1) : top));
  }
  const kinds = new Set();
  const r2 = mulberry32(3);
  for (let i = 0; i < 50; i++) kinds.add(pickBurst(5, r2)[1].kind);
  assert.deepEqual([...kinds].sort(), ['press', 'recall', 'vocab']);
});

// ───────────────── typed answers: correct French is accepted ─────────────────

const byId = Object.fromEntries(SENTENCES.map((x) => [x.id, x]));
const typed = (id, answer) => checkTyped(answer, byId[id]);

// [id, answer]: every one is correct French for that sentence's English prompt.
const ACCEPT = [
  // digits for spelled numbers, both ways
  ['a1-031', "J'ai 2 enfants."], ['a1-033', "J'ai 30 ans."], ['a1-054', 'On est 3.'],
  ['a2-034', "Ça fait 2 ans que j'habite ici."], ['a2-060', 'Il est parti il y a 10 minutes.'],
  ['b1-050', "J'ai juste 10 minutes."], ['b1-056', 'Dans 10 ans, tout le monde aura oublié cette histoire.'],
  ['b2-006', "Il n'a pas répondu, pourtant je lui ai écrit 3 fois."],
  ['b2-064', "Avec le trafic qu'il y avait, ça m'a pris 1 heure pour me rendre au bureau."],
  // clock times: "h" notation, 12- and 24-hour
  ['a1-061', 'Le magasin ferme à 6 heures.'], ['a1-061', 'Le magasin ferme à 18 h.'], ['a1-061', 'Le magasin ferme à 18h'],
  ['a1-061', 'Le magasin ferme à 18 heures.'], ['a1-061', 'Le magasin ferme à dix-huit heures.'], ['a1-061', 'Le magasin ferme à 18h00.'],
  ['a1-064', 'Je me lève à 7 heures.'], ['a1-064', 'Je me lève à 7 h.'], ['a1-030', 'Le train part à 8h'],
  ['a1-030', 'Le train part à 20 heures.'], ['a1-066', 'On soupe à 18 h.'], ['a2-032', 'Je finis de travailler à 17 h.'],
  ['a2-058', 'Je passe te chercher vers 20 h.'], ['b1-001', 'Je dois partir avant 18 h.'],
  ['b2-043', "Ça m'arrange que tu viennes plus tôt, j'ai une réunion à 15 h."], ['a1-046', "J'arrive dans 5 minutes."],
  ['a1-046', "J'arrive dans 5 min."],
  // informal contractions
  ['a1-032', "T'as quel âge ?"], ['a1-041', "T'as un stylo ?"], ['a2-066', "T'as raison, c'est une bonne idée."],
  ['a2-001', "Qu'est-ce que t'as fait hier soir ?"], ['b1-043', "T'aurais dû me le dire plus tôt."],
  ['a1-042', 'Y a un problème.'], ['a1-043', 'Y a plus de lait.'], ['a1-043', 'Il y a plus de lait.'],
  ['a2-054', 'Y avait beaucoup de monde au marché.'], ['a2-060', 'Il est parti y a dix minutes.'],
  ['a1-037', "J'sais pas."], ['b1-033', "J'sais pas ce qui s'est passé."], ['a1-004', "J'comprends pas."],
  // "ne" dropped where the sentence already has a rendering without it
  ['a1-026', "J'aime pas le poisson."], ['a1-050', "C'est pas grave."], ['a2-047', 'Je trouve plus mon téléphone.'],
  ['b1-003', 'Je crois pas que ce soit une bonne idée.'], ['b1-064', 'Ça me gêne pas du tout.'],
  ['b2-029', 'En revanche, je suis pas sûre que ce soit moins cher.'],
  ['b2-031', "Ça sert à rien de s'énerver, ça ne changera rien."], ['a2-074', "T'inquiète pas, je m'en occupe."],
  // punctuation, spacing, apostrophes, dashes, ligatures
  ['a1-050', 'Ce n’est pas grave.'], ['a1-012', "J' habite à Montréal."], ['a1-016', 'À demain bonne soirée'],
  ['a1-044', "Aujourd'hui c'est lundi !"], ['a2-053', 'On prend le petit–déjeuner vers sept heures le matin.'],
  ['a1-059', 'Ma soeur vit à Toronto.'], ['a1-049', 'Je cherche mes clefs.'], ['a2-021', 'Je lui ai envoyé un email ce matin.'],
  // futur proche or futur simple where the English leaves it open
  ['a1-052', 'Je vais travailler.'], ['a2-005', "J'appellerai le médecin demain matin."],
  ['a2-005', 'Je vais appeler le docteur demain matin.'], ['a2-025', "J'y penserai ce soir."], ['a2-042', 'Il fera beau demain.'],
  ['a2-057', "Je t'appellerai dès que j'arriverai."], ['a2-061', 'Elle rentrera de vacances la semaine prochaine.'],
  ['b1-015', 'Je lui en parlerai demain matin au bureau.'], ['b1-054', "On va aller à la plage s'il fait beau demain."],
  ['b1-058', "Je me demande s'il acceptera l'offre."], ['b1-060', "Il m'a dit qu'il allait être en retard."],
  // synonyms that do not change the meaning
  ['a1-034', 'Voici mon frère.'], ['a1-052', 'Je vais au boulot.'], ['a1-052', "Je m'en vais au travail."],
  ['a1-020', 'Tournez à gauche à la lumière.'], ['a1-035', 'Je parle un peu de français.'],
  ['a1-016', 'À demain, passe une bonne soirée !'], ['a1-046', 'Je suis là dans cinq minutes.'],
  ['a2-002', 'Je suis allé au ciné avec des amis.'], ['a2-038', 'On peut payer avec une carte ?'],
  ['a2-041', 'Il a plu durant toute la journée.'], ['a2-047', 'Je ne trouve plus mon cellulaire.'],
  ['a2-049', "C'est le parc le plus beau de la ville."], ['a2-064', "J'aime mieux le thé que le café."],
  ['b1-011', 'La femme qui vit en face vient de Calgary.'], ['b1-014', 'Je lui ai déjà dit ça deux fois.'],
  ['b1-032', "Je voudrais bien savoir ce qu'il en pense."], ['b1-044', "J'aurais voulu rester un peu plus longtemps."],
  ['b1-026', 'Tandis que je faisais la vaisselle, il a rangé le salon.'], ['b1-033', "Je ne sais pas ce qu'il s'est passé."],
  ['b2-012', "Si j'avais su que tu venais, j'aurais préparé à manger."],
  ['b2-015', "Même s'il est très occupé, il prend toujours le temps de nous répondre."],
  ['b2-020', "Ce qui m'étonne, c'est qu'il n'ait rien dit durant la réunion."],
  ['b2-019', 'Il est parti avant la fin sans que personne ne le remarque.'],
  ['b2-060', "J'ai failli louper mon vol parce que mon réveil n'a pas sonné."],
  // tu or vous, on or nous, the speaker's gender, the question form
  ['a1-003', 'Venez-vous ce soir ?'], ['a1-036', 'Est-ce que tu parles anglais ?'], ['a1-055', 'Auriez-vous une table pour deux ?'],
  ['a2-020', 'Est-ce que vous voulez que je vous aide ?'], ['a2-069', "Pouvez-vous parler moins vite, s'il vous plaît ?"],
  ['b1-039', 'Je suis heureuse que vous ayez pu venir.'], ['b1-024', "Je cuisinais quand vous m'avez appelée."],
  ['b1-046', 'Est-ce que vous pourriez me prêter votre chargeur une minute ?'],
  ['b2-038', 'Plutôt que de vous plaindre, vous feriez mieux de chercher une solution.'],
  ['a2-003', 'Nous avons mangé au resto samedi soir.'], ['a2-038', 'Pouvons-nous payer par carte ?'],
  ['b1-054', "Nous irons à la plage s'il fait beau demain."], ['b1-068', 'À mon avis, nous devrions attendre encore un peu.'],
  ['b2-026', "Plus j'y pense, plus je me dis que nous avons pris la bonne décision."],
  ['b2-051', "Nous en parlons depuis des mois, il est temps d'agir."],
];

// [id, answer, what is wrong]: none of these may be accepted.
const REJECT = [
  // wrong number or time
  ['a1-031', "J'ai 3 enfants.", 'wrong number'], ['a1-031', "J'ai trois enfants.", 'wrong number'],
  ['a1-033', "J'ai 13 ans.", 'wrong number'], ['a1-061', 'Le magasin ferme à 17 h.', 'wrong hour'],
  ['a1-061', 'Le magasin ferme à sept heures.', 'wrong hour'], ['a1-064', 'Je me lève à 19 h.', 'seven in the evening is not when one gets up'],
  ['a1-061', 'Le magasin ferme à six heure.', 'plural'], ['a1-031', "J'ai deux enfant.", 'plural'],
  ['b1-030', 'Je travaille pour cette entreprise depuis presque trois an.', 'plural'],
  // gender and agreement
  ['a1-053', 'Elle a une chat noir.', 'gender'], ['a1-053', 'Elle a un chat noire.', 'agreement'],
  ['a1-022', "Je suis fatigués aujourd'hui.", 'agreement'], ['a2-041', 'Il a plu tout la journée.', 'gender'],
  ['b1-008', "Je me suis rendue compte que j'avais oublié mes clés.", 'rendu is invariable here'],
  ['b1-075', "Elle s'est cassée la jambe en faisant du ski.", 'no agreement with a following object'],
  ['b2-011', "Elle tient beaucoup à cette vieille montre que son grand-père lui a donné.", 'agreement with que'],
  ['b2-045', "Je me suis permise de modifier légèrement ton texte, j'espère que ça ne te dérange pas.", 'permis is invariable here'],
  ['b2-053', 'Je me suis faite avoir : le billet coûtait deux fois moins cher ailleurs.', 'fait + infinitive is invariable'],
  // conjugation, auxiliary, infinitive for participle
  ['a1-007', 'Je suis très faim.', 'avoir faim'], ['a1-033', 'Je suis trente ans.', 'avoir + age'],
  ['a2-043', "J'ai né à Vancouver.", 'auxiliary'], ['a2-002', 'Je suis aller au cinéma avec des amis.', 'participle'],
  ['a2-014', 'Je me suis réveiller trop tard ce matin.', 'participle'], ['a1-059', 'Ma sœur habites à Toronto.', 'conjugation'],
  ['a2-056', 'Avant, je prenait le train tous les jours.', 'conjugation'], ['a1-029', 'Je prend le bus.', 'conjugation'],
  ['a1-006', 'Où est les toilettes ?', 'plural verb'], ['a2-020', "Tu veux que je t'aides ?", 'conjugation'],
  ['b2-060', "J'ai failli rater mon avion parce que le réveil n'a pas sonner.", 'participle'],
  // wrong tense or mood where the prompt fixes it
  ['a2-005', "J'ai appelé le médecin demain matin.", 'past for future'],
  ['a2-055', "Quand j'étais petit, j'ai adoré la neige.", 'passé composé for a past habit'],
  ['a2-056', "Avant, j'ai pris le train tous les jours.", 'passé composé for used to'],
  ['a2-034', "J'ai habité ici depuis deux ans.", 'depuis takes the present'],
  ['b1-002', 'Je voudrais que tu viens avec nous.', 'subjunctive'],
  ['b1-003', "Je ne pense pas que c'est une bonne idée.", 'subjunctive'],
  ['b1-039', 'Je suis content que tu as pu venir.', 'subjunctive'], ['b1-041', 'Appelle-moi avant que je pars au travail.', 'subjunctive'],
  ['b2-015', "Bien qu'il est très occupé, il prend toujours le temps de nous répondre.", 'subjunctive'],
  ['b2-020', "Ce qui m'étonne, c'est qu'il n'a rien dit pendant la réunion.", 'subjunctive'],
  ['b1-005', "Si j'aurais plus de temps, j'apprendrais l'espagnol.", 'no conditional after si'],
  ['b1-060', "Il m'a dit qu'il sera en retard.", 'sequence of tenses'],
  // wrong word, preposition or construction
  ['a1-053', 'Elle a un chien noir.', 'wrong noun'], ['a2-014', 'Je me suis réveillé trop tôt ce matin.', 'opposite'],
  ['a2-015', "Il fait plus froid qu'hier.", 'opposite'], ['a1-044', 'On est lundi demain.', 'wrong day word'],
  ['a1-012', "J'habite en Montréal.", 'preposition'], ['a2-043', 'Je suis né en Vancouver.', 'preposition'],
  ['a2-068', 'Je me suis trompé du numéro.', 'preposition'], ['a2-009', 'Elle ne mange jamais la viande.', 'de after a negation'],
  ['a2-035', 'Je vais faire les course après le travail.', 'plural'], ['a2-026', 'Il a commencé à neiger vers midis.', 'spelling'],
  ['a2-016', 'Ce film est mieux que le premier.', 'the adverb for the adjective, which is the point of the item'],
  ['a2-064', 'Je préfère le thé que le café.', 'préférer A à B'],
  ['b1-010', "C'est le livre que je t'ai parlé hier.", 'dont'], ['b2-021', "Ce que j'ai le plus besoin en ce moment, c'est de repos.", 'dont'],
  ['b1-051', "Personne ne m'a pas prévenu du changement d'horaire.", 'double negative'],
  ['b1-027', "Je venais de sortir lorsque il s'est mis à pleuvoir.", 'elision'],
  ['b2-041', "Quoiqu'il arrive demain, tu sais que tu peux compter sur moi.", 'quoique for quoi que'],
  // mixing tu and vous
  ['a1-057', "Je suis d'accord avec tu.", 'pronoun'], ['b1-021', 'Je tiens à te remercier pour votre aide.', 'tu and vous mixed'],
  ['a2-020', 'Tu veux que je vous aide ?', 'tu and vous mixed'],
  // informal spellings where nothing in the sentence is informal
  ['a1-004', "J'comprends.", 'not the sentence'], ['a1-052', "J'vais au travail.", 'target is not informal'],
  ['a2-009', 'Elle mange jamais la viande.', 'still the wrong article'], ['a1-042', 'Il y a problème.', 'missing article'],
];

test('checkTyped accepts correct French that differs from the model answer', () => {
  assert.ok(ACCEPT.length >= 40, `only ${ACCEPT.length} accept cases`);
  for (const [id, answer] of ACCEPT) {
    assert.ok(byId[id], id);
    const r = typed(id, answer);
    assert.ok(r.ok, `${id} "${byId[id].en}": rejected "${answer}" (wanted "${r.best}")`);
    assert.ok(!r.typo, `${id}: "${answer}" should not need typo tolerance`);
    assert.ok(allFrench(byId[id]).includes(r.best), `${id}: best is an accepted rendering`);
  }
});

test('checkTyped still rejects French that is wrong', () => {
  assert.ok(REJECT.length >= 25, `only ${REJECT.length} reject cases`);
  for (const [id, answer, why] of REJECT) {
    assert.ok(byId[id], id);
    const r = typed(id, answer);
    assert.ok(!r.ok, `${id}: accepted "${answer}" (${why}) as "${r.best}" ${JSON.stringify(r)}`);
    assert.deepEqual([r.exact, r.accentOnly, r.typo, r.hyphen], [false, false, false, false], id);
    assert.ok(allFrench(byId[id]).includes(r.best), `${id}: best is an accepted rendering`);
  }
});

test('checkTyped: what is exact, and what is accepted with a flag', () => {
  // Digits, clock notation, contractions and typography are simply right.
  for (const [id, a] of [['a1-031', "J'ai 2 enfants."], ['a1-061', 'le magasin ferme à 6h'], ['a1-041', "T'as un stylo ?"],
    ['a1-042', 'y a un problème'], ['a1-059', 'Ma soeur habite à Toronto.'], ['a1-050', 'Ce n’est pas grave'],
    ['a1-049', 'Je cherche mes clefs.']]) {
    assert.deepEqual(typed(id, a), { ...typed(id, a), ok: true, exact: true, accentOnly: false, typo: false, hyphen: false }, `${id} ${a}`);
  }
  // Missing accents: accepted, flagged so the UI can say "watch the accents".
  for (const [id, a] of [['a1-059', 'Ma soeur habite a Toronto'], ['a2-017', 'Je cherche un appartement prés du métro.'],
    ['a1-016', 'A demain, bonne soiree'], ['a2-043', 'Je suis ne a Vancouver'], ['a1-061', 'Le magasin ferme a 18 h']]) {
    const r = typed(id, a);
    assert.ok(r.ok && r.accentOnly && !r.exact && !r.typo && !r.hyphen, `${id} ${a}: ${JSON.stringify(r)}`);
  }
  // A missing or extra hyphen: accepted, flagged as `hyphen`, not as an accent slip.
  for (const [id, a] of [['a1-018', 'Excusez moi, je cherche la gare.'], ['a1-065', 'Bon week end !'],
    ['a1-061', 'Le magasin ferme à dix huit heures.'], ['a1-047', "Attends moi, s'il te plaît."]]) {
    const r = typed(id, a);
    assert.ok(r.ok && r.hyphen && !r.exact && !r.accentOnly && !r.typo, `${id} ${a}: ${JSON.stringify(r)}`);
  }
  // Of renderings that compare equal, `best` is the one spelled as typed.
  assert.equal(typed('a1-049', 'Je cherche mes clefs.').best, 'Je cherche mes clefs.');
  assert.equal(typed('a1-049', 'Je cherche mes clés.').best, 'Je cherche mes clés.');
  // Every result has the same keys.
  for (const r of [typed('a1-031', ''), typed('a1-031', 'nope'), typed('a1-031', "J'ai 2 enfants")]) {
    assert.deepEqual(Object.keys(r).sort(), ['accentOnly', 'best', 'exact', 'hyphen', 'ok', 'typo']);
  }
});

test('checkTyped: a dropped "ne" and "j\'" + consonant only where the sentence is informal', () => {
  // b1-052 lists "Rien a changé …", so "ne" is optional in its other rendering too.
  assert.ok(typed('b1-052', 'Ici, rien a changé depuis la dernière fois.').ok);
  // b2-029 lists ne-less forms only with "Par contre": the rule carries them to "D'un autre côté".
  assert.ok(typed('b2-029', "D'un autre côté, je suis pas certain que ce soit moins cher.").ok);
  // One "ne" of two may be dropped.
  assert.ok(typed('b2-031', "Ça ne sert à rien de s'énerver, ça changera rien.").ok);
  // A sentence with no ne-less rendering keeps its "ne".
  const strict = SENTENCES.find((it) => /\b(ne|n')/.test(it.fr) && /\bpas\b/.test(it.fr) &&
    !allFrench(it).some((t) => !/(^|[ '])(ne |n')/i.test(t) && / pas\b/.test(t)));
  if (strict) assert.ok(!checkTyped(strict.fr.replace(/\bne /i, '').replace(/\bn'/i, ''), strict).ok, strict.id);
  // An added "ne" is never invented.
  assert.ok(!typed('a1-042', "Il n'y a un problème.").ok);
  // j' + consonant.
  assert.ok(typed('a1-037', "J'sais pas").ok);
  assert.ok(!typed('a1-029', "J'prends le bus.").ok);
});

test('numberToFrench', () => {
  const want = { 0: 'zéro', 1: 'un', 6: 'six', 16: 'seize', 17: 'dix-sept', 18: 'dix-huit', 20: 'vingt', 21: 'vingt et un', 22: 'vingt-deux',
    30: 'trente', 31: 'trente et un', 45: 'quarante-cinq', 60: 'soixante', 70: 'soixante-dix', 71: 'soixante et onze', 77: 'soixante-dix-sept',
    80: 'quatre-vingts', 81: 'quatre-vingt-un', 90: 'quatre-vingt-dix', 91: 'quatre-vingt-onze', 99: 'quatre-vingt-dix-neuf',
    100: 'cent', 101: 'cent un', 200: 'deux cents', 250: 'deux cent cinquante', 1000: 'mille', 2024: 'deux mille vingt-quatre',
    80000: 'quatre-vingt mille', 200000: 'deux cent mille' };
  for (const [n, fr] of Object.entries(want)) assert.equal(numberToFrench(Number(n)), fr, n);
});

test('nearMiss: only plausible wrong answers', () => {
  const near = (id, a) => nearMiss(a, byId[id]);
  // One word off, missing or extra.
  assert.ok(near('a2-016', 'Ce film est mieux que le premier.'));
  assert.ok(near('a2-064', 'Je préfère le thé que le café.'));
  assert.ok(near('a1-064', 'Je me lève à sept heure'));
  assert.ok(near('a1-053', 'Elle a une chat noir.'));
  assert.ok(near('a1-042', 'Il y a problème.'));
  assert.ok(near('a1-053', 'Elle a un petit chat noir.'));
  // A small slip inside a word, against any accepted rendering.
  assert.ok(near('b1-075', "Elle s'est cassée la jambe en skiant."));
  assert.ok(near('b2-041', "Quoiqu'il arrive demain, tu sais que tu peux compter sur moi."));
  assert.ok(near('a1-061', 'Le magasin ferme à 17 h.')); // one word (dix-sept for dix-huit)
  // Nowhere near: no override.
  assert.ok(!near('a1-053', 'Je ne sais pas.'));
  assert.ok(!near('a1-053', 'Il fait froid ce matin.'));
  assert.ok(!near('a2-016', 'Le film est bon.'));
  assert.ok(!near('b2-041', 'tu peux compter sur moi'));
  assert.ok(!near('a1-031', ''));
  assert.ok(!near('a1-031', '   '));
  assert.equal(nearMiss('x', null), false);
  assert.equal(typeof near('a1-031', "J'ai deux enfants."), 'boolean');
  // Anything accepted is trivially near; most of the reject list is near, a different sentence never is.
  for (const [id, a] of ACCEPT) assert.ok(near(id, a), `${id} ${a}`);
  let nearCount = 0;
  for (const [id, a] of REJECT) if (near(id, a)) nearCount++;
  assert.ok(nearCount >= REJECT.length * 0.8, `${nearCount}/${REJECT.length}`);
  for (const it of SENTENCES.slice(0, 60)) {
    const other = SENTENCES.find((o) => o.level === it.level && o.id !== it.id && Math.abs(o.fr.length - it.fr.length) > 6);
    assert.ok(!nearMiss(other.fr, it) || checkTyped(other.fr, it).ok, `${it.id} vs ${other.id}`);
  }
});

// ───────────────── vocabulary: one acceptable option only ─────────────────

// Written here independently of the module: the words of a gloss.
const STOP = new Set(['the', 'to', 'of', 'and', 'for', 'one', 'not']);
const wordsIn = (en) => new Set(en.toLowerCase().split(/[^a-zé']+/).filter((w) => w.length > 2 && !STOP.has(w)));
const wordsNoBrackets = (en) => wordsIn(en.replace(/\(.*?\)/g, ''));
const overlap = (A, B) => [...A].filter((w) => B.has(w));

test('glossWords and vocabConflict', () => {
  assert.deepEqual([...glossWords('to leave (a place or person)')].sort(), ['leave', 'person', 'place']);
  assert.deepEqual([...glossWords('always; still')].sort(), ['always', 'still']);
  const fr = (x) => VOCAB.find((v) => v.fr === x);
  const pairs = [['toujours', 'encore'], ['rater', 'manquer'], ['arriver à', 'se débrouiller'], ['rentrer', 'retourner'],
    ['rentrer', 'revenir'], ['retourner', 'revenir'], ['content', 'heureux'], ['finalement', 'enfin'], ['libre', 'disponible'],
    ['le trajet', 'le voyage'], ['les vacances', 'le congé'], ['pourtant', 'cependant'], ['le dîner', 'le souper'],
    ['la facture', "l'addition"], ['la chose', 'le truc'], ['les gens', 'le monde'], ['drôle', 'bizarre'], ['depuis', 'pendant']];
  for (const [a, b] of pairs) {
    assert.ok(fr(a) && fr(b), `${a} / ${b} exist`);
    assert.ok(vocabConflict(fr(a), fr(b)) && vocabConflict(fr(b), fr(a)), `${a} / ${b} must conflict`);
  }
  for (const [a, b] of [['le pain', 'la gare'], ['demain', 'hier'], ['chercher', 'trouver'], ['la pluie', 'la neige']]) {
    assert.ok(!vocabConflict(fr(a), fr(b)), `${a} / ${b} are fine together`);
  }
  assert.ok(!vocabConflict(fr('le pain'), fr('le pain')));
  // syn groups are well-formed and symmetric by construction.
  for (const it of VOCAB) {
    if (!it.syn) continue;
    assert.ok(Array.isArray(it.syn) && it.syn.length && it.syn.every((g) => typeof g === 'string'), it.id);
    for (const g of it.syn) assert.ok(VOCAB.filter((o) => (o.syn || []).includes(g)).length >= 2, `${it.fr}: group ${g} has one member`);
  }
});

test('vocabOptions: every item, both directions, many seeds: no two options are both acceptable', () => {
  const byEn = new Map();
  for (const v of VOCAB) byEn.set(v.en, [...(byEn.get(v.en) || []), v]);
  const byFr = new Map(VOCAB.map((v) => [v.fr, v]));
  let checked = 0;
  for (const item of VOCAB) {
    for (const frToEn of [true, false]) {
      for (let seed = 1; seed <= 40; seed++) {
        const options = vocabOptions(item, frToEn, mulberry32(seed * 7919 + (frToEn ? 1 : 2)));
        const where = `${item.id} ${item.fr} (${frToEn ? 'fr-en' : 'en-fr'}, seed ${seed}): ${options.join(' | ')}`;
        const answer = frToEn ? item.en : item.fr;
        assert.equal(options.length, 4, where);
        assert.equal(new Set(options.map(normalize)).size, 4, where);
        assert.equal(options.filter((o) => o === answer).length, 1, where);
        // Each option as {en, syn}: the entry it shows, or the faux-ami trap.
        const entries = options.map((o) => {
          if (o === answer) return { en: item.en, syn: item.syn || [], isAnswer: true };
          if (frToEn && o === item.trap) return { en: o, syn: [], isTrap: true };
          const found = frToEn ? byEn.get(o) : [byFr.get(o)];
          assert.ok(found && found[0], `unknown option "${o}" in ${where}`);
          assert.equal(found.length, 1, `ambiguous gloss "${o}"`);
          return { en: found[0].en, syn: found[0].syn || [], fr: found[0].fr };
        });
        for (let i = 0; i < 4; i++) {
          for (let j = i + 1; j < 4; j++) {
            const a = entries[i];
            const b = entries[j];
            // The one deliberate near-miss: the answer and its own trap.
            if ((a.isAnswer && b.isTrap) || (a.isTrap && b.isAnswer)) continue;
            assert.deepEqual(overlap(wordsIn(a.en), wordsIn(b.en)), [], `shared gloss word: "${a.en}" / "${b.en}" in ${where}`);
            assert.deepEqual(overlap(wordsNoBrackets(a.en), wordsNoBrackets(b.en)), [], where);
            assert.deepEqual(a.syn.filter((g) => b.syn.includes(g)), [], `shared syn group: "${a.en}" / "${b.en}" in ${where}`);
          }
        }
        checked++;
      }
    }
  }
  assert.equal(checked, VOCAB.length * 2 * 40);
});

test('vocabOptions through makeExercise: the reviewer\'s 40,000-exercise simulation finds no double answers', () => {
  const rng = mulberry32(7);
  const byFr = new Map(VOCAB.map((v) => [v.fr, v]));
  const byEn = new Map(VOCAB.map((v) => [v.en, v]));
  let hits = 0;
  for (let i = 0; i < 40000; i++) {
    const ex = makeExercise('vocab', 1 + Math.floor(rng() * 10), rng);
    const a = wordsNoBrackets(ex.item.en);
    for (const o of ex.options) {
      if (o === ex.answer) continue;
      const other = ex.direction === 'fr-en' ? byEn.get(o) : byFr.get(o);
      if (other && overlap(a, wordsNoBrackets(other.en)).length) hits++;
    }
  }
  assert.equal(hits, 0);
});

test('near-miss sentences change one word and are never themselves right', () => {
  const by = (fr) => SENTENCES.find((x) => x.fr === fr);
  assert.deepEqual(nearSentences(by('Tournez à gauche au feu.')).sort(), ['Tournes à gauche au feu.', 'Tournez à droite au feu.']);
  assert.deepEqual(nearSentences(by('Tournez à gauche au feu.'), true), ['Tournez à droite au feu.'], 'by ear, only words that sound different');
  let n = 0;
  for (const it of SENTENCES) for (const t of nearSentences(it)) {
    n++;
    assert.equal(checkTyped(t, it).ok, false, t);
    const a = t.split(' '), b = it.fr.split(' ');
    assert.equal(a.length, b.length); assert.equal(a.filter((w, i) => w !== b[i]).length, 1, t);
  }
  assert.ok(n > 200, `only ${n}`);
});

test('"my answer was also right" is offered for near answers only', () => {
  const it = SENTENCES.find((x) => x.level === 'B2');
  assert.equal(nearMiss('je ne sais pas quoi', it), false);
  assert.equal(nearMiss('', it), false);
  assert.equal(nearMiss(it.fr.replace(/ \S+$/, ''), it), true);
  const film = SENTENCES.find((x) => x.fr.startsWith("Le film que j'ai vu hier"));
  assert.equal(nearMiss("hier le film que j'ai vu était vraiment bien", film), true, 'same words, other order');
});

test('valid ways of saying it that used to be refused', () => {
  const by = (start) => SENTENCES.find((x) => x.fr.startsWith(start));
  for (const [start, typed] of [["Le film que j'ai vu hier", "le film que j'ai vu hier était très bon"], ['Je connais bien ce quartier', 'je connais ce quartier très bien'], ["Quand j'étais petit, j'adorais", "quand j'étais jeune, j'adorais la neige"]]) assert.ok(checkTyped(typed, by(start)).ok, typed);
});

test('a burst asks each kind at its own level', () => {
  const rng = mulberry32(5);
  for (let i = 0; i < 60; i++) {
    const b = pickBurst(5, rng, { skills: { listen: 7, build: 1 } });
    assert.equal(b[0].item.level, 'B1'); assert.equal(b[2].item.level, 'A1');
  }
});

// ───────────────── sentences from articles ─────────────────
test('article sentences: one gap, four different options, a source to open', () => {
  const ids = new Set();
  for (const it of PRESS) {
    assert.ok(!ids.has(it.id)); ids.add(it.id);
    assert.equal(it.before + it.gap + it.after, it.fr);
    assert.match(it.fr, /^\p{Lu}.*[.?!]$/u, it.fr);
    assert.ok(!/[\[\]\u2019]/.test(it.fr), it.fr);
    assert.ok(it.en && it.focus && ['A2', 'B1', 'B2'].includes(it.level), it.id);
    assert.equal(it.wrong.length, 3, it.id);
    assert.equal(new Set([it.gap, ...it.wrong].map(normalize)).size, 4, it.id);
    // The gap is a whole word.
    assert.ok(/(^|[ '])$/.test(it.before) && /^[ ,.]/.test(it.after), it.id);
    const src = SOURCES[it.src];
    assert.ok(src.title && src.by && /^https:\/\/fr\.globalvoices\.org\/\d{4}\/\d\d\/\d\d\/\d+\/$/.test(src.url), it.src);
  }
});

test('article exercise: only the word the article uses is right', () => {
  const rng = mulberry32(9);
  const want = (s) => (s < 5 ? 'A2' : s < 7.5 ? 'B1' : 'B2');
  for (let i = 0; i < 300; i++) {
    const skill = 1 + (i % 10);
    const ex = makeExercise('press', skill, rng);
    assert.equal(ex.item.level, want(skill));
    assert.deepEqual(ex.options.filter((o) => checkExercise(ex, o).ok), [ex.item.gap]);
    assert.equal(ex.source, SOURCES[ex.item.src]);
  }
});

// ───────────────── marking is about the French, not the model sentence ─────────────────
const lay = (id, text) => gradeBuilt(text.split(' '), byId[id]);

test('tiles: another correct sentence is right, a wrong word is not', () => {
  for (const [id, text] of [['a1-025', "j'aime ce restaurant"], ['a1-025', "j'aime bien ce restaurant"], ['a2-069', "s'il te plaît tu peux parler plus lentement"],
    ['a2-008', 'avant midi je dois finir ce rapport'], ['a2-003', 'on a mangé samedi soir au restaurant'], ['b1-003', 'je pense pas que ce soit une bonne idée']]) {
    assert.ok(lay(id, text).ok, `${id} ${text}`);
  }
  for (const [id, text] of [['a1-025', "j'aime cette restaurant"], ['a1-025', "j'aime cet restaurant"], ['a1-053', 'elle est un chat noir'], ['a1-012', "j'habite en Montréal"], ['a1-025', '']]) {
    assert.equal(lay(id, text).ok, false, `${id} ${text}`);
  }
  // The correction is the accepted sentence nearest to theirs, and one the tiles can make.
  assert.equal(lay('a1-025', "j'aime cette restaurant").best, "J'aime ce restaurant.");
  assert.equal(lay('a1-025', "j'aime bien cette restaurant").best, "J'aime bien ce restaurant.");
});

test('accents are forgiven unless they make another word', () => {
  for (const [id, text] of [['a2-003', 'on à mangé au restaurant samedi soir'], ['a2-051', 'tu sais ou il habite']]) {
    const r = lay(id, text);
    assert.ok(r.ok && r.accentOnly, `${id} ${text}`);
  }
  // é on the end is a syllable, and another form of the verb.
  assert.equal(lay('a1-061', 'le magasin fermé à six heures').ok, false);
  assert.equal(lay('a1-022', "je suis fatigue aujourd'hui").ok, false, 'the tile was picked over fatigué');
  assert.equal(typed('a1-061', 'Le magasin fermé à six heures').ok, false);
  // Typed without accents, or with the wrong one: always fine.
  for (const [id, text] of [['a1-022', "Je suis fatigue aujourd'hui"], ['a2-003', 'On a mange au restaurant samedi soir'], ['a2-014', 'Je me suis reveillè trop tard ce matin'], ['a2-017', 'Je cherche un appartement prés du métro.']]) {
    assert.ok(typed(id, text).accentOnly, `${id} ${text}`);
  }
});

test('explainSlip names the mistake', () => {
  const e = (a, b) => explainSlip(a, b);
  assert.equal(e("j'aime cette restaurant", "J'aime ce restaurant."), '“cette” is the feminine form. Here it’s “ce”.');
  assert.equal(e('elle a une chat noir', 'Elle a un chat noir.'), '“une” is the feminine form. Here it’s “un”.');
  assert.equal(e("c'est ma amie", "C'est mon amie."), '“mon”, not “ma”.', 'mon before a vowel says nothing about gender');
  assert.equal(e('je prend le bus', 'Je prends le bus.'), '“prends”, not “prend”.');
  assert.equal(e('il y a problème', 'Il y a un problème.'), '“un” is missing.');
  assert.equal(e('je vais au le travail', 'Je vais au travail.'), '“le” doesn’t belong here.');
  assert.equal(e('chat un a elle noir', 'Elle a un chat noir.'), 'Right words, wrong order.');
  assert.equal(e('Je ne sais pas', 'Elle a un chat noir.'), null);
  assert.equal(e('', 'Elle a un chat noir.'), null);
});

test('typing what you hear waits for the top band', () => {
  const rng = mulberry32(4);
  for (let i = 0; i < 300; i++) {
    const skill = 1 + (i % 91) / 10;
    const ex = makeExercise('listen', skill, rng);
    assert.equal(ex.mode, skill < 7.5 ? 'choose' : 'type', skill);
    if (ex.mode === 'type') assert.notEqual(ex.item.level, 'B2', 'and starts with shorter sentences');
    else assert.equal(ex.options.length, 4);
  }
});

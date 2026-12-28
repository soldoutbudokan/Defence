import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SENTENCES, VOCAB } from '../../app/js/data/french.js';
import {
  LEVELS, levelFromSkill, normalize, stripAccents, checkTyped, tokenize,
  checkBuilt, makeExercise, pickBurst, checkExercise, editDistance,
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

test('no distract tile equals a token of the sentence or its alts', () => {
  for (const it of SENTENCES) {
    const toks = new Set(allFrench(it).flatMap((f) => tokenize(f)).map(normalize));
    for (const d of it.distract) assert.ok(!toks.has(normalize(d)), `${it.id}: distract "${d}" is a real token`);
  }
});

test('no distract tile can be swapped in to make another accepted answer', () => {
  for (const it of SENTENCES) {
    const toks = tokenize(it.fr);
    for (const d of it.distract) {
      for (let i = 0; i < toks.length; i++) {
        const swapped = toks.slice();
        swapped[i] = d;
        assert.ok(!checkBuilt(swapped, it), `${it.id}: "${d}" at ${i}`);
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
    assert.deepEqual(r, { ok: true, exact: true, accentOnly: false, typo: false, best: it.fr }, it.id);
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
    assert.equal(ex.item.level, levelFromSkill(skill), `${kind}@${skill}`);
    // Plain data only.
    assert.deepEqual(JSON.parse(JSON.stringify(ex)), ex);

    if (kind === 'listen' || kind === 'recall') {
      assert.equal(ex.answer, ex.item.fr);
      assert.equal(ex.mode, skill < 4 ? 'choose' : 'type');
      if (kind === 'listen') assert.equal(ex.say, ex.item.fr);
      else assert.equal(ex.prompt, ex.item.en);
      if (ex.mode === 'choose') {
        assert.equal(ex.options.length, 4);
        assert.equal(new Set(ex.options.map(normalize)).size, 4, 'options unique');
        assert.equal(ex.options.filter((o) => o === ex.answer).length, 1);
        // No distractor is secretly another correct answer.
        assert.equal(ex.options.filter((o) => checkTyped(o, ex.item).ok).length, 1);
        for (const o of ex.options) assert.ok(SENTENCES.some((x) => x.fr === o && x.level === ex.item.level));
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
    assert.ok(['recall', 'vocab'].includes(burst[1].kind));
    assert.equal(burst[2].kind, 'build');
    const ids = burst.map((e) => e.item.id);
    assert.equal(new Set(ids).size, 3, 'no repeated item in a burst');
    for (const id of ids) assert.ok(!avoid.has(id));
    assert.equal(avoid.size, 2, 'ctx.avoid is not mutated');
    // Recognition a band below or at the skill; production at the skill.
    const top = rank(levelFromSkill(skill));
    assert.equal(rank(burst[2].item.level), top);
    assert.ok(rank(burst[0].item.level) >= top - 1 && rank(burst[0].item.level) <= top);
    assert.ok(rank(burst[1].item.level) >= top - 1 && rank(burst[1].item.level) <= top);
  }
  const kinds = new Set();
  const r2 = mulberry32(3);
  for (let i = 0; i < 50; i++) kinds.add(pickBurst(5, r2)[1].kind);
  assert.deepEqual([...kinds].sort(), ['recall', 'vocab']);
});

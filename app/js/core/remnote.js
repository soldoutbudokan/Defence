// One-time import from RemNote.
//
// Reads a "RemNote (Complete)" export (a zip, sometimes named .rem, holding
// rem.json and cards.json), a bare rem.json, or pasted plain text, and turns
// it into flat facts:
//
//   {id, front, back, kind: 'basic'|'reverse'|'cloze'|'list', context, tags, history}
//
// Every parser returns {facts, stats, unparsed}: `facts` is ALL the cards that
// were read (never a preview subset), `unparsed` the pasted lines that could
// not be read. The app shows plain text, so LaTeX is rendered to readable
// text and cards that are nothing but an image are skipped (and counted).
//
// Pure logic: no DOM. Works in browsers and Node 22.

import { newCard, replay } from './fsrs.js';

const HIDDEN = '[…]';
const SEP = ' › ';


// ---------------------------------------------------------------------------
// LaTeX → readable plain text

const TEX_SYMBOLS = {
  // Greek
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
  theta: 'θ', vartheta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π',
  rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ',
  Omega: 'Ω',
  // Other symbols that read as part of a term
  infty: '∞', partial: '∂', nabla: '∇', sum: '∑', prod: '∏', int: '∫', forall: '∀', exists: '∃',
  emptyset: '∅', ldots: '…', dots: '…', cdots: '…', degree: '°', circ: '°', prime: '′', hbar: 'ħ',
  ell: 'ℓ', neg: '¬', angle: '∠', langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈',
  rceil: '⌉', vert: '|', mid: '|', backslash: '\\',
};
// Operators and relations: always set off by spaces.
const TEX_OPERATORS = {
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠',
  ne: '≠', approx: '≈', sim: '~', simeq: '≃', equiv: '≡', propto: '∝', ll: '≪', gg: '≫', to: '→',
  rightarrow: '→', leftarrow: '←', gets: '←', leftrightarrow: '↔', Rightarrow: '⇒', Leftarrow: '⇐',
  Leftrightarrow: '⇔', implies: '⇒', iff: '⇔', mapsto: '↦', in: '∈', notin: '∉', ni: '∋',
  subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖',
  land: '∧', wedge: '∧', lor: '∨', vee: '∨', oplus: '⊕', otimes: '⊗', perp: '⊥', parallel: '∥',
  cong: '≅',
};
// Commands that only style or size their argument: keep the argument.
const TEX_TRANSPARENT = new Set([
  'text', 'textrm', 'textbf', 'textit', 'texttt', 'textsf', 'mathrm', 'mathbf', 'mathit', 'mathsf',
  'mathtt', 'mathbb', 'mathcal', 'mathfrak', 'boldsymbol', 'bm', 'operatorname', 'mbox', 'emph',
  'displaystyle', 'textstyle', 'scriptstyle', 'left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'bigl',
  'bigr', 'Bigl', 'Bigr', 'limits', 'nolimits', 'tfrac', 'dfrac',
]);
const TEX_ACCENTS = { hat: '\u0302', bar: '\u0304', overline: '\u0304', vec: '\u20d7', tilde: '\u0303', dot: '\u0307', ddot: '\u0308' };
const SUPERS = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', n: 'ⁿ', i: 'ⁱ' };
const SUBS = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋' };

const isAtom = (t) => /^[\p{L}\p{N}.]+$/u.test(t);
const wrap = (t) => (!t || isAtom(t) ? t : `(${t})`);

function scriptText(body, table, mark) {
  const t = body.trim();
  if (!t) return '';
  // Digits and signs have real super/subscript characters; anything else is
  // written out (x^(n+1), a_i) so nothing is lost.
  if (/^[+-]?\d+$/.test(t) || (mark === '^' && (t === 'n' || t === 'i'))) {
    return [...t].map((ch) => table[ch]).join('');
  }
  return mark + (t.length === 1 ? t : `(${t})`);
}

/**
 * Render LaTeX math source as plain text a person can read:
 *   \frac{a}{b} → a/b, with brackets round anything longer than one term
 *                 (\frac{bp - q}{b} → (bp - q)/b)
 *   \sqrt{x} → √x, \sqrt[3]{x} → ³√x     x^{2} → x², x^{n+1} → x^(n+1), a_{i} → a_i
 *   \cdot \times \leq … and Greek letters → the symbol;  \text{…} → its content
 *   an unknown command is left as its name (\sin x → sin x)
 */
export function latexToText(src) {
  const s = String(src ?? '');
  let i = 0;

  // One argument: a {group}, a command, or a single character.
  const arg = () => {
    while (s[i] === ' ') i++;
    if (s[i] === '{') {
      i++;
      const inner = seq('}');
      if (s[i] === '}') i++;
      return inner.trim();
    }
    if (s[i] === '\\') return command().trim();
    return i < s.length ? s[i++] : '';
  };

  const command = () => {
    i++; // the backslash
    const m = /^[a-zA-Z]+/.exec(s.slice(i));
    if (!m) {
      const ch = s[i++] ?? '';
      if (ch === '\\') return '\n'; // line break
      if (',;:! '.includes(ch)) return ch === '!' ? '' : ' '; // spacing
      return ch; // \% \$ \& \_ \{ \}
    }
    const name = m[0];
    i += name.length;
    const hadSpace = s[i] === ' ';
    if (name === 'frac' || name === 'tfrac' || name === 'dfrac' || name === 'binom') {
      const a = arg();
      const b = arg();
      return name === 'binom' ? `C(${a}, ${b})` : `${wrap(a)}/${wrap(b)}`;
    }
    if (name === 'sqrt') {
      let root = '';
      if (s[i] === '[') {
        const end = s.indexOf(']', i);
        if (end > 0) {
          const n = s.slice(i + 1, end).trim();
          root = /^\d+$/.test(n) ? [...n].map((ch) => SUPERS[ch]).join('') : `${n}`;
          i = end + 1;
        }
      }
      return `${root}√${wrap(arg())}`;
    }
    if (name in TEX_ACCENTS) {
      const a = arg();
      return a.length === 1 ? a + TEX_ACCENTS[name] : `${name}(${a})`;
    }
    if (name === 'quad' || name === 'qquad') return ' ';
    if (name === 'begin' || name === 'end') {
      arg(); // drop the environment name
      return ' ';
    }
    if (TEX_TRANSPARENT.has(name)) return '';
    if (name in TEX_OPERATORS) return ` ${TEX_OPERATORS[name]} `;
    if (name in TEX_SYMBOLS) return TEX_SYMBOLS[name] + (hadSpace ? ' ' : '');
    // Unknown: keep the name (sin, log, lim, …).
    return name + (hadSpace || /[\p{L}\p{N}{\\]/u.test(s[i] ?? '') ? ' ' : '');
  };

  function seq(stop) {
    let out = '';
    while (i < s.length && s[i] !== stop) {
      const ch = s[i];
      if (ch === '\\') out += command();
      else if (ch === '{') {
        i++;
        out += seq('}');
        if (s[i] === '}') i++;
      } else if (ch === '}') i++; // stray
      else if (ch === '^' || ch === '_') {
        i++;
        out += scriptText(arg(), ch === '^' ? SUPERS : SUBS, ch);
      } else if (ch === '~') { out += ' '; i++; }
      else if (ch === '&') { out += ' '; i++; }
      else if (ch === '$') i++;
      else { out += ch; i++; }
    }
    return out;
  }

  return seq(undefined)
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\( /g, '(')
    .replace(/ \)/g, ')')
    .trim();
}

// `$…$` / `$$…$$` in ordinary text (pasted notes). Only spans that look like
// maths are converted, so "$5 and $10" is left alone.
const DOLLAR_RE = /\$\$([^$]+)\$\$|\$([^$\n]+)\$/g;
const looksLikeMath = (t) => t === t.trim() && (/[\\^_{}=]/.test(t) || /^[\p{L}\p{N}+\-*/ ()]{1,12}$/u.test(t) && !/^\d/.test(t));

/** Replace LaTeX spans delimited by dollar signs with readable text. */
export function renderMath(text) {
  return String(text ?? '').replace(DOLLAR_RE, (all, a, b) => {
    const body = a ?? b;
    return looksLikeMath(body) ? latexToText(body) : all;
  });
}

// ---------------------------------------------------------------------------
// Rich text

const IMAGE = '[image]';
// True when the text has nothing to read once image placeholders are removed.
const imageOnly = (text) => text.includes(IMAGE) && !text.split(IMAGE).join('').replace(/[\s,→]+/g, '');

const clozeIdsOf = (el) =>
  el && typeof el === 'object' && el.cId != null
    ? (Array.isArray(el.cId) ? el.cId : [el.cId]).map(String)
    : [];

// Text of one element, never hidden. `ctx` = {byId, stack} for references.
function elementText(el, ctx) {
  if (typeof el === 'string') return el;
  if (el == null || typeof el !== 'object') return '';
  switch (el.i) {
    case 'q': {
      const target = ctx.byId.get(el._id);
      if (target && !ctx.stack.includes(el._id)) {
        ctx.stack.push(el._id);
        const text = richText(target.key, ctx).trim();
        ctx.stack.pop();
        return text;
      }
      if (target) return ''; // reference cycle
      const gone = el.textOfDeletedRem;
      if (typeof gone === 'string') return gone;
      if (Array.isArray(gone)) return richText(gone, ctx);
      return '';
    }
    case 'm':
      if (el.x) return latexToText(el.text);
      return typeof el.text === 'string' ? el.text : '';
    case 'x':
      return latexToText(el.text);
    case 'i':
      return IMAGE;
    default:
      return typeof el.text === 'string' ? el.text : '';
  }
}

function richText(elements, ctx) {
  if (typeof elements === 'string') return elements;
  if (!Array.isArray(elements)) return '';
  let out = '';
  for (const el of elements) out += elementText(el, ctx);
  return out;
}

// Render with one cloze hidden. Adjacent hidden elements collapse into a
// single blank. Returns the visible text and the hidden pieces.
function clozeText(elements, clozeId, ctx) {
  let front = '';
  const hidden = [];
  let run = null;
  for (const el of Array.isArray(elements) ? elements : []) {
    const text = elementText(el, ctx);
    if (clozeIdsOf(el).includes(clozeId)) {
      if (run === null) {
        front += HIDDEN;
        run = '';
      }
      run += text;
    } else {
      if (run !== null) {
        hidden.push(run);
        run = null;
      }
      front += text;
    }
  }
  if (run !== null) hidden.push(run);
  return { front, hidden };
}

function listClozeIds(elements, into) {
  for (const el of Array.isArray(elements) ? elements : []) {
    for (const id of clozeIdsOf(el)) if (!into.includes(id)) into.push(id);
  }
  return into;
}

// ---------------------------------------------------------------------------
// RemNote export

// A card row names its rem and its card type in one of several ways,
// depending on the RemNote version that wrote the export:
//   {rId: 'rem', c: 'f'}   {remId: 'rem', c: 'f'}   {k: 'rem.f'}   {k: 'rem.c1'}
// (also rem_id / r for the rem, and type / cardType for the card).
const REM_ID_FIELDS = ['rId', 'remId', 'rem_id', 'remID', 'r'];
const CARD_TYPE_FIELDS = ['c', 'type', 'cardType', 't'];
const CARD_TYPE_NAMES = { forward: 'f', backward: 'b', front: 'f', back: 'b' };

// → {remId, c}; either may be null. `known` tells whether a rem id exists.
function cardRef(row, known) {
  let remId = null;
  for (const f of REM_ID_FIELDS) {
    if (typeof row[f] === 'string' || typeof row[f] === 'number') { remId = row[f]; break; }
  }
  let c = null;
  for (const f of CARD_TYPE_FIELDS) {
    if (typeof row[f] === 'string' || typeof row[f] === 'number') { c = String(row[f]); break; }
  }
  if (typeof row.k === 'string' && (remId == null || c == null)) {
    // "<remId>.<f|b|clozeId>": split at the last separator that leaves a known rem.
    const k = row.k;
    let cut = -1;
    for (let i = k.length - 1; i > 0; i--) {
      if ('.:/'.includes(k[i]) && (cut < 0 || known(k.slice(0, i)))) {
        cut = i;
        if (known(k.slice(0, i))) break;
      }
    }
    if (cut > 0) {
      if (remId == null) remId = k.slice(0, cut);
      if (c == null) c = k.slice(cut + 1);
    } else if (remId == null) remId = k;
  }
  if (c != null && c in CARD_TYPE_NAMES) c = CARD_TYPE_NAMES[c];
  return { remId, c };
}

const isCardDoc = (d) =>
  d != null && typeof d === 'object' && !('key' in d) && ('h' in d || 'c' in d) &&
  (REM_ID_FIELDS.slice(0, 4).some((f) => f in d) || typeof d.k === 'string');

function isSkippedRem(d) {
  if ('rcrt' in d || 'rcre' in d || 'rcrp' in d) return true;
  if (d.type === 6) return true;
  if (!Array.isArray(d.key) || d.key.length === 0) return true;
  if (d.key[0] === 'contains:') return true;
  return false;
}

const SCORE_TO_RATING = new Map([[0, 1], [0.5, 2], [1, 3], [1.5, 4]]);

function historyOf(row) {
  const entries = (Array.isArray(row && row.h) ? row.h : [])
    .filter((e) => e && Number.isFinite(e.date) && typeof e.score === 'number')
    .slice()
    .sort((a, b) => a.date - b.date);
  let out = [];
  for (const e of entries) {
    if (e.score === 3) out = []; // reset: forget everything before it
    else if (SCORE_TO_RATING.has(e.score)) out.push({ t: e.date, rating: SCORE_TO_RATING.get(e.score) });
  }
  return out;
}

const emptyStats = () => ({ rems: 0, facts: 0, skipped: 0, withHistory: 0, imageOnly: 0, unparsed: 0, warnings: [] });
const plural = (n, one, many) => (n === 1 ? one : many);

// stats.rems     rem documents seen
// stats.skipped  cards that exist in the export but were not imported
//                (disabled, no longer generated, or belonging to a rem that
//                is missing, hidden or has nothing to ask); includes imageOnly
// stats.imageOnly cards skipped because their front or back was only an image
// → {facts, stats, unparsed: []}  (facts is every card, in document order)
export function parseRemNote({ rem, cards } = {}) {
  const stats = emptyStats();
  const facts = [];
  const unparsed = [];
  const rawDocs = Array.isArray(rem) ? rem : rem && Array.isArray(rem.docs) ? rem.docs : null;
  if (!rawDocs) {
    stats.warnings.push('No rems found: expected rem.json with a "docs" array.');
    return { facts, stats, unparsed };
  }

  const rems = [];
  const cardRows = Array.isArray(cards) ? cards.filter((c) => c && typeof c === 'object') : [];
  for (const d of rawDocs) {
    if (d == null || typeof d !== 'object') continue;
    if (isCardDoc(d)) cardRows.push(d);
    else if (d._id != null) rems.push(d);
  }
  stats.rems = rems.length;

  const byId = new Map(rems.map((d) => [d._id, d]));
  const ctx = { byId, stack: [] };
  const textOf = (elements, selfId) => {
    ctx.stack = selfId == null ? [] : [selfId];
    return richText(elements, ctx).trim();
  };

  // Children by parent, for exports that do not list them on the parent.
  const kids = new Map();
  for (const d of rems) {
    if (d.parent == null) continue;
    if (!kids.has(d.parent)) kids.set(d.parent, []);
    kids.get(d.parent).push(d);
  }
  const childrenOf = (d) => {
    const ids = Array.isArray(d.children) ? d.children : Array.isArray(d.ch) ? d.ch : null;
    if (ids) return ids.map((id) => byId.get(id)).filter(Boolean);
    return kids.get(d._id) || [];
  };

  const contextOf = (d) => {
    const titles = [];
    const seen = new Set([d._id]);
    let cur = byId.get(d.parent);
    while (cur && !seen.has(cur._id) && titles.length < 3) {
      seen.add(cur._id);
      if (!isSkippedRem(cur)) {
        const title = textOf(cur.key, cur._id).replace(/\s+/g, ' ');
        if (title) titles.unshift(title);
      }
      cur = byId.get(cur.parent);
    }
    return titles.join(SEP);
  };

  // What each rem could ask, before deciding which cards are switched on.
  const describe = (d) => {
    const front = textOf(d.key, d._id);
    const hasValue = Array.isArray(d.value);
    const back = hasValue ? textOf(d.value, d._id) : '';
    let lines = [];
    if (!hasValue) {
      lines = childrenOf(d)
        .filter((c) => c.crt && typeof c.crt === 'object' && 'w' in c.crt && !isSkippedRem(c))
        .map((c) => {
          const k = textOf(c.key, c._id);
          const v = Array.isArray(c.value) ? textOf(c.value, c._id) : '';
          return v ? `${k} → ${v}` : k;
        })
        .filter((line) => line && !imageOnly(line));
    }
    const clozeIds = listClozeIds(d.value, listClozeIds(d.key, []));
    return { front, back, lines, clozeIds };
  };

  const enabled = (d, c) => {
    if (d.forget) return false;
    if (c === 'f') return !d.efc;
    if (c === 'b') return !!d.enableBackSR;
    return !(Array.isArray(d.dci) && d.dci.map(String).includes(c));
  };

  // Build the fact for card `c` of rem `d`, or null if there is nothing to ask.
  const build = (d, info, c, context) => {
    const base = { context, tags: [], history: [] };
    if (c === 'f' || c === 'b') {
      if (!info.front) return null;
      if (info.back) {
        return c === 'f'
          ? { id: `${d._id}:f`, front: info.front, back: info.back, kind: 'basic', ...base }
          : { id: `${d._id}:b`, front: info.back, back: info.front, kind: 'reverse', ...base };
      }
      if (c === 'f' && info.lines.length) {
        return { id: `${d._id}:f`, front: info.front, back: info.lines.join('\n'), kind: 'list', ...base };
      }
      return null;
    }
    if (!info.clozeIds.includes(c)) return null;
    ctx.stack = [d._id];
    const key = clozeText(d.key, c, ctx);
    const val = Array.isArray(d.value) ? clozeText(d.value, c, ctx) : { front: '', hidden: [] };
    const front = [key.front.trim(), val.front.trim()].filter(Boolean).join('\n');
    const back = [...key.hidden, ...val.hidden].map((s) => s.trim()).filter(Boolean).join(', ');
    if (!back) return null;
    return { id: `${d._id}:${c}`, front, back, kind: 'cloze', ...base };
  };

  // Group card rows by rem. Rows flagged `b` are no longer generated.
  const rowsByRem = new Map();
  let liveRows = 0;
  let orphans = 0; // names a rem, but that rem is not in the export
  let noRem = 0; // no recognisable rem id on the row at all
  let noType = 0; // rem found, but the row does not say which card it is
  let retired = 0;
  let orphanExample = null;
  const known = (id) => byId.has(id);
  for (const row of cardRows) {
    if (row.b === true) {
      retired++;
      stats.skipped++;
      continue;
    }
    const ref = cardRef(row, known);
    if (ref.remId == null) {
      noRem++;
      stats.skipped++;
      continue;
    }
    if (!byId.has(ref.remId)) {
      orphans++;
      if (orphanExample === null) orphanExample = String(ref.remId);
      stats.skipped++;
      continue;
    }
    if (ref.c == null || ref.c === '') {
      noType++;
      stats.skipped++;
      continue;
    }
    liveRows++;
    if (!rowsByRem.has(ref.remId)) rowsByRem.set(ref.remId, new Map());
    const c = ref.c;
    const forRem = rowsByRem.get(ref.remId);
    const prev = forRem.get(c);
    // Duplicate rows for one card: keep the one with more history.
    if (prev) stats.skipped++;
    if (!prev || (row.h || []).length > (prev.h || []).length) forRem.set(c, row);
  }
  // Say what was actually wrong with the rows that could not be used.
  const rowProblems = [];
  if (orphans) {
    rowProblems.push(
      `${orphans} ${plural(orphans, 'card points', 'cards point')} to a rem that is not in the export (for example rem id "${orphanExample}")`,
    );
  }
  if (noRem) {
    rowProblems.push(
      `${noRem} ${plural(noRem, 'card row has', 'card rows have')} no rem id (looked for rId, remId and k)`,
    );
  }
  if (noType) {
    rowProblems.push(
      `${noType} ${plural(noType, 'card row does', 'card rows do')} not say which card of the rem it is (looked for c and k)`,
    );
  }

  const useRows = liveRows > 0;
  if (useRows) {
    for (const p of rowProblems) stats.warnings.push(`${p}; skipped.`);
  } else if (!cardRows.length) {
    stats.warnings.push('No cards.json; cards were derived from the rems and start with no history.');
  } else {
    const why = rowProblems.length
      ? rowProblems.join('; ')
      : retired === cardRows.length
        ? `all ${retired} card rows are marked as no longer generated`
        : 'none of its rows could be used';
    stats.warnings.push(
      `cards.json could not be matched to the rems: ${why}. Cards were derived from the rems and start with no history.`,
    );
  }

  for (const d of rems) {
    const rows = rowsByRem.get(d._id);
    if (isSkippedRem(d)) {
      if (rows) stats.skipped += rows.size;
      continue;
    }
    if (useRows && !rows) continue;
    const info = describe(d);
    const candidates = useRows ? null : ['f', 'b', ...info.clozeIds];
    // Stable order: forward, backward, then clozes as they appear in the text.
    const order = ['f', 'b', ...info.clozeIds];
    const wanted = useRows
      ? [...rows.keys()].sort((a, b) => {
          const ia = order.indexOf(a);
          const ib = order.indexOf(b);
          return (ia < 0 ? order.length : ia) - (ib < 0 ? order.length : ib);
        })
      : candidates;
    let context = null;
    for (const c of wanted) {
      if (context === null) context = contextOf(d);
      const fact = build(d, info, c, context);
      if (!fact) {
        if (useRows) stats.skipped++; // a row whose markup was edited away
        continue;
      }
      if (!enabled(d, c)) {
        stats.skipped++;
        continue;
      }
      // Plain text cannot show a picture: a card whose question or answer is
      // nothing but an image would be unanswerable.
      if (imageOnly(fact.front) || imageOnly(fact.back)) {
        stats.imageOnly++;
        stats.skipped++;
        continue;
      }
      if (useRows) fact.history = historyOf(rows.get(c));
      if (fact.history.length) stats.withHistory++;
      facts.push(fact);
    }
  }

  if (stats.imageOnly) {
    const n = stats.imageOnly;
    stats.warnings.push(`${n} ${plural(n, 'card was an image only and was', 'cards were images only and were')} skipped.`);
  }
  stats.facts = facts.length;
  return { facts, stats, unparsed };
}

// ---------------------------------------------------------------------------
// Plain text

// One card per line: "front DELIMITER back".
//
// - A delimiter only counts with white space on BOTH sides ("a >> b", never
//   "a>>b"), so "https://example.com/a::b", "std::vector", "x==y" and "a<<2"
//   are ordinary text. The exceptions are a tab (it is white space) and ";;".
// - Precedence, highest first: >>  <<  <>  ::  ;;  →  ↔  ←  ==  tab.
//   The line is split at the FIRST occurrence of the highest-ranking delimiter
//   it contains; everything else stays in the text. So
//   "E == mc^2 >> Einstein" is the card  E == mc^2 → Einstein  (">>" outranks
//   "=="), and "ratio >> 3 :: 4" keeps "3 :: 4" as its answer. "==" ranks last
//   because it is the one most likely to be part of a formula.
// kind: 'f' forward, 'b' backward only, 'both'.
const DELIMITERS = [
  ['>>', 'f', true], ['<<', 'b', true], ['<>', 'both', true], ['::', 'both', true], [';;', 'f', false],
  ['→', 'f', true], ['↔', 'both', true], ['←', 'b', true], ['==', 'f', true], ['\t', 'f', false],
];
const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\u00a0';

// First position of `token` (with white space on both sides when `spaced`).
function findDelimiter(line, token, spaced) {
  let at = line.indexOf(token);
  while (at >= 0) {
    if (!spaced) return at;
    const before = line[at - 1];
    const after = line[at + token.length];
    // The line edge counts as a space, so "Q >>" is seen as a card with an
    // empty side (and reported), not as a heading.
    if ((before === undefined || isSpace(before)) && (after === undefined || isSpace(after))) return at;
    at = line.indexOf(token, at + 1);
  }
  return -1;
}

function hash32(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

// → {left, right, dir}, {empty: true} for a delimiter with nothing on one
// side, or null when the line has no delimiter.
function splitLine(line) {
  for (const [token, dir, spaced] of DELIMITERS) {
    const at = findDelimiter(line, token, spaced);
    if (at < 0) continue;
    const left = line.slice(0, at).trim();
    const right = line.slice(at + token.length).trim();
    if (!left || !right) return { empty: true };
    return { left, right, dir };
  }
  return null;
}

const CLOZE_RE = /\{\{(?:c(\d+)::)?(.+?)\}\}/g;

function clozeFacts(line) {
  const parts = [];
  let last = 0;
  let auto = 0;
  for (const m of line.matchAll(CLOZE_RE)) {
    parts.push({ text: line.slice(last, m.index) });
    // Anki "c1::answer::hint" keeps only the answer.
    const answer = m[1] ? m[2].split('::')[0] : m[2];
    parts.push({ text: answer, group: m[1] ? `c${m[1]}` : `a${++auto}` });
    last = m.index + m[0].length;
  }
  if (!parts.length) return [];
  parts.push({ text: line.slice(last) });
  const groups = [...new Set(parts.filter((p) => p.group).map((p) => p.group))];
  return groups.map((g, i) => ({
    suffix: `c${i + 1}`,
    front: parts.map((p) => (p.group === g ? HIDDEN : p.text)).join('').trim(),
    back: parts.filter((p) => p.group === g).map((p) => p.text.trim()).join(', '),
  }));
}

// → {facts, stats, unparsed}. `unparsed` lists, in order, the lines that
// produced no card and were not used as a heading either (a "# heading", or a
// line with cards indented under it, is a heading and is not reported).
// stats.skipped counts every non-card line (headings included);
// stats.unparsed === unparsed.length.
export function parsePlainText(text) {
  const stats = emptyStats();
  const facts = [];
  const used = new Map();
  const headers = []; // [{indent, text}] non-card lines, outermost first
  const loose = []; // candidates for `unparsed`: {text, used}

  const add = (line, suffix, front, back, kind, context) => {
    let id = `t${hash32(line)}:${suffix}`;
    const n = (used.get(id) || 0) + 1;
    used.set(id, n);
    if (n > 1) id += `#${n}`;
    facts.push({ id, front: renderMath(front), back: renderMath(back), kind, context, tags: [], history: [] });
  };

  for (const raw of String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    if (!raw.trim()) continue;
    stats.rems++;
    const lead = raw.match(/^[ \t]*/)[0];
    let indent = 0;
    for (const ch of lead) indent += ch === '\t' ? 4 : 1;
    let line = raw.slice(lead.length);
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      indent = -1;
      line = heading[1];
    } else {
      line = line.replace(/^(?:[-*+•]\s+)+/, '');
    }
    line = line.replace(/[ ]+$/, '');
    if (!line.trim()) {
      stats.skipped++;
      continue;
    }

    while (headers.length && headers[headers.length - 1].indent >= indent) headers.pop();
    const top = headers.length ? headers[headers.length - 1] : null;
    const context = top ? top.text : '';

    const clozes = heading ? [] : clozeFacts(line);
    if (clozes.length) {
      if (top) top.used = true;
      for (const c of clozes) add(line, c.suffix, c.front, c.back, 'cloze', context);
      continue;
    }
    const split = heading ? null : splitLine(line);
    if (split && !split.empty) {
      if (top) top.used = true;
      if (split.dir !== 'b') add(line, 'f', split.left, split.right, 'basic', context);
      if (split.dir !== 'f') add(line, 'b', split.right, split.left, 'reverse', context);
      continue;
    }
    stats.skipped++;
    if (split && split.empty) {
      // Half a card: report it, and do not let it title the lines below.
      loose.push({ text: line.trim(), used: false });
      continue;
    }
    const header = { indent, text: line.trim(), used: !!heading };
    headers.push(header);
    loose.push(header);
  }

  const unparsed = loose.filter((h) => !h.used).map((h) => h.text);
  stats.unparsed = unparsed.length;
  stats.facts = facts.length;
  return { facts, stats, unparsed };
}

// ---------------------------------------------------------------------------
// ZIP

async function inflateRaw(bytes) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('This browser cannot unpack compressed zip files (no DecompressionStream).');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const toBytes = (data) =>
  data instanceof Uint8Array
    ? data
    : ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);

export async function readZipEntries(arrayBuffer) {
  const bytes = toBytes(arrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes.length;

  // End of central directory: 22 bytes plus a comment of up to 65535 bytes.
  let eocd = -1;
  for (let i = n - 22; i >= 0 && i >= n - 22 - 65535; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a zip file: end of central directory not found.');

  const count = view.getUint16(eocd + 10, true);
  const dirSize = view.getUint32(eocd + 12, true);
  const dirOffset = view.getUint32(eocd + 16, true);
  const hasZip64Locator = eocd >= 20 && view.getUint32(eocd - 20, true) === 0x07064b50;
  if (hasZip64Locator || count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) {
    throw new Error('ZIP64 archives are not supported. Re-zip the export as a standard zip (under 4 GB).');
  }
  if (view.getUint16(eocd + 4, true) !== 0 || view.getUint16(eocd + 6, true) !== 0) {
    throw new Error('Multi-part zip archives are not supported.');
  }

  const decoder = new TextDecoder('utf-8');
  const out = {};
  let p = dirOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > n || view.getUint32(p, true) !== 0x02014b50) {
      throw new Error('Corrupt zip file: bad central directory entry.');
    }
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue; // directory
    if (compSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error(`ZIP64 archives are not supported (entry "${name}").`);
    }
    if (flags & 1) throw new Error(`Encrypted zip entries are not supported (entry "${name}").`);
    if (localOffset + 30 > n || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`Corrupt zip file: bad local header for "${name}".`);
    }
    const start =
      localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    if (start + compSize > n) throw new Error(`Corrupt zip file: "${name}" is truncated.`);
    const data = bytes.subarray(start, start + compSize);

    if (method === 0) out[name] = data.slice();
    else if (method === 8) out[name] = await inflateRaw(data);
    else throw new Error(`Unsupported zip compression method ${method} (entry "${name}").`);
    if (out[name].length !== size) {
      throw new Error(`Corrupt zip file: "${name}" has the wrong size after unpacking.`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Entry points

const decodeText = (bytes) => new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');

function findEntry(entries, base) {
  const names = Object.keys(entries)
    .filter((n) => !n.startsWith('__MACOSX/'))
    .filter((n) => n.split('/').pop().toLowerCase() === base)
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  return names.length ? names[0] : null;
}

function parseJsonEntry(entries, name) {
  try {
    return JSON.parse(decodeText(entries[name]));
  } catch (err) {
    throw new Error(`${name} is not valid JSON: ${err.message}`);
  }
}

const withFormat = (result, format) => {
  result.stats.format = format;
  return result;
};

// Detects a zip (rem.json / cards.json at any depth), raw JSON, or plain text.
// The result's stats.format is 'remnote-zip', 'remnote-json' or 'text'.
export async function importFile(name, arrayBuffer) {
  const bytes = toBytes(arrayBuffer);
  const isZip =
    bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b &&
    ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6));

  if (isZip) {
    const entries = await readZipEntries(bytes);
    const remName = findEntry(entries, 'rem.json');
    if (!remName) {
      throw new Error(
        `No rem.json in ${name || 'the archive'}. Export from RemNote with the "RemNote (Complete)" format.`,
      );
    }
    const cardsName = findEntry(entries, 'cards.json');
    const rem = parseJsonEntry(entries, remName);
    const cards = cardsName ? parseJsonEntry(entries, cardsName) : null;
    return withFormat(parseRemNote({ rem, cards: Array.isArray(cards) ? cards : null }), 'remnote-zip');
  }

  const text = decodeText(bytes);
  const head = text.trimStart()[0];
  if (head === '{' || head === '[') {
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    if (Array.isArray(json) || (json && typeof json === 'object' && Array.isArray(json.docs))) {
      return withFormat(parseRemNote({ rem: json, cards: null }), 'remnote-json');
    }
  }
  return withFormat(parsePlainText(text), 'text');
}

// Attach scheduler state. Imported review history is replayed through FSRS;
// reviews dated after `nowMs` are ignored.
export function toSrsCards(facts, nowMs) {
  return (facts || []).map((fact) => {
    const { history, ...rest } = fact;
    const past = (history || [])
      .filter((h) => !Number.isFinite(nowMs) || h.t <= nowMs)
      .slice()
      .sort((a, b) => a.t - b.t);
    return { ...rest, srs: past.length ? replay(past) : newCard() };
  });
}

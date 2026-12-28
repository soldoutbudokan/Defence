// One-time import from RemNote.
//
// Reads a "RemNote (Complete)" export (a zip, sometimes named .rem, holding
// rem.json and cards.json), a bare rem.json, or pasted plain text, and turns
// it into flat facts:
//
//   {id, front, back, kind: 'basic'|'reverse'|'cloze'|'list', context, tags, history}
//
// Pure logic: no DOM. Works in browsers and Node 22.

import { newCard, replay } from './fsrs.js';

const HIDDEN = '[…]';
const SEP = ' › ';

// ---------------------------------------------------------------------------
// Rich text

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
      if (el.x) return `$${el.text ?? ''}$`;
      return typeof el.text === 'string' ? el.text : '';
    case 'x':
      return `$${el.text ?? ''}$`;
    case 'i':
      return '[image]';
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

const isCardDoc = (d) =>
  d != null && typeof d === 'object' && 'rId' in d && ('h' in d || 'c' in d) && !('key' in d);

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

const emptyStats = () => ({ rems: 0, facts: 0, skipped: 0, withHistory: 0, warnings: [] });

// stats.rems     rem documents seen
// stats.skipped  cards that exist in the export but were not imported
//                (disabled, no longer generated, or belonging to a rem that
//                is missing, hidden or has nothing to ask)
export function parseRemNote({ rem, cards } = {}) {
  const stats = emptyStats();
  const facts = [];
  const rawDocs = Array.isArray(rem) ? rem : rem && Array.isArray(rem.docs) ? rem.docs : null;
  if (!rawDocs) {
    stats.warnings.push('No rems found: expected rem.json with a "docs" array.');
    return { facts, stats };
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
        .filter(Boolean);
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
  let orphans = 0;
  for (const row of cardRows) {
    if (row.b === true) {
      stats.skipped++;
      continue;
    }
    if (!byId.has(row.rId)) {
      orphans++;
      stats.skipped++;
      continue;
    }
    liveRows++;
    if (!rowsByRem.has(row.rId)) rowsByRem.set(row.rId, new Map());
    const c = String(row.c);
    const forRem = rowsByRem.get(row.rId);
    const prev = forRem.get(c);
    // Duplicate rows for one card: keep the one with more history.
    if (prev) stats.skipped++;
    if (!prev || (row.h || []).length > (prev.h || []).length) forRem.set(c, row);
  }
  if (orphans) stats.warnings.push(`${orphans} card(s) point to a rem that is not in the export.`);

  const useRows = liveRows > 0;
  if (!useRows) {
    stats.warnings.push(
      cardRows.length
        ? 'cards.json has no usable cards; cards were derived from the rems and start with no history.'
        : 'No cards.json; cards were derived from the rems and start with no history.',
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
      if (useRows) fact.history = historyOf(rows.get(c));
      if (fact.history.length) stats.withHistory++;
      facts.push(fact);
    }
  }

  stats.facts = facts.length;
  return { facts, stats };
}

// ---------------------------------------------------------------------------
// Plain text

// kind: 'f' forward, 'b' backward only, 'both'.
const DELIMITERS = [
  ['>>', 'f'], ['::', 'both'], ['<>', 'both'], ['<<', 'b'], [';;', 'f'], ['==', 'f'],
  [' → ', 'f'], [' ↔ ', 'both'], [' ← ', 'b'], ['\t', 'f'],
];

function hash32(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function splitLine(line) {
  let best = null;
  for (const [token, dir] of DELIMITERS) {
    const at = line.indexOf(token);
    if (at < 0) continue;
    if (!best || at < best.at || (at === best.at && token.length > best.token.length)) {
      best = { at, token, dir };
    }
  }
  if (!best) return null;
  const left = line.slice(0, best.at).trim();
  const right = line.slice(best.at + best.token.length).trim();
  if (!left || !right) return null;
  return { left, right, dir: best.dir };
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

export function parsePlainText(text) {
  const stats = emptyStats();
  const facts = [];
  const used = new Map();
  const headers = []; // [{indent, text}] non-card lines, outermost first

  const add = (line, suffix, front, back, kind, context) => {
    let id = `t${hash32(line)}:${suffix}`;
    const n = (used.get(id) || 0) + 1;
    used.set(id, n);
    if (n > 1) id += `#${n}`;
    facts.push({ id, front, back, kind, context, tags: [], history: [] });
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
    const context = headers.length ? headers[headers.length - 1].text : '';

    const clozes = heading ? [] : clozeFacts(line);
    if (clozes.length) {
      for (const c of clozes) add(line, c.suffix, c.front, c.back, 'cloze', context);
      continue;
    }
    const split = heading ? null : splitLine(line);
    if (split) {
      if (split.dir !== 'b') add(line, 'f', split.left, split.right, 'basic', context);
      if (split.dir !== 'f') add(line, 'b', split.right, split.left, 'reverse', context);
      continue;
    }
    stats.skipped++;
    headers.push({ indent, text: line.trim() });
  }

  stats.facts = facts.length;
  return { facts, stats };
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

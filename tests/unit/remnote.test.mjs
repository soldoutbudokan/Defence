import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  parseRemNote, parsePlainText, readZipEntries, importFile, toSrsCards, latexToText, renderMath,
} from '../../app/js/core/remnote.js';
import { newCard, replay } from '../../app/js/core/fsrs.js';

const DAY = 86400000;
const T = Date.UTC(2024, 5, 1, 12);

// ---------------------------------------------------------------------------
// Fixture: a small knowledge base shaped like a real "RemNote (Complete)" export.

const doc = (o) => ({ parent: null, children: [], ...o });

function fixtureDocs() {
  return [
    doc({ _id: 'root', key: ['Biology'], children: ['cell', 'fwd', 'bwd', 'both', 'off1', 'off2', 'clz', 'list', 'tex', 'refA', 'refB', 'portal', 'gone'] }),
    doc({ _id: 'cell', key: ['Cell ', { i: 'm', text: 'structure', b: true }], parent: 'root', children: ['deep'] }),
    doc({ _id: 'deep', key: ['Organelles'], parent: 'cell', children: ['deeper'] }),
    doc({ _id: 'deeper', key: ['Energy'], parent: 'deep', children: ['leaf'] }),
    // forward only (descriptor)
    doc({ _id: 'leaf', key: ['Powerhouse'], value: ['Mitochondrion'], parent: 'deeper', type: 2 }),
    doc({ _id: 'fwd', key: ['Capital of France'], value: ['Paris'], parent: 'root', type: 2 }),
    // backward only: forward switched off (efc), back on
    doc({ _id: 'bwd', key: ['H2O'], value: ['Water'], parent: 'root', efc: true, enableBackSR: true }),
    // both directions (concept)
    doc({ _id: 'both', key: ['Osmosis'], value: ['Diffusion of water'], parent: 'root', type: 1, enableBackSR: true }),
    // disabled: forget
    doc({ _id: 'off1', key: ['Forgotten'], value: ['x'], parent: 'root', forget: true, enableBackSR: true }),
    // disabled: efc without enableBackSR
    doc({ _id: 'off2', key: ['No direction'], value: ['y'], parent: 'root', efc: true }),
    // cloze: c1 spans two adjacent elements, c2 single, c3 disabled through dci
    doc({
      _id: 'clz',
      key: [
        'The ',
        { i: 'm', text: 'mito', cId: 'c1' },
        { i: 'm', text: 'chondria', cId: ['c1'], b: true },
        ' makes ',
        { i: 'm', text: 'ATP', cId: 'c2' },
        ' in the ',
        { i: 'm', text: 'cell', cId: 'c3' },
        '.',
      ],
      parent: 'root',
      dci: ['c3'],
    }),
    // multi-line answer
    doc({ _id: 'list', key: ['Noble gases'], parent: 'root', children: ['l1', 'l2', 'note', 'l3'] }),
    doc({ _id: 'l1', key: ['Helium'], parent: 'list', crt: { w: { s: {} } } }),
    doc({ _id: 'l2', key: ['Neon'], parent: 'list', crt: { w: {} } }),
    doc({ _id: 'note', key: ['just a note'], parent: 'list' }),
    doc({ _id: 'l3', key: [{ i: 'q', _id: 'fwd' }, ' gas'], parent: 'list', crt: { w: {}, h: { c: { s: 'Red' } } } }),
    // LaTeX, image, code, link, unknown element
    doc({
      _id: 'tex',
      key: ['Euler ', { i: 'm', x: true, text: 'e^{i\\pi}' }, ' and ', { i: 'x', text: 'a+b' }],
      value: [
        { i: 'i', url: 'https://x/y.png' }, ' ', { i: 'o', text: 'print(1)', language: 'python' }, ' ',
        { i: 'm', text: 'link', url: 'https://example.org' }, ' ', { i: 'zz', text: 'odd' }, { i: 'zz' },
      ],
      parent: 'root',
    }),
    // references, with a cycle between refA and refB, and a deleted target
    doc({ _id: 'refA', key: ['A sees ', { i: 'q', _id: 'refB' }], value: ['uses ', { i: 'q', _id: 'fwd' }], parent: 'root' }),
    doc({ _id: 'refB', key: ['B sees ', { i: 'q', _id: 'refA' }], value: [{ i: 'q', _id: 'nope', textOfDeletedRem: ['was ', { i: 'm', text: 'here' }] }, { i: 'q', _id: 'nope2' }], parent: 'root' }),
    // skipped documents
    doc({ _id: 'portal', key: ['Portal'], value: ['never'], parent: 'root', type: 6 }),
    doc({ _id: 'pu1', key: ['Document'], value: ['v'], rcrt: 'o' }),
    doc({ _id: 'pu2', key: ['Slot'], value: ['v'], rcrp: 'r.s' }),
    doc({ _id: 'pu3', key: ['Old powerup'], value: ['v'], rcre: 'x' }),
    doc({ _id: 'empty', key: [], value: ['v'] }),
    doc({ _id: 'auto', key: ['contains:', 'Biology'], value: ['v'] }),
    doc({ _id: 'gone', key: ['Edited away'], value: null, parent: 'root' }),
  ];
}

const h = (date, score) => ({ date, score, responseTime: 1234 });

function fixtureCards() {
  return [
    { _id: 'k1', rId: 'fwd', c: 'f', a: T + 40 * DAY, l: T + 10 * DAY, e: T, h: [h(T, 1), h(T + 3 * DAY, 0), h(T + 4 * DAY, 0.5), h(T + 10 * DAY, 1.5)] },
    { _id: 'k2', rId: 'bwd', c: 'b', a: null, l: T, e: T, h: [h(T + 5 * DAY, 1), h(T, 0), h(T + 2 * DAY, 3), h(T + 3 * DAY, 0.5)] },
    { _id: 'k3', rId: 'bwd', c: 'f', a: null, e: T, h: [h(T, 1)] }, // forward is off (efc)
    { _id: 'k4', rId: 'both', c: 'b', e: T, h: [] },
    { _id: 'k5', rId: 'both', c: 'f', e: T, h: [h(T, 1), h(T + DAY, 3)] }, // reset last → empty
    { _id: 'k6', rId: 'off1', c: 'f', a: null, e: T, h: [h(T, 1)] },
    { _id: 'k7', rId: 'off2', c: 'f', a: null, e: T, h: [] },
    { _id: 'k8', rId: 'clz', c: 'c2', e: T, h: [h(T, 1.5)] },
    { _id: 'k9', rId: 'clz', c: 'c1', e: T, h: [] },
    { _id: 'k10', rId: 'clz', c: 'c3', a: null, e: T, h: [h(T, 1)] }, // in dci
    { _id: 'k11', rId: 'clz', c: 'c9', b: true, e: T, h: [h(T, 1)] }, // no longer generated
    { _id: 'k12', rId: 'list', c: 'f', e: T, h: [h(T, 0), { date: T + DAY, score: 7 }, { score: 1 }] },
    { _id: 'k13', rId: 'tex', c: 'f', e: T },
    { _id: 'k14', rId: 'refA', c: 'f', e: T, h: [] },
    { _id: 'k15', rId: 'refB', c: 'f', e: T, h: [] },
    { _id: 'k16', rId: 'leaf', c: 'f', e: T, h: [] },
    { _id: 'k17', rId: 'portal', c: 'f', e: T, h: [] }, // skipped rem
    { _id: 'k18', rId: 'missing', c: 'f', e: T, h: [] }, // orphan
    { _id: 'k19', rId: 'gone', c: 'f', e: T, h: [h(T, 1)] }, // back edited away
    { _id: 'k20', rId: 'clz', c: 'cOld', e: T, h: [] }, // cloze edited away
  ];
}

const wrap = (docs) => ({
  userId: 'u', knowledgebaseId: 'kb', name: 'Test', exportDate: '2024-06-01', exportVersion: 1,
  documentRemToExportId: 'root', docs,
});

const byId = (facts) => Object.fromEntries(facts.map((f) => [f.id, f]));

// ---------------------------------------------------------------------------

test('parseRemNote with cards.json: exact facts', () => {
  const { facts, stats } = parseRemNote({ rem: wrap(fixtureDocs()), cards: fixtureCards() });

  assert.deepEqual(facts.map((f) => f.id), [
    'leaf:f', 'fwd:f', 'bwd:b', 'both:f', 'both:b', 'clz:c1', 'clz:c2', 'list:f', 'tex:f', 'refA:f', 'refB:f',
  ]);
  const f = byId(facts);

  assert.deepEqual(f['fwd:f'], {
    id: 'fwd:f', front: 'Capital of France', back: 'Paris', kind: 'basic', context: 'Biology', tags: [],
    history: [
      { t: T, rating: 3 }, { t: T + 3 * DAY, rating: 1 }, { t: T + 4 * DAY, rating: 2 }, { t: T + 10 * DAY, rating: 4 },
    ],
  });

  // Backward: swapped. History is sorted, and the score-3 reset drops what came before it.
  assert.deepEqual(f['bwd:b'], {
    id: 'bwd:b', front: 'Water', back: 'H2O', kind: 'reverse', context: 'Biology', tags: [],
    history: [{ t: T + 3 * DAY, rating: 2 }, { t: T + 5 * DAY, rating: 3 }],
  });

  assert.deepEqual([f['both:f'].front, f['both:f'].back, f['both:f'].kind], ['Osmosis', 'Diffusion of water', 'basic']);
  assert.deepEqual(f['both:f'].history, []);
  assert.deepEqual([f['both:b'].front, f['both:b'].back, f['both:b'].kind], ['Diffusion of water', 'Osmosis', 'reverse']);

  assert.deepEqual(f['clz:c1'], {
    id: 'clz:c1', front: 'The […] makes ATP in the cell.', back: 'mitochondria', kind: 'cloze',
    context: 'Biology', tags: [], history: [],
  });
  assert.deepEqual(f['clz:c2'], {
    id: 'clz:c2', front: 'The mitochondria makes […] in the cell.', back: 'ATP', kind: 'cloze',
    context: 'Biology', tags: [], history: [{ t: T, rating: 4 }],
  });

  // Multi-line: only crt.w children, in the parent's order, references resolved.
  assert.deepEqual(f['list:f'], {
    id: 'list:f', front: 'Noble gases', back: 'Helium\nNeon\nCapital of France gas', kind: 'list',
    context: 'Biology', tags: [], history: [{ t: T, rating: 1 }],
  });

  // LaTeX is rendered as readable text, with no dollar signs.
  assert.equal(f['tex:f'].front, 'Euler e^(iπ) and a+b');
  assert.equal(f['tex:f'].back, '[image] print(1) link odd');
  assert.deepEqual(f['tex:f'].history, []);

  // Reference cycle refA -> refB -> refA is cut, not followed forever.
  assert.equal(f['refA:f'].front, 'A sees B sees');
  assert.equal(f['refA:f'].back, 'uses Capital of France');
  assert.equal(f['refB:f'].front, 'B sees A sees');
  assert.equal(f['refB:f'].back, 'was here');

  // Breadcrumb: the three nearest ancestors, outermost first.
  assert.equal(f['leaf:f'].context, 'Cell structure › Organelles › Energy');

  // Not imported: bwd:f (efc), off1:f (forget), off2:f (efc, no back), clz:c3 (dci),
  // clz:c9 (b), portal:f (skipped rem), missing:f (orphan), gone:f and clz:cOld (edited away).
  assert.equal(stats.skipped, 9);
  assert.equal(stats.rems, fixtureDocs().length);
  assert.equal(stats.facts, 11);
  assert.equal(stats.withHistory, 4);
  assert.equal(stats.warnings.length, 1);
  assert.match(stats.warnings[0], /^1 card points to a rem that is not in the export \(for example rem id "missing"\)/);
});

test('parseRemNote without cards.json derives cards from the rem flags', () => {
  const { facts, stats } = parseRemNote({ rem: wrap(fixtureDocs()), cards: null });
  assert.deepEqual(facts.map((f) => f.id), [
    'leaf:f', 'fwd:f', 'bwd:b', 'both:f', 'both:b', 'clz:c1', 'clz:c2', 'list:f', 'tex:f', 'refA:f', 'refB:f',
  ]);
  assert.ok(facts.every((f) => f.history.length === 0));
  assert.equal(stats.withHistory, 0);
  // off1 f+b (forget), off2 f+b, bwd:f, clz:c3, and the back sides of the
  // plain forward rems (leaf, fwd, tex, refA, refB) which have enableBackSR off.
  assert.equal(stats.skipped, 11);
  assert.match(stats.warnings[0], /^No cards\.json/);

  // An empty cards.json behaves the same, with its own warning.
  const empty = parseRemNote({ rem: wrap(fixtureDocs()), cards: [] });
  assert.deepEqual(empty.facts, facts);
});

test('parseRemNote: bare-array rem.json with cards mixed into docs, and old "ch" children', () => {
  const docs = [
    { _id: 'p', key: ['Parent'], ch: ['q2', 'q1'], parent: null },
    { _id: 'q1', key: ['one'], parent: 'p', crt: { w: {} } },
    { _id: 'q2', key: ['two'], parent: 'p', crt: { w: {} } },
    { _id: 'r', key: ['2+2'], value: ['4'], parent: 'p', enableBackSR: true },
    { _id: 'x1', rId: 'r', c: 'f', h: [{ date: T, score: 1 }] },
    { _id: 'x2', rId: 'r', c: 'b' }, // card test: rId and c, no key
    { _id: 'x3', rId: 'p', c: 'f', h: [] },
    { _id: 'x4', rId: 'r', c: 'f', h: [] }, // duplicate row, less history
  ];
  const { facts, stats } = parseRemNote({ rem: docs });
  assert.equal(stats.rems, 4);
  assert.deepEqual(facts, [
    { id: 'p:f', front: 'Parent', back: 'two\none', kind: 'list', context: '', tags: [], history: [] },
    { id: 'r:f', front: '2+2', back: '4', kind: 'basic', context: 'Parent', tags: [], history: [{ t: T, rating: 3 }] },
    { id: 'r:b', front: '4', back: '2+2', kind: 'reverse', context: 'Parent', tags: [], history: [] },
  ]);
  assert.equal(stats.skipped, 1);
  assert.deepEqual(stats.warnings, []);
});

test('parseRemNote: children found through parent pointers; cloze inside value; bad input', () => {
  const docs = [
    { _id: 'p', key: ['Steps'] },
    { _id: 'a', key: ['first'], parent: 'p', crt: { w: {} } },
    { _id: 'b', key: ['second'], value: ['detail'], parent: 'p', crt: { w: {} } },
    { _id: 'c', key: ['Term'], value: ['is ', { i: 'm', text: 'hidden', cId: 7 }, ' here'], parent: 'p' },
  ];
  const { facts } = parseRemNote({ rem: { docs }, cards: null });
  const f = byId(facts);
  assert.equal(f['p:f'].back, 'first\nsecond → detail');
  assert.deepEqual([f['c:7'].front, f['c:7'].back], ['Term\nis […] here', 'hidden']);
  assert.equal(f['c:f'].back, 'is hidden here');

  const bad = parseRemNote({ rem: { nothing: true }, cards: null });
  assert.deepEqual(bad.facts, []);
  assert.match(bad.stats.warnings[0], /No rems found/);
  assert.deepEqual(parseRemNote().facts, []);
});

// ---------------------------------------------------------------------------
// Plain text

test('parsePlainText: every delimiter', () => {
  const one = (line) => parsePlainText(line).facts.map((f) => [f.front, f.back, f.kind, f.id.split(':')[1]]);
  const F = [['Q', 'A', 'basic', 'f']];
  const B = [['A', 'Q', 'reverse', 'b']];
  assert.deepEqual(one('Q >> A'), F);
  assert.deepEqual(one('Q;;A'), F);
  assert.deepEqual(one('Q == A'), F);
  assert.deepEqual(one('Q → A'), F);
  assert.deepEqual(one('Q\tA'), F);
  assert.deepEqual(one('Q << A'), B);
  assert.deepEqual(one('Q ← A'), B);
  assert.deepEqual(one('Q :: A'), [...F, ...B]);
  assert.deepEqual(one('Q <> A'), [...F, ...B]);
  assert.deepEqual(one('Q ↔ A'), [...F, ...B]);
  // The first delimiter on the line wins; later ones stay in the answer.
  assert.deepEqual(one('ratio >> 3::4'), [['ratio', '3::4', 'basic', 'f']]);
  // A delimiter with an empty side is not a card.
  assert.deepEqual(one('Q >>'), []);
  assert.deepEqual(one(':: A'), []);
  assert.deepEqual(one('no delimiter here'), []);
});

test('parsePlainText: clozes', () => {
  const { facts } = parsePlainText('The {{sun}} is a {{star}}.');
  assert.deepEqual(facts.map((f) => [f.front, f.back, f.kind]), [
    ['The […] is a star.', 'sun', 'cloze'],
    ['The sun is a […].', 'star', 'cloze'],
  ]);
  assert.ok(facts[0].id.endsWith(':c1') && facts[1].id.endsWith(':c2'));
  assert.equal(facts[0].id.split(':')[0], facts[1].id.split(':')[0]);

  // Anki numbering groups blanks; hints are dropped.
  const anki = parsePlainText('{{c1::Paris::city}} is in {{c2::France}}, {{c1::Europe}}').facts;
  assert.deepEqual(anki.map((f) => [f.front, f.back]), [
    ['[…] is in France, […]', 'Paris, Europe'],
    ['Paris is in […], Europe', 'France'],
  ]);
});

test('parsePlainText: bullets, indentation, context, stats and stable ids', () => {
  const text = [
    '# Chemistry',
    'Top :: Level',
    '',
    'Gases',
    '  - He >> Helium',
    '    * Ne >> Neon',
    '  - Heavy',
    '\t\t- Xe >> Xenon',
    '  - Rn >> Radon',
    'Kr >> Krypton',
    '   ',
    '- He >> Helium',
  ].join('\r\n');
  const { facts, stats } = parsePlainText(text);
  assert.deepEqual(facts.map((f) => [f.front, f.back, f.context]), [
    ['Top', 'Level', 'Chemistry'],
    ['Level', 'Top', 'Chemistry'],
    ['He', 'Helium', 'Gases'],
    ['Ne', 'Neon', 'Gases'],
    ['Xe', 'Xenon', 'Heavy'],
    ['Rn', 'Radon', 'Gases'],
    ['Kr', 'Krypton', 'Chemistry'],
    ['He', 'Helium', 'Chemistry'],
  ]);
  assert.deepEqual(stats, { rems: 10, facts: 8, skipped: 3, withHistory: 0, imageOnly: 0, unparsed: 0, warnings: [] });
  assert.ok(facts.every((f) => Array.isArray(f.tags) && f.history.length === 0));

  // Ids are unique, and stable across runs; a repeated line gets a suffix.
  assert.equal(new Set(facts.map((f) => f.id)).size, facts.length);
  assert.equal(facts[7].id, `${facts[2].id}#2`);
  assert.deepEqual(parsePlainText(text).facts.map((f) => f.id), facts.map((f) => f.id));
  assert.equal(parsePlainText('He >> Helium').facts[0].id, facts[2].id);

  assert.deepEqual(parsePlainText('').facts, []);
  assert.deepEqual(parsePlainText(null).stats.rems, 0);
});

// ---------------------------------------------------------------------------
// ZIP

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Tiny zip writer. files: [{name, data, deflate, extra}]
function makeZip(files, { comment = '' } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const raw = Buffer.from(f.data);
    const body = f.deflate ? zlib.deflateRawSync(raw) : raw;
    const extra = Buffer.from(f.extra || []);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(f.method ?? (f.deflate ? 8 : 0), 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(extra.length, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(f.method ?? (f.deflate ? 8 : 0), 10);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, extra, body);
    centrals.push(central, name);
    offset += 30 + name.length + extra.length + body.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(Buffer.byteLength(comment), 20);
  const all = Buffer.concat([...locals, dir, end, Buffer.from(comment)]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength);
}

test('readZipEntries: stored and deflated entries, directories, extras, comment', async () => {
  const big = 'RemNote '.repeat(5000);
  const zip = makeZip([
    { name: 'dir/', data: '' },
    { name: 'dir/stored.txt', data: 'plain ✓', extra: [1, 2, 3, 4] },
    { name: 'dir/deep/big.txt', data: big, deflate: true },
    { name: 'empty.bin', data: '' },
  ], { comment: 'made by test' });
  const entries = await readZipEntries(zip);
  assert.deepEqual(Object.keys(entries), ['dir/stored.txt', 'dir/deep/big.txt', 'empty.bin']);
  assert.ok(entries['dir/stored.txt'] instanceof Uint8Array);
  assert.equal(Buffer.from(entries['dir/stored.txt']).toString('utf8'), 'plain ✓');
  assert.equal(Buffer.from(entries['dir/deep/big.txt']).toString('utf8'), big);
  assert.equal(entries['empty.bin'].length, 0);
  // Also accepts a Uint8Array view that does not start at offset 0.
  const padded = new Uint8Array(zip.byteLength + 7);
  padded.set(new Uint8Array(zip), 7);
  const again = await readZipEntries(padded.subarray(7));
  assert.equal(Buffer.from(again['dir/deep/big.txt']).toString('utf8'), big);
});

test('readZipEntries: clear errors', async () => {
  await assert.rejects(readZipEntries(new Uint8Array(100).buffer), /Not a zip file/);
  await assert.rejects(readZipEntries(new ArrayBuffer(3)), /Not a zip file/);

  const z64 = Buffer.from(makeZip([{ name: 'a.txt', data: 'a' }]));
  z64.writeUInt16LE(0xffff, z64.length - 22 + 10);
  await assert.rejects(readZipEntries(z64), /ZIP64 archives are not supported/);

  const z64b = Buffer.from(makeZip([{ name: 'a.txt', data: 'a' }]));
  z64b.writeUInt32LE(0xffffffff, z64b.length - 22 + 16);
  await assert.rejects(readZipEntries(z64b), /ZIP64/);

  await assert.rejects(readZipEntries(makeZip([{ name: 'a.txt', data: 'abc', method: 12 }])), /Unsupported zip compression method 12/);

  const enc = Buffer.from(makeZip([{ name: 'a.txt', data: 'abc' }]));
  const cd = enc.readUInt32LE(enc.length - 22 + 16);
  enc.writeUInt16LE(1, cd + 8);
  await assert.rejects(readZipEntries(enc), /Encrypted/);
});

// ---------------------------------------------------------------------------
// importFile and toSrsCards

const enc = (s) => {
  const b = Buffer.from(s, 'utf8');
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

test('importFile: a real zip with nested rem.json (deflated) and cards.json (stored)', async () => {
  const zip = makeZip([
    { name: '__MACOSX/rem.json', data: 'junk' },
    { name: 'Export 2024/rem.json', data: JSON.stringify(wrap(fixtureDocs())), deflate: true },
    { name: 'Export 2024/cards.json', data: JSON.stringify(fixtureCards()) },
    { name: 'Export 2024/files/readme.txt', data: 'ignore me' },
  ]);
  const got = await importFile('backup.zip', zip);
  const want = parseRemNote({ rem: wrap(fixtureDocs()), cards: fixtureCards() });
  assert.deepEqual(got.facts, want.facts);
  assert.equal(got.facts.length, 11);
  assert.deepEqual(got.stats, { ...want.stats, format: 'remnote-zip' });
  assert.equal(got.stats.withHistory, 4);

  // Named .rem, without cards.json.
  const noCards = await importFile('kb.rem', makeZip([{ name: 'rem.json', data: JSON.stringify(wrap(fixtureDocs())), deflate: true }]));
  assert.equal(noCards.facts.length, 11);
  assert.equal(noCards.stats.withHistory, 0);

  await assert.rejects(importFile('x.zip', makeZip([{ name: 'notes.md', data: 'hi' }])), /No rem\.json in x\.zip/);
  await assert.rejects(importFile('x.zip', makeZip([{ name: 'rem.json', data: '{oops' }])), /rem\.json is not valid JSON/);
});

test('importFile: raw JSON and plain text fallbacks', async () => {
  const json = await importFile('rem.json', enc('\uFEFF' + JSON.stringify(wrap(fixtureDocs()))));
  assert.equal(json.stats.format, 'remnote-json');
  assert.equal(json.facts.length, 11);

  const arr = await importFile('rem.json', enc(JSON.stringify([{ _id: 'a', key: ['Q'], value: ['A'] }])));
  assert.equal(arr.stats.format, 'remnote-json');
  assert.deepEqual(arr.facts.map((f) => [f.id, f.front, f.back]), [['a:f', 'Q', 'A']]);

  const text = await importFile('notes.txt', enc('Q >> A\nDeutsch :: German'));
  assert.equal(text.stats.format, 'text');
  assert.deepEqual(text.facts.map((f) => [f.front, f.back]), [['Q', 'A'], ['Deutsch', 'German'], ['German', 'Deutsch']]);

  // Broken or unrelated JSON is treated as text, not an error.
  const broken = await importFile('x.json', enc('{not json >> really'));
  assert.equal(broken.stats.format, 'text');
  assert.deepEqual(broken.facts.map((f) => [f.front, f.back]), [['{not json', 'really']]);
});

test('toSrsCards replays history through FSRS', () => {
  const { facts } = parseRemNote({ rem: wrap(fixtureDocs()), cards: fixtureCards() });
  const now = T + 30 * DAY;
  const cards = toSrsCards(facts, now);
  assert.equal(cards.length, facts.length);
  const c = byId(cards);
  assert.ok(cards.every((x) => !('history' in x) && x.srs));
  assert.ok(facts.every((x) => Array.isArray(x.history)), 'input facts are left intact');

  const fwd = c['fwd:f'];
  assert.deepEqual(
    { id: fwd.id, front: fwd.front, back: fwd.back, kind: fwd.kind, context: fwd.context, tags: fwd.tags },
    { id: 'fwd:f', front: 'Capital of France', back: 'Paris', kind: 'basic', context: 'Biology', tags: [] },
  );
  assert.deepEqual(fwd.srs, replay(byId(facts)['fwd:f'].history));
  assert.equal(fwd.srs.reps, 4);
  assert.equal(fwd.srs.lapses, 1);
  assert.equal(fwd.srs.last, T + 10 * DAY);
  assert.ok(fwd.srs.due > fwd.srs.last);

  assert.equal(c['bwd:b'].srs.reps, 2);
  assert.deepEqual(c['both:f'].srs, newCard());
  assert.deepEqual(c['clz:c1'].srs, newCard());

  // Reviews dated in the future are ignored.
  assert.equal(toSrsCards(facts, T + 3.5 * DAY).find((x) => x.id === 'fwd:f').srs.reps, 2);
  assert.deepEqual(toSrsCards(facts, T - 1).find((x) => x.id === 'fwd:f').srs, newCard());
  assert.deepEqual(toSrsCards([], now), []);
});

// ---------------------------------------------------------------------------
// LaTeX, image-only cards, card-row id forms, pasted-line splitting

test('latexToText: common commands become readable plain text', () => {
  const cases = [
    ['f^* = \\frac{bp - q}{b}', 'f^* = (bp - q)/b'],
    ['\\frac{a}{b}', 'a/b'],
    ['\\frac{1}{2}', '1/2'],
    ['\\frac{a+b}{c-d}', '(a+b)/(c-d)'],
    ['\\frac{\\frac{a}{b}}{c}', '(a/b)/c'],
    ['a \\cdot b', 'a · b'],
    ['a\\cdot b', 'a · b'],
    ['3 \\times 4', '3 × 4'],
    ['x \\leq y', 'x ≤ y'],
    ['x \\geq y \\neq z', 'x ≥ y ≠ z'],
    ['x^{2}', 'x²'],
    ['x^2 + y^2', 'x² + y²'],
    ['x^{n+1}', 'x^(n+1)'],
    ['e^{i\\pi}', 'e^(iπ)'],
    ['a_{i}', 'a_i'],
    ['a_{ij}', 'a_(ij)'],
    ['x_1', 'x₁'],
    ['H_{2}O', 'H₂O'],
    ['10^{-3}', '10⁻³'],
    ['\\alpha + \\beta = \\gamma', 'α + β = γ'],
    ['\\Delta x', 'Δ x'],
    ['2\\pi r', '2π r'],
    ['\\sigma^2', 'σ²'],
    ['\\sqrt{x}', '√x'],
    ['\\sqrt{x+1}', '√(x+1)'],
    ['\\sqrt[3]{x}', '³√x'],
    ['\\text{speed} = \\frac{\\text{distance}}{\\text{time}}', 'speed = distance/time'],
    ['\\mathrm{d}x', 'dx'],
    ['\\left( x \\right)', '(x)'],
    ['\\sin x', 'sin x'],
    ['\\sin(x)', 'sin(x)'],
    ['\\lim_{x \\to 0} f(x)', 'lim_(x → 0) f(x)'],
    ['\\sum_{i=1}^{n} i', '∑_(i=1)ⁿ i'],
    ['\\unknowncmd{y}', 'unknowncmd y'],
    ['50\\%', '50%'],
    ['a \\in A', 'a ∈ A'],
    ['E = mc^2', 'E = mc²'],
    ['', ''],
  ];
  for (const [tex, want] of cases) assert.equal(latexToText(tex), want, tex);
  // Never leaves a backslash, a brace or a dollar sign behind.
  for (const [tex] of cases) assert.ok(!/[\\{}$]/.test(latexToText(tex)), tex);
  assert.equal(latexToText(null), '');
  assert.equal(latexToText('\\frac{a}{'), 'a/'); // unbalanced input does not throw
});

test('renderMath: only dollar spans that look like maths are converted', () => {
  assert.equal(renderMath('Kelly: $f^* = \\frac{bp - q}{b}$ of bankroll'), 'Kelly: f^* = (bp - q)/b of bankroll');
  assert.equal(renderMath('$$\\alpha \\leq 1$$'), 'α ≤ 1');
  assert.equal(renderMath('$x$ and $y^2$'), 'x and y²');
  assert.equal(renderMath('costs $5 and saves $10 a month'), 'costs $5 and saves $10 a month');
  assert.equal(renderMath('no maths here'), 'no maths here');
  const { facts } = parsePlainText('Kelly fraction >> $\\frac{bp - q}{b}$');
  assert.deepEqual([facts[0].front, facts[0].back], ['Kelly fraction', '(bp - q)/b']);
});

test('parseRemNote: LaTeX elements are rendered, in clozes too', () => {
  const docs = [
    doc({ _id: 'k', key: ['Kelly'], value: [{ i: 'm', x: true, text: 'f^* = \\frac{bp - q}{b}' }] }),
    doc({ _id: 'c', key: ['Area is ', { i: 'x', text: '\\pi r^2', cId: 'c1' }, ' for a circle'] }),
  ];
  const { facts } = parseRemNote({ rem: { docs } });
  const f = Object.fromEntries(facts.map((x) => [x.id, x]));
  assert.equal(f['k:f'].back, 'f^* = (bp - q)/b');
  assert.equal(f['c:c1'].back, 'π r²');
  assert.equal(f['c:c1'].front, 'Area is […] for a circle');
  for (const x of facts) assert.ok(!/[\\$]/.test(x.front + x.back));
});

test('parseRemNote: image-only cards are skipped and counted, mixed ones are kept', () => {
  const img = { i: 'i', url: 'https://x/y.png' };
  const docs = [
    doc({ _id: 'a', key: ['Anatomy of the heart'], value: [img] }), // back is only an image
    doc({ _id: 'b', key: [img], value: ['Left ventricle'] }), // front is only an image
    doc({ _id: 'c', key: ['Two pictures'], value: [img, ' ', img] }),
    doc({ _id: 'd', key: ['Labelled'], value: [img, ' the aorta'] }), // has text too: kept
    doc({ _id: 'e', key: ['Plain'], value: ['text'] }),
    doc({ _id: 'z', key: ['The ', { ...img, cId: 'c1' }, ' shows the valve'] }), // cloze hiding an image
  ];
  const cards = [
    { rId: 'a', c: 'f', h: [{ date: T, score: 1 }] }, { rId: 'b', c: 'f', h: [] }, { rId: 'c', c: 'f', h: [] },
    { rId: 'd', c: 'f', h: [] }, { rId: 'e', c: 'f', h: [] }, { rId: 'z', c: 'c1', h: [] },
  ];
  for (const input of [{ rem: { docs }, cards }, { rem: { docs } }]) {
    const { facts, stats } = parseRemNote(input);
    assert.deepEqual(facts.map((x) => x.id), ['d:f', 'e:f']);
    assert.equal(facts[0].back, '[image] the aorta');
    assert.equal(stats.imageOnly, 4);
    assert.ok(stats.skipped >= 4);
    assert.ok(stats.warnings.includes('4 cards were images only and were skipped.'), stats.warnings.join(' | '));
    assert.ok(facts.every((x) => x.front !== '[image]' && x.back !== '[image]'));
  }
  const one = parseRemNote({ rem: { docs: docs.slice(0, 1) } });
  assert.deepEqual(one.facts, []);
  assert.ok(one.stats.warnings.includes('1 card was an image only and was skipped.'));
  // No image, no warning.
  assert.equal(parseRemNote({ rem: { docs: docs.slice(4, 5) } }).stats.imageOnly, 0);
});

test('parseRemNote: card rows are matched to rems by rId, remId, k and friends', () => {
  const docs = [
    doc({ _id: 'r1', key: ['Q1'], value: ['A1'], enableBackSR: true }),
    doc({ _id: 'r.2', key: ['Q2'], value: ['A2'] }), // an id with a dot in it
    doc({ _id: 'r3', key: ['The ', { i: 'm', text: 'sun', cId: 'c7' }, ' is hot'] }),
  ];
  const h = [{ date: T, score: 1 }];
  const want = ['r1:f', 'r1:b', 'r.2:f', 'r3:c7'];
  const forms = {
    rId: [{ rId: 'r1', c: 'f', h }, { rId: 'r1', c: 'b', h }, { rId: 'r.2', c: 'f', h }, { rId: 'r3', c: 'c7', h }],
    remId: [{ remId: 'r1', c: 'f', h }, { remId: 'r1', c: 'b', h }, { remId: 'r.2', c: 'f', h }, { remId: 'r3', c: 'c7', h }],
    k: [{ k: 'r1.f', h }, { k: 'r1.b', h }, { k: 'r.2.f', h }, { k: 'r3.c7', h }],
    'k with colon': [{ k: 'r1:f', h }, { k: 'r1:b', h }, { k: 'r.2:f', h }, { k: 'r3:c7', h }],
    'rId + k': [{ rId: 'r1', k: 'r1.f', h }, { rId: 'r1', k: 'r1.b', h }, { rId: 'r.2', k: 'r.2.f', h }, { rId: 'r3', k: 'r3.c7', h }],
    'named type': [{ remId: 'r1', type: 'forward', h }, { remId: 'r1', type: 'backward', h }, { rem_id: 'r.2', cardType: 'f', h }, { remId: 'r3', type: 'c7', h }],
  };
  for (const [name, cards] of Object.entries(forms)) {
    const { facts, stats } = parseRemNote({ rem: { docs }, cards });
    assert.deepEqual(facts.map((x) => x.id), want, name);
    assert.ok(facts.every((x) => x.history.length === 1), `${name}: history kept`);
    assert.equal(stats.withHistory, 4, name);
    assert.deepEqual(stats.warnings, [], name);
  }
  // The same forms work when the card rows sit inside rem.json.
  const mixed = parseRemNote({ rem: [...docs, ...forms.k] });
  assert.deepEqual(mixed.facts.map((x) => x.id), want);
  assert.equal(mixed.stats.withHistory, 4);
});

test('parseRemNote: warnings say what was actually wrong with cards.json', () => {
  const docs = [doc({ _id: 'r1', key: ['Q1'], value: ['A1'] }), doc({ _id: 'r2', key: ['Q2'], value: ['A2'] })];
  const h = [{ date: T, score: 1 }];

  // A rem that really is missing: named as such, with an example id.
  let r = parseRemNote({ rem: { docs }, cards: [{ rId: 'r1', c: 'f', h }, { rId: 'nope', c: 'f', h }] });
  assert.deepEqual(r.facts.map((x) => x.id), ['r1:f']);
  assert.equal(r.stats.warnings.length, 1);
  assert.match(r.stats.warnings[0], /^1 card points to a rem that is not in the export \(for example rem id "nope"\)/);

  // Rows with no rem id at all are not described as "pointing to a missing rem".
  r = parseRemNote({ rem: { docs }, cards: [{ c: 'f', h }, { c: 'f', h }, { c: 'f', h }] });
  assert.deepEqual(r.facts.map((x) => x.id), ['r1:f', 'r2:f']); // derived from the rems
  assert.equal(r.stats.withHistory, 0);
  assert.equal(r.stats.warnings.length, 1);
  assert.match(r.stats.warnings[0], /3 card rows have no rem id \(looked for rId, remId and k\)/);
  assert.match(r.stats.warnings[0], /start with no history/);
  assert.doesNotMatch(r.stats.warnings[0], /not in the export/);

  // Rem found but no card type.
  r = parseRemNote({ rem: { docs }, cards: [{ rId: 'r1', h }, { rId: 'r2', c: 'f', h }] });
  assert.deepEqual(r.facts.map((x) => x.id), ['r2:f']);
  assert.match(r.stats.warnings[0], /1 card row does not say which card of the rem it is/);

  // Every row retired.
  r = parseRemNote({ rem: { docs }, cards: [{ rId: 'r1', c: 'f', b: true, h }] });
  assert.match(r.stats.warnings[0], /all 1 card rows are marked as no longer generated/);

  // No cards.json at all keeps its own message.
  r = parseRemNote({ rem: { docs } });
  assert.deepEqual(r.stats.warnings, ['No cards.json; cards were derived from the rems and start with no history.']);
});

test('parsePlainText: >>, :: and == need a space on both sides; documented precedence', () => {
  const one = (line) => parsePlainText(line).facts.map((f) => [f.front, f.back, f.kind]);
  // ">>" outranks "==", wherever each one is.
  assert.deepEqual(one('E == mc^2 >> Einstein'), [['E == mc^2', 'Einstein', 'basic']]);
  assert.deepEqual(one('Einstein >> E == mc^2'), [['Einstein', 'E == mc^2', 'basic']]);
  // "::" outranks "==" too.
  assert.deepEqual(one('a == b :: equality'), [['a == b', 'equality', 'basic'], ['equality', 'a == b', 'reverse']]);
  // ">>" outranks "::"; the first ">>" is the split.
  assert.deepEqual(one('ratio >> 3 :: 4'), [['ratio', '3 :: 4', 'basic']]);
  assert.deepEqual(one('a >> b >> c'), [['a', 'b >> c', 'basic']]);
  // URLs, C++ scopes, comparisons and shifts are text, not delimiters.
  assert.deepEqual(one('https://example.com/a::b is a url'), []);
  assert.deepEqual(one('Docs >> https://example.com/a::b?x==1'), [['Docs', 'https://example.com/a::b?x==1', 'basic']]);
  assert.deepEqual(one('std::vector :: a growable array'), [['std::vector', 'a growable array', 'basic'], ['a growable array', 'std::vector', 'reverse']]);
  assert.deepEqual(one('x==y'), []);
  assert.deepEqual(one('a>>b'), []);
  assert.deepEqual(one('1<<4 == 16'), [['1<<4', '16', 'basic']]);
  assert.deepEqual(one('Time of flight 10:30 == half past ten'), [['Time of flight 10:30', 'half past ten', 'basic']]);
  // A space on one side only is not enough.
  assert.deepEqual(one('a >>b'), []);
  assert.deepEqual(one('a:: b'), []);
  // Tabs still separate, with the lowest precedence.
  assert.deepEqual(one('Q\tA'), [['Q', 'A', 'basic']]);
  assert.deepEqual(one('Q >> A\twith a tab'), [['Q', 'A\twith a tab', 'basic']]);
});

test('parsePlainText: lines that could not be read are returned, headings are not', () => {
  const text = [
    'capital of Mali >> Bamako',
    'https://example.com/a::b is a url',
    'just a sentence with no delimiter',
    'x >> ',
    ' >> y',
    '# Chemistry',
    'Gases',
    '  - He >> Helium',
    'Empty heading',
    'Kr >> Krypton',
    'The {{sun}} is a star',
  ].join('\n');
  const r = parsePlainText(text);
  assert.equal(r.facts.length, 4);
  assert.deepEqual(r.unparsed, [
    'https://example.com/a::b is a url',
    'just a sentence with no delimiter',
    'x >>',
    '>> y',
    'Empty heading',
  ]);
  assert.equal(r.stats.unparsed, 5);
  // Half a card does not become the heading of the next line.
  assert.deepEqual(parsePlainText('x >>\n  a >> b').facts[0].context, '');
  // Nothing unreadable: an empty list, never undefined.
  assert.deepEqual(parsePlainText('a >> b').unparsed, []);
  assert.deepEqual(parsePlainText('').unparsed, []);
  assert.deepEqual(parseRemNote({ rem: { docs: [] } }).unparsed, []);
  assert.deepEqual(parseRemNote({}).unparsed, []);
});

test('import results expose every parsed card, not a preview', async () => {
  const lines = Array.from({ length: 250 }, (_, i) => `question ${i} >> answer ${i}`);
  const pasted = parsePlainText(lines.join('\n'));
  assert.equal(pasted.facts.length, 250);
  assert.equal(pasted.stats.facts, 250);
  assert.deepEqual(pasted.facts[249], { id: pasted.facts[249].id, front: 'question 249', back: 'answer 249', kind: 'basic', context: '', tags: [], history: [] });

  const docs = Array.from({ length: 120 }, (_, i) => doc({ _id: `r${i}`, key: [`Q${i}`], value: [`A${i}`] }));
  const cards = docs.map((d) => ({ k: `${d._id}.f`, h: [] }));
  const viaJson = await importFile('rem.json', Buffer.from(JSON.stringify({ docs })));
  assert.equal(viaJson.facts.length, 120);
  assert.ok(Array.isArray(viaJson.unparsed));
  const viaRows = parseRemNote({ rem: { docs }, cards });
  assert.deepEqual(viaRows.facts.map((f) => f.id), docs.map((d) => `${d._id}:f`));
  const viaText = await importFile('notes.txt', Buffer.from('a >> b\nnot a card\nc :: d'));
  assert.equal(viaText.facts.length, 3);
  assert.deepEqual(viaText.unparsed, ['not a card']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyOps, readInputs, main } from '../../pipeline/datarepo.mjs';
import { run } from '../../pipeline/validate.mjs';

const NOW = Date.UTC(2026, 11, 28, 20);
const card = (d = {}) => ({ op: 'set', path: 'cards/c0123456789ab', data: { id: 'c0123456789ab', title: 't', addedAt: NOW, ...d } });

test('only the agent’s own paths can be written, all or nothing', () => {
  for (const bad of ['state/profile', 'ratings/c1', 'cards/../state', 'cards/x', 'meta/other', 'digests/today', '__proto__'])
    assert.throws(() => applyOps({}, [card(), { op: 'set', path: bad, data: {} }], NOW), /refused/, bad);
  assert.throws(() => applyOps({}, [{ op: 'delete', path: 'meta/feed' }], NOW), /refused/);
  assert.deepEqual(Object.keys(applyOps({}, [card()], NOW)), ['cards/c0123456789ab']);
});

test('cards the app no longer shows are dropped; fresh and queued ones stay', () => {
  const day = 86400000;
  const docs = { 'cards/caaaaaaaaaaaa': { addedAt: NOW - 9 * day }, 'cards/cbbbbbbbbbbbb': { addedAt: NOW - 3 * day }, 'cards/ccccccccccccc': { addedAt: NOW + 3600e3 } };
  assert.deepEqual(Object.keys(applyOps(docs, [], NOW)), ['cards/cbbbbbbbbbbbb', 'cards/ccccccccccccc']);
});

test('inputs: newest ratings first, queue read from the cards themselves', () => {
  const r = readInputs({ state: { 'state/profile': { topics: ['ai'] } }, ratings: { 'ratings/a': { r: 'slop', at: 1 }, 'ratings/b': { r: 'alpha', at: 2 } },
    feed: { 'cards/x': { addedAt: NOW + 5 }, 'cards/y': { addedAt: NOW - 5 }, 'meta/seen': { items: [{ u: 'https://a.example/', t: 'a' }] }, 'meta/feed': { queuedTimes: [1, 2, 3] } } }, NOW);
  assert.deepEqual(r.ratings.map((x) => x.r), ['alpha', 'slop']);
  assert.deepEqual(r.meta.queuedTimes, [NOW + 5]);
  assert.equal(r.seen.length, 1);
  assert.equal(readInputs({ state: {}, ratings: {}, feed: {} }, NOW), null);
});

test('a whole run: read, validate, apply; the app’s own files are untouched', () => {
  const repo = mkdtempSync(join(tmpdir(), 'data-')), out = join(repo, '..', 'out-' + Date.now());
  const err = []; const io = { out: { write() {} }, err: { write: (s) => err.push(s) } };
  assert.equal(main(['read', '--repo', repo, '--out', out], io), 2, 'an empty repository is not a profile');
  mkdirSync(join(repo, 'app'));
  const state = JSON.stringify({ v: 1, docs: { 'state/profile': { onboarded: true, topics: ['software'] } } });
  writeFileSync(join(repo, 'app/state.json'), state);
  assert.equal(main(['read', '--repo', repo, '--out', out], io), 0, err.join(''));
  const url = 'https://github.com/astral-sh/uv/blob/main/CHANGELOG.md';
  const { ops, accepted } = run({ cards: [{ title: 'uv 0.14.0 uses the system certificate store by default', point: 'uv 0.14.0 reads trusted roots from the operating system on macOS and Windows, and stores one copy of each wheel by content.', why: 'Marked as breaking: installs can fail where the system store lacks a root that uv used to bundle.', url, sourceType: 'release', sourceName: 'uv changelog', topic: 'software', score: 0.8, sure: { level: 4, note: 'First-party changelog; every change links its pull request.' } }],
    brief: { topics: ['software'] }, seen: JSON.parse(readFileSync(join(out, 'seen.json'))), meta: JSON.parse(readFileSync(join(out, 'meta.json'))), candidates: [{ url }], nextRunMin: 180 });
  assert.equal(accepted.length, 1);
  writeFileSync(join(out, 'ops.json'), JSON.stringify(ops));
  assert.equal(main(['apply', '--repo', repo, '--ops', join(out, 'ops.json')], io), 0, err.join(''));
  const feed = JSON.parse(readFileSync(join(repo, 'feed/feed.json')));
  assert.equal(feed.v, 1);
  assert.equal(feed.docs['meta/feed'].lastAdded, 1);
  assert.equal(readFileSync(join(repo, 'app/state.json'), 'utf8'), state);
  assert.ok(!existsSync(join(repo, 'feed/feed.json.tmp')));
});

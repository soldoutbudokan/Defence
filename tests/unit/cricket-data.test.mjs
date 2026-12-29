// The cricket game's data as it is shipped: the files are the ones the manifest names, and each model's report card
// (its own account of how it did on matches it had not seen) is whole and reads as plain words.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { wilson, longDate } from '../../app/js/cricket/view.js';

const at = (f) => new URL(`../../app/data/cricket/${f}`, import.meta.url);
const manifest = JSON.parse(readFileSync(at('manifest.json'), 'utf8'));
const FMTS = ['t20', 'odi', 'test'];

test('the model files are the ones the manifest names, untouched', () => {
  assert.match(manifest.commit, /^[0-9a-f]{40}$/);
  assert.match(manifest.built, /^\d{4}-\d{2}-\d{2}$/);
  for (const fmt of FMTS) {
    const f = manifest.formats[fmt], buf = readFileSync(at(f.params.file));
    assert.equal(createHash('sha256').update(buf).digest('hex'), f.params.sha256, `${fmt}: the parameter file is the published one, byte for byte`);
    assert.equal(buf.length, f.params.bytes);
    const game = JSON.parse(readFileSync(at(f.game), 'utf8'));
    assert.equal(game.meta.build, f.meta.build, `${fmt}: the game file and the manifest are of one build`);
    assert.equal(game.teams.length, f.teams); assert.equal(game.venues.length, f.venues); assert.equal(Object.keys(game.players).length, f.players);
    assert.ok(Date.parse(f.meta.cutoff) <= Date.parse(f.meta.build), `${fmt}: the data stop before the build`);
  }
});

test('each model comes with its own report card, whole and in plain words', () => {
  const words = (t, what) => { assert.equal(typeof t, 'string', what); assert.ok(!/\*\*|`|\(sections? \d|undefined|NaN|\s{2,}|^\s|\s$/.test(t), `${what}: "${t}"`); return t; };
  for (const fmt of FMTS) {
    const c = manifest.formats[fmt].card;
    assert.ok(c, `${fmt}: a card`);
    assert.match(c.from, /^docs\/models\/\w+\/data\/method\.md$/);
    assert.match(words(c.title, 'title'), /ball-by-ball model$/);
    // the sentence and the figures read out of it are the same thing
    assert.match(words(c.stands, 'stands'), /^On [\d,]+ decided .+ that it had not seen/);
    assert.ok(c.stands.includes(c.n.toLocaleString('en')) && c.stands.includes(c.of));
    for (const k of ['model', 'old', 'elo', 'coin']) { assert.ok(c.scores[k] > 0.3 && c.scores[k] < 1, `${fmt}: ${k} ${c.scores[k]}`); assert.ok(c.stands.includes(c.scores[k].toFixed(3)), `${fmt}: ${k} is in the sentence`); }
    assert.equal(c.scores.coin, 0.693, 'a coin loses the log of two');
    assert.equal(c.market, 'It has not been shown to beat the market.');
    // favourites: bins in order, what it said inside the bin, and no more matches than were decided
    const rows = c.fav.rows;
    assert.ok(rows.length >= 3 && words(c.fav.of, 'favourites of').length > 3);
    let total = 0, last = 0;
    for (const r of rows) {
      const m = /^(\d+)–(\d+)%$/.exec(r.bin);
      assert.ok(m, r.bin);
      assert.ok(Number(m[1]) >= last && Number(m[2]) > Number(m[1])); last = Number(m[2]);
      assert.ok(r.said >= Number(m[1]) / 100 - 1e-9 && r.said <= Number(m[2]) / 100 + 1e-9, `${fmt} ${r.bin}: said ${r.said}`);
      assert.ok(r.won >= 0 && r.won <= 1 && Number.isInteger(r.n) && r.n > 0);
      assert.ok(Math.abs(r.won * r.n - Math.round(r.won * r.n)) < 0.06 * Math.max(1, r.n / 100), `${fmt} ${r.bin}: ${r.won} of ${r.n} is a whole number of matches`);
      total += r.n;
    }
    assert.ok(total <= c.n && total >= 0.95 * c.n, `${fmt}: ${total} favourites of ${c.n} decided matches`);
    assert.ok(c.notes.length >= 3 && c.weak.length >= 5);
    for (const n of c.notes) { words(n.lead, 'note lead'); assert.ok(n.lead.length > 3 && /^[ ,]/.test(n.rest) && n.rest.length > 20, `${fmt}: ${n.lead}|${n.rest}`); words(n.rest.trim(), 'note'); }
    for (const w of c.weak) { words(w.lead, 'weakness lead'); assert.ok((w.lead + w.rest).length > 15); words(w.rest.trim(), 'weakness'); }
    assert.ok(c.weak.some((w) => /market/.test(w.lead + w.rest)), `${fmt}: the first weakness of all is there`);
  }
  assert.equal(manifest.formats.t20.card.toss, true, 'the T20 model is judged with the toss known');
});

test('the range chance alone allows a share won', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.0015, `${a} is not ${b}`);
  let ci = wilson(0.5, 4); near(ci[0], 0.150); near(ci[1], 0.850);
  ci = wilson(0.828, 29); near(ci[0], 0.655); near(ci[1], 0.924);
  ci = wilson(1, 10); assert.equal(ci[1], 1); assert.ok(ci[0] > 0.7 && ci[0] < 0.75);
  for (const [p, n] of [[0.55, 53], [0.9, 60], [0.5, 400], [0.03, 30]]) { const [lo, hi] = wilson(p, n), [lo2, hi2] = wilson(p, 4 * n); assert.ok(lo < p && p < hi && lo >= 0 && hi <= 1); assert.ok(hi2 - lo2 < hi - lo, 'more matches, a narrower range'); }
  assert.equal(longDate('2026-12-29T15:06:10Z'), '29 December 2026'); assert.equal(longDate('2026-03-01'), '1 March 2026'); assert.equal(longDate(''), '');
});

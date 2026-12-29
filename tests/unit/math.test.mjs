import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { splitMath, draw } from '../../app/js/ui/math.js';

const dir = new URL('../../app/vendor/katex/', import.meta.url);

test('facts split into words and equations, and dollar amounts are just words', () => {
  assert.deepEqual(splitMath('Costs $5, not $10.'), [{ t: 'Costs $5, not $10.' }]);
  assert.deepEqual(splitMath('If \\(a>b\\), then \\(c\\)'), [{ t: 'If ' }, { m: 'a>b', block: false }, { t: ', then ' }, { m: 'c', block: false }]);
  assert.deepEqual(splitMath('So\n\n\\[ x^2 \\]\n\nwhere'), [{ t: 'So' }, { m: 'x^2', block: true }, { t: 'where' }], 'an equation on its own line needs no blank lines');
  assert.deepEqual(splitMath('an open \\( stays'), [{ t: 'an open \\( stays' }]);
});

test('the shipped maths renderer draws, refuses bad input, and has every font it names', async () => {
  globalThis.self ??= globalThis;   // the file is written for a browser
  await import(new URL('katex.min.js', dir));
  const k = globalThis.katex;
  assert.match(draw(k, '\\frac{a}{b}'), /class="mfrac"/);
  assert.match(draw(k, 'x', true), /katex-display/);
  assert.throws(() => draw(k, '\\frac{a'));
  assert.doesNotMatch(draw(k, '\\href{javascript:alert(1)}{x}'), /href=/);
  const css = readFileSync(new URL('katex.min.css', dir), 'utf8');
  const named = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
  assert.ok(named.length >= 12); for (const f of named) assert.ok(existsSync(new URL(f, dir)), f);
  assert.equal(readdirSync(new URL('fonts/', dir)).length, named.length);
});

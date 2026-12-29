// The cricket screens sit inside the app's page and under its stylesheets. A word the app styles on its own (".tally",
// ".end", ".pc") restyles any cricket element that happens to carry the same class, and the app's words change as the
// app does. So the cricket screens keep to names of their own, apart from the pieces of the app they mean to reuse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = (d) => new URL(`../../app/${d}/`, import.meta.url);
const read = (d, f) => readFileSync(new URL(f, dir(d)), 'utf8');

// the app's own building blocks, used on purpose
const SHARED = new Set(['view', 'col', 'panel', 'row', 'grow', 'btn', 'quiet', 'small', 'seg-ctl', 'switch', 'tog', 'togs', 'input', 'err', 'empty', 'hint', 'sub', 'sr', 't', 'd']);

/** every class the stylesheet styles all by itself: ".name", with nothing before it but perhaps a state after it */
function bare(css) {
  const out = new Set(), plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of plain.matchAll(/(?:^|[{};])\s*([^{};@]+)\{/g)) {
    // commas inside :is(), :not() and :has() do not separate selectors
    const flat = m[1].replace(/\([^()]*\)/g, (x) => x.replace(/,/g, ' '));
    for (const sel of flat.split(',')) { const one = /^\.([A-Za-z][\w-]*)(?:::?[\w-]+(?:\([^)]*\))?|\[[^\]]*\])*$/.exec(sel.trim()); if (one) out.add(one[1]); }
  }
  return out;
}
/** every class name a screen's markup can carry */
function used(src) {
  const out = new Set(), add = (s) => { for (const w of s.split(/\s+/)) if (/^[A-Za-z][\w-]*$/.test(w)) out.add(w); };
  for (const m of src.matchAll(/class="([^"$]+)"/g)) add(m[1]);
  for (const m of src.matchAll(/class=\$\{cx\(([^}]*)\)\}/g)) for (const q of m[1].matchAll(/'([\w -]+)'/g)) add(q[1]);
  for (const m of src.matchAll(/class=\$\{`([^`]*)`\}/g)) add(m[1].replace(/\$\{[^}]*\}/g, ' '));
  return out;
}

test('cricket styles: no cricket element carries a class the app styles for something else', () => {
  const sheets = readdirSync(dir('css')).filter((f) => f.endsWith('.css') && f !== 'cricket.css');
  assert.ok(sheets.includes('app.css'));
  const theirs = new Set();
  for (const f of sheets) for (const c of bare(read('css', f))) theirs.add(c);
  assert.ok(theirs.has('btn') && theirs.has('panel') && theirs.size > 100, 'the app\'s classes were read');
  const screens = readdirSync(dir('js/ui')).filter((f) => /^cricket.*\.js$/.test(f));
  assert.ok(screens.length >= 5);
  const clash = [];
  for (const f of screens) for (const c of used(read('js/ui', f))) if (theirs.has(c) && !SHARED.has(c) && !c.startsWith('ck-')) clash.push(`${f}: .${c}`);
  assert.deepEqual(clash, [], 'rename these in the cricket screens, or list them as shared on purpose');
});

test('cricket styles: the dark look is set by the app\'s own switch', () => {
  const css = read('css', 'cricket.css');
  assert.ok(!/data-theme/.test(css), 'the app sets data-look on the page, and nothing else');
  assert.ok(/:root\[data-look="dark"\]/.test(css) && /:root\[data-look="auto"\]/.test(css));
  assert.ok(/data-look/.test(read('css', 'app.css')), 'the app still switches its look that way');
});

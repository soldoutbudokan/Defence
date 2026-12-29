#!/usr/bin/env node
// Copies the shared reader code into extension/lib, because a browser loads an extension only from
// its own folder: npm run ext. A unit test fails when the copies fall behind.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const SHARED = ['lib/canon.mjs', 'lib/sanitize.mjs', 'x/parse.mjs', 'x/posts.mjs', 'x/assemble.mjs'];
if (process.argv[1]?.endsWith('build-extension.mjs')) {
  for (const f of SHARED) {
    const to = new URL(`../extension/lib/${f}`, import.meta.url);
    mkdirSync(dirname(to.pathname), { recursive: true });
    copyFileSync(new URL(`../pipeline/${f}`, import.meta.url), to);
  }
}

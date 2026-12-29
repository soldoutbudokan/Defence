#!/usr/bin/env node
// Opens the best of the gathered candidates and keeps their words, because the feed agent's own
// network refuses many of these sites. Public pages, no login, no cookies, one try each; a page
// that says no stays closed.
//
//   node pipeline/pages.mjs --candidates candidates.json [--max 40] > with-pages.json
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './validate.mjs';
import { expandLink } from './x/scan.mjs';

export const PAGE_CHARS = 5000;
const MIN_CHARS = 400; // less than this is a cookie wall, a paywall stub or a video page

export async function addPages(gathered, { open = expandLink, max = 40, lanes = 4 } = {}) {
  const list = gathered.candidates.map((c) => ({ ...c }));
  const todo = list.filter((c) => !(c.flags || []).length).slice(0, max);
  let next = 0;
  await Promise.all(Array.from({ length: lanes }, async () => {
    while (next < todo.length) {
      const c = todo[next++];
      let p; try { p = await open(c.url, { textMax: PAGE_CHARS, maxBytes: 1500000 }); } catch { continue; }
      if (p.flags.length || !p.title || p.text.length < MIN_CHARS) continue;
      c.page = { title: p.title, text: p.text, ...(p.finalCanon ? { finalUrl: p.finalCanon } : {}) };
    }
  }));
  return { ...gathered, candidates: list };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = parseArgs(process.argv.slice(2), ['candidates', 'max']);
  const out = await addPages(JSON.parse(readFileSync(a.candidates, 'utf8')), { max: Number(a.max) || 40 });
  const hosts = {};
  for (const c of out.candidates) { const h = new URL(c.url).hostname; hosts[h] ??= [0, 0]; hosts[h][1]++; if (c.page) hosts[h][0]++; }
  process.stderr.write(`pages: ${Object.entries(hosts).map(([h, [n, of]]) => `${h} ${n}/${of}`).join(', ')}\n`);
  process.stdout.write(JSON.stringify(out, null, 1) + '\n');
}

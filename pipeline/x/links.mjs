#!/usr/bin/env node
// Opens the links the accounts shared, for a scan made by the browser extension (which has no
// permission to visit other sites). Same limits and checks as the scan's own link step: no
// cookies, public addresses only. A scan already done is left alone.
//
//   node pipeline/x/links.mjs --dir scans
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { canonicalUrl } from '../lib/canon.mjs';
import { LINKS_PER_ACCOUNT, pickLinks } from './assemble.mjs';
import { buildPosts } from './posts.mjs';
import { expandLink } from './scan.mjs';

/** Returns the scan with its links filled in, or null when there is nothing to do. */
export async function fillLinks(scan, { expand = expandLink, now = Date.now(), perRun = 20 } = {}) {
  if (scan?.source !== 'browser' || scan.linksAt || !Array.isArray(scan.accounts)) return null;
  let left = perRun; const accounts = [];
  for (const acc of scan.accounts) {
    const links = [];
    if (acc?.ok) for (const url of pickLinks(acc.posts || [], Math.min(LINKS_PER_ACCOUNT, left))) {
      left--;
      try { links.push(await expand(url)); } catch { links.push({ url, canon: canonicalUrl(url), title: '', description: '', text: '', flags: ['fetch-error'] }); }
    }
    accounts.push({ ...acc, links });
  }
  return { ...scan, accounts, linksAt: now };
}

export async function main(argv = process.argv.slice(2)) {
  const dir = argv[0] === '--dir' && argv[1];
  if (!dir) { process.stderr.write('usage: links.mjs --dir scans\n'); return 2; }
  const read = (f) => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { return null; } };
  const scan = await fillLinks(read('latest.json'));
  if (!scan) { process.stderr.write('links: nothing to open\n'); return 0; }
  const save = (f, o) => { writeFileSync(join(dir, `${f}.tmp`), JSON.stringify(o, null, 1) + '\n'); renameSync(join(dir, `${f}.tmp`), join(dir, f)); };
  save('latest.json', scan);
  save('posts.json', { v: 1, docs: buildPosts(scan, read('posts.json')?.docs || {}) });
  const all = scan.accounts.flatMap((a) => a.links);
  process.stderr.write(`links: opened=${all.length} flagged=${all.filter((l) => l.flags.length).length}\n`);
  return 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();

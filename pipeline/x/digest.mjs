#!/usr/bin/env node
// node pipeline/x/digest.mjs --digest digest.json [--scan latest.json] > digest-ops.json
// Validates the digest the agent wrote and prints the document-store ops for it.
// With --scan, a line may only link to a post that is actually in the scan, so the
// agent cannot cite a post that was never read.
import { pathToFileURL } from 'node:url';
import { parseArgs, readJson } from '../validate.mjs';
import { digestOps } from '../lib/dbops.mjs';
import { canonicalUrl } from '../lib/canon.mjs';

export function scanUrls(scan) {
  const set = new Set();
  const add = (p) => { const c = p && typeof p.url === 'string' ? canonicalUrl(p.url) : null; if (c) set.add(c); if (p && p.quoted) add(p.quoted); };
  for (const a of (scan && Array.isArray(scan.accounts) ? scan.accounts : [])) for (const p of (Array.isArray(a.posts) ? a.posts : [])) add(p);
  return set;
}

export function run({ digest, scan, now = Date.now() }) {
  const dropped = [];
  let input = digest;
  if (scan && digest && Array.isArray(digest.accounts)) {
    const known = scanUrls(scan);
    input = { ...digest, accounts: digest.accounts.map((a, i) => (a && Array.isArray(a.lines) ? {
      ...a,
      lines: a.lines.filter((l, j) => {
        if (!l || l.url == null) return true;
        const ok = known.has(canonicalUrl(String(l.url)) || '');
        if (!ok) dropped.push({ where: `accounts[${i}].lines[${j}]`, reasons: ['url: not a post in the scan'] });
        return ok;
      }),
    } : a)) };
  }
  const res = digestOps(input, now);
  return { ops: res.ops, dropped: [...dropped, ...res.dropped], digest: res.digest };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const a = parseArgs(process.argv.slice(2), ['digest', 'scan']);
    if (!a.digest) throw new Error('--digest is required');
    const res = run({ digest: readJson(a.digest, 'digest'), scan: a.scan ? readJson(a.scan, 'scan') : null });
    process.stderr.write(`digest: ${res.ops.length ? 'accepted' : 'rejected'}, ${res.dropped.length} part(s) dropped\n`);
    for (const d of res.dropped) process.stderr.write(`  - ${d.where}: ${d.reasons.join('; ')}\n`);
    process.stdout.write(JSON.stringify(res.ops, null, 2) + '\n');
  } catch (e) { process.stderr.write(`digest: ${e.message}\n`); process.exit(2); }
}

#!/usr/bin/env node
// node pipeline/x/digest.mjs --digest digest.json --scan latest.json > digest-ops.json
// Validates the digest the agent wrote and prints the document-store ops for it.
//
// --scan is mandatory. Enforced here, whatever the agent wrote:
//   - every line carries the URL of a post that is in the scan (lines without one, or citing a
//     post that was never read, are dropped and reported on stderr);
//   - an account that is not in the scan is dropped;
//   - whatsNew, statusNote, cluster topics and notes pass the same bait / injection / language
//     checks as card text (pipeline/lib/validate.mjs checkText);
//   - isNew defaults to false;
//   - a scan that ended on an auth wall or a rate limit, or that saw no posts at all without being
//     able to confirm a session, is reported as such (status and statusNote are overwritten): the
//     digest cannot say "ok, nothing today" when the reader was logged out.
// Not enforced: that a line is a fair summary of the post it links to. That rests on the agent.
import { pathToFileURL } from 'node:url';
import { parseArgs, readJson } from '../validate.mjs';
import { digestOps } from '../lib/dbops.mjs';
import { canonicalUrl } from '../lib/canon.mjs';

export const AUTH_NOTE = 'The X reader needs new cookies.';
export const BLOCKED_NOTE = 'X refused to load for the reader, so nothing was read. New cookies are unlikely to help.';
export const RATE_NOTE = 'X rate-limited the reader; accounts it did not reach will be read at the next scan.';
export const UNCONFIRMED_NOTE = 'The X reader saw no posts at all. X may have changed its pages, or the cookies may have expired.';

export function scanUrls(scan) {
  const set = new Set();
  const add = (p) => { const c = p && typeof p.url === 'string' ? canonicalUrl(p.url) : null; if (c) set.add(c); if (p && p.quoted) add(p.quoted); };
  for (const a of (scan && Array.isArray(scan.accounts) ? scan.accounts : [])) for (const p of (a && Array.isArray(a.posts) ? a.posts : [])) add(p);
  return set;
}

/**
 * What the scan itself says about being logged in: 'blocked', 'auth', 'rate-limited', 'unconfirmed' or null.
 * 'unconfirmed': the scan could not tie any timeline response to a session and not one post of any
 * age was seen on any account, which is what a logged-out shell looks like.
 */
export function scanTrouble(scan) {
  if (!scan || typeof scan !== 'object') return null;
  if (scan.status === 'blocked') return 'blocked';
  if (scan.status === 'auth' || scan.auth === 'logged-out') return 'auth';
  if (scan.status === 'rate-limited') return 'rate-limited';
  const accounts = Array.isArray(scan.accounts) ? scan.accounts.filter((a) => a && typeof a === 'object') : [];
  const sawAnything = accounts.some((a) => a.timeline > 0 || (Array.isArray(a.posts) && a.posts.length > 0));
  if (accounts.length && !sawAnything && (scan.auth === 'unknown' || accounts.every((a) => a.ok === false))) return 'unconfirmed';
  return null;
}

export function run({ digest, scan, now = Date.now() }) {
  const dropped = [];
  let input = digest;
  if (digest && typeof digest === 'object' && Array.isArray(digest.accounts)) {
    const known = scanUrls(scan);
    const scanned = new Set((scan && Array.isArray(scan.accounts) ? scan.accounts : [])
      .map((a) => (a && typeof a.handle === 'string' ? a.handle.replace(/^@/, '').toLowerCase() : '')).filter(Boolean));
    const accounts = [];
    digest.accounts.forEach((a, i) => {
      const handle = a && typeof a.handle === 'string' ? a.handle.replace(/^@/, '').toLowerCase() : '';
      if (handle && !scanned.has(handle)) { dropped.push({ where: `accounts[${i}]`, reasons: [scan ? 'handle: not an account in the scan' : 'no scan given, nothing can be checked'] }); accounts.push(null); return; }
      if (!a || !Array.isArray(a.lines)) { accounts.push(a); return; }
      accounts.push({
        ...a,
        lines: a.lines.map((l, j) => {
          if (!l || typeof l !== 'object') return l;
          const where = `accounts[${i}].lines[${j}]`;
          if (l.url == null) { dropped.push({ where, reasons: ['url: missing, every line must link to a post in the scan'] }); return null; }
          if (!known.has(canonicalUrl(String(l.url)) || '')) { dropped.push({ where, reasons: ['url: not a post in the scan'] }); return null; }
          return l;
        }).filter((l) => l !== null),
      });
    });
    input = { ...digest, accounts: accounts.filter((a) => a !== null) };
    const trouble = scanTrouble(scan);
    if (trouble === 'auth') input = { ...input, status: 'error', statusNote: AUTH_NOTE };
    else if (trouble === 'blocked') input = { ...input, status: scan.accounts.some((a) => a && a.ok) ? 'partial' : 'error', statusNote: BLOCKED_NOTE };
    else if (trouble === 'unconfirmed') input = { ...input, status: 'error', statusNote: UNCONFIRMED_NOTE };
    else if (trouble === 'rate-limited') {
      input = { ...input, status: scan.accounts && scan.accounts.some((a) => a && a.ok) ? 'partial' : 'error', statusNote: RATE_NOTE };
    }
  }
  const res = digestOps(input, now);
  // Positions in `dropped` from digestOps refer to the filtered list; the ones above to the input.
  return { ops: res.ops, dropped: [...dropped, ...res.dropped], digest: res.digest };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const a = parseArgs(process.argv.slice(2), ['digest', 'scan']);
    if (!a.digest || !a.scan) throw new Error('--digest and --scan are both required\nusage: node pipeline/x/digest.mjs --digest digest.json --scan latest.json > digest-ops.json');
    const res = run({ digest: readJson(a.digest, 'digest'), scan: readJson(a.scan, 'scan') });
    process.stderr.write(`digest: ${res.ops.length ? 'accepted' : 'rejected'}, ${res.dropped.length} part(s) dropped\n`);
    for (const d of res.dropped) process.stderr.write(`  - ${d.where}: ${d.reasons.join('; ')}\n`);
    process.stdout.write(JSON.stringify(res.ops, null, 2) + '\n');
  } catch (e) { process.stderr.write(`digest: ${e.message}\n`); process.exit(2); }
}

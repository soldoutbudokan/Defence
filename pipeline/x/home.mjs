#!/usr/bin/env node
// Posts from the burner's own X home page. Unlike the chosen accounts' posts, these are filtered:
// the feed agent reads the list, names the ones worth showing, and this script stores exactly
// those, word for word as they were posted. The agent never writes a post's text.
//
//   node pipeline/x/home.mjs list  --scan latest.json --brief brief.json > home.json
//   node pipeline/x/home.mjs apply --scan latest.json --brief brief.json --picks picks.json > home-ops.json
//
// picks.json: [{ "id": "<post id from home.json>", "score": 0.6 to 1 }], at most eight.
import { pathToFileURL } from 'node:url';
import { parseArgs, readJson } from '../validate.mjs';
import { looksLikeInjection } from '../lib/sanitize.mjs';
import { baitReasons } from '../lib/slop.mjs';
import { MIN_SCORE } from '../lib/validate.mjs';
import { entry } from './posts.mjs';

export const MAX_PICKS = 8;
const lower = (s) => String(s || '').toLowerCase();

/** The posts the agent may choose from: not replies, not from the chosen accounts, nothing that trips the fixed nets. */
export function homePosts(scan, accounts = []) {
  const mine = new Set(accounts.map(lower));
  return (Array.isArray(scan?.home?.posts) ? scan.home.posts : []).filter((p) => {
    if (!p || p.isReply || !p.author || mine.has(lower(p.author)) || mine.has(lower(p.retweetedBy))) return false;
    const all = `${p.text || ''}\n${p.quoted?.text || ''}`;
    return all.trim().length >= 40 && !looksLikeInjection(all) && !baitReasons(all).length;
  });
}

export function applyPicks(picks, scan, accounts = []) {
  const byId = new Map(homePosts(scan, accounts).map((p) => [p.id, p]));
  const ops = []; const dropped = []; const have = new Set();
  for (const x of Array.isArray(picks) ? picks : []) {
    const id = String(x?.id ?? ''); const p = byId.get(id);
    const why = !p ? 'not on the list' : have.has(id) ? 'twice' : !(Number(x.score) >= MIN_SCORE) ? 'not good enough to show' : ops.length >= MAX_PICKS ? 'over the cap' : null;
    const doc = why ? null : entry([p], { capturedAt: scan.scannedAt, kind: p.retweetedBy ? 'post' : undefined });
    if (!doc) { dropped.push({ id: id.slice(0, 25), why: why || 'empty' }); continue; }
    have.add(id);
    ops.push({ op: 'set', path: `home/x${id}`, data: { ...doc, score: Math.min(1, Number(x.score)) } });
  }
  return { ops, dropped };
}

export function main(argv = process.argv.slice(2)) {
  try {
    const [cmd, ...rest] = argv;
    const a = parseArgs(rest, ['scan', 'brief', 'picks']);
    if (!['list', 'apply'].includes(cmd) || !a.scan || !a.brief) throw new Error('usage: home.mjs list|apply --scan latest.json --brief brief.json [--picks picks.json]');
    const scan = readJson(a.scan, 'scan'); const accounts = readJson(a.brief, 'brief').accounts || [];
    if (cmd === 'list') {
      const posts = homePosts(scan, accounts).map((p) => ({ id: p.id, author: p.author, name: p.authorName, text: p.text, ...(p.quoted ? { quotes: { author: p.quoted.author, text: p.quoted.text } } : {}), links: p.urls || [], likes: p.metrics?.likes || 0 }));
      process.stdout.write(JSON.stringify(posts, null, 1) + '\n');
      process.stderr.write(`home: ${posts.length} posts to choose from\n`);
    } else {
      if (!a.picks) throw new Error('--picks is required');
      const { ops, dropped } = applyPicks(readJson(a.picks, 'picks'), scan, accounts);
      process.stdout.write(JSON.stringify(ops, null, 1) + '\n');
      process.stderr.write(`home: ${ops.length} stored, ${dropped.length} dropped ${dropped.map((d) => d.why).join('; ')}\n`);
    }
    return 0;
  } catch (e) { process.stderr.write(`home: ${e.message}\n`); return 2; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();

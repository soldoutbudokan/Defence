#!/usr/bin/env node
// The feed agent's side of the private data repository.
//
//   node pipeline/datarepo.mjs read  --repo <checkout> --out <dir>
//       writes profile.json, ratings.json, seen.json and meta.json for the other scripts
//   node pipeline/datarepo.mjs apply --repo <checkout> --ops ops.json
//       puts the validated operations into feed/feed.json
//
// The agent then commits and pushes that one file. The app's own files (app/*.json)
// are only ever read here. File format: app/js/core/github.js.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, readJson } from './validate.mjs';

export const FEED = 'feed/feed.json';
const DAY = 86400000;
// What the agent may write: exactly the paths buildOps, digestOps and home.mjs produce.
const WRITABLE = [/^cards\/c[0-9a-f]{12}$/, /^meta\/(feed|seen)$/, /^digests\/\d{4}-\d{2}-\d{2}$/, /^home\/x\d{1,25}$/];

const docsOf = (file) => {
  if (!existsSync(file)) return {};
  const j = readJson(file, file.split('/').slice(-2).join('/'));
  if (!j || typeof j.docs !== 'object' || !j.docs) throw new Error(`${file.split('/').slice(-2).join('/')} has no docs`);
  return j.docs;
};

/** Inputs for brief.mjs, harvest.mjs and validate.mjs, or null when the app has not been set up yet. */
export function readInputs({ state, ratings, feed }, now = Date.now()) {
  const profile = state['state/profile'];
  if (!profile || !Array.isArray(profile.topics)) return null;
  const list = Object.values(ratings).filter((r) => r && typeof r === 'object').sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 300);
  const queuedTimes = Object.entries(feed).filter(([p, c]) => p.startsWith('cards/') && c?.addedAt > now).map(([, c]) => c.addedAt).sort((a, b) => a - b);
  return { profile, ratings: list, seen: feed['meta/seen']?.items || [], meta: { ...(feed['meta/feed'] || {}), queuedTimes } };
}

/** Applies ops to the feed's docs. Throws, changing nothing, if any op is not one the agent may make. */
export function applyOps(docs, ops, now = Date.now()) {
  if (!Array.isArray(ops)) throw new Error('ops must be an array');
  const out = { ...docs };
  for (const op of ops) {
    if (op?.op !== 'set' || !WRITABLE.some((re) => re.test(op.path)) || !op.data || typeof op.data !== 'object' || Array.isArray(op.data)) throw new Error(`refused: ${String(op?.op).slice(0, 10)} ${String(op?.path).slice(0, 60)}`);
    out[op.path] = op.data;
  }
  // The app stops showing a card after four days; keep a margin, then drop it.
  const digests = Object.keys(out).filter((p) => p.startsWith('digests/')).sort().reverse();
  for (const [p, d] of Object.entries(out)) {
    if (p.startsWith('cards/') && now - (d.addedAt || 0) > 8 * DAY) delete out[p];
    if (p.startsWith('home/') && now - (d.capturedAt || 0) > 5 * DAY) delete out[p];
    if (p.startsWith('digests/') && digests.indexOf(p) >= 10) delete out[p];
  }
  return out;
}

export function main(argv = process.argv.slice(2), io = { out: process.stdout, err: process.stderr }) {
  try {
    const [cmd, ...rest] = argv;
    const a = parseArgs(rest, ['repo', 'out', 'ops']);
    if (!a.repo || !existsSync(a.repo)) throw new Error('--repo must be a checkout of the private data repository');
    if (cmd === 'read') {
      if (!a.out) throw new Error('--out is required');
      const input = readInputs({ state: docsOf(join(a.repo, 'app/state.json')), ratings: docsOf(join(a.repo, 'app/ratings.json')), feed: docsOf(join(a.repo, FEED)) });
      if (!input) throw new Error('no profile yet: the app has not been connected and set up');
      mkdirSync(a.out, { recursive: true });
      for (const [k, v] of Object.entries(input)) writeFileSync(join(a.out, k + '.json'), JSON.stringify(v, null, 1));
      io.err.write(`profile, ${input.ratings.length} ratings, ${input.seen.length} seen, ${input.meta.queuedTimes.length} queued\n`);
    } else if (cmd === 'apply') {
      if (!a.ops) throw new Error('--ops is required');
      const file = join(a.repo, FEED);
      const docs = applyOps(docsOf(file), readJson(a.ops, 'ops'));
      mkdirSync(join(a.repo, 'feed'), { recursive: true });
      writeFileSync(file + '.tmp', JSON.stringify({ v: 1, docs }, null, 1) + '\n');
      renameSync(file + '.tmp', file);
      io.err.write(`feed now holds ${Object.keys(docs).filter((p) => p.startsWith('cards/')).length} cards\n`);
    } else throw new Error('usage: datarepo.mjs read|apply --repo <checkout> [--out dir] [--ops ops.json]');
    return 0;
  } catch (e) { io.err.write(`datarepo: ${e.message}\n`); return 2; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();

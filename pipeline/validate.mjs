#!/usr/bin/env node
// node pipeline/validate.mjs --cards cards.json --brief brief.json --candidates candidates.json
//      [--opened opened.json] [--scan latest.json] [--seen seen.json] [--meta meta.json] [--next-run-min 60] > ops.json
// Validates what the feed agent wrote, schedules releases, prints document-store ops (JSON) to stdout
// and a short summary to stderr. Exit 0 even when everything is rejected; 2 for unreadable input.
//
// --candidates is mandatory: the output of pipeline/harvest.mjs (use a file containing [] when
// nothing was harvested). A card's link must be one of those candidates, or appear in --opened, the
// agent's own log of pages it read: [{ "url": "...", "status": 200, "title": "page title as seen",
// "finalUrl": "... (only if redirected)" }].
// --scan (digest job only) adds what pipeline/x/scan.mjs itself read to the candidates: the posts
// in the scan, and the linked pages it fetched without a flag.
export const USAGE = 'usage: node pipeline/validate.mjs --cards cards.json --brief brief.json --candidates candidates.json [--opened opened.json] [--scan latest.json] [--seen seen.json] [--meta meta.json] [--next-run-min 60] > ops.json';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { validateCards } from './lib/validate.mjs';
import { scheduleReleases } from './lib/schedule.mjs';
import { buildOps } from './lib/dbops.mjs';
import { cleanText } from './lib/sanitize.mjs';

export function parseArgs(argv, known) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument: ${a.slice(0, 40)}`);
    const key = a.slice(2);
    if (!known.includes(key)) throw new Error(`unknown option: --${key.slice(0, 40)}`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`--${key} needs a value`);
    out[key] = v; i++;
  }
  return out;
}

export function readJson(path, what) {
  let raw;
  try { raw = readFileSync(path, 'utf8'); } catch (e) { throw new Error(`cannot read ${what} file (${e.code || 'error'})`); }
  try { return JSON.parse(raw); } catch { throw new Error(`${what} file is not valid JSON`); }
}

/** Candidates vouched for by an X scan: its posts (and quoted posts), and linked pages it fetched cleanly. */
export function scanCandidates(scan) {
  const out = [];
  for (const acc of (scan && Array.isArray(scan.accounts) ? scan.accounts : [])) {
    if (!acc || typeof acc !== 'object') continue;
    for (const p of Array.isArray(acc.posts) ? acc.posts : []) {
      if (p && typeof p.url === 'string') out.push({ url: p.url, source: 'X scan' });
      if (p && p.quoted && typeof p.quoted.url === 'string') out.push({ url: p.quoted.url, source: 'X scan' });
    }
    for (const l of Array.isArray(acc.links) ? acc.links : []) {
      if (!l || typeof l !== 'object' || (Array.isArray(l.flags) && l.flags.length)) continue;
      for (const u of [l.finalCanon, l.canon, l.url]) if (typeof u === 'string') { out.push({ url: u, source: 'X scan link' }); break; }
    }
  }
  return out.slice(0, 2000);
}

/** Pure core of the CLI: inputs are parsed JSON, output is { ops, summary: string[] }. */
export function run({ cards, brief, seen, meta, candidates, opened, scan, nextRunMin = 60, now = Date.now() }) {
  const cardList = Array.isArray(cards) ? cards : cards && Array.isArray(cards.cards) ? cards.cards : cards;
  const seenItems = Array.isArray(seen) ? seen : seen && Array.isArray(seen.items) ? seen.items : [];
  const candList = [...(candidates == null ? []
    : Array.isArray(candidates) ? candidates : Array.isArray(candidates.candidates) ? candidates.candidates : []), ...scanCandidates(scan)];
  const openedList = opened == null ? [] : Array.isArray(opened) ? opened : Array.isArray(opened.opened) ? opened.opened : [];
  const topics = (brief && Array.isArray(brief.topics) ? brief.topics : [])
    .map((t) => (typeof t === 'string' ? t : t && t.id)).filter((t) => typeof t === 'string');
  const accounts = brief && Array.isArray(brief.accounts) ? brief.accounts.filter((a) => typeof a === 'string') : [];
  const existingMeta = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : null;
  const mins = Number.isFinite(nextRunMin) && nextRunMin > 0 ? Math.min(nextRunMin, 1440) : 60;
  const nextRunAt = now + mins * 60000;

  const { ok, rejected } = validateCards(cardList, { topics, accounts, seen: seenItems, now, candidates: candList, opened: openedList, wide: brief?.openness?.cards?.stage === 'wide' });
  const { cards: scheduled, deferred } = scheduleReleases(ok, {
    now, nextRunAt, queuedTimes: existingMeta && Array.isArray(existingMeta.queuedTimes) ? existingMeta.queuedTimes : [],
  });
  const allRejected = [...rejected, ...deferred.map((c) => ({ title: c.title, reasons: ['deferred: no release slot before the next run'] }))];
  const released = scheduled.filter((c) => c.addedAt <= now).length;
  const note = scheduled.length
    ? `${scheduled.length} added (${released} now, ${scheduled.length - released} queued), ${allRejected.length} rejected`
    : `nothing good enough this run (${allRejected.length} rejected)`;
  const ops = buildOps({ accepted: scheduled, rejectedCount: allRejected.length, seen: seenItems, now, nextRunAt, note, existingMeta });

  const summary = [`cards submitted: ${Array.isArray(cardList) ? cardList.length : 0}`, `accepted: ${scheduled.length} (${released} released now)`,
    `rejected: ${allRejected.length}`];
  for (const rj of allRejected) summary.push(`  - "${cleanText(rj.title || '', 61).slice(0, 60)}": ${rj.reasons.join('; ')}`);
  return { ops, summary, accepted: scheduled, rejected: allRejected };
}

export function main(argv = process.argv.slice(2), io = { out: process.stdout, err: process.stderr }) {
  let input;
  try {
    const args = parseArgs(argv, ['cards', 'brief', 'seen', 'meta', 'candidates', 'opened', 'scan', 'next-run-min']);
    if (!args.cards || !args.brief || !args.candidates) throw new Error(`${!args.cards || !args.brief ? '--cards and --brief are required' : '--candidates is required (the harvest output; a file containing [] if nothing was harvested)'}\n${USAGE}`);
    input = {
      cards: readJson(args.cards, 'cards'),
      brief: readJson(args.brief, 'brief'),
      seen: args.seen ? readJson(args.seen, 'seen') : [],
      meta: args.meta ? readJson(args.meta, 'meta') : null,
      candidates: readJson(args.candidates, 'candidates'),
      opened: args.opened ? readJson(args.opened, 'opened') : [],
      scan: args.scan ? readJson(args.scan, 'scan') : null,
      nextRunMin: args['next-run-min'] === undefined ? 60 : Number(args['next-run-min']),
    };
    if (!input.brief || typeof input.brief !== 'object') throw new Error('brief file must be an object');
    const cl = input.candidates;
    if (!Array.isArray(cl) && !(cl && Array.isArray(cl.candidates))) throw new Error('candidates file must be an array or { candidates: [...] }');
  } catch (e) {
    io.err.write(`validate: ${e.message}\n`);
    return 2;
  }
  const { ops, summary } = run(input);
  io.err.write(summary.join('\n') + '\n');
  io.out.write(JSON.stringify(ops, null, 1) + '\n');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();

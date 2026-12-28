#!/usr/bin/env node
// node pipeline/validate.mjs --cards cards.json --brief brief.json --seen seen.json --meta meta.json
//      [--candidates cand.json] [--next-run-min 60] > ops.json
// Validates what the feed agent wrote, schedules releases, prints document-store ops (JSON) to stdout
// and a short summary to stderr. Exit 0 even when everything is rejected; 2 for unreadable input.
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

/** Pure core of the CLI: inputs are parsed JSON, output is { ops, summary: string[] }. */
export function run({ cards, brief, seen, meta, candidates, nextRunMin = 60, now = Date.now() }) {
  const cardList = Array.isArray(cards) ? cards : cards && Array.isArray(cards.cards) ? cards.cards : cards;
  const seenItems = Array.isArray(seen) ? seen : seen && Array.isArray(seen.items) ? seen.items : [];
  const candList = candidates == null ? undefined
    : Array.isArray(candidates) ? candidates : Array.isArray(candidates.candidates) ? candidates.candidates : [];
  const topics = (brief && Array.isArray(brief.topics) ? brief.topics : [])
    .map((t) => (typeof t === 'string' ? t : t && t.id)).filter((t) => typeof t === 'string');
  const accounts = brief && Array.isArray(brief.accounts) ? brief.accounts.filter((a) => typeof a === 'string') : [];
  const existingMeta = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : null;
  const mins = Number.isFinite(nextRunMin) && nextRunMin > 0 ? Math.min(nextRunMin, 1440) : 60;
  const nextRunAt = now + mins * 60000;

  const { ok, rejected } = validateCards(cardList, { topics, accounts, seen: seenItems, now, candidates: candList });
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
    const args = parseArgs(argv, ['cards', 'brief', 'seen', 'meta', 'candidates', 'next-run-min']);
    if (!args.cards || !args.brief) throw new Error('usage: node pipeline/validate.mjs --cards cards.json --brief brief.json --seen seen.json --meta meta.json [--candidates cand.json] [--next-run-min 60] > ops.json');
    input = {
      cards: readJson(args.cards, 'cards'),
      brief: readJson(args.brief, 'brief'),
      seen: args.seen ? readJson(args.seen, 'seen') : [],
      meta: args.meta ? readJson(args.meta, 'meta') : null,
      candidates: args.candidates ? readJson(args.candidates, 'candidates') : undefined,
      nextRunMin: args['next-run-min'] === undefined ? 60 : Number(args['next-run-min']),
    };
    if (!input.brief || typeof input.brief !== 'object') throw new Error('brief file must be an object');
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

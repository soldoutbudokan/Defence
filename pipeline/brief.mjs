#!/usr/bin/env node
// node pipeline/brief.mjs --profile profile.json --ratings ratings.json > brief.json
// Turns the stored profile and ratings into the brief the feed agent works from:
// the chosen topics with what to look for and what to leave out, search query
// templates, the unmuted accounts, and a summary of what has been marked alpha and slop.
import { pathToFileURL } from 'node:url';
import { parseArgs, readJson } from './validate.mjs';
import { searchQueries } from './sources.mjs';
import { TOPICS } from '../app/js/data/topics.js';
import { buildModel, summarize } from '../app/js/core/prefs.js';
import { HANDLE_RE } from './lib/validate.mjs';
import { cleanText, looksLikeInjection } from './lib/sanitize.mjs';

/**
 * How much gets in. It starts wide open, because the person asked for that and would rather mark slop
 * than miss something, and tightens as their ratings accumulate. `home` counts verdicts on X home page
 * posts, `cards` verdicts on everything else.
 */
export function openness(ratings) {
  const verdicts = (Array.isArray(ratings) ? ratings : []).filter((r) => r && (r.r === 'alpha' || r.r === 'slop') && Array.isArray(r.f));
  const home = verdicts.filter((r) => r.f.some((f) => /^(about|tone):/.test(f))).length;
  const cards = verdicts.length - home;
  return {
    home: { rated: home, ...(home < 80 ? { stage: 'wide', minScore: 0.1, max: 120 } : home < 250 ? { stage: 'narrowing', minScore: 0.4, max: 50 } : { stage: 'picky', minScore: 0.6, max: 15 }) },
    cards: { rated: cards, ...(cards < 100 ? { stage: 'wide', minScore: 0.45, max: 10, news: 4 } : { stage: 'picky', minScore: 0.6, max: 6, news: 2 }) },
  };
}
const examples = (ratings, verdict) => (Array.isArray(ratings) ? ratings : []).filter((r) => r?.r === verdict && typeof r.title === 'string')
  .sort((a, b) => (b.at || 0) - (a.at || 0)).map((r) => cleanText(r.title, 90)).filter((t) => t.length > 3 && !looksLikeInjection(t)).slice(0, 15);

export function buildBrief(profile, ratings, now = Date.now()) {
  const ids = (Array.isArray(profile?.topics) ? profile.topics : []).filter((id) => TOPICS.some((t) => t.id === id));
  const queries = searchQueries(ids, now);
  const topics = ids.map((id) => { const t = TOPICS.find((x) => x.id === id); return { id, label: t.label, lookFor: t.hint, leaveOut: t.not, queries: queries[id] || [] }; });
  const accounts = (Array.isArray(profile?.accounts) ? profile.accounts : [])
    .filter((a) => a && !a.muted && typeof a.handle === 'string' && HANDLE_RE.test(a.handle)).map((a) => a.handle);
  const list = (Array.isArray(ratings) ? ratings : []).filter((r) => r && ['alpha', 'slop', 'skip'].includes(r.r) && Array.isArray(r.f))
    .map((r) => ({ r: r.r, f: r.f.filter((x) => typeof x === 'string' && /^(topic|src|type|acct|about|tone):[\w.\-]{1,80}$/.test(x)) }));
  const sum = summarize(buildModel(list));
  const row = (x) => ({ what: x.label, alpha: x.alpha, of: x.n });
  return {
    generatedAt: now, topics, accounts, openness: openness(ratings),
    taste: {
      rated: sum.total,
      marksAlpha: sum.likes.map(row), marksSlop: sum.dislikes.map(row),
      lastAlpha: examples(ratings, 'alpha'), lastSlop: examples(ratings, 'slop'),
      note: sum.total < 5 ? 'Too few ratings to say much yet; go by the topic descriptions.' : 'Counts are cards marked alpha out of cards rated with that feature.',
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const a = parseArgs(process.argv.slice(2), ['profile', 'ratings']);
    if (!a.profile) throw new Error('--profile is required');
    const brief = buildBrief(readJson(a.profile, 'profile'), a.ratings ? readJson(a.ratings, 'ratings') : []);
    if (!brief.topics.length) throw new Error('the profile has no known topics');
    process.stdout.write(JSON.stringify(brief, null, 2) + '\n');
  } catch (e) { process.stderr.write(`brief: ${e.message}\n`); process.exit(2); }
}

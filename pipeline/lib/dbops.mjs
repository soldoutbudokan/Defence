// Turns validated results into document-store operations. Paths are built here from validated ids
// only; nothing from the web or the model chooses a path.
import { canonicalUrl, titleKey, xStatus } from './canon.mjs';
import { cleanText } from './sanitize.mjs';
import { checkText, HANDLE_RE } from './validate.mjs';
import { windowStart } from './schedule.mjs';

export const SEEN_CAP = 600;
const CARD_ID = /^c[0-9a-f]{12}$/;

function cleanSeen(items) {
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || typeof it.u !== 'string' || !it.u.startsWith('https://') || it.u.length > 2000) continue;
    out.push({ u: it.u, t: typeof it.t === 'string' ? it.t.slice(0, 300) : '' });
  }
  return out;
}

/**
 * @param {{accepted:object[], rejectedCount?:number, seen?:{u,t}[], now:number, nextRunAt?:number, note?:string, existingMeta?:object}} a
 * @returns {object[]} ops: {op:'set', path, data}
 */
export function buildOps({ accepted = [], rejectedCount = 0, seen = [], now, nextRunAt, note = '', existingMeta = null } = {}) {
  if (!Number.isFinite(now)) throw new TypeError('buildOps: now is required');
  const ops = [];
  const cards = (Array.isArray(accepted) ? accepted : []).filter((c) => c && CARD_ID.test(c.id) && Number.isFinite(c.addedAt));
  for (const card of cards) {
    const { id, ...data } = card;
    ops.push({ op: 'set', path: `cards/${id}`, data: { id, ...data } });
  }

  // Release times from the current window onwards: what scheduleReleases needs next run.
  const from = windowStart(now);
  const prior = Array.isArray(existingMeta?.queuedTimes) ? existingMeta.queuedTimes : [];
  const queuedTimes = [...prior, ...cards.map((c) => c.addedAt)]
    .filter((t) => Number.isFinite(t) && t >= from && t < now + 7 * 86400000)
    .sort((a, b) => a - b)
    .slice(-200);

  ops.push({
    op: 'set',
    path: 'meta/feed',
    data: {
      lastRunAt: now,
      nextRunAt: Number.isFinite(nextRunAt) ? nextRunAt : null,
      lastAdded: cards.length,
      lastRejected: Number.isInteger(rejectedCount) && rejectedCount > 0 ? rejectedCount : 0,
      note: cleanText(typeof note === 'string' ? note : '', 200),
      queued: queuedTimes.filter((t) => t > now).length,
      queuedTimes,
    },
  });

  const items = cleanSeen(seen);
  const have = new Set(items.map((i) => i.u));
  for (const card of cards) {
    if (have.has(card.url)) continue;
    have.add(card.url);
    items.push({ u: card.url, t: titleKey(card.title) });
  }
  ops.push({ op: 'set', path: 'meta/seen', data: { items: items.slice(-SEEN_CAP) } });
  return ops;
}

const STATUSES = ['ok', 'partial', 'no-reader', 'error'];

/**
 * Validates an X digest written by the agent and returns the op that stores it.
 * Invalid lines / clusters / notes are dropped (not the whole digest) and listed in `dropped`.
 * Every line needs the URL of the account's own post; `isNew` defaults to false. All text (lines,
 * whatsNew, statusNote, cluster topics and notes) goes through the same markup, injection, language
 * and bait checks as card text.
 * A digest whose envelope is wrong (date, status, shape) yields no ops.
 * @returns {{ ops: object[], dropped: {where:string, reasons:string[]}[], digest: object|null }}
 */
export function digestOps(digest, now) {
  const dropped = [];
  const fail = (reason) => ({ ops: [], dropped: [...dropped, { where: 'digest', reasons: [reason] }], digest: null });
  if (!digest || typeof digest !== 'object' || Array.isArray(digest)) return fail('not an object');
  if (!Number.isFinite(now)) throw new TypeError('digestOps: now is required');
  const date = digest.date;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('date: must be YYYY-MM-DD');
  const day = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== date) return fail('date: not a real date');
  if (Math.abs(day - now) > 3 * 86400000) return fail('date: not within three days of now');
  if (!STATUSES.includes(digest.status)) return fail('status: not one of ok, partial, no-reader, error');
  if (!Array.isArray(digest.accounts) || !Array.isArray(digest.clusters)) return fail('accounts and clusters must be arrays');

  const out = {
    date,
    generatedAt: Number.isFinite(digest.generatedAt) && digest.generatedAt > 0 && digest.generatedAt <= now + 86400000
      ? Math.floor(digest.generatedAt) : now,
    status: digest.status,
  };
  const optional = (value, where, max) => {
    if (value == null) return undefined;
    const reasons = [];
    const v = checkText(value, where, 1, max, reasons, { bait: true });
    if (!v) dropped.push({ where, reasons });
    return v || undefined;
  };
  const statusNote = optional(digest.statusNote, 'statusNote', 200);
  if (statusNote) out.statusNote = statusNote;
  const whatsNew = optional(digest.whatsNew, 'whatsNew', 400);
  if (whatsNew) out.whatsNew = whatsNew;

  out.accounts = [];
  const handles = new Map();
  digest.accounts.slice(0, 60).forEach((acc, i) => {
    const where = `accounts[${i}]`;
    const handle = acc && typeof acc.handle === 'string' ? acc.handle.replace(/^@/, '') : '';
    if (!HANDLE_RE.test(handle)) { dropped.push({ where, reasons: ['handle: invalid'] }); return; }
    if (handles.has(handle.toLowerCase())) { dropped.push({ where, reasons: ['handle: listed twice'] }); return; }
    handles.set(handle.toLowerCase(), handle);
    const rec = { handle, read: Number.isInteger(acc.read) && acc.read >= 0 ? acc.read : 0, lines: [] };
    if (acc.error === true) rec.error = true;
    const lines = Array.isArray(acc.lines) ? acc.lines : [];
    lines.forEach((line, j) => {
      const lw = `${where}.lines[${j}]`;
      const reasons = [];
      if (!line || typeof line !== 'object') { dropped.push({ where: lw, reasons: ['not an object'] }); return; }
      if (rec.lines.length >= 2) { dropped.push({ where: lw, reasons: ['more than two lines for one account'] }); return; }
      const text = checkText(line.text, 'text', 20, 260, reasons, { bait: true });
      let url;
      if (line.url == null) reasons.push('url: required, every line links to the post it is about');
      else {
        const st = xStatus(line.url);
        if (!st || st.user.toLowerCase() !== handle.toLowerCase()) reasons.push('url: not an https x.com status URL of that account');
        else url = canonicalUrl(line.url);
      }
      if (line.isNew != null && typeof line.isNew !== 'boolean') reasons.push('isNew: must be true or false when given');
      if (reasons.length) { dropped.push({ where: lw, reasons }); return; }
      rec.lines.push({ text, url, isNew: line.isNew === true });
    });
    out.accounts.push(rec);
  });

  out.clusters = [];
  digest.clusters.slice(0, 20).forEach((cl, i) => {
    const where = `clusters[${i}]`;
    const reasons = [];
    if (!cl || typeof cl !== 'object') { dropped.push({ where, reasons: ['not an object'] }); return; }
    const topic = checkText(cl.topic, 'topic', 3, 160, reasons, { bait: true });
    const note = cl.note == null ? undefined : checkText(cl.note, 'note', 1, 160, reasons, { bait: true });
    const accs = [...new Set((Array.isArray(cl.accounts) ? cl.accounts : [])
      .map((h) => (typeof h === 'string' ? handles.get(h.replace(/^@/, '').toLowerCase()) : undefined)).filter(Boolean))];
    if (accs.length < 2) reasons.push('accounts: needs at least two of the digest’s accounts');
    if (reasons.length) { dropped.push({ where, reasons }); return; }
    out.clusters.push(note ? { topic, accounts: accs, note } : { topic, accounts: accs });
  });

  return { ops: [{ op: 'set', path: `digests/${date}`, data: out }], dropped, digest: out };
}

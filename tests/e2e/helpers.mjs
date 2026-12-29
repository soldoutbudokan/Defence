// Shared e2e plumbing: static server, a seeded page, and gesture helpers.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

export const PORT = Number(process.env.E2E_PORT || 5199);
export const URL = `http://localhost:${PORT}/index.html`;
export const IPHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true };
export const DESKTOP = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };

export async function startServer() {
  const child = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'pipe' });
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', () => reject(new Error(`test server did not start on port ${PORT} (already in use?)`))); });
  return () => child.kill();
}

const now = () => Date.now();
export function fixtureCards(n = 6, base = now()) {
  const T = [
    ['ai', 'paper', 'arxiv.org', 'Small models match large ones on tool use after targeted fine-tuning', 'A 3B-parameter model fine-tuned on 40k tool-call traces matched a frontier model on three agent benchmarks, at a fiftieth of the cost per task.', 'If you run agents in a loop, the cheap-model route may now be good enough for the inner steps.', 3, 'Preprint; results on public benchmarks only, no independent replication yet.'],
    ['forecasting', 'blog', 'example.org', 'Why your calibration plot lies at the tails', 'Binned calibration curves hide miscalibration above 90% because the bins are nearly empty; a smoothed estimator shows the gap.', 'Changes how to read any forecast scorecard you maintain.', 4, 'Method is standard statistics with worked examples and code.'],
    ['software', 'hn', 'example.com', 'Postmortem: a 14-hour outage from one expired intermediate certificate', 'The certificate was pinned in a mobile SDK, so server-side rotation could not fix it. Recovery needed an app release.', 'A checklist item most teams are missing.', 4, 'First-party incident report.'],
    ['science', 'news', 'nature.com', 'Room-temperature sodium battery keeps 90% capacity after 2,000 cycles', 'The cell uses a hard-carbon anode and a new electrolyte additive; energy density is about 160 Wh/kg.', 'Sodium cells at this cycle life change grid-storage economics.', 2, 'Single lab, coin-cell scale; pack-level results are not shown.'],
    ['markets', 'data', 'example.net', 'Closing-line value explains most of long-run betting returns in a 1.2M-bet dataset', 'Bettors who beat the close by 2% or more were profitable in 87% of 1,000-bet samples.', 'Evidence for tracking CLV over win rate.', 3, 'Large observational dataset from one bookmaker.'],
    ['health', 'paper', 'bmj.com', 'Meta-analysis: 7,000 steps a day captures most of the mortality benefit', 'Across 31 cohorts, risk fell steeply up to about 7,000 steps and flattened after.', 'A lower, more achievable target than 10,000.', 3, 'Observational cohorts; consistent across studies.'],
  ];
  const docs = {};
  for (let i = 0; i < n; i++) {
    const t = T[i % T.length];
    const id = `fx${String(i).padStart(2, '0')}`;
    docs['cards/' + id] = { title: t[3] + (i >= T.length ? ` (${i})` : ''), point: t[4], why: t[5], url: `https://${t[2]}/item/${id}`, domain: t[2], sourceType: t[1], topic: t[0], score: 0.8 - i * 0.02, addedAt: base - i * 1000, publishedAt: base - 3600e3 * (i + 1), sure: { level: t[6], note: t[7] }, ...(i === 1 ? { account: 'karpathy' } : {}) };
  }
  docs['meta/feed'] = { lastRunAt: base - 5 * 60000, lastAdded: n, lastRejected: 9 };
  return docs;
}

export const ONBOARDED = { 'state/profile': { onboarded: true, _u: 1 } };

// Opens the app with `seed` documents pre-loaded into localStorage.
export async function open(browser, { device = IPHONE, seed = {}, hash = '', clock } = {}) {
  const ctx = await browser.newContext(device);
  const page = await ctx.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  if (clock) await page.clock.install({ time: clock });
  await page.addInitScript((s) => {
    if (!localStorage.getItem('defence:seeded')) {
      for (const [k, v] of Object.entries(s)) localStorage.setItem('defence:v1:' + k, JSON.stringify(v));
      localStorage.setItem('defence:seeded', '1');
    }
  }, seed);
  await page.goto(URL + hash);
  await page.waitForSelector('.frame, .onb');
  return { ctx, page, errors };
}

export async function swipe(page, dir, { steps = 8, ms = 12 } = {}) {
  const box = await page.locator('.stage').boundingBox();
  const x0 = box.x + box.width / 2, y0 = box.y + box.height * 0.45;
  const [dx, dy] = dir === 'right' ? [260, 0] : dir === 'left' ? [-260, 0] : dir === 'down' ? [0, 260] : [0, -300];
  const cdp = await page.context().newCDPSession(page);
  const t = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await t('touchStart', x0, y0);
  for (let i = 1; i <= steps; i++) { await t('touchMove', x0 + (dx * i) / steps, y0 + (dy * i) / steps); await page.waitForTimeout(ms); }
  await t('touchEnd');
  await page.waitForTimeout(420);
}

export const state = (page, path) => page.evaluate((p) => window.__defenceStore.get(p), path);
export const launch = () => chromium.launch();

// A stand-in for the artifact runtime's `claude.use('db')`: enough of the
// document-store surface for the app, with a delayed first answer.
export const FAKE_CLAUDE = ({ delay, docs }) => {
  const data = new Map(Object.entries(docs));
  const subs = [];
  const writes = [];
  const snapOf = (col, q) => {
    let rows = [...data].filter(([p]) => p.startsWith(col + '/')).map(([p, d]) => ({ id: p.slice(col.length + 1), data: () => Object.freeze({ ...d }) }));
    if (q.order) rows.sort((a, b) => { const x = a.data()[q.order[0]], y = b.data()[q.order[0]]; return (x > y ? 1 : x < y ? -1 : 0) * (q.order[1] === 'desc' ? -1 : 1); });
    if (q.order) rows = rows.filter((r) => r.data()[q.order[0]] !== undefined);
    if (q.lim) rows = rows.slice(0, q.lim);
    return { docs: rows, metadata: { fromCache: false, hasPendingWrites: false } };
  };
  const query = (col, q = {}) => ({
    orderBy: (f, dir = 'asc') => query(col, { ...q, order: [f, dir] }),
    limit: (n) => query(col, { ...q, lim: n }),
    where: () => query(col, q),
    onSnapshot(cb) { const s = { col, q, cb }; subs.push(s); setTimeout(() => cb(snapOf(col, q)), delay); return () => subs.splice(subs.indexOf(s), 1); },
    get: async () => snapOf(col, q),
  });
  const notify = (col) => { for (const s of subs) if (s.col === col) s.cb(snapOf(s.col, s.q)); };
  const db = {
    collection: (name) => query(name),
    doc: (path) => ({
      async set(d) { writes.push({ path, d }); data.set(path, JSON.parse(JSON.stringify(d))); setTimeout(() => notify(path.split('/')[0]), 5); },
      async delete() { writes.push({ path, d: null }); data.delete(path); setTimeout(() => notify(path.split('/')[0]), 5); },
      async get() { const d = data.get(path); return { exists: !!d, data: () => d }; },
    }),
  };
  window.__fakeDb = { writes, data, push(path, d) { data.set(path, d); notify(path.split('/')[0]); } };
  window.claude = { use: (name) => new Promise((r) => setTimeout(() => r(name === 'db' ? db : null), 50)) };
};

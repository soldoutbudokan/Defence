// What the alpha/slop ratings do.
//
// Each card carries features (topic, source domain, source type, X account).
// Every feature keeps Beta counts of alpha vs slop. A card's predicted alpha
// probability blends the curator's own quality score with those counts. The
// feed is sorted by it, cards that match a strong slop pattern are held back,
// and the same summary is handed to the feed agent so it picks differently.

export function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

export function featuresOf(card) {
  const f = [];
  // From the X home page: what it is about, how it says it, and who wrote it. Its site is the same
  // for all of them, so counting that would let a few bad posts sink the lot.
  if (card.post && !card.account) {
    if (card.about) f.push('about:' + card.about);
    if (card.tone) f.push('tone:' + card.tone);
    if (card.by) f.push('acct:' + String(card.by).toLowerCase().replace(/^@/, ''));
    return f;
  }
  if (card.topic) f.push('topic:' + card.topic);
  const dom = card.domain || domainOf(card.url);
  if (dom) f.push('src:' + dom);
  if (card.sourceType) f.push('type:' + card.sourceType);
  if (card.account || card.by) f.push('acct:' + String(card.account || card.by).toLowerCase().replace(/^@/, ''));
  return f;
}

const SKIP_WEIGHT = 0.3;   // a skip is weak evidence of slop

// ratings: [{id, r:'alpha'|'slop'|'skip', f:[features], at}]
export function buildModel(ratings) {
  const feats = {};
  let alpha = 0, slop = 0;
  for (const r of ratings) {
    const a = r.r === 'alpha' ? 1 : 0;
    const s = r.r === 'slop' ? 1 : r.r === 'skip' ? SKIP_WEIGHT : 0;
    alpha += a; slop += s;
    for (const f of r.f || []) {
      const e = feats[f] || (feats[f] = { a: 0, s: 0, n: 0 });
      e.a += a; e.s += s; e.n += 1;
    }
  }
  return { feats, alpha, slop, n: ratings.length };
}

const logit = (p) => Math.log(p / (1 - p));
const sigmoid = (x) => 1 / (1 + Math.exp(-x));

// Shrunk log-odds for one feature: zero with no evidence, bounded with lots.
export function featureWeight(model, f) {
  const e = model.feats[f];
  if (!e) return 0;
  const base = (model.alpha + 1) / (model.alpha + model.slop + 2);
  const k = 2;                                    // prior strength
  const p = (e.a + k * base) / (e.a + e.s + k);
  return Math.max(-2, Math.min(2, logit(p) - logit(base)));
}

export function predict(model, card) {
  const base = typeof card.score === 'number' ? Math.min(0.95, Math.max(0.05, card.score)) : 0.6;
  let x = logit(base);
  for (const f of featuresOf(card)) x += 0.8 * featureWeight(model, f);
  return sigmoid(x);
}

// A card is held back when your own ratings say so clearly, whatever score the
// curator gave it: its source or account has been rated at least 4 times and
// almost never alpha, or (a higher bar, since these are broad) its topic or
// type has at least 8 ratings and almost never alpha. For X home page posts the
// subject and the tone count as broad too.
export function heldBack(model, card) {
  const strong = featuresOf(card)
    .map((f) => {
      const e = model.feats[f];
      if (!e) return null;
      const narrow = f.startsWith('src:') || f.startsWith('acct:');
      const rate = (e.a + 1) / (e.a + e.s + 2);
      return e.n >= (narrow ? 4 : 8) && rate <= (narrow ? 0.2 : 0.15) ? { f, rate } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.rate - b.rate)[0];
  return strong ? { p: predict(model, card), because: strong.f } : null;
}

export function rank(model, cards) {
  const shown = [], held = [];
  for (const c of cards) {
    const h = heldBack(model, c);
    if (h) held.push({ card: c, ...h });
    else shown.push({ card: c, p: predict(model, c) });
  }
  // Stable: prediction first, then newest.
  shown.sort((a, b) => (b.p - a.p) || ((b.card.addedAt || 0) - (a.card.addedAt || 0)));
  return { shown: shown.map((x) => x.card), held };
}

export function labelFeature(f) {
  const [k, v] = [f.slice(0, f.indexOf(':')), f.slice(f.indexOf(':') + 1)];
  if (k === 'acct') return '@' + v;
  if (k === 'type') return v + ' posts';
  if (k === 'about') return v + ' (X home)';
  if (k === 'tone') return v + ' posts (X home)';
  return v;
}

// Short lists for the settings screen and for the feed agent's brief.
export function summarize(model, min = 3) {
  const rows = Object.entries(model.feats)
    .filter(([, e]) => e.n >= min)
    .map(([f, e]) => ({ f, label: labelFeature(f), n: e.n, alpha: e.a, slop: Math.round(e.s * 10) / 10, w: featureWeight(model, f) }));
  return {
    likes: rows.filter((r) => r.w > 0.3).sort((a, b) => b.w - a.w).slice(0, 8),
    dislikes: rows.filter((r) => r.w < -0.3).sort((a, b) => a.w - b.w).slice(0, 8),
    total: model.n,
  };
}

// Per X account: how often its cards get marked alpha.
export function accountStats(ratings) {
  const out = {};
  for (const r of ratings) {
    const f = (r.f || []).find((x) => x.startsWith('acct:'));
    if (!f) continue;
    const h = f.slice(5);
    const e = out[h] || (out[h] = { shown: 0, alpha: 0, slop: 0 });
    e.shown += 1;
    if (r.r === 'alpha') e.alpha += 1;
    if (r.r === 'slop') e.slop += 1;
  }
  for (const e of Object.values(out)) e.rate = e.shown ? e.alpha / e.shown : null;
  return out;
}

// Typeset equations in facts. A fact always has plain text (f, b); one with
// equations also has the same text with LaTeX in \( … \) or \[ … \] (fx, bx).
// The plain text is what search and sizing use, and what shows until KaTeX has
// loaded or if an equation cannot be drawn, so LaTeX source is never on screen.

import { html, useState, useEffect, cx } from './h.js';

const BASE = new URL('../../vendor/katex/', import.meta.url).href;
let katex = null, loading = null;

const styles = () => new Promise((ok, no) => {
  const l = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: BASE + 'katex.min.css', onload: ok });
  l.onerror = () => { l.remove(); no(new Error('no maths styles')); };
  document.head.append(l);
});
// Loaded once, the first time a fact needs it. A failure can be tried again.
export function loadMath() {
  loading = loading || (async () => {
    await Promise.all([styles(), import(BASE + 'katex.min.js'), import(BASE + 'copy-tex.min.js')]);
    const fonts = ['1em KaTeX_Main', 'italic 1em KaTeX_Math', 'bold 1em KaTeX_Main', 'italic bold 1em KaTeX_Math'].map((f) => document.fonts.load(f));
    await Promise.race([Promise.allSettled(fonts), new Promise((r) => setTimeout(r, 1500))]);
    katex = globalThis.katex;
  })().catch((e) => { loading = null; throw e; });
  return loading;
}

// 'a \(x\) b' → [{t:'a '}, {m:'x'}, {t:' b'}]; `block` marks \[ … \].
export function splitMath(s) {
  const out = [], re = /\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g;
  let at = 0, m;
  const text = (t) => { if (t) out.push({ t }); };
  while ((m = re.exec(s))) {
    const block = m[2] !== undefined;
    // An equation on its own line brings its own space above and below.
    let before = s.slice(at, m.index);
    if (out.at(-1)?.block) before = before.replace(/^\n+/, '');
    text(block ? before.replace(/\n+$/, '') : before);
    out.push({ m: (block ? m[2] : m[1]).trim(), block });
    at = m.index + m[0].length;
  }
  const rest = s.slice(at);
  text(out.at(-1)?.block ? rest.replace(/^\n+/, '') : rest);
  return out;
}
export function draw(k, m, block = false) {
  return k.renderToString(m, { displayMode: block, throwOnError: true, strict: 'ignore', trust: false, maxExpand: 200, maxSize: 20 });
}
const pieces = new Map();
function typeset(tex, flat) {
  const key = (flat ? '1' : '0') + tex;
  if (!pieces.has(key)) {
    let v = null;
    try { v = splitMath(tex).map((p) => (p.t !== undefined ? p : { ...p, block: p.block && !flat, h: draw(katex, p.m, p.block && !flat) })); } catch { /* the plain text stands in */ }
    pieces.set(key, v);
  }
  return pieces.get(key);
}
const raw = (h, cls) => html`<span class=${cls} dangerouslySetInnerHTML=${{ __html: h }} />`;
// A bracket or full stop stays on the same line as the equation it touches.
function lay(parts) {
  const out = [];
  let lead = '';
  parts.forEach((p, i) => {
    if (p.t !== undefined) {
      const prev = parts[i - 1], next = parts[i + 1];
      let t = p.t;
      if (prev && !prev.block) t = t.slice(/^[^\s\p{L}\p{N}(]*/u.exec(t)[0].length);
      lead = next && !next.block ? /[(“"|]*$/.exec(t)[0] : '';
      out.push(lead ? t.slice(0, -lead.length) : t);
    // The line breaks are for copying; on screen they collapse.
    } else if (p.block) out.push(raw(`\n${p.h}\n`, cx('eq', !i && 'top', i === parts.length - 1 && 'end')));
    else {
      const after = parts[i + 1]?.t;
      const tail = after ? /^[^\s\p{L}\p{N}(]*/u.exec(after)[0] : '';
      // Only a long equation may break over two lines (KaTeX allows it after a relation).
      const short = p.h.slice(p.h.indexOf('class="katex-html"')).replace(/<[^>]*>|^[^>]*>/g, '').length <= 24;
      out.push(html`<span class=${short ? 'eq-in' : null}>${lead}${raw(p.h)}${tail}</span>`);
      lead = '';
    }
  });
  return out;
}

// `flat` keeps every equation in the line, for one-line summaries.
export function MathText({ text, tex, flat }) {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!tex || katex) return undefined;
    let on = true;
    loadMath().then(() => on && redraw((n) => n + 1)).catch(() => {});
    return () => { on = false; };
  }, [tex]);
  const parts = tex && katex ? typeset(tex, !!flat) : null;
  return parts ? html`<span class="tex">${lay(parts)}</span>` : text;
}

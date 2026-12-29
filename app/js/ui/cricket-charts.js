// The cricket charts, drawn as SVG to the pixels they have. Every chart answers a pointer with the numbers under it,
// and carries the same numbers as a table.

import { html, useRef, useState, useMemo, cx } from './h.js';
import { useWidth } from './cricket-bits.js';
import { histogram } from '../cricket/forecast.js';
import { shares } from '../cricket/view.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const PH = () => (typeof window !== 'undefined' && window.innerWidth < 900);

/** round tick values from 0 up to at least max */
export function ticks(max, want = 4) {
  const raw = Math.max(max, 1) / want, mag = 10 ** Math.floor(Math.log10(raw)), n = raw / mag;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag, out = [];
  for (let v = 0; v < max + step * 0.999; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

function Tip({ at, children }) {
  if (!at) return null;
  return html`<div class="ck-tip" style=${{ left: `${at.x}px`, top: `${at.y}px` }} role="status">${children}</div>`;
}
/** the same data as rows, behind a disclosure */
export function Numbers({ head, rows, label = 'Numbers' }) {
  if (!rows || !rows.length) return null;
  return html`<details class="ck-nums"><summary>${label}</summary>
    <div class="ck-nums-scroll"><table class="ck-table"><thead><tr>${head.map((h) => html`<th>${h}</th>`)}</tr></thead>
    <tbody>${rows.map((r) => html`<tr>${r.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody></table></div></details>`;
}
export function Legend({ items }) {
  return html`<div class="ck-legend">${items.map((it) => html`<span><i class=${it.kind || ''} style=${{ '--c': it.c, opacity: it.dim ? 0.5 : 1 }}></i>${it.label}</span>`)}</div>`;
}

function pointerX(e, el) { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width }; }

// ---------------------------------------------------------------- the worm
/** runs against overs, one line an innings; lines: [{ key, label, color, dim, pts: [{o,s,w}], wk: [{o,s}] }] */
export function Worm({ lines, xMax, target }) {
  const ref = useRef(null), W = useWidth(ref), H = PH() ? 176 : 210;
  const [hov, setHov] = useState(null);
  const m = { l: 34, r: 58, t: 12, b: 24 };
  const geo = useMemo(() => {
    let top = 40, far = 0;
    for (const L of lines) for (const p of L.pts) { if (p.s > top) top = p.s; if (p.o > far) far = p.o; }
    if (target && target > top) top = target;
    const xm = Math.max(xMax || 0, Math.ceil(far / 5) * 5, 5), yt = ticks(top, 5), ym = yt[yt.length - 1];
    return { xm, yt, ym };
  }, [lines, xMax, target]);
  const iw = Math.max(W - m.l - m.r, 40), ih = H - m.t - m.b;
  const X = (o) => m.l + (o / geo.xm) * iw, Y = (s) => m.t + ih - (s / geo.ym) * ih;
  const xt = useMemo(() => { const step = geo.xm <= 20 ? 5 : geo.xm <= 50 ? 10 : geo.xm <= 120 ? 20 : 50, out = []; for (let v = 0; v <= geo.xm; v += step) out.push(v); return out; }, [geo.xm]);
  // end labels, nudged apart
  const ends = lines.filter((L) => L.pts.length > 1).map((L) => { const p = L.pts[L.pts.length - 1]; return { L, p, y: Y(p.s) }; }).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;
  const at = (L, o) => { let last = L.pts[0]; for (const p of L.pts) { if (p.o <= o + 1e-9) last = p; else break; } return last; };
  const move = (e) => {
    const p = pointerX(e, ref.current), o = clamp(Math.round(((p.x - m.l) / iw) * geo.xm), 0, geo.xm);
    setHov({ o, x: X(o) });
  };
  return html`
    <div class="ck-chart" ref=${ref} onPointerMove=${move} onPointerDown=${move} onPointerLeave=${() => setHov(null)}>
      <svg viewBox=${`0 0 ${W} ${H}`} width=${W} height=${H} role="img" aria-label="Runs against overs for each innings">
        ${geo.yt.map((v) => html`<line class="gl" x1=${m.l} x2=${m.l + iw} y1=${Y(v)} y2=${Y(v)} /><text x=${m.l - 6} y=${Y(v) + 4} text-anchor="end">${v}</text>`)}
        <line class="axis" x1=${m.l} x2=${m.l + iw} y1=${Y(0)} y2=${Y(0)} />
        ${xt.map((v, i) => (i === xt.length - 1 && i > 0
          ? html`<text x=${Math.min(X(v) + 12, W - 2)} y=${H - 6} text-anchor="end">${v} overs</text>`
          : html`<text x=${X(v)} y=${H - 6} text-anchor="middle">${v}</text>`))}
        ${target ? html`<line class="ref" x1=${m.l} x2=${m.l + iw} y1=${Y(target)} y2=${Y(target)} /><text x=${m.l + 4} y=${Y(target) - 5}>target ${target}</text>` : null}
        ${lines.map((L) => html`<path class="line" stroke=${L.color} stroke-opacity=${L.dim ? 0.5 : 1} d=${L.pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.o).toFixed(1)} ${Y(p.s).toFixed(1)}`).join('')} />`)}
        ${lines.map((L) => L.wk.map((w) => html`<circle class="dotring" cx=${X(w.o)} cy=${Y(w.s)} r="4" fill=${L.color} fill-opacity=${L.dim ? 0.6 : 1} />`))}
        ${hov ? html`<line class="cross" x1=${hov.x} x2=${hov.x} y1=${m.t} y2=${m.t + ih} />` : null}
        ${ends.map(({ L, p, y }) => html`<text class="strong" x=${X(p.o) + 7} y=${y + 4}>${L.end || p.s}</text>`)}
      </svg>
      <${Tip} at=${hov ? { x: clamp(hov.x, 70, W - 70), y: m.t + 6 } : null}>
        <div class="h">After ${hov ? hov.o : 0} ${hov && hov.o === 1 ? 'over' : 'overs'}</div>
        ${hov ? lines.map((L) => { const p = at(L, hov.o); return html`<div><i class="k" style=${{ background: L.color }}></i><b>${p.s}/${p.w}</b> ${L.label}${L.pts[L.pts.length - 1].o < hov.o ? ' (closed)' : ''}</div>`; }) : null}
      <//>
    </div>`;
}

// ---------------------------------------------------------------- runs an over
/** one row of columns an innings; rows: [{ key, label, color, bars: [{o, r, w}] }], bin: overs a column */
export function Manhattan({ rows, xMax, bin = 1 }) {
  const ref = useRef(null), W = useWidth(ref), rowH = 62, m = { l: 34, r: 8, t: 14, b: 20 };
  const [hov, setHov] = useState(null);
  const top = useMemo(() => {
    let t = 6 * bin; for (const R of rows) for (const b of R.bars) if (b.r > t) t = b.r;
    const step = [5, 10, 20, 25, 50, 100, 200].find((x) => t / x <= 3) || 500, out = [];
    for (let v = 0; v < t + step * 0.999; v += step) out.push(v);
    return out;
  }, [rows, bin]);
  const ym = top[top.length - 1], H = m.t + rows.length * (rowH + 18) + m.b - 8, iw = Math.max(W - m.l - m.r, 40);
  const n = Math.max(1, Math.ceil(xMax / bin)), slot = iw / n, bw = clamp(slot - 2, 1.5, 24);
  const move = (e) => {
    const p = pointerX(e, ref.current), i = clamp(Math.floor((p.x - m.l) / slot), 0, n - 1), r = clamp(Math.floor((p.y - m.t) / (rowH + 18)), 0, rows.length - 1);
    const b = rows[r] && rows[r].bars[i];
    setHov(b ? { i, r, b, x: m.l + (i + 0.5) * slot, y: m.t + r * (rowH + 18) } : null);
  };
  const xt = []; { const step = xMax <= 20 ? 5 : xMax <= 50 ? 10 : xMax <= 120 ? 20 : 50; for (let v = step; v <= xMax; v += step) xt.push(v); }
  return html`
    <div class="ck-chart" ref=${ref} onPointerMove=${move} onPointerDown=${move} onPointerLeave=${() => setHov(null)}>
      <svg viewBox=${`0 0 ${W} ${H}`} width=${W} height=${H} role="img" aria-label=${`Runs scored in each ${bin > 1 ? `${bin} overs` : 'over'}, with wickets marked`}>
        ${rows.map((R, r) => {
          const y0 = m.t + r * (rowH + 18) + rowH, Y = (v) => y0 - (v / ym) * (rowH - 12);
          return html`<g>
            <text class="strong" x=${m.l} y=${y0 - rowH + 2}>${R.label}</text>
            ${top.slice(1).map((v) => html`<line class="gl" x1=${m.l} x2=${m.l + iw} y1=${Y(v)} y2=${Y(v)} /><text x=${m.l - 6} y=${Y(v) + 4} text-anchor="end">${v}</text>`)}
            ${R.bars.map((b, i) => { const x = m.l + i * slot + (slot - bw) / 2, h = Math.max((b.r / ym) * (rowH - 12), b.r ? 1.5 : 0), rr = Math.min(4, bw / 2, h);
              return html`<path fill=${R.color} fill-opacity=${hov && hov.r === r && hov.i === i ? 0.75 : 1} d=${`M${x} ${y0}v${-(h - rr)}a${rr} ${rr} 0 0 1 ${rr} ${-rr}h${bw - 2 * rr}a${rr} ${rr} 0 0 1 ${rr} ${rr}v${h - rr}z`} />
                ${Array.from({ length: Math.min(b.w, 4) }, (_, k) => html`<circle class="dotring" cx=${x + bw / 2} cy=${Y(b.r) - 6 - k * 8} r=${Math.min(3.5, Math.max(2.5, bw / 2 + 1))} fill="var(--ink)" />`)}`; })}
            <line class="axis" x1=${m.l} x2=${m.l + iw} y1=${y0} y2=${y0} />
          </g>`;
        })}
        ${xt.map((v) => html`<text x=${m.l + (v / bin) * slot - slot / 2} y=${H - 4} text-anchor="middle">${v}</text>`)}
      </svg>
      <${Tip} at=${hov ? { x: clamp(hov.x, 80, W - 80), y: hov.y + 10 } : null}>
        ${hov ? html`<div class="h">${rows[hov.r].label}, ${bin > 1 ? `overs ${hov.b.o}-${hov.b.o2}` : `over ${hov.b.o}`}</div><div><b>${hov.b.r}</b> ${hov.b.r === 1 ? 'run' : 'runs'}${hov.b.w ? html`, <b>${hov.b.w}</b> ${hov.b.w === 1 ? 'wicket' : 'wickets'}` : ''}</div>` : null}
      <//>
    </div>`;
}

// ---------------------------------------------------------------- the story of the forecast
/** pts: [{ x (overs of the match), A, B, draw }]; marks: [{ x, label }] where an innings began */
export function WinStory({ pts, marks, colors, names, hasDraw, xMax }) {
  const ref = useRef(null), W = useWidth(ref), H = PH() ? 170 : 200, m = { l: 38, r: 12, t: 16, b: 24 };
  const [hov, setHov] = useState(null);
  const iw = Math.max(W - m.l - m.r, 40), ih = H - m.t - m.b;
  const xm = Math.max(xMax || 1, pts.length ? pts[pts.length - 1].x : 1, 1);
  const X = (o) => m.l + (o / xm) * iw, Y = (p) => m.t + ih - p * ih;
  const pathOf = (f) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)} ${Y(f(p)).toFixed(1)}`).join('');
  const area = (lo, hi) => (pts.length < 2 ? '' : `${pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)} ${Y(hi(p)).toFixed(1)}`).join('')}${pts.slice().reverse().map((p) => `L${X(p.x).toFixed(1)} ${Y(lo(p)).toFixed(1)}`).join('')}Z`);
  const aTop = (p) => p.A, bBot = (p) => 1 - p.B;
  // the noise of the count behind a point: how far its share could sit from the model's own, 19 times in 20
  const noise = (q, n) => (n > 0 ? 1.96 * Math.sqrt(Math.max(q * (1 - q), 0.0001) / n) : 0);
  const band = (f, share) => area((p) => Math.max(0, f(p) - noise(share(p), p.n)), (p) => Math.min(1, f(p) + noise(share(p), p.n)));
  const move = (e) => {
    if (!pts.length) return;
    const p = pointerX(e, ref.current), o = ((p.x - m.l) / iw) * xm;
    let best = pts[0];
    for (const q of pts) if (Math.abs(q.x - o) < Math.abs(best.x - o)) best = q;
    setHov(best);
  };
  const step = xm <= 40 ? 10 : xm <= 100 ? 20 : xm <= 250 ? 50 : 100, xt = [];
  for (let v = 0; v <= xm; v += step) xt.push(v);
  const last = pts[pts.length - 1];
  // The figures of one point, in words above the plot: the point under the pointer, or where the story has got to. It
  // names each colour too, so it is the chart's key.
  const at = hov || last, ovx = (x) => { const b = Math.round(x * 6); return b % 6 ? `${Math.floor(b / 6)}.${b % 6}` : String(b / 6); };
  const when = (q) => (q.final ? 'The result' : q.x === 0 ? 'Before a ball was bowled' : `${q.now ? 'Now, after' : 'After'} ${ovx(q.x)} ${q.x === 1 ? 'over' : 'overs'} of the match`);
  const sh = at ? shares({ A: at.A, B: at.B, draw: 1 - at.A - at.B }) : null;
  return html`
    <div class="ck-read" aria-live="off">
      ${at ? html`<span class="h">${when(at)}</span>
        <span><i class="k" style=${{ background: colors.A }}></i><b>${sh.A}</b> ${names.A}</span>
        ${hasDraw ? html`<span><i class="k" style="background:var(--ck-draw)"></i><b>${sh.mid}</b> draw</span>` : null}
        <span><i class="k" style=${{ background: colors.B }}></i><b>${sh.B}</b> ${names.B}</span>
        ${at.n ? html`<span class="s">${at.n.toLocaleString('en')} futures, ± ${Math.max(1, Math.round(100 * Math.max(noise(at.A, at.n), noise(at.B, at.n))))}</span>` : null}` : null}
    </div>
    <div class="ck-chart" ref=${ref} onPointerMove=${move} onPointerDown=${move} onPointerLeave=${() => setHov(null)}>
      <svg viewBox=${`0 0 ${W} ${H}`} width=${W} height=${H} role="img" aria-label=${`Chance of each result as the match went on, ${names.A} from the bottom and ${names.B} from the top`}>
        ${[0, 0.25, 0.5, 0.75, 1].map((v) => html`<line class="gl" x1=${m.l} x2=${m.l + iw} y1=${Y(v)} y2=${Y(v)} /><text x=${m.l - 6} y=${Y(v) + 4} text-anchor="end">${Math.round(v * 100)}${v === 1 ? '%' : ''}</text>`)}
        ${pts.length > 1 ? html`
          <path d=${area(() => 0, aTop)} fill=${colors.A} fill-opacity="0.16" />
          <path d=${area(bBot, () => 1)} fill=${colors.B} fill-opacity="0.16" />
          ${hasDraw ? html`<path d=${area(aTop, bBot)} fill="var(--ck-draw)" fill-opacity="0.5" />` : null}` : null}
        ${(marks || []).filter((k) => k.x > 0 && k.x < xm).map((k) => html`<line class="axis" x1=${X(k.x)} x2=${X(k.x)} y1=${m.t - 4} y2=${m.t + ih} /><text x=${X(k.x) + 4} y=${m.t - 5}>${k.label}</text>`)}
        ${!hasDraw ? html`<line class="ref" x1=${m.l} x2=${m.l + iw} y1=${Y(0.5)} y2=${Y(0.5)} />` : null}
        ${pts.length > 1 ? html`<path class="band" d=${band(aTop, (p) => p.A)} />${hasDraw ? html`<path class="band" d=${band(bBot, (p) => p.B)} />` : null}` : null}
        ${pts.length > 1 ? (hasDraw
          ? html`<path class="line" stroke=${colors.A} d=${pathOf(aTop)} /><path class="line" stroke=${colors.B} d=${pathOf(bBot)} />`
          : html`<path class="line" stroke="var(--ink)" d=${pathOf(aTop)} />`) : null}
        ${!last ? null : last.final
          // the match is over: one mark, the winner's, where its line ends; a draw or a tie fills the chart and needs none
          ? (last.A > 0.99 ? html`<circle class="dotring" cx=${X(last.x)} cy=${Y(1)} r="4.5" fill=${colors.A} />` : last.B > 0.99 ? html`<circle class="dotring" cx=${X(last.x)} cy=${Y(0)} r="4.5" fill=${colors.B} />` : null)
          : html`<circle class="dotring" cx=${X(last.x)} cy=${Y(last.A)} r="4.5" fill=${hasDraw ? colors.A : 'var(--ink)'} />${hasDraw ? html`<circle class="dotring" cx=${X(last.x)} cy=${Y(1 - last.B)} r="4.5" fill=${colors.B} />` : null}`}
        ${hov ? html`<line class="cross" x1=${X(hov.x)} x2=${X(hov.x)} y1=${m.t} y2=${m.t + ih} />` : null}
        <line class="axis" x1=${m.l} x2=${m.l + iw} y1=${Y(0)} y2=${Y(0)} />
        ${xt.map((v, i) => (i === xt.length - 1 && i > 0
          // the last tick names the unit, and is set back from the edge so the word stays on the chart
          ? html`<text x=${Math.min(X(v) + 12, W - 2)} y=${H - 6} text-anchor="end">${v} overs</text>`
          : html`<text x=${X(v)} y=${H - 6} text-anchor="middle">${v}</text>`))}
        ${pts.length > 1 ? html`<text class="strong" x=${m.l + 6} y=${Y(0) - 7}>${names.A}</text><text class="strong" x=${m.l + 6} y=${Y(1) + 14}>${names.B}</text>` : null}
      </svg>
    </div>`;
}

// ---------------------------------------------------------------- where an innings will finish
/** sorted: final scores of the innings in play across the futures; refs: [{ v, label }] */
export function ScoreSpread({ sorted, color, refs = [] }) {
  const ref = useRef(null), W = useWidth(ref), H = 142, m = { l: 8, r: 8, t: 36, b: 24 };
  const [hov, setHov] = useState(null);
  const bins = useMemo(() => histogram(sorted, PH() ? 22 : 30), [sorted]);
  if (!bins.length) return html`<div class="ck-chart" ref=${ref}></div>`;
  const lo = bins[0].x0, hi = bins[bins.length - 1].x1, top = Math.max(...bins.map((b) => b.n), 1), iw = Math.max(W - m.l - m.r, 40), ih = H - m.t - m.b;
  const X = (v) => m.l + ((v - lo) / (hi - lo)) * iw, slot = iw / bins.length, bw = clamp(slot - 2, 1.5, 24), n = sorted.length;
  const move = (e) => { const p = pointerX(e, ref.current), i = clamp(Math.floor((p.x - m.l) / slot), 0, bins.length - 1); setHov({ i, b: bins[i], x: m.l + (i + 0.5) * slot }); };
  const labels = []; { const raw = Math.max(hi - lo, 1) / 5, mag = 10 ** Math.floor(Math.log10(raw)), q = raw / mag, st = (q <= 1 ? 1 : q <= 2 ? 2 : q <= 5 ? 5 : 10) * mag; for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) labels.push({ v, a: 'middle' }); }
  const shown = refs.filter((r) => r.v >= lo && r.v <= hi).map((r) => ({ ...r, x: X(r.v), w: r.label.length * (r.strong ? 6.9 : 6.2) + 6 })).sort((a, b) => a.x - b.x);
  // one label: beside its line, on the side with room. Two: back to back; if they would still collide or leave the chart, stacked.
  shown.forEach((r, i) => { r.side = r.x + r.w > W - 2 ? -1 : 1; r.row = 0; if (shown.length === 2) r.side = i === 0 ? -1 : 1; });
  if (shown.length === 2) {
    const [a, b] = shown;
    if (a.x - a.w < 2) a.side = 1;
    if (b.x + b.w > W - 2) b.side = -1;
    const span = (r) => (r.side > 0 ? [r.x, r.x + r.w] : [r.x - r.w, r.x]), sa = span(a), sb = span(b);
    if (sa[1] > sb[0] - 4 && sb[1] > sa[0] - 4) b.row = 1;
  }
  return html`
    <div class="ck-chart" ref=${ref} onPointerMove=${move} onPointerDown=${move} onPointerLeave=${() => setHov(null)}>
      <svg viewBox=${`0 0 ${W} ${H}`} width=${W} height=${H} role="img" aria-label="How often the innings finished on each score across the futures played out">
        ${bins.map((b, i) => { const h = Math.max((b.n / top) * ih, b.n ? 1.5 : 0), x = m.l + i * slot + (slot - bw) / 2, y0 = m.t + ih, rr = Math.min(4, bw / 2, h);
          return b.n ? html`<path fill=${color} fill-opacity=${hov && hov.i === i ? 0.75 : 1} d=${`M${x} ${y0}v${-(h - rr)}a${rr} ${rr} 0 0 1 ${rr} ${-rr}h${bw - 2 * rr}a${rr} ${rr} 0 0 1 ${rr} ${rr}v${h - rr}z`} />` : null; })}
        <line class="axis" x1=${m.l} x2=${m.l + iw} y1=${m.t + ih} y2=${m.t + ih} />
        ${shown.map((r) => html`<line class="ref" x1=${r.x} x2=${r.x} y1=${m.t - 22 + r.row * 13} y2=${m.t + ih} /><text class=${cx(r.strong && 'strong')} x=${r.x + r.side * 5} y=${m.t - 13 + r.row * 13} text-anchor=${r.side > 0 ? 'start' : 'end'}>${r.label}</text>`)}
        ${labels.map((l, i) => html`<line class="axis" x1=${X(l.v)} x2=${X(l.v)} y1=${m.t + ih} y2=${m.t + ih + 4} />${i === labels.length - 1 && i > 0
          ? html`<text x=${Math.min(X(l.v) + 12, W - 2)} y=${H - 5} text-anchor="end">${l.v} runs</text>`
          : html`<text x=${X(l.v)} y=${H - 5} text-anchor=${l.a}>${l.v}</text>`}`)}
      </svg>
      <${Tip} at=${hov ? { x: clamp(hov.x, 76, W - 76), y: m.t + 12 } : null}>
        ${hov ? html`<div class="h">${hov.b.x1 - hov.b.x0 === 1 ? hov.b.x0 : `${hov.b.x0} to ${hov.b.x1 - 1}`}</div><div><b>${(100 * hov.b.n / n).toFixed(hov.b.n / n < 0.1 ? 1 : 0)}%</b> of futures</div>` : null}
      <//>
    </div>`;
}

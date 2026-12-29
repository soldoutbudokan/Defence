// Game feel: short synthesized sounds, haptics, and a small confetti burst.
// All of it is optional and respects the player's settings.

let ctx = null;
let settings = { sound: true, haptics: true };
export function configureFx(s) { settings = { ...settings, ...s }; }

function audio() {
  if (!settings.sound) return null;
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  } catch { return null; }
}

function tone(freq, start, dur, type = 'sine', gain = 0.08, slideTo = 0) {
  const a = audio(); if (!a) return;
  const t0 = a.currentTime + start;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(a.destination);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

export const sfx = {
  tap: () => tone(520, 0, 0.04, 'triangle', 0.035),
  // Each right answer in a row is a step higher, up to an octave.
  right: (run = 0) => { const k = 2 ** (Math.min(run, 7) * 2 / 12 - 0.1); tone(587 * k, 0, 0.09, 'triangle', 0.07); tone(880 * k, 0.07, 0.16, 'triangle', 0.07); tone(1760 * k, 0.09, 0.12, 'sine', 0.02); },
  wrong: () => tone(196, 0, 0.2, 'sawtooth', 0.045, 140),
  alpha: () => { tone(523, 0, 0.08, 'triangle', 0.06); tone(784, 0.06, 0.14, 'triangle', 0.06); tone(1319, 0.46, 0.18, 'sine', 0.045); },
  arm: () => tone(880, 0, 0.03, 'sine', 0.025),
  slop: () => tone(240, 0, 0.12, 'triangle', 0.05, 150),
  skip: () => tone(420, 0, 0.05, 'sine', 0.03, 520),
  deal: () => tone(1400, 0, 0.025, 'square', 0.012),
  level: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.07, 0.16, 'triangle', 0.07)),
  best: () => [659, 784, 988, 1319].forEach((f, i) => tone(f, i * 0.06, 0.2, 'triangle', 0.07)),
  lock: () => { tone(110, 0, 0.35, 'sawtooth', 0.06, 70); },
};

export function buzz(pattern = 8) {
  if (!settings.haptics) return;
  try { navigator.vibrate?.(pattern); } catch { /* unsupported */ }
}

const COLORS = ['#ffc61a', '#2b46ff', '#22b45f', '#ff4b9f', '#79d2ff', '#ff6a45'];
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
function layer() {
  let el = document.querySelector('.fxlayer');
  if (!el) { el = document.createElement('div'); el.className = 'fxlayer'; document.body.appendChild(el); }
  return el;
}

// Paper confetti: thrown up and out, then falling with drag. Each piece runs
// on precomputed keyframes, so nothing is worked out while it is in the air.
export function burst(x, y, n = 22, { colors = COLORS, power = 1, up = 1 } = {}) {
  if (calm()) return;
  const box = layer();
  for (let i = 0; i < n; i++) {
    const p = document.createElement('i');
    const w = 6 + Math.random() * 6, round = Math.random() < 0.3;
    p.style.cssText = `left:${x - w / 2}px;top:${y - w / 2}px;width:${w}px;height:${round ? w : w * (0.45 + Math.random() * 0.5)}px;border-radius:${round ? '50%' : '1.5px'};background:${colors[i % colors.length]}`;
    box.appendChild(p);
    const ang = -Math.PI / 2 * up + (Math.random() - 0.5) * (up ? 2.6 : 6.28), v = (260 + Math.random() * 420) * power;
    let vx = Math.cos(ang) * v, vy = Math.sin(ang) * v, px = 0, py = 0;
    const spin = Math.random() * 900 - 450, tilt = Math.random() * 360, flip = 300 + Math.random() * 700, T = 1 + Math.random() * 0.5, frames = [], N = 18, dt = T / N;
    for (let k = 0; k <= N; k++) {
      const t = k / N;
      frames.push({ transform: `translate(${px.toFixed(1)}px,${py.toFixed(1)}px) rotate(${(tilt + spin * t).toFixed(0)}deg) rotateX(${(flip * t).toFixed(0)}deg)`, opacity: (t < 0.72 ? 1 : (1 - t) / 0.28) * Math.max(0, Math.min(1, 1 - (py - 30) / 60)) });   // gone before it falls on the words
     
      px += vx * dt; py += vy * dt; vx *= 1 - 2.2 * dt; vy = vy * (1 - 2 * dt) + 1150 * dt;
    }
    p.animate(frames, { duration: T * 1000, easing: 'linear', fill: 'forwards' }).onfinish = () => p.remove();
  }
}
export function burstFrom(el, n, opts) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  burst(r.left + r.width / 2, r.top + r.height / 2, n, opts);
}

const BOLT = '<svg viewBox="0 0 24 24"><path d="M13.5 2 5 13.500h5.500L9.500 22 19 10h-6z" fill="#ffc61a" stroke="#c98a00" stroke-width="1.200" stroke-linejoin="round"/></svg>';
// A bolt pops where you rated the card and flies to the counter.
export function flyBolt(x, y, going = false) {
  if (calm()) return;
  const to = [...document.querySelectorAll('.alphas')].find((e) => e.offsetParent) || null;
  if (!to) return;
  const r = to.querySelector('svg').getBoundingClientRect();
  const el = document.createElement('i');
  el.className = 'flybolt'; el.innerHTML = BOLT;
  el.style.cssText = `left:${x - 52}px;top:${y - 52}px`;
  layer().appendChild(el);
  const dx = r.left + r.width / 2 - x, dy = r.top + r.height / 2 - y, frames = [], N = 24;
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    // Pops up and holds for a beat, then travels on a curve.
    const hold = going ? 0.08 : 0.3, m = Math.max(0, (t - hold) / (1 - hold)), e = m * m * (3 - 2 * m);
    const s = going ? 0.85 - 0.65 * e : t < 0.3 ? 1.15 * Math.sin((t / 0.3) * Math.PI * 0.62) / Math.sin(Math.PI * 0.62) * (1 + 0.1 * Math.sin((t / 0.3) * Math.PI)) : 1.15 - 0.95 * e;
    const bow = Math.sin(e * Math.PI) * 46;
    frames.push({ transform: `translate(${(dx * e - bow).toFixed(1)}px,${(dy * e * e).toFixed(1)}px) scale(${s.toFixed(3)}) rotate(${(-14 + 14 * e).toFixed(1)}deg)`, opacity: k === 0 ? 0 : 1 });
  }
  el.animate(frames, { duration: FLY_MS, easing: 'linear', fill: 'forwards' }).onfinish = () => el.remove();
}
export const FLY_MS = 620;

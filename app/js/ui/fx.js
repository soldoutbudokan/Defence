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
  right: () => { tone(660, 0, 0.09, 'triangle', 0.07); tone(990, 0.07, 0.14, 'triangle', 0.07); },
  wrong: () => tone(196, 0, 0.2, 'sawtooth', 0.045, 140),
  alpha: () => { tone(523, 0, 0.08, 'triangle', 0.06); tone(784, 0.06, 0.16, 'triangle', 0.06); },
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

const COLORS = ['#f0b33c', '#5fd39a', '#8fb0ff', '#f08aa5', '#fcfcfa'];
export function burst(x, y, n = 22) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  let layer = document.querySelector('.fxlayer');
  if (!layer) { layer = document.createElement('div'); layer.className = 'fxlayer'; document.body.appendChild(layer); }
  for (let i = 0; i < n; i++) {
    const p = document.createElement('i');
    const ang = Math.random() * Math.PI * 2, sp = 90 + Math.random() * 190;
    const dx = Math.cos(ang) * sp, dy = Math.sin(ang) * sp - 90;
    p.style.cssText = `left:${x}px;top:${y}px;background:${COLORS[i % COLORS.length]}`;
    layer.appendChild(p);
    p.animate([
      { transform: 'translate(0,0) rotate(0)', opacity: 1 },
      { transform: `translate(${dx}px,${dy + 220}px) rotate(${Math.random() * 720 - 360}deg)`, opacity: 0 },
    ], { duration: 800 + Math.random() * 400, easing: 'cubic-bezier(.15,.6,.4,1)' }).onfinish = () => p.remove();
  }
}
export function burstFrom(el, n) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  burst(r.left + r.width / 2, r.top + r.height / 2, n);
}

// The French voice: one recorded clip per sentence and word, shipped with the
// app, so every device sounds the same. The browser's own speech is never used:
// on many phones and computers it has a strong foreign accent.
// tools/voice/ makes the clips.

const RATE_MIN = 0.7;
const clips = new Map();     // text -> Promise<blob URL>
const ready = new Map();     // text -> blob URL, once it is here
let player = null;
let turn = 0;                // a newer request or a stop silences older ones
let finish = null;
let claudeTts;               // undefined = not asked yet, null = unavailable

/** File name of a text's clip: a hash of the text, so a changed sentence never plays an old clip. */
export function clipName(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of new TextEncoder().encode(String(text).normalize('NFC'))) {
    a = Math.imul(a ^ ch, 2654435761); b = Math.imul(b ^ ch, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0');
}
export const clipPath = (text) => `audio/fr/${clipName(text)}.mp3`;

/** Fetch a clip ahead of time. Resolves to a blob URL, or null if it can't be had. */
export function loadClip(text) {
  let p = clips.get(text);
  if (!p) {
    p = fetch(clipPath(text)).then(async (r) => {
      if (!r.ok) throw new Error(String(r.status));
      const u = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: 'audio/mpeg' }));
      ready.set(text, u);
      return u;
    }).catch(() => { clips.delete(text); return null; });
    clips.set(text, p);
    if (clips.size > 24) {
      const [old, was] = clips.entries().next().value;
      clips.delete(old); ready.delete(old); was.then((u) => u && u !== player?.src && URL.revokeObjectURL(u));
    }
  }
  return p;
}

function getPlayer() {
  if (!player && typeof window !== 'undefined' && window.Audio) {
    player = new window.Audio();
    player.preload = 'auto';
    player.preservesPitch = true; player.webkitPreservesPitch = true;
  }
  return player;
}

/**
 * iPhones only let a page start sound by itself through a player that has
 * already been started by a tap. Call this when a French card is coming up: the
 * next tap or swipe plays a moment of silence. Returns a function that undoes it.
 */
let primed = false;
function prime() {
  const p = getPlayer();
  if (primed || !p) return;
  const u = URL.createObjectURL(new Blob([silence()], { type: 'audio/wav' }));
  p.src = u;
  p.play().then(() => { primed = true; }).catch(() => {}).finally(() => URL.revokeObjectURL(u));
}
export function primeOnTouch() {
  if (primed || typeof document === 'undefined') return () => {};
  // Stays until it has worked: a touch that scrolls does not count as a tap.
  const go = () => { if (primed) off(); else if (!finish) prime(); };
  const off = () => { for (const t of ['touchend', 'click']) document.removeEventListener(t, go, true); };
  for (const t of ['touchend', 'click']) document.addEventListener(t, go, true);
  return off;
}
function silence() {
  const n = 400, v = new DataView(new ArrayBuffer(44 + n));
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); str(36, 'data'); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
  return v.buffer;
}

/** Whether this browser can play the clips at all. */
export async function canSpeak() { return !!getPlayer(); }

// Inside a Claude artifact the clip files may not be reachable; the artifact's
// own speech service stands in there.
async function claudeSpeak(text, rate) {
  if (claudeTts === undefined) {
    claudeTts = null;
    if (window.claude?.use) {
      try { claudeTts = await Promise.race([window.claude.use('tts'), new Promise((r) => setTimeout(() => r(null), 4000))]); } catch { claudeTts = null; }
    }
  }
  if (!claudeTts) return false;
  try { await claudeTts.speak(text, { language: 'fr-FR', rate: Math.max(RATE_MIN, rate) }); return true; } catch { return false; }
}

/**
 * Speaks French text. Resolves true when it has finished, was stopped, or the
 * browser is waiting for a tap; false when there is nothing to play.
 */
export async function speakFrench(text, { rate = 1 } = {}) {
  stopSpeaking();
  const mine = turn;
  const p = getPlayer();
  // A tap only counts while it is being handled, so nothing is waited for when
  // the clip is here; when it is not, the tap goes to starting the player.
  let url = ready.get(text);
  if (!url) {
    prime();
    url = await loadClip(text);
    if (mine !== turn) return true;
  }
  if (!url || !p) return claudeSpeak(text, rate);
  const first = await play(p, url, rate);
  // Should a browser refuse the copy in memory, play the file itself.
  if (first === 'error' && mine === turn) return (await play(p, clipPath(text), rate)) !== 'error';
  return first !== 'error';
}

function play(p, src, rate) {
  return new Promise((resolve) => {
    const end = (v) => { if (finish !== end) return; finish = null; p.onended = p.onerror = null; resolve(v); };
    finish = end;
    p.onended = () => end('done');
    p.onerror = () => end('error');
    p.src = src;
    p.defaultPlaybackRate = p.playbackRate = Math.max(RATE_MIN, rate);
    p.play().then(() => { primed = true; }, (e) => end(e?.name === 'NotAllowedError' || e?.name === 'AbortError' ? 'waiting' : 'error'));
  });
}

export function stopSpeaking() {
  turn += 1;
  try { player?.pause(); } catch { /* ignore */ }
  finish?.('stopped');
  try { claudeTts?.stop?.(); } catch { /* ignore */ }
}

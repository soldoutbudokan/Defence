import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { SENTENCES, VOCAB } from '../../app/js/data/french.js';
import { PRESS } from '../../app/js/data/press.js';
import { clipName, speakFrench, stopSpeaking } from '../../app/js/core/env.js';

const dir = new URL('../../app/audio/fr/', import.meta.url);
const wanted = new Map([...SENTENCES, ...VOCAB, ...PRESS].map((i) => [clipName(i.fr) + '.mp3', i.fr]));

test('every French sentence and word has its own recording, and none is left over', () => {
  const have = readdirSync(dir).filter((f) => f.endsWith('.mp3'));
  assert.deepEqual([...wanted].filter(([f]) => !have.includes(f)).map(([, t]) => t), [], 'no clip for these; see tools/voice/README.md');
  assert.deepEqual(have.filter((f) => !wanted.has(f)), [], 'clips for text that is gone');
  assert.equal(wanted.size, new Set([...SENTENCES, ...VOCAB, ...PRESS].map((i) => i.fr)).size, 'two texts share a name');
});

test('clips are as long as their text needs', () => {
  for (const [f, t] of wanted) {
    const secs = statSync(new URL(f, dir)).size / 6000 - 0.26;   // 48 kbit/s, less the silence at both ends
    const rate = t.length / secs;
    assert.ok(rate > 3 && rate < 24, `${t}: ${rate.toFixed(1)} letters a second`);
  }
});

test('the clip that plays is the text asked for, never the browser\'s own voice', async () => {
  const played = [], fetched = [];
  const old = { window: globalThis.window, fetch: globalThis.fetch, make: URL.createObjectURL };
  const boom = () => { throw new Error('used the browser voice'); };
  let refuse = null, broken = 'none';
  globalThis.window = { ...old.window, speechSynthesis: { getVoices: boom, speak: boom, cancel: boom },
    Audio: class { play() { if (refuse) return Promise.reject(Object.assign(new Error(), { name: refuse })); if (this.src.startsWith('blob:audio') || this.src.startsWith('audio/')) played.push([this.src, this.playbackRate]); queueMicrotask(() => this.src.startsWith(broken) ? this.onerror?.() : this.onended?.()); return Promise.resolve(); } pause() {} } };
  globalThis.fetch = async (u) => { fetched.push(u); return u.includes(clipName('absent')) ? { ok: false, status: 404 } : { ok: true, arrayBuffer: async () => new ArrayBuffer(4) }; };
  URL.createObjectURL = (b) => (b.type === 'audio/wav' ? 'silence' : 'blob:' + fetched.at(-1));
  try {
    assert.equal(await speakFrench('Bonjour.'), true);
    assert.equal(await speakFrench('Bonjour.', { rate: 0.75 }), true);
    const src = `blob:audio/fr/${clipName('Bonjour.')}.mp3`;
    assert.deepEqual(played, [[src, 1], [src, 0.75]]);
    assert.equal(await speakFrench('absent'), false, 'a missing clip is reported');
    broken = 'blob:';
    played.length = 0;
    assert.equal(await speakFrench('Bonjour.'), true);
    assert.deepEqual(played.map(([x]) => x), [src, src.slice(5)], 'a refused copy falls back to the file');
    broken = 'none';
    let now = false; const was = globalThis.window.Audio.prototype.play;
    globalThis.window.Audio.prototype.play = function () { now = true; return was.call(this); };
    const p = speakFrench('Bonjour.'); assert.ok(now, 'a tap starts the sound at once, not after a wait'); await p;
    refuse = 'NotAllowedError';
    assert.equal(await speakFrench('Bonjour.'), true, 'waiting for a tap is not a failure');
  } finally { stopSpeaking(); globalThis.window = old.window; globalThis.fetch = old.fetch; URL.createObjectURL = old.make; }
});

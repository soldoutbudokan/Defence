// Platform bits that differ between the Claude artifact and a plain browser.

let claudeTts;      // undefined = not asked yet, null = unavailable
let lastUtter = null;

async function getClaudeTts() {
  if (claudeTts !== undefined) return claudeTts;
  claudeTts = null;
  if (window.claude?.use) {
    try { claudeTts = await Promise.race([window.claude.use('tts'), new Promise((r) => setTimeout(() => r(null), 4000))]); } catch { claudeTts = null; }
  }
  return claudeTts;
}

function browserVoice(accent) {
  const voices = window.speechSynthesis?.getVoices?.() || [];
  const want = accent || 'fr-CA';
  return voices.find((v) => v.lang === want) || voices.find((v) => v.lang?.replace('_', '-').startsWith(want.slice(0, 2) + '-')) || voices.find((v) => v.lang?.startsWith('fr')) || null;
}

export async function canSpeak() {
  if (await getClaudeTts()) return true;
  return typeof window.speechSynthesis !== 'undefined';
}

// Speaks French text. Resolves when finished, or immediately if it can't.
export async function speakFrench(text, { rate = 1, accent = 'fr-CA' } = {}) {
  const t = await getClaudeTts();
  if (t) {
    try { await t.speak(text, { language: accent, rate: Math.max(0.7, Math.min(1.5, rate)) }); return true; }
    catch (e) { if (e?.code === 'not_granted') claudeTts = null; else return false; }
  }
  const synth = window.speechSynthesis;
  if (!synth) return false;
  return new Promise((resolve) => {
    try {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const v = browserVoice(accent);
      if (v) u.voice = v;
      u.lang = v?.lang || accent;
      u.rate = rate * 0.95;
      u.onend = () => resolve(true);
      u.onerror = () => resolve(false);
      lastUtter = u;                     // keep a reference: some browsers drop it mid-speech
      synth.speak(u);
      setTimeout(() => resolve(true), 12000);
    } catch { resolve(false); }
  });
}

export function stopSpeaking() {
  try { claudeTts?.stop?.(); } catch { /* ignore */ }
  try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
  void lastUtter;
}

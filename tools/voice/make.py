#!/usr/bin/env python3
"""Makes the French clips in app/audio/fr/ that are missing. See README.md.

usage: make.py MODEL_DIR [--redo "text" ...]
"""
import json, os, re, subprocess, sys, tempfile
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import sherpa_onnx as so

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'app', 'audio', 'fr')
VOICES = (4, 6)          # preset voices: a woman (4) and a man (6), half the items each
STEPS = 16
SPEED = .84              # below .8 the model starts to repeat syllables
TAKES = 2                # sentences: takes to choose from
# Letters a second at most, by level. Listened to: 15 to 16.5 sounds right, 17.5 rushed.
# The remaining difference is made up afterwards, keeping the pitch.
PACE = {'A1': 14.5, 'A2': 15, 'B1': 16, 'B2': 16.5}
SLOWEST = .7             # the most a take may be slowed afterwards
TTS = None
SAY = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'say.json')))
LIST = """
import {SENTENCES, VOCAB} from './app/js/data/french.js'; import {PRESS} from './app/js/data/press.js'; import {clipName} from './app/js/core/env.js';
console.log(JSON.stringify([...SENTENCES, ...VOCAB, ...PRESS].map((i) => [clipName(i.fr), i.fr, i.pos ?? '', i.level])))"""


def engine(d):
    p = lambda f: os.path.join(d, f)
    return so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(num_threads=1, supertonic=so.OfflineTtsSupertonicModelConfig(
        p('duration_predictor.onnx'), p('text_encoder.onnx'), p('vector_estimator.onnx'), p('vocoder.onnx'),
        p('tts.json'), p('unicode_indexer.bin'), p('voice.bin')))))


def spoken(text, pos=''):
    """What the model is given. say.json respells what it reads wrongly; a verb said on its own ends in é,
    which sounds the same as -er and is never misread; a full stop makes words end cleanly."""
    if text in SAY:
        return SAY[text]
    if pos in ('verb', 'expr'):
        text = re.sub(r'^(\w+)er\b', r'\1é', text)
    text = re.sub(r' ([?!:;])', r'\1', text)
    return text if re.search(r'[.?!…]$', text) else text + '.'


def trim(a, r):
    """Cut silence to 60 ms before and 200 ms after."""
    loud = np.where(np.abs(a) > 0.015 * np.abs(a).max())[0]
    return a[max(0, loud[0] - int(.06 * r)):loud[-1] + int(.2 * r)]


def write_mp3(a, r, path, tempo=1):
    with tempfile.NamedTemporaryFile(suffix='.f32') as f:
        trim(a, r).astype('<f4').tofile(f.name)
        # Even loudness across clips, then 48 kbit/s mono.
        rms = float(np.sqrt(np.mean(trim(a, r) ** 2)))
        gain = min(0.1 / rms, 0.89 / float(np.abs(a).max()))
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(r), '-ac', '1', '-i', f.name,
                        '-af', f'volume={gain:.4f}' + (f',rubberband=tempo={tempo:.3f}' if tempo < 1 else ''), '-ar', '24000', '-b:a', '48k', '-map_metadata', '-1', '-id3v2_version', '0', '-write_xing', '0', path], check=True)


def make(job):
    global TTS
    TTS = TTS or engine(sys.argv[1])
    n, name, text, pos, level = job
    g = so.GenerationConfig()
    g.sid, g.num_steps, g.extra = VOICES[n % 2], STEPS, {'lang': 'fr'}
    g.speed = SPEED
    # Of the takes, the one that needs the least slowing.
    best = None
    for _ in range(1 if pos else TAKES):
        a = TTS.generate(spoken(text, pos), g)
        x = np.abs(np.array(a.samples))
        loud = np.where(x > .015 * x.max())[0]
        rate = len(text) * a.sample_rate / (loud[-1] - loud[0])
        if best is None or rate < best[1]:
            best = a, rate
    a, rate = best
    tempo = max(SLOWEST, min(1, (16.5 if pos else PACE[level]) / rate))
    write_mp3(np.array(a.samples, dtype=np.float32), a.sample_rate, os.path.join(OUT, name + '.mp3'), tempo)
    return text


def main():
    redo = set(sys.argv[3:]) if '--redo' in sys.argv else set()
    items = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', LIST], cwd=ROOT))
    os.makedirs(OUT, exist_ok=True)
    jobs = [(n, *i) for n, i in enumerate(items) if i[1] in redo or not os.path.exists(os.path.join(OUT, i[0] + '.mp3'))]
    with ProcessPoolExecutor(4) as pool:
        for text in pool.map(make, jobs, chunksize=2):
            print('made', text, flush=True)
    keep = {i[0] + '.mp3' for i in items}
    for f in os.listdir(OUT):
        if f.endswith('.mp3') and f not in keep:
            os.remove(os.path.join(OUT, f)); print('removed', f)


if __name__ == '__main__':
    main()

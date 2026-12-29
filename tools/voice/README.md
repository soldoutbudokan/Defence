# The French voice

Every French sentence and word in `app/js/data/french.js`, and every article sentence
in `app/js/data/press.js`, has one recording in
`app/audio/fr/`, about 6 KB per second. The app plays these and never uses the
browser's own speech, whose French is poor on many devices. Half the clips are a
woman's voice and half a man's. Beginner sentences are spoken more slowly.

**Which French.** Standard French, as spoken in France. No free voice with a Québec
accent was found.

**Where the voices come from.** They are computer-generated with Supertonic 3 by
Supertone Inc., preset voices 4 and 6. The model is under the OpenRAIL-M licence, which
claims no rights in the audio made with it and asks that such audio be described as
machine-generated. The app says so in Settings. The model itself is not in this
repository.

## Adding or changing a sentence

A clip's name is a hash of its text, so a changed sentence needs a new clip, and
`npm test` fails until it has one.

```
pip install sherpa-onnx numpy
python tools/voice/make.py MODEL_DIR             # makes the missing clips, removes stale ones
python tools/voice/make.py MODEL_DIR --redo "le chat"   # another take of one clip
```

`MODEL_DIR` holds the sherpa-onnx export of Supertonic 3: `duration_predictor.onnx`,
`text_encoder.onnx`, `vector_estimator.onnx`, `vocoder.onnx`, `tts.json`,
`unicode_indexer.bin` and `voice.bin`. It also needs `node` and an `ffmpeg` with
the `rubberband` filter.

Listen to each new clip, or run it through a speech recogniser: a take occasionally
comes out wrong, and another take fixes it. Where the model reads a word wrongly every
time (the sounded s of "rien de plus"), respell it in `say.json`; only the voice sees that.

## Article sentences

`app/js/data/press.js` holds sentences copied word for word from Global Voices en
Français (Creative Commons Attribution 3.0), each with its author, title and link, which
the app shows. To add one, copy it from the page, mark the missing word in brackets, and
write three wrong options that are wrong in that sentence and not only less likely.

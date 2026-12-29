// The computer player: loads the WebAssembly search and the trained networks,
// and turns what a seat can see into a choice. It is handed a view (see viewOf
// in rikken.js), so it has no way to look at a hidden card.
// How it works and how it was trained: tools/rikken/README.md

const GROUP = 64;             // weights share a scale in runs of this many
const KIND = { bid: 0, declare: 1, play: 2 };

export async function loadBrain(wasm, packed) {
  const { instance } = await WebAssembly.instantiate(wasm, {});
  const x = instance.exports; x._initialize?.();
  const size = x.brainSize() / 4, groups = Math.ceil(size / GROUP);
  if (packed.byteLength !== groups * 4 + size) throw new Error('The networks do not match this version of the player.');
  const scale = new Float32Array(packed, 0, groups), q = new Int8Array(packed, groups * 4), w = new Float32Array(x.memory.buffer, x.brain(), size);
  for (let i = 0; i < size; i++) w[i] = q[i] * scale[Math.floor(i / GROUP)];
  const io = () => new Int32Array(x.memory.buffer, x.io(), 256), reals = () => new Float32Array(x.memory.buffer, x.reals(), 128);
  x.seed((Math.random() * 2 ** 31) | 0);

  // `ms` is how long it may think; `samples` how many deals it plays each
  // option out in at most. Returns the choice and what each option looked worth,
  // in points. `wide` gives every option the same attention, for judging a
  // choice someone else makes; each then says how unsure its distance to the best is.
  function choose(kind, view, { ms = 700, samples = 240, deals = 160, wide = false } = {}) {
    const c = view.contract;
    const none = (v) => (v == null ? -1 : v);
    const key = kind === 'bid' ? 0 : c ? c.k : view.won;
    const list = [KIND[kind], view.seat, view.dealer, key, c ? c.by : kind === 'declare' ? view.seat : -1, none(c?.trump), c?.called != null && c.k !== 3 ? Math.floor(c.called / 13) : -1, none(c?.called), none(c?.partner),
      view.bids.length, view.plays.length, view.hand.length, view.faceUp.length, ...view.bids, ...view.plays, ...view.hand, ...view.faceUp];
    io().set(list); x.wide(wide ? 1 : 0);
    if (x.start() > 1 && samples > 0) {
      const t0 = performance.now();
      x.worlds(deals, samples);
      while (x.more(4)) if (performance.now() - t0 > ms) break;
    }
    const best = x.best(), o = io(), r = reals();
    return { best, tried: o[2], options: Array.from({ length: o[1] }, (_, i) => ({ id: o[3 + i], worth: r[i], looked: i < o[0], ...(wide && o[2] > 1 ? { unsure: r[64 + i] } : {}) })) };
  }
  return { choose, seed: (n) => x.seed(n) };
}
// A declaration comes back as trump * 4 + the called suit.
export const readDeclaration = (id) => ({ trump: id >> 2, suit: id & 3 });

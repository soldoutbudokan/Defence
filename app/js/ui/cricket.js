// Cricket: the BeatingAnything ball-by-ball models as a captain's game. This file moves between the way in, the
// setup, the toss and the match; the match itself is cricket-match.js and the model is everything under js/cricket/.

import { html, useState, useEffect, useStore } from './h.js';
import * as store from '../core/store.js';
import * as data from '../cricket/data.js';
import { Game, HANDS, newConfig, newSeed, readSave, clearSave, saveGame } from '../cricket/game.js';
import { Oracle } from '../cricket/oracle.js';
import { Home, Setup, Toss } from './cricket-setup.js';
import { MatchScreen } from './cricket-match.js';
import { Budget } from './app.js';

const PREFS = 'state/cricket', KEEP = 8;
const S = { screen: 'home', D: null, cfg: null, game: null, manifest: null, run: 0 };     // outlives a change of tab
const oracle = new Oracle();
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function loadManifest() {
  if (S.manifest || S.manifestAsked) return Promise.resolve(S.manifest);
  S.manifestAsked = true;
  return fetch(new URL('../../data/cricket/manifest.json', import.meta.url)).then((r) => (r.ok ? r.json() : null)).then((m) => { S.manifest = m; return m; }).catch(() => null);
}

export function CricketView({ paused, lock, day, limits }) {
  useStore();
  const [, bump] = useState(0), redraw = () => bump((n) => n + 1);
  const [busy, setBusy] = useState(null), [error, setError] = useState('');
  const [saved, setSaved] = useState(() => (S.screen === 'home' ? readSave() : null));
  const prefs = store.get(PREFS) || {};
  const setPrefs = (patch) => store.set(PREFS, { ...(store.get(PREFS) || {}), ...patch }, { delay: 1500 });
  useEffect(() => { loadManifest().then(redraw); }, []);

  const fail = (e) => { setError(`That did not load: ${(e && e.message) || e}`); setBusy(null); };
  const openMode = (id) => {
    setBusy(id); setError('');
    data.loadFormat(data.modeOf(id).fmt).then((D) => {
      S.D = D; S.cfg = newConfig(D, id, (prefs.last || {})[id]); S.screen = 'setup';
      oracle.start(D);
      setBusy(null);
    }).catch(fail);
  };
  const begin = (cfg, opening) => {
    S.game = Game.create(S.D, cfg); S.cfg = cfg; S.run++;
    if (opening) S.game.opening = { rev: S.game.rev, fc: opening };      // the count the toss was called on: the board opens on it
    saveGame(S.game);
    S.screen = 'match';
    redraw();
  };
  const start = () => {
    const cfg = S.cfg;
    setPrefs({ last: { ...(prefs.last || {}), [cfg.mode]: { A: cfg.sides.A.team, B: cfg.sides.B.team } } });
    if (cfg.toss.how === 'coin') { S.screen = 'toss'; redraw(); } else begin({ ...cfg, first: cfg.toss.how, toss: { how: 'set' } });
  };
  const resume = () => {
    const j = readSave();
    if (!j) { setSaved(null); return; }
    setBusy('resume'); setError('');
    data.loadFormat(j.cfg.fmt).then((D) => {
      S.D = D; S.game = Game.fromJSON(D, j); S.cfg = S.game.cfg; S.run++; S.screen = 'match';
      oracle.start(D);
      setBusy(null);
    }).catch((e) => {
      // a match kept by an older version of the game, or one this device has mangled: it cannot be played on
      if (/saved match|not a saved/i.test(String(e && e.message))) { clearSave(); setSaved(null); setBusy(null); setError('That match was saved on an earlier version of the game or of its models, and cannot be carried on. It has been cleared.'); } else fail(e);
    });
  };
  const keep = (game) => {
    if (!game || !game.done) return;
    const list = (store.get(PREFS) || {}).recent || [];
    if (list.some((r) => r.id === game.id)) return;
    const s = game.summary();
    setPrefs({ recent: [{ id: s.id, at: s.at, mode: s.mode, A: s.A, B: s.B, lines: s.lines.map((l) => ({ side: l.side, text: l.text, sup: l.sup })), text: s.text, ground: s.ground, winner: s.winner, user: s.user }].concat(list).slice(0, KEEP) });
  };
  const leave = () => { if (S.game) { saveGame(S.game); keep(S.game); } oracle.cancelAll(); S.screen = 'home'; setSaved(readSave()); redraw(); };
  const again = () => { keep(S.game); oracle.cancelAll(); begin({ ...S.game.cfg, id: newId() }); };
  const fresh = () => {
    const c = S.game.cfg;
    keep(S.game); oracle.cancelAll();
    S.cfg = { ...c, id: newId(), seed: newSeed(), hands: { ...HANDS }, toss: { how: c.toss.how === 'coin' ? 'coin' : c.first } };
    S.screen = 'setup'; redraw();
  };
  const forget = () => { clearSave(); setSaved(null); };

  const extra = html`<span class="ck-budget"><${Budget} lock=${lock} day=${day} limits=${limits} /></span>`;
  if (S.screen === 'match' && S.game) {
    return html`<${MatchScreen} key=${S.run} game=${S.game} oracle=${oracle} paused=${paused} prefs=${prefs} setPrefs=${setPrefs} manifest=${S.manifest} onExit=${leave} onAgain=${again} onNew=${fresh} onDone=${() => keep(S.game)} extra=${extra} />`;
  }
  if (S.screen === 'toss' && S.D && S.cfg) {
    return html`<${Toss} key=${S.cfg.id + ':' + S.cfg.seed} D=${S.D} cfg=${S.cfg} oracle=${oracle} onBack=${() => { S.screen = 'setup'; redraw(); }} onPlay=${(t, opening) => begin({ ...S.cfg, ...t }, opening)} />`;
  }
  if (S.screen === 'setup' && S.D && S.cfg) {
    return html`<${Setup} D=${S.D} cfg=${S.cfg} setCfg=${(c) => { S.cfg = c; redraw(); }} onBack=${() => { S.screen = 'home'; setSaved(readSave()); redraw(); }} onStart=${start} extra=${extra} />`;
  }
  return html`<${Home} manifest=${S.manifest} saved=${saved} recent=${prefs.recent} onMode=${openMode} onResume=${resume} onForget=${forget} busy=${busy} error=${error} extra=${extra} />`;
}

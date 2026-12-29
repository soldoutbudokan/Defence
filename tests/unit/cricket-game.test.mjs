// The cricket game around the engine: the data it is set up from, a captain's match from toss to result, and what the
// page is given to show.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Match, NC } from '../../app/js/cricket/engine.js';
import * as data from '../../app/js/cricket/data.js';
import * as G from '../../app/js/cricket/game.js';
import * as V from '../../app/js/cricket/view.js';
import { explain } from '../../app/js/cricket/explain.js';
import { rollOnce, newTally, summarise } from '../../app/js/cricket/forecast.js';

const read = (f) => JSON.parse(readFileSync(new URL(`../../app/data/cricket/${f}`, import.meta.url), 'utf8'));
const DS = {};
const load = (fmt) => DS[fmt] || (DS[fmt] = data.assemble(fmt, read(`${fmt}.game.json`), read(`${fmt}.params.json`)));
let lcg = 99;
const rnd = (n) => { lcg = (Math.imul(lcg, 1103515245) + 12345) >>> 0; return (lcg >>> 8) % n; };
const clean = (s, what) => { assert.equal(typeof s, 'string', what); assert.ok(!/undefined|NaN|null|\[object/.test(s), `${what}: "${s}"`); return s; };

test('every mode has sides, grounds and a level to play at', () => {
  for (const mode of data.MODES) {
    const D = load(mode.fmt);
    assert.equal(data.modeGap(D, mode.id), '', mode.id);
    const teams = data.teamsFor(D, mode.id);
    assert.ok(teams.length >= 10, `${mode.id}: ${teams.length} sides`);
    assert.ok(data.groundsFor(D, teams[0], teams[1]).length >= 70);
    if (mode.fmt === 't20') { const e = data.envChoices(D, mode.id); assert.ok(e.list.length > 5 && e.list.some((x) => x.key === e.dflt)); for (const x of e.list) assert.ok(D.raw.env[x.key], x.key); }
    for (const t of teams) for (const c of data.lineupChoices(D, t)) {
      const L = G.lineupFor(D, mode.id, t, c.key);
      assert.equal(new Set(L.order).size, 11, `${mode.id} ${t.name} ${c.key}: eleven different men`);
      assert.equal(data.planGap(D, L.plan), '', `${mode.id} ${t.name} ${c.key}: ${data.planGap(D, L.plan)}`);
      for (const id of L.order.concat(L.plan.map((x) => x.id))) { assert.ok(D.players[id], `${t.name}: no record of ${id}`); clean(data.surname(D, id), 'surname'); }
      if (mode.fmt === 't20' && !data.compOf(D, mode.id).impact) assert.equal(L.impact, null, 'no Impact Player outside the IPL');
      if (!L.impact) for (const x of L.plan) assert.ok(L.order.includes(x.id), `${mode.id} ${t.name}: ${data.playerName(D, x.id)} bowls but is not in the eleven`);
    }
  }
});

test('the bowling plan laid for an eleven is the plan the pipeline lays', () => {
  // the game file keeps each man's usual overs to three places, so a rebuilt figure can sit one rounding step from the published one
  const STEP = { t20: 0, odi: 0.1001, test: 0.5001 };
  for (const fmt of ['t20', 'odi', 'test']) {
    const D = load(fmt), keys = data.FORMAT[fmt].planKeys;
    let n = 0, exact = 0;
    for (const t of D.game.teams.filter((x) => !x.picked)) for (const key of Object.keys(t.lineups)) {
      const L = data.lineupOf(D, t, key), plan = data.autoPlan(D, t, L.order, L.impact).plan, where = `${fmt} ${t.name} ${key}`;
      assert.deepEqual(plan.map((x) => x.id).sort(), L.plan.map((x) => x.id).sort(), `${where}: the same men`);
      let far = 0;
      for (const x of L.plan) { const y = plan.find((q) => q.id === x.id); for (const k of keys) far = Math.max(far, Math.abs(x[k] - y[k])); }
      assert.ok(far <= STEP[fmt], `${where}: ${far.toFixed(3)} from the published plan`);
      n++; if (far === 0) exact++;
    }
    assert.ok(n >= 10, `${fmt}: ${n} plans`);
    if (fmt === 't20') assert.equal(exact, n, 'every IPL plan to the last figure');
  }
  // an eleven with too few bowlers still gets through its overs
  const D = load('t20'), t = D.game.teams[0], L = data.lineupOf(D, t, 'default'), batters = t.squad.filter((s) => !s.use || s.use[0] + s.use[1] + s.use[2] < 0.2).map((s) => s.id).slice(0, 9);
  const xi = batters.concat(L.order.filter((id) => !batters.includes(id))).slice(0, 11), { plan, filled } = data.autoPlan(D, t, xi, null);
  assert.equal(data.planGap(D, plan), ''); assert.ok(filled.length > 0);
});

test('a rebuilt league level gives the runs and wickets the model publishes for that league', () => {
  const D = load('t20'), comp = data.compOf(D, 'league'), ipl = D.game.teams.filter((t) => t.comp === 'IPL');
  const run = (env) => {
    let runs = 0, legal = 0, wk = 0;
    for (let seed = 1; seed <= 240; seed++) {
      const a = ipl[seed % ipl.length], b = ipl[(seed * 3 + 1) % ipl.length];
      if (a === b) continue;
      const side = (t) => ({ name: t.name, order: t.lineups.default.order, plan: t.lineups.default.plan });
      const m = new Match(D.P, { A: side(a), B: side(b), first: 'A', seed, venue: null, env }).start();
      while (!m.done) m.ball();
      for (const I of m.innings) if (!I.sup) { runs += I.score; legal += I.legal; wk += I.bWk.reduce((x, y) => x + y, 0); }
    }
    return [6 * runs / legal, 100 * wk / legal];
  };
  const base = run(D.game.rebuilt.base);
  for (const key of ['BBL|2026/27', 'SMA|2026/27', 'IPT|2026']) {
    const e = comp.envs.find((x) => x.key === key), got = run(key);
    assert.ok(e && e.approx && D.raw.env_rebuilt[key], key);
    const wantR = e.rpo / D.game.rebuilt.ipl[0], wantW = e.wkt / D.game.rebuilt.ipl[1];
    // whole matches are not the reference sample (a slower league faces more balls with wickets in hand), so the match-level ratio is only close
    assert.ok(Math.abs(got[0] / base[0] - wantR) < 0.035, `${key}: runs an over ${(got[0] / base[0]).toFixed(3)} against ${wantR.toFixed(3)}`);
    assert.ok(Math.abs(got[1] / base[1] - wantW) < 0.07, `${key}: wickets ${(got[1] / base[1]).toFixed(3)} against ${wantW.toFixed(3)}`);
    assert.ok(Math.abs(e.check[0] - wantR) < 0.004 && Math.abs(e.check[1] - wantW) < 0.004, `${key}: the build's own check`);
  }
});

function playThrough(mode, seed, user) {
  const D = load(mode.fmt);
  let cfg = G.newConfig(D, mode.id);
  const teams = data.teamsFor(D, mode.id);
  cfg = G.setTeam(D, cfg, 'A', teams[seed % teams.length].name);
  cfg = G.setTeam(D, cfg, 'B', teams[(seed * 3 + 1) % teams.length === seed % teams.length ? (seed + 1) % teams.length : (seed * 3 + 1) % teams.length].name);
  const grounds = data.groundsFor(D, D.teams[cfg.sides.A.team], D.teams[cfg.sides.B.team]);
  cfg = G.setGround(D, cfg, seed % 4 === 0 ? {} : { venue: grounds[seed % grounds.length].id });
  cfg = { ...cfg, seed: 1000 + seed, user, first: seed % 2 ? 'A' : 'B', toss: { how: 'coin', won: 'A', chose: seed % 2 ? 'bat' : 'bowl' } };
  if (seed % 3 === 0) { const o = cfg.sides.A.lineup.order.slice(); [o[2], o[5]] = [o[5], o[2]]; cfg = G.editLineup(D, cfg, 'A', o, cfg.sides.A.lineup.impact); }
  let g = G.Game.create(D, cfg);
  const kinds = G.STEPS[mode.fmt].map((x) => x[0]).filter((k) => k !== 'match');
  let guard = 0, shown = 0, reloaded = 0;
  const seen = { batter: 0, declare: 0, odds: 0 };
  while (!g.done) {
    assert.ok(++guard < 5000, 'the match did not end');
    const m = g.match;
    if (g.need && g.need.what === 'followon') { assert.equal(typeof g.need.model, 'boolean'); g.followOn(rnd(2) === 1); continue; }
    if (g.need && g.need.what === 'declare') { assert.ok(g.need.p > 0); seen.declare++; if (rnd(2)) { assert.ok(g.declare()); } else { assert.ok(g.batOn()); assert.ok(!g.need || g.need.what !== 'declare'); } continue; }
    if (g.need && g.need.what === 'batter') {
      const sheet = g.batterSheet();
      seen.batter++;
      assert.ok(sheet.length >= 2 && sheet.filter((r) => r.isPick).length === 1 && sheet.filter((r) => r.isModel).length === 1 && sheet[0].isDue, 'the men waiting, one of them offered');
      assert.ok(sheet.find((r) => r.isPick).isModel, 'the man offered is the model\'s');
      for (const r of sheet) { clean(r.name, 'batter'); if (r.model != null) seen.odds++; }
      if (sheet[0].model != null) assert.ok(Math.abs(sheet.reduce((a, r) => a + r.model, 0) - 1) < 1e-9, 'the chances of the men waiting add up');
      if (rnd(3) === 0) assert.ok(g.setPick(sheet[rnd(sheet.length)].m));
      assert.equal(g.setPick(-1), false);
    }
    if (g.need && g.need.what === 'bowler') {
      const sheet = g.bowlerSheet(), ok = sheet.filter((r) => !r.bar);
      assert.ok(ok.length > 0); assert.ok(sheet.some((r) => r.isPick), 'a bowler is always offered');
      assert.ok(sheet.find((r) => r.isPick).isModel, 'the bowler offered is the one the model\'s captain is about to name');
      assert.ok(Math.abs(sheet.reduce((a, r) => a + r.model, 0) - 1) < 1e-9, 'the captain\'s chances add up');
      for (const r of sheet) { clean(r.state.text, 'how he stands'); if (r.usual) assert.ok(r.share >= 0 && r.share <= 1); }
      for (const r of sheet) { clean(r.name, 'bowler'); for (const v of r.vs) assert.ok(v.runs > 0 && v.runs < 4 && v.wicket > 0 && v.wicket < 0.6, `${r.name} v ${v.short}: ${v.runs} ${v.wicket}`); }
      if (rnd(3) === 0) assert.ok(g.setPick(ok[rnd(ok.length)].j));
      assert.equal(g.setPick(-1), false);
    }
    if (g.canDeclare() && m.cur.score > 250 && rnd(40) === 0) { assert.ok(g.declare()); continue; }
    // what the page would draw before the ball
    if (m.cur && m.cur.bowler >= 0 && m.cur.stk >= 0 && shown++ % 5 === 0) {
      const ex = explain(m), p = m.probs();
      assert.ok(Math.abs(V.showProbs(p).reduce((a, b) => a + b, 0) - 1) < 1e-9);
      assert.ok(ex.groups.length >= 5); for (const gr of ex.groups) { clean(gr.label, 'group'); for (const t of gr.terms) { clean(t.label, 'term'); clean(t.short, 'term in short'); assert.ok(t.short.length <= t.label.length + 2, `${t.short} | ${t.label}`); } assert.ok(Number.isFinite(gr.runs) && Number.isFinite(gr.wicket)); }
      const c = V.crease(D, m); assert.ok(c.men.length === 2 && c.men[0].settled.frac >= 0 && c.men[0].settled.frac <= 1); clean(c.phase, 'phase'); clean(c.men[0].settled.text, 'settled');
      const s = V.situation(D, m, { xray: rnd(2) === 1 }); clean(s.head, 'situation'); clean(s.tail, 'situation tail');
      const d = V.dayEffect(m); assert.ok(d && Number.isFinite(d.all.runs) && Math.abs(d.all.runs) < 2 && d.parts.length === V.DAY_PARTS.length);
    }
    const mark = g.mark(kinds[rnd(kinds.length)]);
    let steps = 0;
    for (;;) {
      const r = g.tick(mark);
      if (r.ev) {
        const { seg, x } = V.showDraw(r.ev.p, r.ev.u, r.ev.cls), w = V.showProbs(r.ev.p);
        let lo = 0; for (let i = 0; i < seg; i++) lo += w[i];
        assert.ok(x >= lo - 1e-9 && x <= lo + w[seg] + 1e-9, 'the draw lands inside the outcome it gave');
        assert.ok(V.SHOW[seg].cls.includes(r.ev.cls));
        clean(V.ballText(r.ev, mode.fmt === 'test').text, 'ball');
      }
      if (r.stop) break;
      assert.ok(++steps < 4000);
    }
    // a saved copy carries on the same
    if (!g.done && reloaded < 3 && rnd(6) === 0) {
      const kept = JSON.parse(JSON.stringify(g)), again = G.Game.fromJSON(D, kept);
      assert.equal(JSON.stringify(again.match), JSON.stringify(g.match));
      assert.equal(again.pick, g.pick); assert.equal(again.feed.length, Math.min(g.feed.length, 260));
      // it is tied to the build of the models it was played on: on any other it is refused, in words the page can show
      assert.equal(kept.build, D.game.meta.build);
      assert.throws(() => G.Game.fromJSON(D, { ...kept, build: '2001-01-01T00:00:00Z' }), /saved match/);
      assert.throws(() => G.Game.fromJSON(D, { ...kept, build: undefined }), /saved match/);
      again.snaps = g.snaps;          // forecasts still owed are not saved; the test keeps them to check the whole story
      g = again; reloaded++;
    }
  }
  return { D, g, seen };
}

test('a captain\'s match in every mode: decisions, commentary, scorecards and the story of the match', () => {
  const met = { batter: 0, declare: 0, odds: 0 };
  for (const mode of data.MODES) for (const [seed, user] of [[1, 'A'], [2, 'B'], [3, 'both'], [4, 'none']]) {
    const { D, g, seen } = playThrough(mode, seed + (mode.id.length * 7), user), m = g.match, where = `${mode.id} ${user}`;
    for (const k of Object.keys(met)) met[k] += seen[k];
    if (user === 'none') assert.equal(seen.batter, 0, 'nobody is asked anything in a match the model plays');
    assert.ok(m.done && m.result, where);
    clean(V.resultText(D, m), 'result'); clean(g.summary().text, 'summary');
    const last = g.feed[g.feed.length - 1];
    assert.equal(last.t, 'res', where); assert.equal(g.hist[g.hist.length - 1].final, true);
    assert.ok(g.feed.some((x) => x.t === 'oe') && g.feed.some((x) => x.t === 'b') && g.feed.some((x) => x.t === 'end'), where);
    for (const I of m.innings) {
      const sc = V.scorecard(D, m, I);
      assert.equal(sc.bat.reduce((a, b) => a + b.runs, 0) + sc.extras, I.score, `${where}: scorecard total`);
      assert.equal(sc.bat.length + sc.dnb.length, I.order.length);
      for (const b of sc.bat) { clean(b.name, 'batter'); clean(b.how, 'how out'); assert.ok(!b.out || b.how !== 'not out'); }
      for (const w of sc.bowl) { clean(w.name, 'bowler'); clean(w.overs, 'overs'); }
      clean(sc.label, 'innings label'); clean(sc.total, 'total');
      if (!I.sup) {
        const st = V.stands(D, m, I);
        assert.equal(st.reduce((a, s) => a + s.runs, 0), I.score, `${where}: the stands add up`);
        for (const s of st) { clean(s.a, 'stand'); clean(s.b, 'stand'); }
      }
    }
    const worms = V.worms(m), bars = V.manhattan(m);
    worms.forEach((w, i) => { const I = m.innings.filter((x) => !x.sup)[i]; assert.equal(w.pts[w.pts.length - 1].s, I.score); for (let k = 1; k < w.pts.length; k++) assert.ok(w.pts[k].o > w.pts[k - 1].o && w.pts[k].s >= w.pts[k - 1].s, `${where}: the worm runs forwards`); });
    bars.forEach((b, i) => assert.equal(b.bars.reduce((a, x) => a + x.r, 0), m.innings.filter((x) => !x.sup)[i].score));
    const h = V.hidden(m); assert.equal(h.avail != null, mode.fmt === 'test'); if (mode.fmt === 'test') assert.ok(h.avail > 0 && h.avail <= 450);
    // every man sent in is in the book once, and what the commentary says of the choices is whole
    for (const it of g.feed) {
      if (it.t === 'in') { assert.ok(it.p == null || (it.p > 0 && it.p <= 1), `${where}: ${JSON.stringify(it)}`); if (it.due != null) assert.notEqual(it.due, it.m); }
      if (it.t === 'ov') assert.ok(it.p == null || (it.p >= 0 && it.p <= 1.0000001), `${where}: ${JSON.stringify(it)}`);
    }
    // the story has a point to forecast at the start and they come in order
    assert.ok(g.snaps.length > 3 && g.snaps[0].x === 0, where);
    for (let k = 1; k < g.snaps.length; k++) assert.ok(g.snaps[k].x > g.snaps[k - 1].x, `${where}: forecast points in order`);
    const T = newTally(); rollOnce(Match.fromJSON(D.P, g.snaps[1].state), 5, false, T); g.record(g.snaps[1].x, summarise(T));
    assert.ok(g.hist.length === 2 && g.hist[0].x === g.snaps[1].x);
    for (const it of g.feed) if (it.t === 'ov' && it.model != null) assert.notEqual(it.model, it.j);
  }
  assert.ok(met.batter > 10 && met.odds > 10, `decisions met: ${JSON.stringify(met)}`);
  void NC;
});

test('the toss can be weighed both ways, and the same seed gives the same day', () => {
  const D = load('t20'), cfg = G.newConfig(D, 'ipl'), st = G.tossStates(D, cfg, 'A');
  const a = Match.fromJSON(D.P, st.A), b = Match.fromJSON(D.P, st.B);
  assert.equal(a.cur.bat, 'A'); assert.equal(b.cur.bat, 'B'); assert.equal(a.need, null);
  assert.equal(G.tossHabit(D, cfg), null, 'the T20 model has no figure for what captains do at the toss');
  const g1 = G.Game.create(D, cfg), g2 = G.Game.create(D, { ...cfg });
  assert.deepEqual(g1.match.sw, g2.match.sw);
  assert.notDeepEqual(G.Game.create(D, { ...cfg, seed: cfg.seed + 1 }).match.sw, g1.match.sw);
  // a Test: the model knows what captains who win the toss do in each country, and what having chosen is worth
  const T = load('test'), tc = G.newConfig(T, 'test'), hab = G.tossHabit(T, tc);
  assert.ok(hab.p > 0.05 && hab.p < 0.98 && typeof hab.bat === 'boolean');
  assert.deepEqual(G.tossHabit(T, tc), hab, 'the same seed makes the same call');
  const ts = G.tossStates(T, tc, 'B');
  assert.equal(Match.fromJSON(T.P, ts.A).chose, 0, 'A bat first because B, who won the toss, put them in');
  assert.equal(Match.fromJSON(T.P, ts.B).chose, 1, 'B bat first because they chose to');
  assert.equal(G.Game.create(T, { ...tc, first: 'A', toss: { how: 'coin', won: 'A', chose: 'bat' } }).match.chose, 1);
  // the user fields first by default here? either way a bowler is asked for only of the user's side
  for (const first of ['A', 'B']) { const g = G.Game.create(D, { ...cfg, first }); assert.equal(!!g.need, first === 'B'); if (g.need) assert.equal(g.need.side, 'A'); }
  const g = G.Game.create(D, { ...cfg, first: 'B' });
  g.setHands({ bowl: true }); assert.equal(g.need, null);
  g.setHands({ bowl: false });
  const mk = g.mark('over'); while (!g.tick(mk).stop) { /* to the end of the over */ }
  assert.equal(g.need.what, 'bowler');
});

test('a wicket off a ball that does not count is said, and counted', () => {
  // the models carry a small table for it: stumped or run out off a wide, run out off a no-ball
  const E = (o) => ({ cls: 5, runs: 0, batr: 0, gone: 0, ...o });
  const say = (o, isTest = false) => V.ballText(E(o), isTest);
  assert.deepEqual(say({ cls: 0, runs: 1 }), { text: 'wide', tone: 'extra', flag: 'wide' });
  assert.deepEqual(say({ cls: 0, runs: 1, gone: 1 }), { text: 'wide, and STUMPED off it', tone: 'wicket', flag: 'wide · STUMPED' });
  assert.deepEqual(say({ cls: 0, runs: 2, gone: 2 }), { text: 'wide, and they run 1, and a RUN OUT', tone: 'wicket', flag: 'wide, and they run 1 · RUN OUT' });
  assert.deepEqual(say({ cls: 1, runs: 2, batr: 1, gone: 2 }), { text: 'no-ball, 1 off the bat, and a RUN OUT. Free hit next', tone: 'wicket', flag: 'no-ball, 1 off the bat · RUN OUT' });
  assert.deepEqual(say({ cls: 1, runs: 1, gone: 2 }, true), { text: 'no-ball, and a RUN OUT', tone: 'wicket', flag: 'no-ball · RUN OUT' });
  assert.equal(say({ cls: 1, runs: 5, batr: 4 }).tone, 'bound');
  assert.equal(say({ cls: 1, runs: 5, batr: 4 }, true).text, 'no-ball, FOUR off the bat', 'one phrasing for runs off a no-ball');
  assert.deepEqual(say({ cls: 3, gone: 1 }), { text: 'OUT', tone: 'wicket', flag: 'OUT' });
  // it comes from a second draw, and the scoreboard says how rare that draw is
  for (const fmt of ['t20', 'odi', 'test']) {
    const P = load(fmt).P, lost = load(fmt).raw.extras.lost;
    assert.equal(V.secondDraw(P, E({ cls: 0, runs: 1 })), null);
    assert.equal(V.secondDraw(P, E({ cls: 3, gone: 1 })), null, 'a wicket in the main draw is no second draw');
    const st = V.secondDraw(P, E({ cls: 0, runs: 1, gone: 1 }));
    assert.equal(st.what, 'a stumping'); assert.equal(st.of, 'wide');
    assert.ok(Math.abs(st.oneIn * lost.wide[0] - 1) < 0.06, `${fmt}: 1 in ${st.oneIn} against ${lost.wide[0]}`);
    const ro = V.secondDraw(P, E({ cls: 1, runs: 1, gone: 2 }));
    assert.equal(ro.what, 'a run out'); assert.equal(ro.of, 'no-ball');
    assert.ok(Math.abs(ro.oneIn * lost.noball[1] - 1) < 0.06);
    assert.equal(V.secondDraw(P, E({ cls: 1, runs: 1, gone: 1 })), null, 'nobody is stumped off a no-ball');
  }
  // and in play: every wicket the scorebook counts is a ball whose words say so
  let offExtra = 0;
  for (const fmt of ['t20', 'odi']) {
    const D = load(fmt), mode = data.MODES.find((x) => x.fmt === fmt);
    for (let seed = 1; seed <= 60; seed++) {
      let cfg = G.newConfig(D, mode.id);
      cfg = { ...cfg, seed: 700 + seed, user: { A: false, B: false }, first: 'A', toss: { how: 'coin', won: 'A', chose: 'bat' } };
      const g = G.Game.create(D, cfg), mk = g.mark('match'), said = {};
      let guard = 0;
      while (!g.done) {
        assert.ok(++guard < 4000);
        const r = g.tick(mk), ev = r && r.ev;
        if (!ev || ev.t !== 'ball') continue;
        const k = ev.k, t = V.ballText(ev, false);
        if (ev.gone) { said[k] = (said[k] || 0) + 1; assert.equal(t.tone, 'wicket', `${fmt} ${seed}: "${t.text}"`); if (ev.cls < 2) { offExtra++; assert.match(t.text, /STUMPED|RUN OUT/); } }
        else assert.notEqual(t.tone, 'wicket');
      }
      for (const I of g.match.innings) assert.equal(said[I.k] || 0, I.wk, `${fmt} ${seed}: innings ${I.k}`);
    }
  }
  assert.ok(offExtra >= 2, `a wicket off a wide or a no-ball turned up (${offExtra})`);
});

test('the chances of each result are whole percentages that add up to 100', () => {
  let x = 7; const r = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
  for (let i = 0; i < 4000; i++) {
    const kind = i % 4, a = r(), d = kind === 0 ? 0 : kind === 1 ? r() * 0.004 : kind === 2 ? r() : r() * 0.02, A = a * (1 - d), B = (1 - a) * (1 - d);
    const sh = V.shares(kind === 3 ? { A, B, tie: d } : { A, B, draw: d });
    assert.equal(sh.n[0] + sh.n[1] + sh.n[2], 100);
    assert.equal(sh.hasMid, d >= 0.005);
    if (!sh.hasMid) assert.equal(sh.n[1], 0, 'a middle too small to show takes no share');
    for (const [v, n] of [[A, sh.n[0]], [B, sh.n[2]]]) assert.ok(Math.abs(100 * v - n) < 1.51, `${v} shown as ${n}`);
  }
  assert.deepEqual([V.shares({ A: 0.165, B: 0.835 }).A, V.shares({ A: 0.165, B: 0.835 }).B], ['17%', '83%']);
  const edge = V.shares({ A: 0.9972, B: 0.0028 });
  assert.equal(edge.A, '>99%'); assert.equal(edge.B, '<1%');
  const over = V.shares({ A: 1, B: 0, draw: 0, tie: 0 });
  assert.equal(over.A, '100%'); assert.equal(over.B, '0%');
  assert.equal(V.shares({ A: 0.6, B: 0.398, draw: 0.002 }).mid, '<1%');
});

test('a declaration is the captain\'s own call: a skip stops and asks, and only playing the match out takes it for him', () => {
  const D = load('test'), base = G.newConfig(D, 'test');
  let stopped = 0, taken = 0, top = 0;
  for (let i = 0; i < 40; i++) {
    const seed = (5000 + i * 7919) >>> 0;
    // a skip to the end of the innings: when the model's captain would call them in, it stops there and asks
    const g = G.Game.create(D, { ...base, user: 'A', first: 'A', toss: { how: 'set' }, seed });
    assert.equal(g.match.ctl.A.declare, 'manual');
    const mk = g.mark('innings'); let n = 0;
    while (!g.tick(mk).stop) assert.ok(++n < 200000);
    const I = g.match.innings[0];
    if (g.need && g.need.what === 'declare') {
      stopped++;
      assert.ok(!I.end, 'the innings is still going: nothing was declared for him');
      assert.equal(g.tick(g.mark('day')).stop, true, 'no skip goes past the question');
      assert.equal(g.need.what, 'declare');
    } else assert.ok(I.end && I.end !== 'declared', `the innings ended ${I.end} with no question asked`);
    top = Math.max(top, I.score);
    // the same match played out to its end: there the model's captain declares for him, and the book says so
    const h = G.Game.create(D, { ...base, user: 'A', first: 'A', toss: { how: 'set' }, seed });
    const all = h.mark('match'), said = new Set(); n = 0;
    // (the commentary keeps only its latest few hundred lines, so it is read as the match goes)
    for (let read = 0; ;) {
      const r = h.tick(all), F = h.feed;
      for (let q = F.length - 1; q >= 0 && F[q].id > read; q--) if (F[q].t === 'dec' && F[q].bat === 'A' && !F[q].manual && F[q].p > 0) said.add(F[q].k);
      read = F.length ? F[F.length - 1].id : read;
      if (r.stop) break;
      assert.ok(++n < 400000);
    }
    assert.ok(h.done);
    for (const J of h.match.innings) if (J.bat === 'A' && J.end === 'declared') { taken++; assert.ok(said.has(J.k), 'the commentary says whose call it was'); }
    assert.equal(h.match.ctl.A.declare, 'manual', 'the decision is his again afterwards');
  }
  assert.ok(stopped >= 3, `stopped to ask in ${stopped} of 40 first innings`);
  assert.ok(taken >= 3, `declared for him ${taken} times in 40 matches played out`);
  assert.ok(top < 1100, `largest first innings ${top}`);
  // ball by ball the decision stays with him. When the model's captain would declare he is told so, once an innings:
  // he can bat on (and is not asked again) or declare (and the book says the model's captain agreed)
  let asked = 0, batOn = 0, went = 0;
  for (let i = 0; i < 30 && !(batOn && went); i++) {
    const g = G.Game.create(D, { ...base, user: 'A', first: 'A', toss: { how: 'set' }, seed: (630601 + i * 7907) >>> 0 });
    let mine = 0;
    for (let o = 0; o < 400 && g.match.cur && g.match.cur.k === 1 && !g.match.cur.end; o++) {
      if (g.need && g.need.what === 'declare') {
        asked++; mine++;
        assert.equal(g.tick(g.mark('over')).stop, true, 'an over cannot be bowled past the question');
        assert.equal(g.need.what, 'declare'); assert.ok(g.need.p > 0 && g.need.p <= 1);
        if (!batOn) { assert.ok(g.batOn()); batOn++; assert.ok(g.feed.some((x) => x.t === 'baton' && x.k === 1)); }
        else {
          assert.ok(g.declare()); went++;
          const it = g.feed.find((x) => x.t === 'dec' && x.k === 1);
          assert.ok(it && it.manual && it.agreed && it.p > 0, JSON.stringify(it));
          assert.equal(g.match.innings[0].end, 'declared');
          break;
        }
      }
      const mk = g.mark('over'); let n = 0; while (!g.tick(mk).stop) assert.ok(++n < 40);
    }
    assert.ok(mine <= 1, `asked ${mine} times in one innings`);
    if (!mine) assert.ok(g.match.innings[0].end !== 'declared', 'nothing is declared unless he says so');
  }
  assert.ok(batOn && went, `asked ${asked} times over the matches tried`);
});

test('what the hidden day was worth is added up ball by ball, part by part, and is kept with the match', () => {
  for (const [fmt, mode] of [['t20', 'ipl'], ['odi', 'odi'], ['test', 'test']]) {
    const D = load(fmt);
    let agree = 0, judged = 0;
    for (const seed of [5, 6, 7, 8, 9, 10]) {
      const g = G.Game.create(D, { ...G.newConfig(D, mode, null), user: 'none', first: 'A', toss: { how: 'set' }, seed: seed * 104729 });
      // the first ball of each innings as a yardstick: what the match's, the side's and the innings' draws are worth on it
      const first = {};
      const mark = g.mark('match');
      for (let guard = 0; !g.done && guard < 400000; guard++) {
        const I = g.match.cur;
        if (I && !I.sup && first[I.k] == null && I.bowler >= 0) first[I.k] = V.dayEffect(g.match).parts[0].runs;
        const r = g.tick(mark); if (r.stop && g.need) g.autoDecide();
      }
      assert.ok(g.done, `${fmt} ${seed} finished`);
      const w = g.dayRows(), inns = g.match.innings.filter((I) => !I.sup);
      assert.equal(w.length, inns.length);
      w.forEach((r, i) => {
        assert.ok(r.n >= inns[i].legal && Number.isFinite(r.runs) && Number.isFinite(r.wk), `${fmt}: ${JSON.stringify(r)}`);
        assert.equal(r.parts.length, V.DAY_PARTS.length);
        clean(r.label, 'innings label');
        // each part is given its share of the whole, so the parts add up
        const sum = r.parts.reduce((a, x) => a + x[0], 0), sumW = r.parts.reduce((a, x) => a + x[1], 0);
        assert.ok(Math.abs(sum - r.runs) < 1e-6 && Math.abs(sumW - r.wk) < 1e-6, `${fmt} ${seed}: parts ${sum} against ${r.runs}`);
        // a draw that lifts scoring on the first ball of an innings goes on lifting it, and one that damps it goes on damping
        const z = first[inns[i].k];
        if (Math.abs(z) > 0.03) { judged++; if (Math.sign(z) === Math.sign(r.parts[0][0])) agree++; }
      });
      const again = G.Game.fromJSON(D, JSON.parse(JSON.stringify(g)));
      assert.deepEqual(again.dayRows(), w, `${fmt}: kept with the saved match`);
    }
    assert.ok(judged >= 4 && agree >= judged - 1, `${fmt}: the sign of the day's worth follows the draw (${agree} of ${judged})`);
  }
});

test("the model's eleven is the one its pipeline expects on the day, and in Tests it follows the ground", () => {
  const day = (iso, plus) => Date.parse(`${iso}T00:00:00Z`) + plus * 864e5;
  for (const fmt of ['odi', 'test']) {
    const D = load(fmt), fresh = D.game.freshDays;
    assert.ok(fresh > 0, `${fmt}: the export says how long a last eleven stays the expected one`);
    for (const t of D.game.teams) {
      assert.ok(t.last, `${t.name}: the day of its last match`);
      for (const country of [null, 'India', 'England', 'West Indies']) {
        // within the fresh days of its last match a side is its last eleven, with the balance of the part of the world it
        // now plays in where the export has one
        const here = country ? `default_${data.regionOf(D, country)}` : null;
        assert.equal(data.lineupKeyFor(D, t, country, day(t.last, fresh)), here && t.lineups[here] ? here : 'default', `${fmt} ${t.name} in ${country}: its last eleven while it is fresh`);
        // after them, its usual eleven, with the balance of that part of the world where the export has one
        const key = data.lineupKeyFor(D, t, country, day(t.last, fresh + 1)), there = country ? `usual_${data.regionOf(D, country)}` : null;
        assert.equal(key, there && t.lineups[there] ? there : t.lineups.usual ? 'usual' : 'default', `${fmt} ${t.name} in ${country}`);
        assert.ok(t.lineups[key], `${fmt} ${t.name}: a lineup on file`);
      }
    }
  }
  // the T20 export has no such rule: a side is the lineup published for it
  for (const t of load('t20').game.teams) assert.equal(data.lineupKeyFor(load('t20'), t, 'India', Date.now()), 'default');

  // Tests: a rebalanced eleven differs from the plain usual one only in bowlers, spin for pace or pace for spin, and says who
  const D = load('test'), kind = (id) => (D.players[id].bg === 'spin' ? 'spin' : 'pace');
  let seen = 0;
  for (const t of D.game.teams) for (const key of Object.keys(t.lineups).filter((k) => k.startsWith('usual_'))) {
    const base = (t.lineups.usual || t.lineups.default).order, L = t.lineups[key];
    const ins = L.order.filter((id) => !base.includes(id)), outs = base.filter((id) => !L.order.includes(id));
    assert.ok(ins.length >= 1 && ins.length === outs.length, `${t.name} ${key}: as many in as out`);
    assert.equal(new Set(ins.map(kind)).size, 1, `${t.name} ${key}: one kind of bowler comes in`);
    assert.equal(new Set(outs.map(kind)).size, 1, `${t.name} ${key}: one kind makes way`);
    assert.notEqual(kind(ins[0]), kind(outs[0]), `${t.name} ${key}: spin for pace, or pace for spin`);
    for (const id of ins.concat(outs)) assert.ok(L.basis.includes(D.players[id].n), `${t.name} ${key}: the basis names ${D.players[id].n}`);
    assert.match(L.basis, /^The usual eleven, rebalanced for Tests in .+, where the model expects .+ to pick about \d\.\d spinners: /);
    assert.equal(data.lineupChoices(D, t).find((c) => c.key === key).label, { usual_asia: 'Usual in Asia', usual_sena: 'Usual in SENA countries', usual_other: 'Usual elsewhere' }[key]);
    seen++;
  }
  assert.ok(seen >= 10, `${seen} rebalanced elevens in the export`);
  // the same of a last eleven that now plays in another part of the world
  let moved = 0;
  for (const t of D.game.teams) for (const key of Object.keys(t.lineups).filter((k) => k.startsWith('default_'))) {
    const base = t.lineups.default.order, L = t.lineups[key];
    const ins = L.order.filter((id) => !base.includes(id)), outs = base.filter((id) => !L.order.includes(id));
    assert.ok(ins.length >= 1 && ins.length === outs.length, `${t.name} ${key}: as many in as out`);
    assert.equal(new Set(ins.map(kind)).size, 1, `${t.name} ${key}: one kind of bowler comes in`);
    assert.notEqual(kind(ins[0]), kind(outs[0]), `${t.name} ${key}: spin for pace, or pace for spin`);
    for (const id of ins.concat(outs)) assert.ok(L.basis.includes(D.players[id].n), `${t.name} ${key}: the basis names ${D.players[id].n}`);
    assert.match(L.basis, /^The most recent eleven \(\d+ \w+ \d{4}, in .+\), rebalanced for Tests in .+, where the model expects .+ to pick about \d\.\d spinners: /);
    assert.equal(data.lineupChoices(D, t).find((c) => c.key === key).label, { default_asia: 'Latest, rebalanced in Asia', default_sena: 'Latest, rebalanced in SENA countries', default_other: 'Latest, rebalanced elsewhere' }[key]);
    moved++;
  }
  assert.ok(moved >= 8, `${moved} last elevens rebalanced for another part of the world`);

  // setting a match up: the model's pick follows the ground; a captain's own choice, or a changed eleven, stays
  const t = D.game.teams.find((x) => x.lineups.usual_asia && x.lineups.usual), late = day(t.last, 400);
  const asia = D.game.venues.find((v) => data.regionOf(D, v.country) === 'asia'), sena = D.game.venues.find((v) => data.regionOf(D, v.country) === 'sena');
  const wantAt = (v) => data.lineupKeyFor(D, t, v.country, late);
  let cfg = G.newConfig(D, 'test');
  cfg = G.setGround(D, cfg, { venue: asia.id }, late);
  cfg = G.setTeam(D, cfg, 'A', t.name, late);
  assert.equal(cfg.sides.A.lineup.key, 'usual_asia'); assert.equal(cfg.sides.A.lineup.auto, true);
  cfg = G.setGround(D, cfg, { venue: sena.id }, late);
  assert.equal(cfg.sides.A.lineup.key, wantAt(sena), 'the eleven moved with the ground'); assert.notEqual(cfg.sides.A.lineup.key, 'usual_asia');
  assert.equal(G.expectedKey(D, cfg, 'A', late), wantAt(sena));
  const mine = G.setLineup(D, cfg, 'A', 'default', late);                               // the captain asks for the latest eleven
  assert.equal(mine.sides.A.lineup.auto, undefined);
  assert.equal(G.setGround(D, mine, { venue: asia.id }, late).sides.A.lineup.key, 'default', "a captain's choice stays where the ground changes");
  const back = G.setLineup(D, cfg, 'A', wantAt(sena), late);                            // choosing the model's pick keeps it the model's
  assert.equal(back.sides.A.lineup.auto, true);
  assert.equal(G.setGround(D, back, { venue: asia.id }, late).sides.A.lineup.key, 'usual_asia');
  const o = cfg.sides.A.lineup.order.slice(); [o[0], o[1]] = [o[1], o[0]];
  const edited = G.editLineup(D, cfg, 'A', o, null);
  assert.deepEqual(G.setGround(D, edited, { venue: asia.id }, late).sides.A.lineup.order, o, 'a changed eleven stays as the captain left it');
  // and the match that is built plays the eleven on show
  const g = G.Game.create(D, { ...G.setGround(D, cfg, { venue: asia.id }, late), user: 'none', toss: { how: 'set' }, first: 'A' });
  assert.deepEqual(g.match.sides.A.ids.slice(0, 11), t.lineups.usual_asia.order);
});

test('the scorebook is written as a scorer writes it', async () => {
  const { symbol } = await import('../../app/js/cricket/engine.js');
  // a figure before wd or nb is every run off that ball
  assert.deepEqual([symbol(0, 1, 0, 0), symbol(0, 2, 0, 0), symbol(0, 5, 0, 0), symbol(0, 1, 0, 1)], ['wd', '2wd', '5wd', 'wdW']);
  assert.deepEqual([symbol(1, 1, 0, 0), symbol(1, 2, 1, 0), symbol(1, 5, 4, 0), symbol(1, 7, 6, 0), symbol(1, 2, 1, 2)], ['nb', '2nb', '5nb', '7nb', '2nbW']);
  // the last ball of the 56th over is 55.6
  assert.deepEqual([1, 6, 7, 336, 337].map(V.ballAt), ['0.1', '0.6', '1.1', '55.6', '56.1']);
  let lastBall = 0, offBook = 0, stands = 0, nbStands = 0;
  for (const [fmt, mode, n] of [['t20', 'ipl', 40], ['odi', 'odi', 12], ['test', 'test', 6]]) {
    const D = load(fmt);
    for (let i = 0; i < n; i++) {
      const g = G.Game.create(D, { ...G.newConfig(D, mode), user: 'none', toss: { how: 'set' }, first: i % 2 ? 'A' : 'B', seed: 7100 + i * 13 });
      const mk = g.mark('match'), said = new Map();
      while (!g.done) { const r = g.tick(mk); if (r.ev && r.ev.t === 'ball' && r.ev.gone) said.set(`${r.ev.k}:${r.ev.wk}`, r.ev); if (g.need) g.commit(); }
      for (const I of g.match.innings) {
        const sc = V.scorecard(D, g.match, I), where = `${fmt} ${i} innings ${I.k}`;
        // every wicket is written on the ball it fell on, never on ".0"
        sc.fow.forEach((f, w) => {
          const ev = said.get(`${I.k}:${w + 1}`), [o, b] = f.overs.split('.').map(Number);
          assert.ok(b >= 1 && b <= 6, `${where}: fall of wicket at ${f.overs}`);
          assert.equal(f.overs, `${ev.o}.${ev.legal ? ev.n : ev.n + 1}`, `${where}: the feed and the card agree on the ball`);
          if (b === 6) lastBall++; if (!ev.legal) offBook++;
          void o;
        });
        // a stand's balls are the balls its two men faced: together they are every ball the side faced
        const st = V.stands(D, g.match, I), faced = I.bf.reduce((a, x) => a + x, 0);
        assert.equal(st.reduce((a, x) => a + x.balls, 0), faced, `${where}: the stands hold every ball faced`);
        assert.equal(faced, I.legal + I.exNb, `${where}: balls faced are the legal ones and the no-balls`);
        assert.equal(st.reduce((a, x) => a + x.runs, 0), I.score, `${where}: and every run`);
        stands += st.length; if (I.exNb) nbStands++;
        // the bowlers' wides and no-balls are the innings' own
        assert.equal(sc.bowl.reduce((a, b) => a + b.wd, 0), I.exW, `${where}: wides by bowler`);
        assert.equal(sc.bowl.reduce((a, b) => a + b.nb, 0), I.exNb, `${where}: no-balls by bowler`);
        // an opener left not out when the side is bowled out has carried his bat
        for (const b of sc.bat) assert.equal(/carried his bat/.test(b.how), !b.out && !I.sup && I.wk >= I.allOut && (b.m === I.came[0] || b.m === I.came[1]), `${where}: ${b.name}`);
        assert.equal(sc.allOut, I.wk >= I.allOut);
      }
      // the feed never writes ten wickets as a score
      for (const it of g.feed) if (it.t === 'b' && it.gone) assert.equal(!!it.ao, it.w >= g.match.innings[it.k - 1].allOut, 'all out is said as all out');
    }
  }
  assert.ok(lastBall >= 10 && stands > 500 && nbStands >= 5, `${lastBall} wickets on a last ball, ${stands} stands, ${nbStands} innings with a no-ball, ${offBook} wickets off a ball that did not count`);
});

test('one moment has one forecast: the toss, the scoreboard and the story count the same futures', async () => {
  const { Roller } = await import('../../app/js/cricket/forecast.js');
  for (const [fmt, mode] of [['t20', 'ipl'], ['odi', 'odi'], ['test', 'test']]) {
    const D = load(fmt);
    for (const user of ['A', 'B', 'both', 'none']) {
      const cfg = { ...G.newConfig(D, mode), user, seed: 90210 }, st = G.tossStates(D, cfg, 'B');
      for (const first of ['A', 'B']) {
        // the way round weighed at the toss is the match exactly as the game begins it
        const g = G.Game.create(D, { ...cfg, first, toss: { how: 'coin', won: 'B', chose: first === 'B' ? 'bat' : 'bowl' } });
        assert.deepEqual(JSON.parse(JSON.stringify(g.match.snapshot())), JSON.parse(JSON.stringify(st[first])), `${fmt} ${user} ${first}: the toss weighs the match the game begins`);
        // so the same seed counts the same futures: the figure under the choice is the figure the board opens on
        if (user === 'A' && first === 'A') {
          const count = (state) => { const T = newTally(), m = Match.fromJSON(D.P, state); for (let i = 0; i < 40; i++) rollOnce(m, G.forecastSeed(cfg.seed, 0) + i, false, T); return summarise(T); };
          const a = count(st[first]), b = count(g.match.snapshot());
          assert.deepEqual([a.A, a.B, a.draw, a.score.mean], [b.A, b.B, b.draw, b.score.mean], `${fmt}: the same count`);
        }
      }
    }
    // the story's point for a moment is the scoreboard's finished forecast of it
    const g = G.Game.create(D, { ...G.newConfig(D, mode), user: 'none', toss: { how: 'set' }, first: 'A', seed: 31337 });
    assert.equal(g.snaps.length, 1); assert.equal(g.nextSnap(), null, 'the moment on the board is left to the board');
    const live = { A: 0.61, B: 0.37, draw: 0.02, tie: 0, n: G.FUTURES.live[fmt] };
    assert.equal(g.noteLive(live), true);
    assert.equal(g.snaps.length, 0); assert.deepEqual([g.hist[0].x, g.hist[0].A, g.hist[0].n], [0, 0.61, G.FUTURES.live[fmt]]);
    // a smaller count of the same moment never replaces it
    g.record(0, { A: 0.5, B: 0.5, draw: 0, tie: 0, n: G.FUTURES.story[fmt] });
    assert.equal(g.hist[0].A, 0.61);
    // in the middle of an over there is no point of the story to take a forecast
    const mk = g.mark('ball'); g.tick(mk); if (g.need) g.commit();
    assert.equal(g.noteLive(live), false);
    assert.equal(g.hist.length, 1);
    // on to the next point: its snapshot waits while the board is on it, and is worked out behind once play moves on
    const over = g.mark(fmt === 'test' ? 'overs10' : 'overs5'); while (!g.done && !g.tick(over).stop) if (g.need) g.commit();
    const here = g.clock(), mine = g.snaps.filter((q) => q.x === here);
    if (mine.length) { assert.notEqual(g.nextSnap(), mine[0]); assert.equal(g.noteLive({ ...live, A: 0.7 }), true); assert.equal(g.hist.find((h) => h.x === here).A, 0.7); assert.ok(!g.snaps.some((q) => q.x === here)); }
    assert.ok(g.snaps.every((q) => q.x < here), 'what is left is behind the play');
    if (g.snaps.length) assert.equal(g.nextSnap(), g.snaps[0]);
  }
  assert.equal(G.forecastSeed(7, 0), G.forecastSeed(7, 0)); assert.notEqual(G.forecastSeed(7, 0), G.forecastSeed(7, 6));
  assert.ok(Math.abs(G.noiseOf(0.5, 1000) - 0.031) < 0.001 && G.noiseOf(0.5, 0) === 0);
  // two forecasts asked together are counted side by side, so neither waits for the other to finish
  const D = load('t20'), st = G.tossStates(D, { ...G.newConfig(D, 'ipl'), seed: 5 }, 'A'), seen = [];
  let t = 0;
  const R = new Roller((msg) => seen.push([msg.id, msg.n, !!msg.done]), { slice: 1, now: () => (t += 100), pause: () => Promise.resolve() });      // a clock that makes every turn one future long, and reports each
  R.add({ id: 'a', match: Match.fromJSON(D.P, st.A), n: 12, seed: 1, xray: false, prio: 6 });
  R.add({ id: 'b', match: Match.fromJSON(D.P, st.B), n: 12, seed: 1, xray: false, prio: 6 });
  await new Promise((r) => { const wait = () => (R.running ? setTimeout(wait, 5) : r()); wait(); });
  const doneAt = (id) => seen.findIndex((x) => x[0] === id && x[2]);
  assert.ok(doneAt('a') >= 0 && doneAt('b') >= 0);
  const before = seen.slice(0, Math.min(doneAt('a'), doneAt('b')));
  assert.ok(before.some((x) => x[0] === 'a') && before.some((x) => x[0] === 'b'), `both were on the way before either finished: ${JSON.stringify(seen.slice(0, 8))}`);
  const at = { a: 0, b: 0 };
  for (const [id, n] of seen) { at[id] = n; assert.ok(Math.abs(at.a - at.b) <= 1, `never more than a future apart: ${JSON.stringify(at)}`); }
});

test('a man has one short name, the one he goes by, and no family name stands alone where it would not say who', () => {
  const D = load('t20'), by = new Map(Object.entries(D.players).map(([id, p]) => [p.n, id])), short = (n) => data.surname(D, by.get(n));
  const want = { 'JJ Bumrah': 'Bumrah', 'V Kohli': 'Kohli', 'Shubman Gill': 'Gill', 'Mohammed Siraj': 'Siraj', 'Kuldeep Yadav': 'Kuldeep', 'Arshdeep Singh': 'Arshdeep', 'Washington Sundar': 'Washington',
    'Rashid Khan': 'Rashid', 'RG Sharma': 'Rohit', 'AR Patel': 'Axar', 'Akash Deep': 'Akash Deep', 'M Shahrukh Khan': 'Shahrukh', 'B Sai Sudharsan': 'Sudharsan', 'Waseem Muhammad': 'Waseem', 'Shakib Al Hasan': 'Shakib',
    'HE van der Dussen': 'van der Dussen', 'Mohammad Nabi': 'Nabi', 'Mahmudullah': 'Mahmudullah' };
  for (const [n, s] of Object.entries(want)) { assert.ok(by.has(n), `${n} is in the data`); assert.equal(short(n), s, n); }
  const shared = /^(Khan|Singh|Sharma|Ali|Islam|Kumar|Ahmed|Ahmad|Hasan|Hassan|Hossain|Hussain|Rahman|Shah|Yadav|Patel|Das|Deep|Sundar|Haque|Raza|Chowdhury|Malik|Rana)$/;
  for (const fmt of ['t20', 'odi', 'test']) {
    const F = load(fmt);
    for (const id of Object.keys(F.players)) {
      const s = data.surname(F, id), n = data.playerName(F, id);
      assert.ok(s && !shared.test(s), `${fmt}: ${n} is cut to "${s}"`);
      assert.ok(n.includes(s) || /^[A-Z][a-z]+$/.test(s), `${fmt}: "${s}" for ${n} is his own name or the one he goes by`);
    }
    // men named together never share a short name
    for (const t of F.game.teams) for (const L of Object.values(t.lineups)) {
      const nm = data.shortNames(F, L.order);
      assert.equal(new Set(L.order.map((id) => nm.get(id))).size, L.order.length, `${fmt} ${t.name}: ${L.order.map((id) => nm.get(id)).join(', ')}`);
    }
  }
});

test('each model\'s report card opens on its scores in one plain sentence', async () => {
  const { verdictOf, PUBLISHED } = await import('../../app/js/ui/cricket-report.js');
  const man = read('manifest.json'), v = (f) => verdictOf(man.formats[f].card);
  for (const f of ['t20', 'odi', 'test']) {
    const c = man.formats[f].card, s = c.scores, got = v(f);
    clean(got.text, f); clean(got.short, f);
    assert.ok(got.text.includes(s.model.toFixed(3)) && got.text.includes(String(c.n)), got.text);
    // the sentence says what the scores say, whichever way they fall on the next build
    assert.equal(/no better than a coin/.test(got.text), s.model > s.coin - 0.003, got.text);
    if (s.model <= s.coin - 0.003) { assert.equal(/did better still/.test(got.text), s.model > s.elo + 0.003, got.text); assert.equal(/did better than a results-only/.test(got.text), s.model < s.elo - 0.003, got.text); }
  }
  assert.match(v('t20').text, /IPL matches/);
  assert.equal(verdictOf(null), null);
  // the note's figures read back in plain words, and written as the rest of the game writes figures
  const { plainWords, typo } = await import('../../app/js/ui/cricket-report.js');
  assert.equal(plainWords(man.formats.t20.card), null, 'the IPL note has neither line');
  const od = plainWords(man.formats.odi.card), te = plainWords(man.formats.test.card);
  assert.ok(od.length === 2 && /about as sure as they should be/.test(od[0]) && /neither weight can be mistaken for none/.test(od[1]), od.join(' | '));
  assert.ok(te.length === 2 && /too sure of themselves/.test(te[0]) && /turns a quoted 90% into 8\d%/.test(te[0]) && /cannot be told from none\. On these matches it is not shown to add anything/.test(te[1]), te.join(' | '));
  assert.equal(typo('fell inside the quoted 5-95% range and 47.7% inside the 25-75% range; difference -0.004 [-0.011, +0.004], (-0.003 on 509)'), 'fell inside the quoted 5–95% range and 47.7% inside the 25–75% range; difference −0.004 [−0.011, +0.004], (−0.003 on 509)');
  assert.equal(typo('one-day cricket, 2019-2026, day-night'), 'one-day cricket, 2019-2026, day-night', 'words and years are left alone');
  // the one score for a ball: every card has it, and it is the old model's less the gain
  for (const f of ['t20', 'odi', 'test']) {
    const b = man.formats[f].card.ball;
    assert.ok(b && b.n > 100000 && b.model < b.old && Math.abs(b.model - b.old - b.diff) < 0.00011 && b.hi < 0, `${f}: ${JSON.stringify(b)}`);
  }
  assert.ok(PUBLISHED.test && PUBLISHED.odi && !PUBLISHED.t20, 'only the international prices are blended with Elo');
});

test('figures on the page add up as written', async () => {
  // largest remainders: every row comes to its total, and no figure is more than a unit from its own value
  let seed = 7;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
  for (let t = 0; t < 400; t++) {
    const n = 2 + Math.floor(rnd() * 9), unit = [1, 0.1, 0.01, 0.001][t % 4], signed = t % 3 === 0;
    const vals = Array.from({ length: n }, () => (signed ? rnd() - 0.5 : rnd()) * unit * 300);
    const u = V.apportion(vals, unit), sum = vals.reduce((a, b) => a + b, 0);
    assert.equal(u.reduce((a, b) => a + b, 0), Math.round(sum / unit));
    assert.ok(u.every((x, i) => Number.isInteger(x) && Math.abs(x - vals[i] / unit) < 1 + 1e-6), `${vals} -> ${u}`);
  }
  assert.deepEqual(V.apportion([-4.6, 3.4, -5.3, 10.4], 1), [-4, 3, -5, 10]);
  assert.deepEqual(V.apportion([1 / 3, 1 / 3, 1 / 3], 0.001, 1), [334, 333, 333]);
  // the strip: eight figures to one decimal that come to 100.0, and the two compound bands split into parts that come to the band
  for (const fmt of ['t20', 'odi', 'test']) {
    const D = load(fmt), cfg = G.newConfig(D, fmt === 't20' ? 'ipl' : fmt);
    const g = G.Game.create(D, { ...cfg, id: `fig-${fmt}`, user: 'none', first: 'A', toss: { how: 'set' }, seed: 99 }), mk = g.mark('innings');
    let balls = 0;
    for (let i = 0; i < 400 && balls < 150; i++) {
      const r = g.tick(mk), e = r.ev;
      if (e && e.t === 'ball') {
        balls++;
        const p8 = V.showProbs(e.p), fig = V.bandFigures(p8);
        assert.equal(fig.reduce((a, x) => a + x.u, 0), 1000);
        assert.ok(fig.every((x, i) => Math.abs(x.u - 1000 * p8[i]) < 1 + 1e-6 && (x.u > 0 ? x.t === (x.u / 10).toFixed(1) : (p8[i] > 0 ? x.t === '<0.1' : x.t === '0.0'))), JSON.stringify(fig));
        const split = V.bandSplit(e.p, fig);
        assert.deepEqual(split.map((b) => [b.key, b.parts.length]), [['wkt', 2], ['ext', 3]]);
        for (const b of split) {
          const tot = b.parts.reduce((a, x) => a + (x.t === '<0.1' ? 0 : Math.round(10 * Number(x.t))), 0);
          assert.equal(tot, fig[b.key === 'wkt' ? 6 : 7].u, `${b.label} ${b.t} = ${b.parts.map((x) => x.t).join(' + ')}`);
        }
      }
      if (r.stop) break;
    }
    assert.ok(balls >= 100);
    // the hidden draws: each innings' parts are written to come to the figure above them
    for (const r of g.dayRows()) assert.equal(V.apportion(r.parts.map((x) => x[0]), 1, Math.round(r.runs)).reduce((a, b) => a + b, 0), Math.round(r.runs));
    // a ball that does not count can cost a wicket: about one in so many, from the model's own table
    const lost = V.lostOdds(D.P);
    assert.ok(lost && lost.wide > 100 && lost.noball > 100, JSON.stringify(lost));
    assert.ok(Math.abs(1 / lost.noball - (D.P.lost[1][0] + D.P.lost[1][1])) < 0.15 * (D.P.lost[1][0] + D.P.lost[1][1]));
  }
});

test("the captain's men: the model's pick until he chooses, the attack in the order he would use it, and the men to come", () => {
  for (const [fmt, mode] of [['t20', 'ipl'], ['odi', 'odi'], ['test', 'test']]) {
    const D = load(fmt), cfg = G.newConfig(D, mode);
    // the captain's side bowls first
    const g = G.Game.create(D, { ...cfg, id: `men-${fmt}`, user: 'A', first: 'B', toss: { how: 'set' }, seed: 31 }), m = g.match;
    assert.equal(m.need.what, 'bowler', fmt);
    assert.equal(g.picked, false, `${fmt}: nobody has chosen yet`);
    const attack = () => g.bowlerSheet().filter((r) => r.usual || r.started || r.isPick);
    let rows = attack();
    assert.ok(rows.length >= 4 && rows.length <= 9, `${fmt}: ${rows.length} men in the attack`);
    assert.deepEqual(rows.map((r) => r.model), rows.map((r) => r.model).slice().sort((a, b) => b - a), `${fmt}: likeliest first before a ball is bowled`);
    assert.equal(rows.filter((r) => r.isModel).length, 1);
    assert.equal(rows.find((r) => r.isPick).j, m.need.model, `${fmt}: the man on offer is the model captain's own draw`);
    assert.equal(g.bowlerSheet().reduce((a, r) => a + (parseInt(r.pct, 10) || 0), 0), 100, `${fmt}: the odds add up as written`);
    assert.ok(rows.every((r) => !r.on), `${fmt}: nobody is bowling yet`);
    // he chooses another man: the pick is his own from then on, and is kept with the match
    const other = rows.find((r) => !r.isPick && !r.bar);
    assert.equal(g.setPick(other.j), true);
    assert.equal(g.picked, true);
    assert.equal(G.Game.fromJSON(D, JSON.parse(JSON.stringify(g))).picked, true, `${fmt}: kept with the saved match`);
    g.commit();
    assert.equal(m.cur.bowler, other.j);
    // the over under way: he is marked as the man bowling, and the men to come are the other side's order
    rows = attack();
    assert.deepEqual(rows.filter((r) => r.on).map((r) => r.j), [other.j]);
    assert.equal(rows[0].j, other.j, `${fmt}: the men who have bowled lead the list`);
    const come = g.toCome();
    assert.deepEqual(come.map((r) => r.m), m.waiting());
    assert.ok(come.length >= 8 && come[0].isDue && come.slice(1).every((r) => !r.isDue) && come.every((r) => r.model == null && !r.isPick && clean(r.short, 'name')));
    assert.deepEqual(g.batterSheet().map((r) => r.m), come.map((r) => r.m), `${fmt}: with no wicket down the sheet is the men to come`);
    // the over is bowled; a wicket on the way may ask for a batter, which the model's captain answers here
    const mk = g.mark('over');
    for (let i = 0; i < 60; i++) { if (m.need && m.need.what === 'bowler') break; if (m.need) g.autoDecide(); else if (g.tick(mk).stop) break; }
    for (let i = 0; i < 20 && !(m.need && m.need.what === 'bowler'); i++) { if (m.need) g.autoDecide(); else g.tick(g.mark('ball')); }
    assert.equal(m.need.what, 'bowler', `${fmt}: the next over is asked for`);
    assert.equal(g.picked, false, `${fmt}: a new choice starts from the model's own pick again`);
    rows = attack();
    assert.equal(rows[0].j, other.j);
    assert.equal(rows[0].bar, 'bowled the last over');
    assert.equal(rows[0].pct, '', `${fmt}: no odds for a man who cannot bowl`);
    const rest = rows.slice(1).filter((r) => !r.started);
    assert.deepEqual(rest.map((r) => r.model), rest.map((r) => r.model).slice().sort((a, b) => b - a), `${fmt}: the rest by the captain's odds`);
    assert.equal(g.bowlerSheet().reduce((a, r) => a + (parseInt(r.pct, 10) || 0), 0), 100);
  }
});

test('a result is said in full on the scoreboard and in brief in the title line', () => {
  for (const [fmt, mode] of [['t20', 'ipl'], ['odi', 'odi'], ['test', 'test']]) {
    const D = load(fmt), cfg = G.newConfig(D, mode);
    for (let s = 0; s < 6; s++) {
      const g = G.Game.create(D, { ...cfg, id: `res-${fmt}-${s}`, user: 'none', first: s % 2 ? 'A' : 'B', toss: { how: 'set' }, seed: 500 + s }), mk = g.mark('match');
      for (let i = 0; i < 6000 && !g.done; i++) g.tick(mk);
      assert.ok(g.done, `${fmt} ${s}: the match ends`);
      const full = clean(V.resultText(D, g.match), 'result'), brief = clean(V.resultText(D, g.match, true), 'brief result');
      assert.ok(brief.length <= full.length && brief.length <= 44, `${fmt} ${s}: "${brief}"`);
      const w = g.match.result && g.match.result.winner;
      if (w === 'A' || w === 'B') {
        const t = V.teamOf(D, g.match, w);
        assert.ok(brief.includes(t.short) && full.includes(t.name), `${fmt} ${s}: "${brief}" / "${full}"`);
        assert.match(brief, / won by (an innings and )?\d+( runs?| wickets?)?$|won the super over$/);
      }
    }
  }
});

test('the Why ledger: the hidden draws come last, and each draw has a share of their row', () => {
  for (const [fmt, mode] of [['t20', 'ipl'], ['odi', 'odi'], ['test', 'test']]) {
    const D = load(fmt), cfg = G.newConfig(D, mode);
    const g = G.Game.create(D, { ...cfg, id: `led-${fmt}`, user: 'none', first: 'A', toss: { how: 'set' }, seed: 77 }), m = g.match, mk = g.mark('innings');
    let seen = 0, proxy = 0;
    for (let i = 0; i < 900 && seen < 60; i++) {
      const I = m.cur;
      if (I && !I.end && !m.need && I.stk >= 0 && I.bowler >= 0 && i % 3 === 0) {
        const ex = explain(m, I.stk, I.bowler), sh = ex.share(), at = ex.groups.findIndex((x) => x.group === 'day');
        assert.ok(at >= 0, `${fmt}: every ball has hidden draws`);
        // the rows come to the gap between the start and the ball
        const sum = (k) => sh.reduce((a, x) => a + (x ? x[k] : 0), 0);
        assert.ok(Math.abs(ex.start.runs + sum('runs') - ex.now.runs) < 1e-9 && Math.abs(ex.start.wicket + sum('wicket') - ex.now.wicket) < 1e-9, `${fmt}: the ledger adds up`);
        // the hidden row is the ball against the same ball with no hidden draws: what the game counts as the day's worth
        const w = V.dayWorth(D.P, ex.probs, ex.terms.filter((t) => t.group === 'day').map((t) => t.v));
        assert.ok(Math.abs(w.all.runs - sh[at].runs) < 1e-9 && Math.abs(w.all.wicket - sh[at].wicket) < 1e-9, `${fmt}: ${w.all.runs} against ${sh[at].runs}`);
        // each draw's share: they come to the row, and as written they come to the row as written
        const ds = V.drawShares(D.P, ex), L = V.ledgerRows(ex);
        assert.ok(Math.abs(ds.parts.reduce((a, x) => a + x.runs, 0) - sh[at].runs) < 1e-9);
        assert.equal(Math.round(100 * ds.runs.reduce((a, x) => a + x, 0)) + 0, Math.round(100 * L.wr[at].runs) + 0, `${fmt}: runs as written`);
        assert.equal(Math.round(10 * ds.wicket.reduce((a, x) => a + x, 0)) + 0, Math.round(10 * L.wr[at].wicket) + 0, `${fmt}: wicket as written`);
        assert.ok(ds.live.length >= 5 && ds.live.length <= 12, `${fmt}: ${ds.live.length} draws in play`);
        // a batter read as the new man is said to be, when he was in before the wicket fell
        const since = ex.terms.find((t) => t.key === 'since');
        if (since && since.note) { proxy++; assert.ok(since.note.faced <= since.note.bowled && /read as the new man/.test(since.short) && I.came[I.came.length - 1] !== I.stk); }
        else if (since && /new to the crease/.test(since.short)) assert.equal(I.came[I.came.length - 1], I.stk, `${fmt}: the new man is the last man in`);
        seen++;
      }
      if (m.need) g.autoDecide(true); else if (g.tick(mk).stop && !m.need) break;
    }
    assert.ok(seen >= 30, `${fmt}: ${seen} balls looked at`);
    if (fmt !== 'test') assert.ok(proxy >= 0);
  }
});

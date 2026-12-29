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
  for (const fmt of ['t20', 'odi']) {
    const D = load(fmt);
    let same = 0, n = 0;
    for (const t of D.game.teams.filter((x) => !x.picked)) for (const key of Object.keys(t.lineups)) {
      const L = data.lineupOf(D, t, key), plan = data.autoPlan(D, t, L.order, L.impact).plan;
      const norm = (p) => JSON.stringify(p.map((x) => [x.id, x.pp, x.mid, x.death]).sort());
      n++; if (norm(plan) === norm(L.plan)) same++;
    }
    assert.ok(same / n > 0.9, `${fmt}: ${same} of ${n} published plans reproduced`);
    if (fmt === 't20') assert.equal(same, n, 'every IPL plan');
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
      const side = (t) => ({ name: t.name, order: t.lineups.default.order, plan: t.lineups.default.plan, schedule: t.lineups.default.schedule });
      const m = new Match(D.P, { A: side(a), B: side(b), first: 'A', seed, venue: null, env }).start();
      while (!m.done) m.ball();
      for (const I of m.innings) if (!I.sup) { runs += I.score; legal += I.legal; wk += I.bWk.reduce((x, y) => x + y, 0); }
    }
    return [6 * runs / legal, 100 * wk / legal];
  };
  const base = run('IPL|2026');
  for (const key of ['BBL|2025/26', 'SMA|2024/25', 'IPT|2026']) {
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
  while (!g.done) {
    assert.ok(++guard < 5000, 'the match did not end');
    const m = g.match;
    if (g.need && g.need.what === 'followon') { g.followOn(rnd(2) === 1); continue; }
    if (g.need && g.need.what === 'bowler') {
      const sheet = g.bowlerSheet(), ok = sheet.filter((r) => !r.bar);
      assert.ok(ok.length > 0); assert.ok(sheet.some((r) => r.isPick), 'a bowler is always offered');
      for (const r of sheet) { clean(r.name, 'bowler'); for (const v of r.vs) assert.ok(v.runs > 0 && v.runs < 4 && v.wicket > 0 && v.wicket < 0.6, `${r.name} v ${v.short}: ${v.runs} ${v.wicket}`); }
      if (rnd(3) === 0) assert.ok(g.setPick(ok[rnd(ok.length)].j));
      assert.equal(g.setPick(-1), false);
    }
    if (g.canDeclare() && m.cur.score > 250 && rnd(40) === 0) { assert.ok(g.declare()); continue; }
    if (m.cur && rnd(25) === 0) { const w = m.waiting(); if (w.length > 1) { g.promote(w[w.length - 1]); assert.equal(m.waiting()[0], w[w.length - 1]); } }
    // what the page would draw before the ball
    if (m.cur && m.cur.bowler >= 0 && shown++ % 5 === 0) {
      const ex = explain(m), p = m.probs();
      assert.ok(Math.abs(V.showProbs(p).reduce((a, b) => a + b, 0) - 1) < 1e-9);
      assert.ok(ex.groups.length >= 5); for (const gr of ex.groups) { clean(gr.label, 'group'); for (const t of gr.terms) { clean(t.label, 'term'); clean(t.short, 'term in short'); assert.ok(t.short.length <= t.label.length + 2, `${t.short} | ${t.label}`); } assert.ok(Number.isFinite(gr.runs) && Number.isFinite(gr.wicket)); }
      const c = V.crease(D, m); assert.ok(c.men.length === 2 && c.men[0].settled.frac >= 0 && c.men[0].settled.frac <= 1); clean(c.phase, 'phase'); clean(c.men[0].settled.text, 'settled');
      const s = V.situation(D, m, { xray: rnd(2) === 1 }); clean(s.head, 'situation'); clean(s.tail, 'situation tail');
      const d = V.dayEffect(m); assert.ok(d && Number.isFinite(d.runs) && Math.abs(d.runs) < 1);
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
      const again = G.Game.fromJSON(D, JSON.parse(JSON.stringify(g)));
      assert.equal(JSON.stringify(again.match), JSON.stringify(g.match));
      assert.equal(again.pick, g.pick); assert.equal(again.feed.length, Math.min(g.feed.length, 260));
      again.snaps = g.snaps;          // forecasts still owed are not saved; the test keeps them to check the whole story
      g = again; reloaded++;
    }
  }
  return { D, g };
}

test('a captain\'s match in every mode: decisions, commentary, scorecards and the story of the match', () => {
  for (const mode of data.MODES) for (const [seed, user] of [[1, 'A'], [2, 'B'], [3, 'both'], [4, 'none']]) {
    const { D, g } = playThrough(mode, seed + (mode.id.length * 7), user), m = g.match, where = `${mode.id} ${user}`;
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
    const h = V.hidden(m); assert.ok(h && (h.kind === 't20' ? h.inn.length === 2 : h.inn.length === m.innings.length));
    // the story has a point to forecast at the start and they come in order
    assert.ok(g.snaps.length > 3 && g.snaps[0].x === 0, where);
    for (let k = 1; k < g.snaps.length; k++) assert.ok(g.snaps[k].x > g.snaps[k - 1].x, `${where}: forecast points in order`);
    const T = newTally(); rollOnce(Match.fromJSON(D.P, g.snaps[1].state), 5, false, T); g.record(g.snaps[1].x, summarise(T));
    assert.ok(g.hist.length === 2 && g.hist[0].x === g.snaps[1].x);
    for (const it of g.feed) if (it.t === 'ov' && it.model != null) assert.notEqual(it.model, it.j);
  }
  void NC;
});

test('the toss can be weighed both ways, and the same seed gives the same day', () => {
  const D = load('t20'), cfg = G.newConfig(D, 'ipl'), st = G.tossStates(D, cfg);
  const a = Match.fromJSON(D.P, st.A), b = Match.fromJSON(D.P, st.B);
  assert.equal(a.cur.bat, 'A'); assert.equal(b.cur.bat, 'B'); assert.equal(a.need, null);
  const g1 = G.Game.create(D, cfg), g2 = G.Game.create(D, { ...cfg });
  assert.deepEqual(g1.match.sh, g2.match.sh);
  assert.notDeepEqual(G.Game.create(D, { ...cfg, seed: cfg.seed + 1 }).match.sh, g1.match.sh);
  // the user fields first by default here? either way a bowler is asked for only of the user's side
  for (const first of ['A', 'B']) { const g = G.Game.create(D, { ...cfg, first }); assert.equal(!!g.need, first === 'B'); if (g.need) assert.equal(g.need.side, 'A'); }
  const g = G.Game.create(D, { ...cfg, first: 'B' });
  g.setHands({ bowl: true }); assert.equal(g.need, null);
  g.setHands({ bowl: false });
  const mk = g.mark('over'); while (!g.tick(mk).stop) { /* to the end of the over */ }
  assert.equal(g.need.what, 'bowler');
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

test('while the captain skips ahead in a Test, the model\'s captain declares for him', () => {
  const D = load('test'), base = G.newConfig(D, 'test');
  let declared = 0, top = 0;
  for (let i = 0; i < 40; i++) {
    const g = G.Game.create(D, { ...base, user: 'A', first: 'A', toss: { how: 'set' }, seed: (5000 + i * 7919) >>> 0 });
    assert.equal(g.match.ctl.A.declare, 'manual');
    const mk = g.mark('innings'); let n = 0;
    while (!g.tick(mk).stop) assert.ok(++n < 200000);
    const I = g.match.innings[0];
    if (I.end === 'declared') { declared++; assert.ok(g.feed.some((x) => x.t === 'dec' && x.k === 1 && !x.manual), 'the commentary says whose call it was'); }
    top = Math.max(top, I.score);
    assert.equal(g.match.ctl.A.declare, 'manual', 'the decision is his again afterwards');
  }
  assert.ok(declared >= 3, `declared ${declared} of 40`);
  assert.ok(top < 1100, `largest first innings ${top}`);
  // ball by ball the decision stays with him: nothing is declared unless he says so
  const g = G.Game.create(D, { ...base, user: 'A', first: 'A', toss: { how: 'set' }, seed: 630601 });
  for (let o = 0; o < 260 && g.match.cur.k === 1 && !g.match.cur.end; o++) { const mk = g.mark('over'); let n = 0; while (!g.tick(mk).stop) assert.ok(++n < 40); }
  assert.ok(g.match.innings[0].end !== 'declared');
});

test('what the hidden day was worth is added up ball by ball, and is kept with the match', () => {
  for (const [fmt, mode] of [['t20', 'ipl'], ['odi', 'odi'], ['test', 'test']]) {
    const D = load(fmt);
    let agree = 0, judged = 0;
    for (const seed of [5, 6, 7, 8, 9, 10]) {
      const g = G.Game.create(D, { ...G.newConfig(D, mode, null), user: 'none', first: 'A', toss: { how: 'set' }, seed: seed * 104729 });
      const mark = g.mark('match');
      for (let guard = 0; !g.done && guard < 400000; guard++) { const r = g.tick(mark); if (r.stop && g.need) g.autoDecide(); }
      assert.ok(g.done, `${fmt} ${seed} finished`);
      const w = g.dayWorth(), h = V.hidden(g.match), inns = g.match.innings.filter((I) => !I.sup);
      assert.equal(w.length, inns.length);
      w.forEach((r, i) => {
        assert.ok(r.n >= inns[i].legal && Number.isFinite(r.runs) && Number.isFinite(r.wk), `${fmt}: ${JSON.stringify(r)}`);
        clean(r.label, 'innings label');
        // a draw that lifts scoring adds runs; one that damps it takes them away
        const z = h.kind === 't20' ? h.z[i] : h.inn[i].zR;
        if (Math.abs(z) > 0.5) { judged++; if (Math.sign(z) === Math.sign(r.runs)) agree++; }
      });
      const again = G.Game.fromJSON(D, JSON.parse(JSON.stringify(g)));
      assert.deepEqual(again.dayWorth(), w, `${fmt}: kept with the saved match`);
    }
    assert.ok(judged >= 4 && agree >= judged - 1, `${fmt}: the sign of the day's worth follows the draw (${agree} of ${judged})`);
  }
});

// Builds the cricket game's data from a checkout of the BeatingAnything repository.
//
//   node tools/cricket-data.mjs [--from ../BeatingAnything]
//
// What it writes:
//   app/data/cricket/<fmt>.params.json   the published sim_params.json, byte for byte (the model itself)
//   app/data/cricket/<fmt>.game.json     what the game needs around it: sides, lineups, names, grounds
//   app/data/cricket/manifest.json       where it all came from, with a hash of every parameter file
//   tests/fixtures/cricket/upstream/     the two published simulators, which the tests check the game's engine against
//
// Nothing is fitted here. The parameter files are copies; for the IPL, ODIs and Tests the game files only select and
// rename fields. Two things in the T20 game file are worked out here, because the published export has them for the
// IPL only, and both are marked as such in the file and in the game:
//   - national sides: an eleven for every country with enough current players in the model's pool, picked by the
//     model's own published value of each player (see `modelEleven`);
//   - the level of other leagues: the model publishes, for each league, the runs an over and the wickets per 100
//     balls that IPL deliveries would yield at that league's level. `leagueLevels` finds the shift of the IPL 2026
//     level that gives those two figures (see there). It is a two-number reading of a ten-number term.

import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepare, Match, NC, WIDE, NOBALL, WICKET, RUNOUT } from '../app/js/cricket/engine.js';
import { integerPlan } from '../app/js/cricket/data.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, dflt) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const FROM = resolve(arg('from', join(ROOT, '..', 'BeatingAnything')));
const OUT = join(ROOT, 'app', 'data', 'cricket');
const FIX = join(ROOT, 'tests', 'fixtures', 'cricket', 'upstream');

const read = (p) => JSON.parse(readFileSync(join(FROM, p), 'utf8'));
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const r1 = (x) => (x == null || !isFinite(x) ? null : Math.round(x * 10) / 10);
const r2 = (x) => (x == null || !isFinite(x) ? null : Math.round(x * 100) / 100);
const r3 = (x) => (x == null || !isFinite(x) ? null : Math.round(x * 1000) / 1000);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** '2026-12-19' as '19 December 2026' */
const day = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : String(d || ''); };

if (!existsSync(join(FROM, 'docs', 'models', 'ipl', 'data', 'sim_params.json'))) {
  console.error(`No BeatingAnything checkout at ${FROM} (pass --from <path>).`);
  process.exit(1);
}
mkdirSync(OUT, { recursive: true });
mkdirSync(FIX, { recursive: true });

let commit = 'unknown';
try { commit = execFileSync('git', ['-C', FROM, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* not a git checkout */ }

const manifest = { source: 'soldoutbudokan/BeatingAnything', commit, built: new Date().toISOString().slice(0, 10), formats: {}, engines: {} };

// ---------------------------------------------------------------- the published simulators (test fixtures)
for (const [src, dst] of [['docs/models/ipl/sim.js', 'ipl-sim.cjs'], ['docs/models/cricket/sim.js', 'cricket-sim.cjs']]) {
  const buf = readFileSync(join(FROM, src));
  writeFileSync(join(FIX, dst), buf);
  manifest.engines[dst] = { from: src, sha256: sha(buf) };
}

// ---------------------------------------------------------------- shared helpers
function copyParams(fmt, dir, file = 'sim_params.json') {
  const buf = readFileSync(join(FROM, 'docs', 'models', dir, 'data', file));
  writeFileSync(join(OUT, `${fmt}.params.json`), buf);
  return { file: `${fmt}.params.json`, from: `docs/models/${dir}/data/${file}`, sha256: sha(buf), bytes: buf.length };
}
const venueStats = (v, keys) => { const o = {}; for (const [k, src] of keys) if (v[src] != null) o[k] = r3(v[src]); return o; };

// ---------------------------------------------------------------- T20 (the IPL export; the fit is all men's T20)
{
  const sp = read('docs/models/ipl/data/sim_params.json');
  const teams = read('docs/models/ipl/data/teams.json');
  const players = read('docs/models/ipl/data/players.json');
  const venues = read('docs/models/ipl/data/venues.json');
  const leagues = read('docs/models/ipl/data/leagues.json');
  const meta = read('docs/models/ipl/data/meta.json');

  const P = {};
  for (const p of players.players) {
    const ba = p.bat && p.bat.all, bo = p.bowl && p.bowl.all;
    P[p.id] = {
      n: p.name, c: p.country || null, t: p.team || null, h: p.bat_hand || 'R', bt: p.bowl_type || null, bg: p.bowl_group || null,
      rb: p.role_bat || null, rw: p.role_bowl || null, pos: r1(p.bat_pos_career), os: p.overseas ? 1 : 0,
      ba: ba ? [r1(ba.avg), r1(ba.sr)] : null,
      bo: bo && p.bowl.is_bowler ? [r2(bo.econ), r1(bo.avg), r1(bo.sr)] : null,
      opm: r2(p.overs_per_match_career), mix: p.bowl && p.bowl.phase_mix ? p.bowl.phase_mix.map(r3) : null,
      v: r1(p.varp_runs), last: p.last_played || null,
    };
  }
  const T = teams.teams.map((t) => ({
    name: t.name, short: t.short, comp: 'IPL', home: t.home_venue || null,
    lineups: { default: { order: t.order.slice(0, 11), impact: t.impact_player || null, plan: t.plan, schedule: t.schedule, basis: `IPL ${t.season}: the twelve most used, later matches weighted more.` } },
    squad: t.squad.map((s) => ({ id: s.id, n: s.name, apps: s.apps, pos: r1(s.bat_pos), use: [r2(s.ov_pp), r2(s.ov_mid), r2(s.ov_death)], rated: s.in_pool ? 1 : 0, os: s.overseas ? 1 : 0 })),
    rank: t.rating && t.rating.rank,
  }));
  const V = venues.venues.filter((v) => sp.venues[v.venue]).map((v) => ({
    id: v.venue, name: v.name, city: v.city || null, n: v.matches, ipl: v.ipl_matches || 0, last: v.last_match || null,
    m: venueStats(v, [['rpo', 'all_rpo_mult'], ['wpo', 'all_wpo_mult'], ['six', 'all_spo_mult'], ['spin_rpo', 'spin_rpo_mult'], ['spin_wpo', 'spin_wpo_mult'], ['pace_rpo', 'pace_rpo_mult'], ['pace_wpo', 'pace_wpo_mult'], ['i2_rpo', 'inn2_rpo_mult']]),
  }));
  // countries of grounds, where the ODI and Test tables know the ground
  const countryOf = {};
  for (const f of ['odi', 'test']) for (const v of read(`docs/models/${f}/data/venues.json`).venues) if (v.country) countryOf[v.venue] = v.country;
  for (const v of V) v.country = countryOf[v.id] || null;
  const shortOf = {};
  for (const f of ['odi', 'test']) for (const t of read(`docs/models/${f}/data/teams.json`).teams) shortOf[t.name] = t.short;
  Object.assign(shortOf, { Afghanistan: 'AFG' });

  // ---- national sides and a World XI from the model's own pool
  const cut = new Date(meta.data_cutoff + 'T00:00:00Z'), since = new Date(cut); since.setUTCMonth(since.getUTCMonth() - 12);
  const sinceStr = since.toISOString().slice(0, 10), sinceText = since.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const active = players.players.filter((p) => p.bat && p.last_played && p.last_played >= sinceStr);
  const national = [];
  const byCountry = {};
  for (const p of active) if (p.country) (byCountry[p.country] = byCountry[p.country] || []).push(p);
  for (const [country, all] of Object.entries(byCountry)) {
    const capped = all.filter((p) => (p.league_mix || {}).intl >= 0.05);
    const cands = capped.length >= 13 ? capped : all;        // cricsheet carries no internationals for some countries
    if (cands.length < 13) continue;
    const xi = modelEleven(cands);
    if (!xi) continue;
    national.push(nationalSide(country, shortOf[country] || country.slice(0, 3).toUpperCase(), cands, xi,
      `The model's eleven: the five bowlers and six batters its published ratings value most among ${/s$/.test(country) ? `${country}'` : `${country}'s`} players seen since ${sinceText}${capped.length >= 13 ? ' who have played T20 internationals' : ''}.`));
  }
  const strength = (t) => t.squad.filter((q) => t.lineups.default.order.includes(q.id)).reduce((a, q) => a + (q.v || 0), 0);
  national.sort((a, b) => strength(b) - strength(a));
  national.forEach((t, i) => { t.rank = i + 1; });
  const worldXI = modelEleven(active);
  const world = nationalSide('World XI', 'WLD', active, worldXI, `The model's eleven from everyone in its pool seen since ${sinceText}: the five bowlers and six batters its published ratings value most.`);
  world.comp = 'LEAGUE';

  function modelEleven(list) {
    const batVal = (p) => (p.bat && p.bat.value ? p.bat.value.varp_runs : -99);
    const bowlVal = (p) => (p.bowl && p.bowl.value ? p.bowl.value.varp_4ov : -99);
    const bowlers = list.filter((p) => p.bowl && p.bowl.is_bowler && /front|reg/.test(p.role_bowl || '') && (p.overs_per_match_career || 0) >= 2)
      .sort((x, y) => bowlVal(y) - bowlVal(x) || (x.id < y.id ? -1 : 1));
    if (bowlers.length < 5) return null;
    const spin = (p) => p.bowl_group === 'spin';
    let five = bowlers.slice(0, 5);
    const bring = (want) => {                      // the best man of a kind not yet picked, for the least valuable of the other kind
      const inn = bowlers.find((p) => want(p) && !five.includes(p)), out = five.slice().reverse().find((p) => !want(p));
      if (inn && out) five[five.indexOf(out)] = inn;
    };
    if (!five.some(spin)) bring(spin);
    while (five.filter((p) => !spin(p)).length < 2 && bowlers.some((p) => !spin(p) && !five.includes(p))) bring((p) => !spin(p));
    const rest = list.filter((p) => !five.includes(p)).sort((x, y) => batVal(y) - batVal(x) || (x.id < y.id ? -1 : 1));
    if (rest.length < 6) return null;
    const six = rest.slice(0, 6), opener = (p) => p.role_bat === 'open';
    while (six.filter(opener).length < 2) {
      const inn = rest.find((p) => opener(p) && !six.includes(p)), out = six.slice().reverse().find((p) => !opener(p));
      if (!inn || !out) break;
      six[six.indexOf(out)] = inn;
    }
    return six.concat(five).sort((x, y) => (x.bat_pos_career || 12) - (y.bat_pos_career || 12) || batVal(y) - batVal(x)).map((p) => p.id);
  }
  function nationalSide(name, short, cands, order, basis) {
    const byId = {};
    for (const p of cands) byId[p.id] = p;
    const use = (p) => { const o = p.overs_per_match_career || 0, m = (p.bowl && p.bowl.phase_mix) || [0, 0, 0]; return [r2(o * m[0]), r2(o * m[1]), r2(o * m[2])]; };
    const q = order.map((id) => byId[id]).filter((p) => (p.overs_per_match_career || 0) > 0.2).sort((x, y) => y.overs_per_match_career - x.overs_per_match_career).slice(0, 7).map((p) => [p.id, use(p)]);
    const plan = integerPlan(q, { total: 20, cap: 4, targets: [6, 9, 5], phCaps: [3, 4, 3] });
    const squad = cands.slice().sort((x, y) => (y.varp_runs || 0) - (x.varp_runs || 0)).slice(0, 30)
      .map((p) => ({ id: p.id, n: p.name, apps: null, pos: r1(p.bat_pos_career), use: use(p), rated: 1, os: 0, v: r1(p.varp_runs) }));
    for (const id of order) if (!squad.some((x) => x.id === id)) { const p = byId[id]; squad.push({ id: p.id, n: p.name, apps: null, pos: r1(p.bat_pos_career), use: use(p), rated: 1, os: 0, v: r1(p.varp_runs) }); }
    return { name, short, comp: 'T20I', home: null, lineups: { default: { order, impact: null, plan, schedule: null, basis, label: "The model's eleven" } }, squad, rank: null, picked: true };
  }

  // ---- the level of other leagues, rebuilt from the two figures the model publishes for each
  const base = sp.default_env, levels = leagueLevels();
  function leagueLevels() {
    const P = prepare(sp), specs = T.map((t) => ({ name: t.name, order: t.lineups.default.order, plan: t.lineups.default.plan, schedule: t.lineups.default.schedule, home: t.home }));
    // a reference sample: every ball of 180 simulated IPL matches (every side at home to every other, twice), as log-odds without the day's draw
    const rows = [], lg = new Float64Array(NC);
    let seed = 0;
    for (let rep = 0; rep < 2; rep++) for (const A of specs) for (const B of specs) {
      if (A === B) continue;
      const m = new Match(P, { A, B, first: (seed & 1) ? 'A' : 'B', seed: ++seed, venue: A.home }).start();
      while (!m.done) {
        const I = m.cur;
        if (!I.sup && !I.free && I.step < 14) {
          m.logits(I, I.stk, I.bowler, null, lg);
          const row = new Float64Array(NC);
          for (let c = 0; c < NC; c++) row[c] = lg[c] - (I.shockOn ? I.zs * P.shockDir[c] : 0);
          rows.push(row);
        }
        m.ball();
      }
    }
    const ex = P.exMean, p = new Float64Array(NC);
    const stats = (add) => {
      let conc = 0, legal = 0, wk = 0;
      for (const row of rows) {
        let mx = -1e9, tot = 0;
        for (let c = 0; c < NC; c++) { p[c] = row[c] + add[c]; if (p[c] > mx) mx = p[c]; }
        for (let c = 0; c < NC; c++) { p[c] = Math.exp(p[c] - mx); tot += p[c]; }
        for (let c = 0; c < NC; c++) p[c] /= tot;
        conc += p[6] + 2 * p[7] + 3 * p[8] + 4 * p[9] + 6 * p[10] + p[WIDE] * ex.wide_runs + p[NOBALL] * (1 + ex.nb_bat) + p[RUNOUT] * ex.runout_runs;
        legal += 1 - p[WIDE] - p[NOBALL]; wk += p[WICKET];
      }
      return [6 * conc / legal, 100 * wk / legal];
    };
    // two directions: the model's own direction of scoring from day to day, kept to runs off the bat; and wickets
    const dR = sp.match_shock.dir.map((d, c) => (c >= 6 ? d : 0)), dW = new Array(NC).fill(0); dW[WICKET] = 1;
    const at = (a, b) => dR.map((d, c) => a * d + b * dW[c]);
    const zero = stats(at(0, 0)), ipl = leagues.leagues.find((l) => l.comp === 'IPL');
    const out = [];
    for (const L of leagues.leagues) {
      if (L.comp === 'IPL' || L.name === 'Other T20') continue;
      const want = [Math.log(L.env_runs_per_over / ipl.env_runs_per_over), Math.log(L.env_wkt_pct / ipl.env_wkt_pct)];
      const f = (a, b) => { const s2 = stats(at(a, b)); return [Math.log(s2[0] / zero[0]) - want[0], Math.log(s2[1] / zero[1]) - want[1]]; };
      let a = 0, b = 0;
      for (let it = 0; it < 12; it++) {            // Newton's method on the two figures
        const f0 = f(a, b), h = 1e-4, fa = f(a + h, b), fb = f(a, b + h);
        const J = [[(fa[0] - f0[0]) / h, (fb[0] - f0[0]) / h], [(fa[1] - f0[1]) / h, (fb[1] - f0[1]) / h]], det = J[0][0] * J[1][1] - J[0][1] * J[1][0];
        a -= (J[1][1] * f0[0] - J[0][1] * f0[1]) / det; b -= (-J[1][0] * f0[0] + J[0][0] * f0[1]) / det;
        if (Math.abs(f0[0]) + Math.abs(f0[1]) < 1e-10) break;
      }
      const add = at(a, b).map((x) => Math.round(x * 1e4) / 1e4), got = stats(add);
      out.push({ key: `${L.comp}|${L.last_season}`, comp: L.comp, label: `${L.name.replace(' (full members)', '')} ${L.last_season}`, base, add, approx: true,
        rpo: r2(L.env_runs_per_over), wkt: r2(L.env_wkt_pct), tier: L.tier || null,
        check: [r3(got[0] / zero[0]), r3(got[1] / zero[1])],
        note: `Rebuilt: the published model gives this league ${r2(L.env_runs_per_over)} runs an over and ${r2(L.env_wkt_pct)} wickets per 100 balls on IPL deliveries, against ${r2(ipl.env_runs_per_over)} and ${r2(ipl.env_wkt_pct)} for the IPL. The game slides the IPL 2026 level until it gives those two figures.` });
    }
    return { list: out, sample: rows.length, ipl: [r2(ipl.env_runs_per_over), r2(ipl.env_wkt_pct)], zero: [r3(zero[0]), r3(zero[1])] };
  }
  const iplEnvs = Object.keys(sp.env).map((k) => ({ key: k, label: k.replace('IPL|', 'IPL ') }));
  const t20i = levels.list.find((e) => e.comp === 'T20I'), order = ['BBL', 'PSL', 'SAT', 'CPL', 'ILT', 'MLC', 'LPL', 'BPL', 'NTB', 'SSM', 'SMA', 'CTC', 'NPL', 'IPT', 'T20I', 'T20I-A'];
  const leagueEnvs = levels.list.slice().sort((x, y) => (order.indexOf(x.comp) + 99) % 99 - (order.indexOf(y.comp) + 99) % 99);
  T.push(...national, world);
  const comps = [
    { id: 'IPL', mode: 'ipl', name: 'Indian Premier League', params: 't20.params.json', impact: true, envs: iplEnvs, env: sp.default_env, teams: teams.teams.map((t) => t.name), home: venues.home_of || {} },
    { id: 'T20I', mode: 't20i', name: 'T20 Internationals', params: 't20.params.json', impact: false, envs: [t20i].concat(iplEnvs), env: t20i.key, teams: national.map((t) => t.name), home: {},
      brief: 'National sides here are the model\'s own pick from its ratings. They are not real squads.',
      note: 'The published export carries lineups and season terms for the IPL only. National sides here are picked by the model\'s ratings from its own player pool. They are not real squads: the export does not say who still plays for his country, so a retired name can turn up, and any eleven can be changed. The T20I level is rebuilt from the league figures the model publishes.' },
    { id: 'LEAGUE', mode: 'league', name: 'Other T20', params: 't20.params.json', impact: false, envs: leagueEnvs.concat(iplEnvs), env: leagueEnvs[0].key,
      teams: teams.teams.map((t) => t.name).concat(national.map((t) => t.name), [world.name]), home: {},
      brief: 'Any two sides the model has, at the level of the league you choose.',
      note: 'The published export has no squads for other leagues. This mode puts any two sides the model does have at the level of the league you choose.' },
  ];
  const game = {
    fmt: 't20',
    meta: { build: meta.build_utc, cutoff: meta.data_cutoff, matches: meta.counts.matches, balls: meta.counts.deliveries_modelled, halfLife: meta.model.half_life_years, comps: Object.keys(meta.counts.by_comp || {}) },
    comps, teams: T, players: P, venues: V,
    leagues: (leagues.leagues || []).map((l) => ({ comp: l.comp, name: l.name, matches: l.matches, last: l.last_season, rpo: r2(l.env_runs_per_over), wkt: r2(l.env_wkt_pct), strength: r2(l.strength_vs_ipl) })),
    rebuilt: { sample: levels.sample, base, ipl: levels.ipl, zero: levels.zero },
  };
  writeFileSync(join(OUT, 't20.game.json'), JSON.stringify(game));
  manifest.formats.t20 = { params: copyParams('t20', 'ipl'), game: 't20.game.json', meta: game.meta, teams: T.length, venues: V.length, players: Object.keys(P).length,
    derived: { national: national.map((t) => t.name), levels: levels.list.map((e) => e.key) } };
  manifest.modes = { ...manifest.modes, ipl: { sides: comps[0].teams.length, grounds: V.length }, t20i: { sides: comps[1].teams.length, grounds: V.length }, league: { sides: comps[2].teams.length, grounds: V.length, levels: leagueEnvs.length } };
}

// ---------------------------------------------------------------- ODIs and Tests
for (const fmt of ['odi', 'test']) {
  const sp = read(`docs/models/${fmt}/data/sim_params.json`);
  const teams = read(`docs/models/${fmt}/data/teams.json`);
  const players = read(`docs/models/${fmt}/data/players.json`);
  const venues = read(`docs/models/${fmt}/data/venues.json`);
  const meta = read(`docs/models/${fmt}/data/meta.json`);

  const P = {};
  for (const p of players.players) {
    const ba = p.bat && p.bat.all, bo = p.bowl && p.bowl.all;
    P[p.id] = {
      n: p.name, t: p.team || null, h: p.bat_hand || 'R', bt: p.bowl_type || null, bg: p.bowl_group || null,
      rb: (p.bat && p.bat.role) || null, rw: (p.bowl && p.bowl.role) || null, pos: r1(p.bat && p.bat.pos), age: r1(p.age),
      ba: ba ? [r1(ba.avg), r1(ba.sr)] : null,
      bo: bo && p.bowl.role ? [r2(bo.econ), r1(bo.avg), r1(bo.sr)] : null,
      mix: p.bowl && p.bowl.phase_mix ? p.bowl.phase_mix.map(r3) : null, last: p.last_played || null,
    };
  }
  const lineup = (lu, basis) => lu && lu.order && lu.plan ? { order: lu.order.slice(0, 11), plan: lu.plan, date: lu.date || null, country: lu.country || null, basis } : null;
  const T = teams.teams.map((t) => {
    const lineups = { default: lineup(t.default, t.default && t.default.from_match ? `The most recent eleven: ${day(t.default.date)}, in ${t.default.country}.` : 'The usual eleven.') };
    for (const [reg, lu] of Object.entries(t.by_region || {})) {
      const L = lineup(lu, `The most recent eleven in ${reg === 'asia' ? 'Asia' : reg === 'sena' ? 'England, Australia, South Africa or New Zealand' : 'other conditions'}: ${day(lu.date)}, in ${lu.country}.`);
      if (L) lineups[reg] = L;
    }
    return {
      name: t.name, short: t.short, region: t.region || null, lineups,
      squad: t.squad.map((s) => ({ id: s.id, n: s.name, apps: s.apps, pos: r1(s.bat_pos), use: s.usage ? s.usage.map(r3) : null, rated: sp.batters[s.id] || sp.bowlers[s.id] ? 1 : 0 })),
      rank: t.rating && t.rating.rank,
    };
  }).filter((t) => t.lineups.default);
  // every player a side can field needs a name
  for (const t of T) for (const s of t.squad) if (!P[s.id]) P[s.id] = { n: s.n, t: t.name, h: 'R', bt: null, bg: null, rb: null, rw: null, pos: s.pos, ba: null, bo: null, mix: null, last: null };
  const V = venues.venues.filter((v) => sp.venues[v.venue]).map((v) => ({
    id: v.venue, name: v.name, city: v.city || null, country: v.country || sp.venues[v.venue].country || null, n: v.matches, last: v.last_match || null,
    m: venueStats(v, [['rpo', 'all_rpo_mult'], ['wpo', 'all_wpo_mult'], ['rpw', 'all_rpw_mult'], ['spin_wpo', 'spin_wpo_mult'], ['pace_wpo', 'pace_wpo_mult'], ['late_rpw', 'late_rpw_mult']]),
  }));
  const countries = (venues.countries || []).map((c) => ({ name: c.country, season: c.season || null, m: venueStats(c, [['rpo', 'all_rpo_mult'], ['wpo', 'all_wpo_mult'], ['rpw', 'all_rpw_mult'], ['spin_wpo', 'spin_wpo_mult'], ['pace_wpo', 'pace_wpo_mult']]) }))
    .filter((c) => sp.env[c.name]);
  const game = {
    fmt,
    meta: { build: meta.build_utc, cutoff: meta.data_cutoff, matches: meta.counts.matches, balls: meta.counts.deliveries_modelled, halfLife: meta.model.half_life_years },
    teams: T, players: P, venues: V, countries, regionOf: teams.region_of || {},
  };
  writeFileSync(join(OUT, `${fmt}.game.json`), JSON.stringify(game));
  manifest.formats[fmt] = { params: copyParams(fmt, fmt), game: `${fmt}.game.json`, meta: game.meta, teams: T.length, venues: V.length, players: Object.keys(P).length };
  manifest.modes = { ...manifest.modes, [fmt]: { sides: T.length, grounds: V.length, countries: countries.length } };
}

writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(join(FIX, 'SOURCE.json'), JSON.stringify({ source: manifest.source, commit, engines: manifest.engines }, null, 2) + '\n');
for (const [k, f] of Object.entries(manifest.formats)) console.log(`${k}: ${f.teams} sides, ${f.venues} grounds, ${f.players} players, params ${(f.params.bytes / 1024).toFixed(0)} KB (to ${f.meta.cutoff})`);
console.log(`from ${manifest.source}@${commit.slice(0, 7)}`);

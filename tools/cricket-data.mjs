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
//     balls that IPL deliveries would yield at that league's level. `leagueLevels` finds the shift of the latest IPL
//     level that gives those two figures (see there). It is a two-number reading of a ten-number term.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepare, Match, NC, WIDE, NOBALL, WICKET, RUNOUT } from '../app/js/cricket/engine.js';
import { planOf } from '../app/js/cricket/data.js';

// Ground names as a fan would say them: the data's own name where it is plain, a shorter one where it carries a sponsor's
// alias in brackets, a full honorific or an association written out. The id (and so the model's term) is untouched.
const GROUND_NAMES = {
  'Bharat Ratna Shri Atal Bihari Vajpayee Ekana Cricket Stadium, Lucknow': 'Ekana Cricket Stadium, Lucknow',
  'Dr YS Rajasekhara Reddy ACA-VDCA Cricket Stadium, Visakhapatnam': 'ACA-VDCA Cricket Stadium, Visakhapatnam',
  'Andhra Cricket Association-Visakhapatnam District Cricket Association Stadium, Visakhapatnam': 'ACA-VDCA Cricket Stadium, Visakhapatnam',
  'Punjab Cricket Association IS Bindra Stadium, Mohali, Chandigarh': 'PCA IS Bindra Stadium, Mohali',
  'Punjab Cricket Association IS Bindra Stadium, Mohali': 'PCA IS Bindra Stadium, Mohali',
  'Himachal Pradesh Cricket Association Stadium, Dharamsala': 'HPCA Stadium, Dharamsala',
  'Maharashtra Cricket Association Stadium, Pune': 'MCA Stadium, Pune',
  'Vidarbha Cricket Association Stadium, Jamtha, Nagpur': 'VCA Stadium, Jamtha, Nagpur',
  'Maharaja Yadavindra Singh International Cricket Stadium, New Chandigarh': 'Maharaja Yadavindra Singh Stadium, New Chandigarh',
  'Mahinda Rajapaksa International Cricket Stadium, Sooriyawewa, Hambantota': 'Mahinda Rajapaksa Stadium, Hambantota',
  'Central Broward Regional Park Stadium Turf Ground, Lauderhill': 'Central Broward Park, Lauderhill',
  'Brisbane Cricket Ground (Gabba)': 'The Gabba, Brisbane',
  'Docklands Stadium (Marvel Stadium), Melbourne': 'Docklands Stadium, Melbourne',
  'Perth Stadium (Optus Stadium), Perth': 'Perth Stadium',
  'Gurgaon Cricket Ground (SRNCC), Sultanpur': 'Gurgaon Cricket Ground, Sultanpur',
  'KSCA Cricket (2) Ground, Alur': 'KSCA Cricket Ground 2, Alur',
  'Cobham Oval (New), Whangarei': 'Cobham Oval, Whangarei',
};
function groundName(name) { return GROUND_NAMES[name] || String(name).replace(/^Al Amerat Cricket Ground Oman Cricket \(Ministry Turf (\d)\)$/, 'Al Amerat Cricket Ground, Turf $1'); }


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
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);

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
/** what the model is made of, for the game's own account of it: which optional tables and swings a parameter file has */
function partsOf(sp) {
  const has = (k) => sp[k] != null && (!Array.isArray(sp[k]) || sp[k].length > 0);
  return {
    tables: ['since', 'pair', 'farm', 'had', 'mark', 'fresh', 'spin_ov', 'free_hit', 'last_ball', 'chase_w', 'stumps', 'setup', 'toss', 'own', 'night', 'env_spin', 'ha'].filter(has),
    swings: Object.fromEntries(Object.entries(sp.swings || {}).map(([k, v]) => [k, v.length])),
    captain: sp.captain ? Object.keys(sp.captain).length : 0, next: sp.next ? Object.keys(sp.next.weights).length : 0,
    declare: !!(sp.flow && sp.flow.declare), lost: !!(sp.extras && sp.extras.lost), strike: !!(sp.extras && sp.extras.strike),
  };
}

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
  // An IPL side as the model projects it for the day after the season's last match (models/ipl/process.py): its twelve,
  // their order, and the overs each man usually bowls in each phase, which is what the model's captain goes by.
  const T = teams.teams.map((t) => {
    const usual = {};
    for (const x of t.attack || []) usual[x.id] = x.usual;
    return {
      name: t.name, short: t.short, comp: 'IPL', home: t.home_venue || null,
      lineups: { default: { order: t.order.slice(0, 11), impact: t.impact_player || null, plan: (t.attack || []).map((x) => ({ id: x.id, pp: x.usual[0], mid: x.usual[1], death: x.usual[2] })),
        basis: `The twelve the model expects after IPL ${t.season}: the men picked most, the latest matches counting most.` } },
      // a man's usual overs: the model's own projection where it has one (the attack), else his overs a match for the side this season
      squad: t.squad.map((s) => ({ id: s.id, n: s.name, apps: s.apps, pos: r1(s.bat_pos), use: (usual[s.id] || [s.ov_pp, s.ov_mid, s.ov_death]).map(r3), rated: s.in_pool ? 1 : 0, os: s.overseas ? 1 : 0 })),
      rank: t.rating && t.rating.rank,
    };
  });
  const V = venues.venues.filter((v) => sp.venues[v.venue]).map((v) => ({
    id: v.venue, name: groundName(v.name), city: v.city || null, n: v.matches, ipl: v.ipl_matches || 0, last: v.last_match || null,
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
    // what a man usually bowls: his overs a match over his career, by the phases he bowls them in
    const use = (p) => { const o = p.overs_per_match_career || 0, m = (p.bowl && p.bowl.phase_mix) || [0, 0, 0]; return [r3(o * m[0]), r3(o * m[1]), r3(o * m[2])]; };
    const plan = planOf('t20', order.map((id) => [id, use(byId[id])]));
    const squad = cands.slice().sort((x, y) => (y.varp_runs || 0) - (x.varp_runs || 0)).slice(0, 30)
      .map((p) => ({ id: p.id, n: p.name, apps: null, pos: r1(p.bat_pos_career), use: use(p), rated: 1, os: 0, v: r1(p.varp_runs) }));
    for (const id of order) if (!squad.some((x) => x.id === id)) { const p = byId[id]; squad.push({ id: p.id, n: p.name, apps: null, pos: r1(p.bat_pos_career), use: use(p), rated: 1, os: 0, v: r1(p.varp_runs) }); }
    return { name, short, comp: 'T20I', home: null, lineups: { default: { order, impact: null, plan, basis, label: "The model's eleven" } }, squad, rank: null, picked: true };
  }

  // ---- the level of other leagues, rebuilt from the two figures the model publishes for each
  const base = sp.default_env, levels = leagueLevels();
  function leagueLevels() {
    const P = prepare(sp), specs = T.map((t) => ({ name: t.name, order: t.lineups.default.order, plan: t.lineups.default.plan, home: t.home }));
    // a reference sample: every ball of 180 simulated IPL matches (every side at home to every other, twice), as the log-odds they were played at
    const rows = [], lg = new Float64Array(NC);
    let seed = 0;
    for (let rep = 0; rep < 2; rep++) for (const A of specs) for (const B of specs) {
      if (A === B) continue;
      const m = new Match(P, { A, B, first: (seed & 1) ? 'A' : 'B', seed: ++seed, venue: A.home, home: 'A' }).start();
      while (!m.done) {
        const I = m.cur;
        if (!I.sup && !I.free && I.step < 14) { m.logits(I, I.stk, I.nst, I.bowler, I.ovAdd, lg); rows.push(Float64Array.from(lg)); }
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
    // Two directions. Runs: the one direction in which the model's own IPL seasons differ from each other (the first
    // principal axis of the published season levels, which carries nearly all of their spread), kept to runs off the
    // bat. Wickets: the wicket term on its own.
    const dR = seasonAxis(sp.env).map((d, c) => (c >= 6 ? d : 0)), dW = new Array(NC).fill(0); dW[WICKET] = 1;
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
        note: `Rebuilt: the published model gives this league ${r2(L.env_runs_per_over)} runs an over and ${r2(L.env_wkt_pct)} wickets per 100 balls on IPL deliveries, against ${r2(ipl.env_runs_per_over)} and ${r2(ipl.env_wkt_pct)} for the IPL. The game slides the latest IPL level until it gives those two figures.` });
    }
    return { list: out, sample: rows.length, ipl: [r2(ipl.env_runs_per_over), r2(ipl.env_wkt_pct)], zero: [r3(zero[0]), r3(zero[1])] };
  }
  /** the first principal axis of the single-season levels (power iteration on their covariance), with six-hitting counted as up */
  function seasonAxis(env) {
    const rows = Object.keys(env).filter((k) => /^IPL\|\d{4}$/.test(k)).map((k) => env[k]), n = rows.length;
    const mean = rows[0].map((_, c) => rows.reduce((s, r) => s + r[c], 0) / n), X = rows.map((r) => r.map((x, c) => x - mean[c]));
    let v = new Array(NC).fill(1 / Math.sqrt(NC));
    for (let it = 0; it < 200; it++) {
      const w = new Array(NC).fill(0);
      for (const r of X) { const d = r.reduce((s, x, c) => s + x * v[c], 0); for (let c = 0; c < NC; c++) w[c] += d * r[c]; }
      const len = Math.sqrt(w.reduce((s, x) => s + x * x, 0));
      v = w.map((x) => x / len);
    }
    return v[10] < 0 ? v.map((x) => -x) : v;
  }
  const seasonLabel = (k) => k.replace('IPL|', 'IPL ').replace(/(\d{4})-(\d{2})$/, '$1 to 20$2');
  const iplEnvs = Object.keys(sp.env).sort((a, b) => (a === sp.default_env ? -1 : b === sp.default_env ? 1 : (a < b ? 1 : -1))).map((k) => ({ key: k, label: seasonLabel(k) }));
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
    meta: { build: meta.build_utc, cutoff: meta.data_cutoff, matches: meta.counts.matches, balls: meta.counts.deliveries_modelled, halfLife: meta.model.half_life_years, comps: Object.keys(meta.counts.by_comp || {}),
      season: meta.ipl_latest_season, parts: partsOf(sp) },
    comps, teams: T, players: P, venues: V,
    leagues: (leagues.leagues || []).map((l) => ({ comp: l.comp, name: l.name, matches: l.matches, last: l.last_season, rpo: r2(l.env_runs_per_over), wkt: r2(l.env_wkt_pct), strength: r2(l.strength_vs_ipl) })),
    rebuilt: { sample: levels.sample, base, ipl: levels.ipl, zero: levels.zero },
  };
  writeFileSync(join(OUT, 't20.game.json'), JSON.stringify(game));
  manifest.formats.t20 = { params: copyParams('t20', 'ipl'), game: 't20.game.json', meta: game.meta, teams: T.length, venues: V.length, players: Object.keys(P).length,
    derived: { national: national.map((t) => t.name), levels: levels.list.map((e) => e.key) } };
  manifest.modes = { ...manifest.modes, ipl: { sides: comps[0].teams.length, grounds: V.length }, t20i: { sides: comps[1].teams.length, grounds: V.length }, league: { sides: comps[2].teams.length, grounds: V.length, levels: leagueEnvs.length } };
  console.log(`t20 levels: sample of ${levels.sample} balls gives ${levels.zero[0]} runs an over and ${levels.zero[1]} wickets per 100 balls; the model's IPL figures are ${levels.ipl[0]} and ${levels.ipl[1]}`);
}

// ---------------------------------------------------------------- ODIs and Tests
for (const fmt of ['odi', 'test']) {
  const sp = read(`docs/models/${fmt}/data/sim_params.json`);
  const teams = read(`docs/models/${fmt}/data/teams.json`);
  const players = read(`docs/models/${fmt}/data/players.json`);
  const venues = read(`docs/models/${fmt}/data/venues.json`);
  const meta = read(`docs/models/${fmt}/data/meta.json`);
  const newcomers = existsSync(join(FROM, 'docs', 'models', fmt, 'data', 'newcomers.json')) ? read(`docs/models/${fmt}/data/newcomers.json`) : { men: {} };
  // A side that has played since the ball-by-ball data ended: the schedule build has its eleven from the scorecard, and
  // the published workbook takes that over the one in teams.json (docs/models/cricket/app.js, models/intl/recent.py).
  const schedule = existsSync(join(FROM, 'docs', 'models', fmt, 'data', 'schedule.json')) ? read(`docs/models/${fmt}/data/schedule.json`) : {};
  const since = [];
  for (const t of teams.teams) {
    const now = (schedule.sides || {})[t.name];
    if (now && now.last_match > t.last_match) { Object.assign(t, now); since.push(`${t.name} (${now.last_match})`); }
  }
  if (since.length) console.log(`${fmt}: elevens from matches after the data ended: ${since.join(', ')}`);

  const P = {};
  for (const p of players.players) {
    const ba = p.bat && p.bat.all, bo = p.bowl && p.bowl.all;
    P[p.id] = {
      n: p.name, t: p.team || null, h: p.bat_hand || 'R', bt: p.bowl_type || null, bg: p.bowl_group || null, st: p.bowl_subtype || null,
      rb: (p.bat && p.bat.role) || null, rw: (p.bowl && p.bowl.role) || null, pos: r1(p.bat && p.bat.pos), age: r1(p.age),
      ba: ba ? [r1(ba.avg), r1(ba.sr)] : null,
      bo: bo && p.bowl.role ? [r2(bo.econ), r1(bo.avg), r1(bo.sr)] : null,
      mix: p.bowl && p.bowl.phase_mix ? p.bowl.phase_mix.map(r3) : null, last: p.last_played || null,
    };
  }
  const where = { asia: 'Asia', sena: 'England, Australia, South Africa or New Zealand', other: 'other conditions' };
  const listed = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || '');
  const lineup = (lu, basis) => (lu && lu.order && lu.plan ? { order: lu.order.slice(0, 11), plan: lu.plan, date: lu.date || null, country: lu.country || null, basis } : null);
  const same = (a, b) => a && b && a.order.join() === b.order.join() && JSON.stringify(a.plan) === JSON.stringify(b.plan);
  const T = teams.teams.map((t) => {
    const lineups = { default: lineup(t.default, t.default && t.default.from_match ? `The most recent eleven: ${day(t.default.date)}, in ${t.default.country}.` : 'The usual eleven.') };
    const usual = lineup(t.usual, `The usual eleven: the men picked most over the side's last matches, to ${day(t.usual && t.usual.date)}.`);
    if (usual && !same(usual, lineups.default)) lineups.usual = usual;
    // Tests: the usual eleven with the balance of spin and pace the side is expected to pick in a part of the world
    // (models/intl/team.py `balanced`). The export has one only where it differs from the plain usual eleven.
    const men = (ids) => ids.map((id) => (players.players.find((p) => p.id === id) || {}).name || ((t.squad.find((q) => q.id === id) || {}).name) || id);
    for (const [reg, lu] of Object.entries(t.usual_in || {})) {
      const base = (t.usual && t.usual.xi) || [], xi = (lu && lu.xi) || [];
      const ins = men(xi.filter((id) => !base.includes(id))), outs = men(base.filter((id) => !xi.includes(id)));
      const want = t.spinners && t.spinners[reg];
      const L = lineup(lu, `The usual eleven, rebalanced for Tests in ${where[reg] || reg}${want != null ? `, where the model expects ${t.name} to pick about ${want.toFixed(1)} spinners` : ''}: ${listed(ins)} for ${listed(outs)}.`);
      if (L && ins.length) lineups[`usual_${reg}`] = L;
    }
    // Tests: the last eleven of a side that has just played takes on that balance too, when it now plays in another part
    // of the world (models/intl/team.py; the page's lineupFor reads `default_in`). One only where it differs from the last eleven.
    for (const [reg, lu] of Object.entries(t.default_in || {})) {
      const base = (t.default && t.default.xi) || [], xi = (lu && lu.xi) || [];
      const ins = men(xi.filter((id) => !base.includes(id))), outs = men(base.filter((id) => !xi.includes(id)));
      const want = t.spinners && t.spinners[reg];
      const L = lineup(lu, `The most recent eleven (${day(t.default && t.default.date)}, in ${t.default && t.default.country}), rebalanced for Tests in ${where[reg] || reg}${want != null ? `, where the model expects ${t.name} to pick about ${want.toFixed(1)} spinners` : ''}: ${listed(ins)} for ${listed(outs)}.`);
      if (L && ins.length) lineups[`default_${reg}`] = L;
    }
    for (const [reg, lu] of Object.entries(t.by_region || {})) {
      // the latest eleven is itself the most recent one in its own part of the world
      if (!lu || (t.default && (lu.from_match === t.default.from_match || (t.default.country && ((teams.region_of || {})[t.default.country] || 'other') === reg)))) continue;
      const L = lineup(lu, `The most recent eleven in ${where[reg] || reg}: ${day(lu.date)}, in ${lu.country}.`);
      if (L) lineups[reg] = L;
    }
    // the eleven the model expects of the side today: its last one if it has just played, else its usual one (models/intl/team.py).
    // `first` is that choice on the day the data ends; the game makes it again on the day a match is set up (data.js lineupKeyFor).
    const idle = t.last_match && teams.data_to ? Math.max(0, daysBetween(t.last_match, teams.data_to)) : 0;
    return {
      name: t.name, short: t.short, region: t.region || null, lineups, first: lineups.usual && idle > (teams.fresh_days || 0) ? 'usual' : 'default', last: t.last_match || null,
      squad: t.squad.map((s) => ({ id: s.id, n: s.name, apps: s.apps, pos: r1(s.bat_pos), use: s.usage ? s.usage.map(r3) : null, rated: sp.batters[s.id] || sp.bowlers[s.id] ? 1 : 0 })),
      rank: t.rating && t.rating.rank,
    };
  }).filter((t) => t.lineups.default);
  // every player a side can field needs a name
  for (const t of T) for (const s of t.squad) if (!P[s.id]) P[s.id] = { n: s.n, t: t.name, h: null, bt: null, bg: null, st: null, rb: null, rw: null, pos: s.pos, ba: null, bo: null, mix: null, last: null };
  // what the age and the records in other cricket of a man without a rating are worth, where the export has them (newcomers.json)
  const own = {};
  for (const t of T) for (const s of t.squad) if ((!sp.batters[s.id] || !sp.bowlers[s.id]) && newcomers.men[s.id]) own[s.id] = newcomers.men[s.id];
  const V = venues.venues.filter((v) => sp.venues[v.venue]).map((v) => ({
    id: v.venue, name: groundName(v.name), city: v.city || null, country: v.country || sp.venues[v.venue].country || null, n: v.matches, last: v.last_match || null,
    m: venueStats(v, [['rpo', 'all_rpo_mult'], ['wpo', 'all_wpo_mult'], ['rpw', 'all_rpw_mult'], ['spin_wpo', 'spin_wpo_mult'], ['pace_wpo', 'pace_wpo_mult'], ['late_rpw', 'late_rpw_mult']]),
  }));
  const countries = (venues.countries || []).map((c) => ({ name: c.country, season: c.season || null, m: venueStats(c, [['rpo', 'all_rpo_mult'], ['wpo', 'all_wpo_mult'], ['rpw', 'all_rpw_mult'], ['spin_wpo', 'spin_wpo_mult'], ['pace_wpo', 'pace_wpo_mult']]) }))
    .filter((c) => sp.env[c.name]);
  const game = {
    fmt,
    meta: { build: meta.build_utc, cutoff: meta.data_cutoff, matches: meta.counts.matches, balls: meta.counts.deliveries_modelled, halfLife: meta.model.half_life_years, parts: partsOf(sp) },
    teams: T, players: P, venues: V, countries, regionOf: teams.region_of || {}, own,
    ...(teams.fresh_days != null ? { freshDays: teams.fresh_days } : {}),
    ...(teams.spin_factors ? { spinFactors: teams.spin_factors } : {}),
  };
  writeFileSync(join(OUT, `${fmt}.game.json`), JSON.stringify(game));
  manifest.formats[fmt] = { params: copyParams(fmt, fmt), game: `${fmt}.game.json`, meta: game.meta, teams: T.length, venues: V.length, players: Object.keys(P).length, unrated: Object.keys(own).length };
  manifest.modes = { ...manifest.modes, [fmt]: { sides: T.length, grounds: V.length, countries: countries.length } };
}

// ---------------------------------------------------------------- each model's own account of how good it is
/** The report card the game shows for a format. Every figure and every sentence is the model's own: it is read from
    the method note the model's build writes beside its parameters (docs/models/<dir>/data/method.md), which says how
    the model did on matches it had not seen and where it is weak. Nothing is worked out here. Where the same figures
    are also published as numbers (diagnostics.json, for ODIs and Tests) the two are checked against each other.
    If the note changes shape this throws, so a card is never left out or half filled without anyone noticing. */
function reportCard(dir) {
  const from = `docs/models/${dir}/data/method.md`, md = readFileSync(join(FROM, from), 'utf8');
  const need = (x, what) => { if (x == null || x === false || (Array.isArray(x) && !x.length)) throw new Error(`${from}: could not find ${what}. The note has changed shape: see reportCard in tools/cricket-data.mjs.`); return x; };
  // as plain words: no bold, no code marks, no pointers into the note or the repository's reports
  const plain = (t) => t.replace(/\*\*/g, '').replace(/\s*\((?:`[^`)]*`(?:, )?)+\)/g, '').replace(/`([^`]*)`/g, '$1').replace(/\s*\(sections? [\d and,]+\)/g, '').replace(/\s+/g, ' ').replace(/ ([.,:;])/g, '$1').trim();
  const bullets = (text) => { const out = []; let cur = null; for (const line of text.split('\n')) { if (/^\* /.test(line)) { cur = [line.slice(2).trim()]; out.push(cur); } else if (cur && /^\s{2,}\S/.test(line)) cur.push(line.trim()); else cur = null; } return out.map((b) => b.join(' ')); };
  const parts = md.split(/^## /m), head = parts[0], section = (re) => need(parts.slice(1).find((x) => re.test(x.split('\n')[0])), `the section ${re}`);
  const lead = (list, re) => list.find((b) => re.test(b));
  const stands = plain(need(lead(bullets(head), /^\*\*How it stands\.\*\*/), 'the line "How it stands"').replace(/^\*\*How it stands\.\*\*\s*/, ''));
  const m = need(/^On ([\d,]+) decided (.+?) that it had not seen(?:, (with the toss known))?, its log loss is ([\d.]+)\. The model it replaced has ([\d.]+), a results-only Elo ([\d.]+) and a coin ([\d.]+)\.$/.exec(stands), 'the scores in "How it stands"');
  const market = lead(bullets(head), /^\*\*It has not been shown to beat the market\.\*\*$/) ? 'It has not been shown to beat the market.' : null;
  const seen = section(/^\d+\. How it did on /);
  // the favourites table: | quoted | matches | said | won |
  const lines = seen.split('\n'), at = lines.findIndex((l) => /^Favourites, .*:$/.test(l));
  need(at >= 0, 'the favourites table');
  const rows = [];
  for (let i = at + 1; i < lines.length; i++) {
    const c = lines[i].split('|').map((x) => x.trim());
    if (!lines[i].trim()) { if (rows.length) break; continue; }
    if (c.length < 6) break;
    if (/^quoted$|^-+$/.test(c[1])) continue;
    const r = { bin: c[1], n: Number(c[2].replace(/,/g, '')), said: Number(c[3].replace('%', '')) / 100, won: Number(c[4].replace('%', '')) / 100 };
    need(/^\d+-\d+%$/.test(r.bin) && r.n > 0 && r.said > 0 && r.said <= 1 && r.won >= 0 && r.won <= 1, `a favourites row that reads (${lines[i]})`);
    rows.push({ bin: r.bin.replace('-', '–'), n: r.n, said: r3(r.said), won: r3(r.won) });
  }
  need(rows, 'the rows of the favourites table');
  // what the note says beside the tables: each line leads with a few words in bold, kept apart so the page can set them the same way
  const notes = [];
  for (const b of bullets(seen)) {
    const q = /^\*\*(.+?)\*\*(.*)$/.exec(b);
    if (q) notes.push({ lead: plain(q[1]), rest: plain(`x${q[2]}`).slice(1) });
  }
  need(notes.length >= 2, 'the notes beside the tables');
  // the weaknesses, some led by a few words in bold as the notes are
  const weak = need(bullets(section(/^\d+\. Known weaknesses/)).map((b) => { const q = /^\*\*(.+?)\*\*(.*)$/.exec(b); return q ? { lead: plain(q[1]), rest: plain(`x${q[2]}`).slice(1) } : { lead: '', rest: plain(b) }; }), 'the known weaknesses');
  const title = need(/^# (.+): method\s*$/m.exec(md), 'the title')[1];
  // the one score the note gives for what the game shows every ball: the log loss of a delivery, beside the old model's
  const bl = need(/^\| Log loss a delivery \| ([\d,]+) deliveries \| ([\d.]+) \| ([\d.]+) \| ([+-][\d.]+) \[([+-][\d.]+), ([+-][\d.]+)\] \|/m.exec(seen), 'the row "Log loss a delivery"');
  const ball = { n: Number(bl[1].replace(/,/g, '')), old: Number(bl[2]), model: Number(bl[3]), diff: Number(bl[4]), lo: Number(bl[5]), hi: Number(bl[6]) };
  need(ball.n > 1000 && ball.old > 0 && ball.model > 0 && Math.abs(ball.model - ball.old - ball.diff) < 0.00011 && ball.lo <= ball.diff && ball.diff <= ball.hi, 'a delivery row that reads');
  const card = { from, title, stands, n: Number(m[1].replace(/,/g, '')), of: m[2], toss: !!m[3], scores: { model: Number(m[4]), old: Number(m[5]), elo: Number(m[6]), coin: Number(m[7]) }, market, ball,
    fav: { of: lines[at].replace(/^Favourites, /, '').replace(/:$/, ''), rows }, notes, weak };
  // the same figures as numbers, where the build publishes them
  const dg = read(`docs/models/${dir}/data/diagnostics.json`).confirmed;
  if (dg) {
    const near = (a, b, tol, what) => { if (!(Math.abs(a - b) <= tol)) throw new Error(`${from}: ${what} is ${a} in the note and ${b} in diagnostics.json`); };
    near(card.n, dg.decided, 0, 'the number of decided matches');
    near(card.scores.model, dg.rows[0].new, 0.00051, 'the model\'s log loss'); near(card.scores.old, dg.rows[0].old, 0.00051, 'the old model\'s log loss'); near(card.scores.elo, dg.rows[0].elo, 0.00051, 'Elo\'s log loss');
    near(rows.length, dg.favourites.length, 0, 'the number of favourites rows');
    dg.favourites.forEach((f, i) => { near(rows[i].n, f.n, 0, `matches at ${f.bin}`); near(rows[i].said, f.said, 0.00051, `said at ${f.bin}`); near(rows[i].won, f.won, 0.00051, `won at ${f.bin}`); });
  }
  return card;
}
for (const [fmt, dir] of [['t20', 'ipl'], ['odi', 'odi'], ['test', 'test']]) manifest.formats[fmt].card = reportCard(dir);

writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(join(FIX, 'SOURCE.json'), JSON.stringify({ source: manifest.source, commit, engines: manifest.engines }, null, 2) + '\n');
for (const [k, f] of Object.entries(manifest.formats)) console.log(`${k}: ${f.teams} sides, ${f.venues} grounds, ${f.players} players, params ${(f.params.bytes / 1024).toFixed(0)} KB (to ${f.meta.cutoff})`);
console.log(`from ${manifest.source}@${commit.slice(0, 7)}`);

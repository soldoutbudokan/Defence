// Team colours: every side has one, and no two sides are ever shown in colours that could be confused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchColors, teamColor, teamHues, apart, contrast, deltaE, inkOn, HUE_LIST, TEAM_NAMES } from '../../app/js/cricket/colors.js';

// where a side's colour is drawn as a mark: the app's cards in its light and dark looks, and the scoreboard in each.
// (On a tinted tile a colour only ever fills a badge that carries the side's name.)
const SURFACES = { card: '#ffffff', 'dark card': '#12151f', board: '#101826', 'board (dark look)': '#141d2a' };
const game = (f) => JSON.parse(readFileSync(new URL(`../../app/data/cricket/${f}.game.json`, import.meta.url), 'utf8'));

test('colours: every side in the data has colours of its own', () => {
  const names = new Set();
  for (const f of ['t20', 'odi', 'test']) for (const t of game(f).teams) names.add(t.name);
  for (const n of names) assert.ok(TEAM_NAMES.includes(n), `${n} has no colours`);
});

test('colours: every colour reads on every surface it is drawn on, and its ink reads on it', () => {
  for (const h of HUE_LIST) {
    for (const [name, s] of Object.entries(SURFACES)) assert.ok(contrast(h, s) >= 3, `${h} on ${name}: ${contrast(h, s).toFixed(2)}`);
    assert.ok(contrast(inkOn(h), h) >= 3.9, `ink on ${h}: ${contrast(inkOn(h), h).toFixed(2)}`);
  }
});

test('colours: any two sides that can meet are told apart, with normal vision and without', () => {
  const t20 = game('t20');
  const lists = [...t20.comps.map((c) => c.teams), game('odi').teams.map((t) => t.name), game('test').teams.map((t) => t.name)];
  let pairs = 0, kept = 0;
  for (const list of lists) for (const a of list) for (const b of list) {
    if (a === b) continue;
    const c = matchColors(a, b);
    pairs++; if (c.own[0] && c.own[1]) kept++;
    assert.ok(apart(c.A, c.B), `${a} v ${b}: ${c.A} and ${c.B} are too close`);
    assert.equal(c.A, teamHues(a)[c.own[0] ? 0 : 1], `${a} wears a colour that is not its own`);
    assert.equal(c.inkA, inkOn(c.A)); assert.equal(c.inkB, inkOn(c.B));
  }
  assert.ok(pairs > 1000 && kept / pairs > 0.75, `${kept} of ${pairs} pairings keep both first colours`);
  assert.deepEqual(teamColor('India'), { bg: teamHues('India')[0], fg: inkOn(teamHues('India')[0]) });
});

test('colours: the distance agrees with the palette validator on a pair it was checked against', () => {
  // validate_palette.js reports 38.0 (normal) and 31.9 (protan) for this pair
  assert.ok(Math.abs(deltaE('#2266e9', '#dd7712') - 38.0) < 0.1);
  assert.ok(Math.abs(deltaE('#2266e9', '#dd7712', 'protan') - 31.9) < 0.1);
});

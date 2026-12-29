# Cricket

A captain's game played on the [BeatingAnything](https://github.com/soldoutbudokan/BeatingAnything)
ball-by-ball models. It has its own tab in the app. Every match is a one-off: choose a
format, two sides and a ground, toss, and play it out.

The game exists to show the models at work, so it adds nothing to them. Each ball is
drawn from the probabilities the published model gives for that batter, that bowler,
that ground and that state of the match. The screens show those probabilities, where
they come from, and what they imply for the result.

## What you decide

- The toss, when you win it.
- Your eleven and its batting order, before the match.
- Who bowls each over while your side fields. The model's own choice is marked, and you
  may take it or leave it.
- Who comes in next when a wicket falls.
- In a Test, when to declare and whether to enforce the follow-on.

You can captain one side, both, or neither. A side you do not captain follows the
model's captaincy, which is the captaincy the published simulators use. When you skip
ahead (five overs, to the next wicket, to the end of the innings or of the match) the
model's captains decide for both sides until play stops.

There is no dial for batting aggression and there are no field settings: the models
have no term for either. For the same reason there are no shot descriptions, wagon
wheels or pitch maps. Nothing on screen is invented.

## What the screens show

- **The next ball.** The band on the scoreboard is the model's forecast for the ball
  about to be bowled: one segment for each outcome, as wide as its chance. When the ball
  is bowled a pin slides to the random draw, and the outcome is the segment it stops in.
- **Why.** For each ball the model adds up a set of terms (the state of the innings, the
  batter, the bowler, the pair of them, the ground, the league and season, and others).
  The Why tab shows what each group of terms is worth for this ball, in runs and in
  chance of a wicket, and lets you put another batter or bowler in to see what changes.
- **Forecast.** The chance of each result and the likely final score. The game finds
  them by playing the rest of the match many times from the ball about to be bowled
  (3,000 times in a T20, 2,000 in an ODI, 900 in a Test), with the model's captains in
  charge of both sides.
- **The hidden day.** Before the first ball the model draws how this match will differ
  from expectation: a draw for the match, one for each innings, and in Tests one for
  each side and the overs the weather will allow. Nobody in the match can see them, and
  the forecast does not know them. The X-ray switch shows the draws, what they have been
  worth ball by ball, and a second forecast that is told them.
- **Scorecard**, with partnerships, run charts and the bowling.

## The five modes

| Mode | Model | Sides and grounds | How faithful |
| --- | --- | --- | --- |
| IPL | T20 | The ten franchises with the model's 2026 elevens and Impact Player; 266 grounds | The published simulator's matches, seed for seed |
| ODI | ODI | 23 national sides; 128 grounds | The published simulator's matches, ball for ball |
| Test | Test | 11 national sides; 73 grounds | The published simulator's matches, ball for ball |
| T20I | T20 | 13 national sides; 266 grounds | Built for the game (see below) |
| Other T20 | T20 | Any side the model has, at the level of one of 16 leagues | Built for the game (see below) |

The pitch and dew settings on the setup screen are the published simulators' own
optional condition terms.

Two things are worked out for the game, because the published T20 export carries
lineups and season terms for the IPL only. Both are marked on screen wherever they are
used.

- **National T20 sides.** An eleven for each country with enough current players in the
  model's pool, picked by the model's own published value of each player. They are not
  real squads. The export does not say who still plays for his country, so a retired
  name can turn up. Any eleven can be changed before the match.
- **The level of other leagues.** For each league the model publishes two figures: the
  runs an over and the wickets per 100 balls that IPL deliveries would yield at that
  league's level. The game shifts the IPL 2026 level until it gives those two figures.
  That is a two-number reading of a ten-number term.

Both would become exact with real squads and each league's own season terms, which
means refitting from the ball-by-ball source data.

## The data

The game's data is copied from a checkout of BeatingAnything by one script:

```
node tools/cricket-data.mjs --from ../BeatingAnything
```

It writes, under `app/data/cricket/`:

- `<format>.params.json`: the published `sim_params.json`, byte for byte. This is the
  model.
- `<format>.game.json`: what the game needs around it (sides, lineups, names, grounds).
  For the IPL, ODIs and Tests it only selects and renames fields.
- `manifest.json`: the source commit and a hash of every parameter file.

It also copies the two published simulators into `tests/fixtures/cricket/upstream/`,
where the tests check the game's engine against them. Nothing is fitted by the script.
Run it again after the models are republished, then run the tests.

## How it is built

```
app/js/cricket/engine.js     the match engine: the published arithmetic, one ball at a time
app/js/cricket/game.js       the captain's game around it: decisions, commentary, saving
app/js/cricket/explain.js    what each group of terms is worth for a ball
app/js/cricket/forecast.js   playing the rest of a match many times
app/js/cricket/worker.js     runs the forecasts off the main thread
app/js/cricket/data.js       loading, lineups, grounds, bowling plans
app/js/ui/cricket-*.js       the screens
app/css/cricket.css          their styles
```

The published simulators play whole matches at a time. The game needs to stop after
every ball, take a captain's decision and carry on, so the engine is a rewrite of the
same arithmetic as a stepper. The tests hold it to the originals:

- the same scorecards as the published T20 simulator, seed for seed, and the same
  ODIs and Tests ball for ball;
- the terms shown for a ball add up to the log-odds the engine plays;
- a match saved part-way and loaded again plays the same balls;
- choosing what the model would choose gives the model's match;
- any legal captaincy leaves a consistent scorecard;
- a rebuilt league level gives the runs and wickets the model publishes for that league.

## Saving, and the clock

One match at a time is kept in the browser where you played it, in progress or
finished: it survives a reload, and the Cricket home screen offers to resume it or look
back at it. The match itself does not follow you to another device. The scores of your
last eight matches and the sides you last chose in each mode are kept in the app's own
store, and sync with everything else. Time spent in the game counts towards the app's
limits like any other screen.

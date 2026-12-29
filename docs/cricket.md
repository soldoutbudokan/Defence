# Cricket

A captain's game played on the [BeatingAnything](https://github.com/soldoutbudokan/BeatingAnything)
ball-by-ball models. It has its own tab in the app. Every match is a one-off: choose a
format, two sides and a ground, toss, and play it out.

The game exists to show the models at work, so it adds nothing to them. Each ball is
drawn from the probabilities the published model gives for that batter, that bowler,
that ground and that state of the match. The screens show those probabilities, where
they come from, what they imply for the result, and how far the model that made them
has earned belief.

## What you decide

- The toss, when you win it. Each choice shows how often you win when the model plays
  the match out that way. In a Test the screen also says what captains in that country
  usually do, which the Test model has a term for.
- Your eleven and its batting order, before the match.
- Who bowls each over while your side fields.
- Who comes in next when a wicket falls.
- In a Test, when to declare and whether to enforce the follow-on.

Beside every choice stands the model's own captain. He is a second fitted model, of how
real captains use their bowlers (and, in T20, whom they send in next). Each candidate
shows the chance he would pick that man, and the one he did pick is marked. His pick is
a draw from those odds, so it is often not the likeliest man. Take it or leave it: the
ball-by-ball feed records whose call each over was and how often he would have made it.

You can captain one side, both, or neither. A side you do not captain follows the
model's captain, as the published simulators do. Two switches in the match menu hand
him your bowling changes or your batting order for the rest of the match.

Playing a ball or an over at a time, the game stops at every choice. A skip (five
overs, to the next wicket, a session, to the end of the innings) leaves the bowling and
the batting order to the model's captain until play stops. It still stops where he
would declare or where a follow-on is on offer, and asks you. Only "To the end of the
match" takes those calls for you too.

The men you can choose from sit above the Ball button in one grid, every man in view
(four to a row on a phone, three on the narrowest, so that every name is whole).
The men who have bowled this innings come first, in the order they came on, and the
rest follow in the order of the model captain's odds. Each chip carries those odds as a
figure and as a bar, and a dot marks the man his draw fell on. Until you choose, the
man named on the scoreboard is "the model's pick so far"; once you choose he is "your
pick". On a keyboard the number on a chip picks its man. Compare opens the same men as
a table: what the model expects of one ball from each to each batter, with the best
figure in each column in bold, and the rest of the eleven under a fold. On a wide
screen the grid stays in view between choices (your attack while you field, the men to
come while you bat), so the dock is one height all innings and the scoreboard above it
keeps one layout.

There is no dial for batting aggression and there are no field settings: the models
have no term for either. For the same reason there are no shot descriptions, wagon
wheels or pitch maps. Nothing on screen is invented.

## What the screens show

- **The next ball.** The strip on the scoreboard is the model's forecast for the ball
  about to be bowled: one band for each kind of outcome, as wide as its chance, with the
  chance under it. When the ball is bowled a marker slides to the random draw; the
  outcome is the band it stops in, and the score, the result's tag and the lit band all
  change in the same frame. At rest the last ball stays above the next one, in words and
  as the small strip it was drawn on, so the sentence about where the draw fell sits on
  the chances that draw was made against. When nobody is facing yet (a wicket has fallen
  and the next batter is not in), the last ball stays on the strip itself, marker and all.
- **Eight bands, eleven outcomes.** The model has eleven outcomes for a ball and the
  strip has eight bands. Tap Wkt or Extra to split them: a wicket into out to the bowler
  and run out; an extra into wide, no-ball and byes or leg-byes. A wide or a no-ball
  then gets a second draw from a small table, for the runs it goes for and, now and
  then, a wicket.
- **Figures that add up.** A row of figures on the page is rounded as a row, so that it
  adds up as written: the eight chances come to 100.0, a split band's parts come to the
  band, the rows of the Why ledger come to the gap between its first figure and its
  last, and a captain's odds over the men he could turn to come to 100.
- **Why.** For each ball the model adds up a set of terms (the state of the innings, the
  batter, the bowler, the pair of them, the ground, the league and season, and others).
  The Why tab is a ledger: it starts from the model's base rate, gives each group of
  terms a row with what it is worth for this ball in runs and in chance of a wicket, and
  ends on the chances the ball is bowled at. A row names the outcome it moves most when
  it moves one by half or more ("no-ball ×2.32"), and opens to a table of what each of
  its terms does to the odds of all ten outcomes against a dot ball. You can put another
  batter or bowler in to see what changes. The rows add up to the ball exactly: the
  visible groups share the gap between the base rate and the ball without the hidden
  draws, and the hidden draws come last, as the ball as it is against that. Where the
  model's reading of the crease differs from what happened, the row says so. The model
  keeps no record of who came in when: after a wicket it reads the striker as the new
  man unless he has faced more balls than have been bowled since, so a batter who was
  in before the wicket fell can get the new man's row, and the ledger marks it "read as
  the new man".
- **Forecast.** The chance of each result and the likely final score. The game finds
  them by playing the rest of the match many times from the ball about to be bowled
  (3,000 times in a T20, 2,000 in an ODI, 900 in a Test), with the model's captains in
  charge of both sides. One moment of a match has one forecast: the toss counts the
  match as the game then begins it and hands the count to the first ball, and the story
  chart's point for a moment is the scoreboard's finished count of it. Every chance
  carries the noise of its count (a band round the story's lines, a plus-or-minus at the
  toss), and the panel says that this noise is not the model's accuracy. A count shows
  on the scoreboard twice at most, part-way and finished, and the figures stay in a
  quieter ink until the finished one is in.
- **The hidden day.** The models do not treat a match as so many separate balls. They
  draw how things will go against expectation for the match, each side, each innings,
  each passage of play, each bowler, each spell and each batter, and in Tests how many
  overs the weather will allow. Nobody in the match can see the draws, and the forecast
  does not know them. The X-ray switch shows them: the draws in play on each ball, each
  with its share of the ledger's hidden row (the shares add up to that row), what they
  have been worth so far in runs and wickets, and a second forecast that is told them.
- **Scorecard**, with partnerships, run charts and the bowling.
- **On a phone** the four tabs sit under the title and each takes the whole screen:
  Match (the scoreboard, the men at the crease and the ball-by-ball feed), Scorecard,
  Why and Forecast. A tab opens at its top. Whenever the scoreboard is out of sight the
  title line carries the score, the last ball and the win chance, so a ball bowled from
  any tab shows where you are looking.
- **How far to trust them.** Each model's build writes a method note that says how it
  did on matches it had not seen and where it is weak. The game lays that note out on
  the Cricket home screen and behind a link under every forecast: the model's log loss
  beside the model it replaced, a results-only Elo and a coin; how often its favourites
  won against what it said, with the range chance alone allows for that many matches;
  the note's one score for a single ball (the log loss of a delivery, beside the old
  model's); and its own list of weaknesses. The words and figures are the note's. Three
  things are worked out here and labelled so: the range; a count of the favourites
  table's rows against the matches the note scores, said where they differ; and "In
  plain words", which reads the note's two hardest figures back (whether the odds are
  too sure of themselves, and whether the model adds anything beside a rating that
  knows only results). One sentence of the Test note is left out, because it is about
  associate sides and Tests have none.
- **Names.** A man has one short name, the one he goes by, wherever space is tight. The
  data writes a player by initials and family name ("JJ Bumrah") unless he is known by
  his given name ("Kuldeep Yadav"), and the short name follows that: Bumrah, Kuldeep. A
  family name shared by many (Sharma, Patel, Singh, Khan and the like) never stands
  alone. A short table holds the best-known men the rule gets wrong (Rohit, Axar,
  Rinku, Hardik). Two men in one match who would share a short name get their full
  names. Scorecards and elevens use the name as published.

## The five modes

| Mode | Model | Sides and grounds | How faithful |
| --- | --- | --- | --- |
| IPL | T20 | The ten franchises with the model's expected elevens and Impact Player; 267 grounds | The published simulator's matches, seed for seed |
| ODI | ODI | 23 national sides; 126 grounds | The published simulator's matches, ball for ball |
| Test | Test | 11 national sides; 73 grounds | The published simulator's matches, ball for ball |
| T20I | T20 | 13 national sides; 267 grounds | Built for the game (see below) |
| Other T20 | T20 | Any of the 24 sides, at the level of one of 16 leagues | Built for the game (see below) |

The pitch and dew settings on the setup screen are the published simulators' own
optional condition terms.

In ODIs and Tests the eleven a side starts with is the one the model's pipeline expects
of it on the day you set the match up: its last eleven if it has played within the
format's fresh days (10 for ODIs, 30 for Tests), else its usual eleven. In Tests the
usual eleven takes the balance of spin and pace the side picks in that part of the
world, so it changes with the ground: India's usual eleven in Asia has two more
spinners than its usual eleven elsewhere. The last eleven of a side that has just
played changes its spinners in the same way when the match is in another part of the
world. The setup marks which eleven is the model's pick and says why. An eleven you
choose or change stays as you left it.

The IPL's level of play can be set to any season the model fitted. The season to come
has no level of its own until it is played: the model plays it at the last season's,
and the setup says so.

For an IPL match the ground picker lists the two sides' home grounds, then the other
grounds the IPL has used by IPL matches played, then the rest of the world's. A few
ground names are shortened where the data's name carries a sponsor's alias in brackets
or a full honorific; the model's term for the ground is untouched. Every ground's
figures say how many matches they rest on, and are marked as thin evidence under
twenty. The model publishes no range for them.

Two things are worked out for the game, because the published T20 export carries
lineups and season terms for the IPL only. Both are marked on screen wherever they are
used.

- **National T20 sides.** An eleven for each country with enough current players in the
  model's pool, picked by the model's own published value of each player. They are not
  real squads. The export does not say who still plays for his country, so a retired
  name can turn up. Any eleven can be changed before the match.
- **The level of other leagues.** For each league the model publishes two figures: the
  runs an over and the wickets per 100 balls that IPL deliveries would yield at that
  league's level. The game shifts the IPL level until it gives those two figures. That
  is a two-number reading of a ten-number term.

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
  For the IPL, ODIs and Tests it only selects and renames fields. A side that has
  played since the ball-by-ball data ended takes its elevens from the published
  schedule, as the published workbook does.
- `manifest.json`: the source commit, a hash of every parameter file, and each model's
  report card. The card is read out of the method note the model's build writes
  (`docs/models/<model>/data/method.md`) and checked against the published diagnostics
  where both give a figure. The script stops if a note changes shape, so a card is
  never half-filled.

It also copies the two published simulators into `tests/fixtures/cricket/upstream/`,
where the tests check the game's engine against them. Nothing is fitted by the script.
Run it again after the models are republished, then run the tests.

A rebuilt model may carry tables the engine does not know. The published simulators
treat every newer table as optional, and so does the engine, but a table it skips is a
table the game no longer plays. The parity tests catch that: they fail at the first
ball that differs.

## How it is built

```
app/js/cricket/engine.js     the match engine: the published arithmetic, one ball at a time
app/js/cricket/game.js       the captain's game around it: decisions, commentary, saving
app/js/cricket/explain.js    the ledger: what each group of terms is worth for a ball
app/js/cricket/forecast.js   playing the rest of a match many times
app/js/cricket/worker.js     runs the forecasts off the main thread
app/js/cricket/data.js       loading, lineups, grounds, bowling plans
app/js/cricket/view.js       scorecards, commentary and figures as the screens show them
app/js/ui/cricket-*.js       the screens
app/css/cricket.css          their styles
```

The published simulators play whole matches at a time. The game needs to stop after
every ball, take a captain's decision and carry on, so the engine is a rewrite of the
same arithmetic as a stepper. The tests hold it to the originals:

- the same scorecards as the published T20 simulator, seed for seed, and the same
  ODIs and Tests ball for ball, with the chance of every outcome on every ball;
- the same again on an older export, without the captain, the hidden draws or the
  newer tables;
- the terms shown for a ball add up to the log-odds the engine plays;
- a match saved part-way and loaded again plays the same balls;
- choosing what the model's captain would choose gives the model's match: bowlers,
  batters, declarations and the follow-on;
- any legal captaincy leaves a consistent scorecard;
- a forecast that does not know the hidden day redraws it, and one that does keeps it;
- a rebuilt league level gives the runs and wickets the model publishes for that league;
- the parameter files are the ones the manifest names, untouched, and each report card
  is whole.

`CK_PARITY=8 npm test` plays eight times as many matches against the published
simulators.

The browser tests play an IPL match to a result and a Test to its end, choose bowlers
and batters against the model's odds, reach a declaration by a skip, check that the
ledger adds up on the page, and open the report card. The website tests play an over
offline, under the site's content policy, with the forecast worker running.

## Saving, and the clock

One match at a time is kept in the browser where you played it, in progress or
finished: it survives a reload, and the Cricket home screen offers to resume it or look
back at it. A saved match belongs to the models it was played on. After the data is
copied again from a newer build, an old match cannot be carried on: the game says so
and clears it. The match itself does not follow you to another device. The scores of
your last eight matches and the sides you last chose in each mode are kept in the app's
own store, and sync with everything else. Time spent in the game counts towards the
app's limits like any other screen.

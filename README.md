# Defence

A feed to reach for instead of Twitter. A small deck of cards that are worth reading,
short drills in between, and a hard stop.

- **The feed.** One card per swipe. Each card gives the point in a sentence or two, why
  it is worth the time, the source, and how sure we are. Swipe
  up for the next one and down to go back, right for *alpha*, left for *slop*; the ratings change what is picked and shown next.
  The deck is finite: it ends, says when the next cards arrive, and says so when
  nothing good came in.
- **Your accounts.** A handful of X accounts read in depth twice a day (threads,
  replies, quotes, the links they share), turned into a short digest, with overlaps
  and what is new since yesterday.
- **Drills between cards.** Spaced repetition for your own facts (imported from
  RemNote), French in bursts, card counting from running count to deviations, and
  quick brain games. Difficulty adapts to hold you at roughly five right in six.
  Drills ride along with cards (one for every two); a refresh with no new cards
  brings no new drills either, apart from one warm-up round on the day's first visit.
- **Rikken.** The four-player Dutch trick game against three AI players that learned by
  self-play and never see your cards. How it works: `tools/rikken/README.md`.
- **Breaking news.** A notification when something big happens in sport or the world, so
  there is no need to check X for it. See `docs/alerts.md`.
- **Lock in.** Time is counted across the whole day. At your limit it tells you to
  stop, and gets blunter and more effortful to dismiss each time you ignore it.
- **Interception.** A browser extension and an iPhone Shortcut send X's home feed
  here while still letting a single tweet link open.
- **Scoreboard.** Minutes, interceptions, cards reviewed, French and counting
  progress, cards marked alpha, week by week.
- **Cricket.** A captain's game played on the BeatingAnything ball-by-ball models:
  IPL, T20I, other T20 leagues, ODIs and Tests at any ground the models know. Every
  ball shows the model's odds, why they are what they are, and what they do to the
  result. Every choice shows what the model's own captain would do, and each model
  comes with its record on matches it had not seen. See `docs/cricket.md`.

## How it is put together

```
app/         the web app: static files, no build step (Preact + htm, vendored)
extension/   browser extension that redirects X's feeds
pipeline/    scripts the feed agent runs: harvest, validate, schedule; the X reader
agent/       the feed agent's instructions
alerts/      the breaking-news checker, a Cloudflare Worker
docs/        setup guides
tools/voice/ makes the French recordings (see its README)
tests/       unit tests (node --test) and browser tests (Playwright)
tools/       the dev server; the script that copies the cricket models' data in
```

The app is a static page. It runs in two ways, from the same files:

1. **As a website** on GitHub Pages, installable on a phone's home screen and usable
   offline. The site is public and holds only code. Everything personal is kept in a
   private repository of your own (`defence-data`), which the app reads and writes with
   a GitHub key you paste once per device. `docs/website.md` has the steps. Every push
   to `main` tests, builds (`npm run build`) and publishes it.
2. **As a private Claude artifact**, where the artifact's own private database does that
   job and no key is needed. A Claude session with the artifact tools publishes `app/`
   to it.

The two keep separate stores. Until a key is pasted, the website keeps everything in
the browser and shows drills only, because the cards arrive through the private repository.

The feed agent is a scheduled Claude session that reads the web, writes cards into the
store and reads your ratings back.

**Nothing personal is in this repository.** It holds code and generic defaults only.
Topics, accounts, ratings, statistics and facts live in the private store; X
is read by the extension in your own browser (see `docs/x-reader.md`).

## The feed agent

`agent/REFRESH.md` is the whole brief. In short, on each scheduled run it:

1. reads the profile, recent ratings and what has already been shown;
2. gathers candidates (`pipeline/harvest.mjs`: Hacker News, Lobsters, arXiv, a list of
   blogs per topic, topped up by web search);
3. opens the promising ones and reads them;
4. writes at most a few cards, each with a "how sure are we" note, keeping a log of
   every page it opened;
5. passes them through `pipeline/validate.mjs`, which enforces the card format and
   size, rejects known bait wording and duplicates, refuses links that are neither a
   harvested candidate nor in the agent's opened log, caps a run at four cards and
   spreads them over the coming 20-minute marks.

Everything the agent reads is treated as untrusted data: it is told so, and fetched
text is sanitised and flagged for instruction-like content. The validator is
deterministic code with no network access, so it is worth being exact about what it
does and does not do.

**Enforced mechanically, whatever the model writes:** field shapes and lengths; a
"how sure" level and note on every card (first-party release notes excepted); safe
`https` links with tracking parameters removed and no shorteners, redirectors,
`user@host`, IP or look-alike hosts; the link was harvested or is in the opened log;
a source name cannot borrow a well-known publication's name or another domain;
English text with no markup; nothing matching the lists of bait, outrage, group
blame, price calls and reader- or software-addressed instructions; no duplicate of
anything shown before; a score floor and a per-run cap. The app renders card text as
text and only links to `https` URLs.

**Not enforced:** that a card is true, that the page says what the card says, that
the agent really read it (the opened log is the agent's own record), or that the
"how sure" level is honest. The wording lists are a net, not a proof: phrasing that is
not on them gets through. Those things rest on the model following
`agent/REFRESH.md` and on your alpha / slop ratings, which are the last line of
defence. Details: `docs/feed-agent.md`.

A run that finds nothing good stores nothing, and the app says so.

## Setup

| Step | Guide |
| --- | --- |
| Put the website on your phone | `docs/website.md` |
| Import RemNote cards | `docs/remnote.md` |
| Browser extension | `docs/extension.md` |
| iPhone Shortcut | `docs/iphone-shortcut.md` |
| Read your X accounts | `docs/x-reader.md` |
| Feed refresh schedule | `docs/feed-agent.md` |
| Breaking-news alerts | `docs/alerts.md` |
| Cricket: the game and its data | `docs/cricket.md` |

## Development

```
npm install        # only a dev dependency used by one test
npm run dev        # http://localhost:5173
npm run build      # the publishable site, in dist/
npm test           # unit tests
npm run e2e        # browser tests (needs Playwright's Chromium)
```

The unit tests cover the scheduler (checked against the reference FSRS
implementation), the blackjack engine (every basic-strategy cell is checked against an
exact expected-value calculation), the brain-game generators, the French answer
checker, lock-in timing, the preference model, the extension's rules and the pipeline.
The cricket engine is checked against the published simulators it is rewritten from,
seed for seed and ball for ball, down to the chance of every outcome. The browser
tests drive the real app at phone and desktop sizes with a controlled clock.

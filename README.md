# Defence

A feed to reach for instead of Twitter. A small deck of cards that are worth reading,
short drills in between, and a hard stop.

- **The feed.** One card per swipe. Each card gives the point in a sentence or two, why
  it is worth the time, the source, and how sure we are if it makes a claim. Swipe
  right for *alpha*, left for *slop*; the ratings change what is picked and shown next.
  The deck is finite: it ends, says when the next cards arrive, and says so when
  nothing good came in.
- **Your accounts.** A handful of X accounts read in depth twice a day (threads,
  replies, quotes, the links they share), turned into a short digest, with overlaps
  and what is new since yesterday.
- **Drills between cards.** Spaced repetition for your own facts (imported from
  RemNote), French in bursts, card counting from running count to deviations, and
  quick brain games. Difficulty adapts to hold you at roughly five right in six.
- **Lock in.** Time is counted across the whole day. At your limit it tells you to
  stop, and gets blunter and more effortful to dismiss each time you ignore it.
- **Interception.** A browser extension and an iPhone Shortcut send X's home feed
  here while still letting a single tweet link open.
- **Scoreboard.** Minutes, interceptions, cards reviewed, French and counting
  progress, cards marked alpha, week by week.

## How it is put together

```
app/         the web app: static files, no build step (Preact + htm, vendored)
extension/   browser extension that redirects X's feeds
pipeline/    scripts the feed agent runs: harvest, validate, schedule; the X reader
agent/       the feed agent's instructions
docs/        setup guides
tests/       unit tests (node --test) and browser tests (Playwright)
```

The app is a static page. It runs in two ways:

1. **As a private Claude artifact** (how it is meant to be used). The artifact's
   private database holds everything personal: settings, account list, ratings,
   progress, time totals and facts. It syncs between phone and desktop. The feed agent
   is a scheduled Claude session that reads the web, writes cards into that database
   and reads the ratings back.
2. **Standalone**, from any static file server, storing everything in the browser.
   Useful for trying it and for development: `npm run dev`.

**Nothing personal is in this repository.** It holds code and generic defaults only.
Topics, accounts, ratings, statistics and facts live in the private store; X cookies
live in a private repository's secrets (see `docs/x-reader.md`).

## The feed agent

`agent/REFRESH.md` is the whole brief. In short, on each scheduled run it:

1. reads the profile, recent ratings and what has already been shown;
2. gathers candidates (`pipeline/harvest.mjs`: Hacker News, Lobsters, arXiv, a list of
   blogs per topic, topped up by web search);
3. opens the promising ones and reads them;
4. writes at most a few cards, each with a "how sure are we" note where it makes a claim;
5. passes them through `pipeline/validate.mjs`, which enforces the card format, rejects
   bait and duplicates, refuses links the agent did not get from a candidate or open
   itself, caps a run at four cards and spreads them over the coming 20-minute marks.

Everything the agent reads is treated as untrusted data: it is told so, fetched text is
sanitised and flagged for instruction-like content, the validator is deterministic code
that a manipulated model cannot talk its way past, and the app renders card text as
text and only links to `https` URLs.

A run that finds nothing good stores nothing, and the app says so.

## Setup

| Step | Guide |
| --- | --- |
| Use the app | open your private artifact link; the first run takes two minutes |
| Import RemNote cards | `docs/remnote.md` |
| Browser extension | `docs/extension.md` |
| iPhone Shortcut | `docs/iphone-shortcut.md` |
| Read your X accounts | `docs/x-reader.md` |
| Feed refresh schedule | `docs/feed-agent.md` |

## Development

```
npm install        # only a dev dependency used by one test
npm run dev        # http://localhost:5173
npm test           # unit tests
npm run e2e        # browser tests (needs Playwright's Chromium)
```

The unit tests cover the scheduler (checked against the reference FSRS
implementation), the blackjack engine (every basic-strategy cell is checked against an
exact expected-value calculation), the brain-game generators, the French answer
checker, lock-in timing, the preference model, the extension's rules and the pipeline.
The browser tests drive the real app at phone and desktop sizes with a controlled
clock.

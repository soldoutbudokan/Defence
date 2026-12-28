# Reading your X accounts (no API, no cost)

Twice a day a small job opens X in a real browser, logged in as your burner account,
looks at each account on your list the way you would (posts, replies, the threads
behind them, the links they share) and saves what it saw. A Claude session then turns
that into the digest and, when something is worth it, feed cards.

It runs in **your own private GitHub repository**, so the cookies, the account list
and everything that was read stay private. GitHub's free allowance for private
repositories (2,000 minutes a month) covers it several times over: a run takes about
four to six minutes, twice a day.

> This has not been run against X from the build environment, which cannot reach
> x.com. The parser is tested against hand-built copies of X's response format. Expect
> to fix a selector or two on the first real run; the job reports what it could not
> read rather than failing silently.

## What you need

- the burner X account, logged in, in a desktop browser
- a GitHub account

## 1. Create the private data repository

Create a new repository, **Private**, named for example `defence-data`. Add two files:

`accounts.json` (the handles, without `@`; after the first digest the app's list takes over, see the end of this page):

```json
["handle_one", "handle_two"]
```

`.github/workflows/scan.yml`: copy it from `pipeline/x/data-repo/scan.yml` in this
repository.

## 2. Add the two cookies as secrets

1. In the browser where the burner is logged in, open `x.com`, then DevTools →
   Application (Chrome) or Storage (Firefox) → Cookies → `https://x.com`.
2. Copy the values of `auth_token` and `ct0`.
3. In the private repository: Settings → Secrets and variables → Actions → New
   repository secret. Add `X_AUTH_TOKEN` and `X_CT0`.

Treat these like a password: anyone holding them is logged in as the burner. They are
only ever read from the environment by `pipeline/x/scan.mjs`, never printed, and the
job's log contains counts and status words only, no handles or post text.

The cookies last months but not forever. When they expire the scan stops with status
`auth` and the digest says the reader needs new cookies. It never tries to log in with
a password, and it never retries in a loop.

## 3. Run it once by hand

Actions → **scan** → Run workflow. When it finishes, `scans/latest.json` appears in the
private repository. After that it runs by itself at about 11:23 and 23:23 UTC.

## 4. Let the digest session read it

The digest is written by a scheduled Claude session (see `docs/feed-agent.md`), which
needs to be able to read the private data repository. Add that repository to the Claude
environment the schedule runs in. The session reads `scans/latest.json` and
`scans/previous.json`, runs `pipeline/x/brief.mjs` to line up what is new and which
accounts overlap, and writes the digest to the app's private store.

## How careful it is

- one logged-in browser session, one account page at a time, 15 to 40 seconds apart
- reads what the web app itself loads; no API keys, no scraping service
- at most 12 accounts, two page loads each, up to three threads opened per account
- stops at the first sign of a login wall, a challenge page or a rate limit
- twice a day, well below what a person scrolling does

X's terms do not allow automated access, and accounts used this way can be limited or
suspended. That is why this uses a burner and why the volume is kept low.

## Changing the list

Add, remove or mute accounts in the app. After each digest the Claude session copies
the app's list (without muted accounts) into `accounts.json` in the private repository,
so the next scan follows it. A change therefore takes effect one scan later; edit
`accounts.json` by hand if you want it sooner.

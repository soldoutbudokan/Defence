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
> x.com. The parser is tested against hand-built copies of X's response format, and
> the logged-out and rate-limit detection against a fake browser. Expect to fix a
> selector or two on the first real run; the job reports what it could not read
> rather than failing silently.

## What you need

- the burner X account, logged in, in a desktop browser
- a GitHub account

## 1. Create the private data repository

This is the same private repository the website uses (`docs/website.md`), so it may
already exist. The accounts come from the app's own settings, which it saves there in
`app/state.json`.

Add one file, `.github/workflows/scan.yml`: copy it from `pipeline/x/data-repo/scan.yml` in this
repository, then set the two values at the top of the copy, under `env:`:

- `CODE_REPO`: where the code lives, as `owner/name`. The file ships with the
  placeholder `OWNER/REPO` on purpose, so that no account name is published in this
  repository and so that the workflow cannot silently run someone else's copy.
  Replace it with the repository you are reading this in (or your fork).
- `CODE_SHA`: the full 40-character commit SHA of the code to run. Open the
  repository's commit list, pick the commit you have looked at, and copy its SHA.

The workflow refuses to start until both are set, and it accepts only a full SHA,
never a branch or tag. The reason: the scan runs with your cookies in its
environment, so it should run exactly the code you chose, not whatever was pushed
last. **To update later**, read what changed in `pipeline/` since your pinned commit,
then replace `CODE_SHA` with the new SHA and commit. The file's header repeats these
steps. The browser automation library is pinned the same way (`PLAYWRIGHT_VERSION`,
an exact version that matches the one named in `pipeline/x/scan.mjs`); change it only
together with `CODE_SHA`.

## 2. Add the two cookies as secrets

1. In the browser where the burner is logged in, open `x.com`, then DevTools →
   Application (Chrome) or Storage (Firefox) → Cookies → `https://x.com`.
2. Copy the values of `auth_token` and `ct0`.
3. In the private repository: Settings → Secrets and variables → Actions → New
   repository secret. Add `X_AUTH_TOKEN` and `X_CT0`.

Treat these like a password: anyone holding them is logged in as the burner. They are
only ever read from the environment by `pipeline/x/scan.mjs`, never printed, and the
job's log contains counts and status words only, no handles or post text.

The cookies last months but not forever. The scan tells four situations apart, and
the digest reports each in words:

| scan result | what happened | what you see in the app | what to do |
| --- | --- | --- | --- |
| `status: auth` | A login wall, a refused request, or X served the page as if nobody were logged in (guest requests, a login prompt in the page, or the login cookie gone) | "The X reader needs new cookies." | Repeat step 2 with fresh cookie values |
| `status: blocked` | X answered 403 for the page itself: it refuses GitHub's machines, or this browser. The scan stops at the first one | "X refused to load for the reader" | New cookies are unlikely to help, and the reader will not try to get past it |
| `status: rate-limited` | X answered "too many requests". The scan waited once (30 seconds to 5 minutes), tried that account once more, then stopped | "X rate-limited the reader…" with whatever was read | Nothing; it tries again at the next scan. If it happens every time, scan fewer accounts |
| `auth: unknown` and no posts at all | The pages loaded but nothing showed the reader was logged in | "…could not confirm it was logged in; it may need new cookies." | Check the burner account in a browser; replace the cookies if it is logged out |

A logged-out reader is never reported as "nothing today". The scan never tries to log
in with a password, and it never retries in a loop.

## 3. Run it once by hand

Actions → **scan** → Run workflow. When it finishes, `scans/latest.json` appears in the
private repository. After that it runs by itself at about 11:23 and 23:23 UTC.

## 4. Let the digest session read it

The digest is written by the scheduled feed session: when it finds a scan newer than
the last digest, it follows `agent/DIGEST.md` as well (see `docs/feed-agent.md`). It
needs to be able to read the private data repository. Add that repository to the Claude
environment the schedule runs in. The session reads `scans/latest.json` and
`scans/previous.json`, runs `pipeline/x/brief.mjs` to line up what is new and which
accounts overlap, and writes the digest to the app's private store.

## How careful it is

- one logged-in browser session, one account page at a time, 15 to 40 seconds apart
- reads what the web app itself loads; no API keys, no scraping service
- at most 12 accounts, two page loads each, up to three threads opened per account
- stops at the first sign of a login wall, a challenge page or a logged-out page
- on a rate limit: one wait, one retry of that account, then stops for this run
- linked pages are fetched without cookies, only from public addresses, and the
  address is checked again at the moment of connecting
- twice a day, well below what a person scrolling does

X's terms do not allow automated access, and accounts used this way can be limited or
suspended. That is why this uses a burner and why the volume is kept low.

## Changing the list

Add, remove or mute accounts in the app. The next scan reads the list the app saved.
Until the two secrets exist, the workflow stops at its first step and does nothing.

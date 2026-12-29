# Browser extension: X's feeds go to Defence, single posts still open

The `extension/` folder is a small Manifest V3 extension for Chrome, Edge, Brave, Arc
and Firefox. Intercepting makes no network requests and sends nothing anywhere: it
looks at the address of X/Twitter tabs and redirects everything that is not on a short
allow-list; on a post page it also hides the feed X appends under the conversation.

In Chrome-family browsers it can also **read your X accounts into Defence**, which is off
until you turn it on: see `docs/x-reader.md`.

## What opens and what does not

The rule is **default deny**: on `x.com`, `twitter.com` and their subdomains (`www.`,
`mobile.`, `m.`, `pro.`, `tweetdeck.` and any other), only the pages in the first table
load. Anything else, including pages X adds in future, goes to Defence.

| Opens as normal | |
| --- | --- |
| A single post | `/name/status/123…`, also `/i/status/…`, `/i/web/status/…`, with `/photo/N`, `/video/N`, `/analytics`, `/history`, `/quotes`, `/retweets`, `/likes` |
| Signing in and out, OAuth | `/login`, `/logout`, `/signup`, `/i/flow/…`, `/i/oauth2/…`, `/oauth/…`, `/account/…` |
| Settings, posting, sharing | `/settings/…`, `/compose/…`, `/intent/…`, `/share` |
| Direct messages | `/messages…` (not a feed) |
| Legal and static pages | `/tos`, `/privacy`, `/rules`, `/about`, `/help`, `/download`, `/imprint`, `/i/premium…`, `/i/verified…`, files such as `/robots.txt` |
| Non-app subdomains | `help.`, `support.`, `business.`, `ads.`, `developer.`, `api.` (third-party "Sign in with X") and similar; full list in `extension/rules.js` |
| Profiles, **only if you switch them on** | `/name`, `/name/with_replies`, `/media`, `/highlights`, `/articles` |
| Search and hashtags, **only if you switch them on** | `/search…`, `/hashtag/…` |

| Goes to Defence | Marker |
| --- | --- |
| `x.com`, `/home`, `/foryou`, `/following`, `/i/foryou`, `/i/following`, `/i/timeline` | `#from-x-home` |
| `/explore…`, `/search…`, `/hashtag/…`, `/trending`, `/i/trends`, `/i/trending/…`, `/i/topics…` | `#from-x-explore` |
| `/notifications…` | `#from-x-notifications` |
| everything else: profiles (by default), lists, bookmarks, communities, events, spaces, `connect_people`, `who_to_follow`, jobs, Grok, `/name/followers`, `/name/lists`, anything unknown | `#from-x-other` |

Those four markers (`home`, `explore`, `notifications`, `other`) are the only ones
emitted, and are what the weekly scoreboard counts.

Hosts that merely look like X (`notx.com`, `fox.com`, `x.com.evil.example`) are never
touched. `x.com.` with a trailing dot is treated as `x.com`.

## How it works

1. **Network rules** (`declarativeNetRequest`). A typed address, a link from another
   site or a bookmark is redirected inside the browser before X is requested, so
   nothing of X is drawn first.
2. **In-page navigation.** X is a single-page app: clicking the logo or Home from an
   open post changes the address without a network request. The extension watches for
   that address change and moves the tab. This happens just after X starts drawing the
   feed, so a brief flash is possible here.
3. **Safety net.** If the network rules could not be installed, or X's own service
   worker served the page, the same check runs when the page commits. The options page
   says so when the fast path is not active.
4. **Post pages** (optional, on by default). A content script ends the page where the
   conversation ends: it hides the "Discover more" block and everything after it, the
   trends and who-to-follow boxes in the right column, and the Home, Explore and
   Notifications links.

> **Part 4 has not been tested against the live site.** x.com could not be reached
> from the environment this was built in. The selectors (`data-testid`, `aria-label`,
> the heading text) are written from knowledge of X's markup and checked only against
> a stub page of our own. If X has changed its markup, this part does nothing (it
> cannot break the page) and `extension/content.css` and `extension/content.js` need a
> selector update. The heading match is by text in English, French, German, Spanish
> and Italian, with a structural fallback: a second-level heading cell with no post in
> it. If that fallback ever hides real replies, switch the option off. Parts 1 to 3 do
> not depend on X's markup.

## Install (Chrome, Edge, Brave, Arc)

1. Download this repository (Code → Download ZIP) and unzip it, or clone it.
2. Go to `chrome://extensions`, turn on **Developer mode** (top right).
3. **Load unpacked** → choose the `extension` folder.
4. The options page opens. Paste your Defence address
   (`https://<you>.github.io/Defence/`) and press Save.
5. Open `x.com`. You should land in Defence.

Needs Chrome 111 or later. Chrome shows a "developer mode extensions" reminder now and
then for unpacked extensions; that is expected. After updating the files, press the
reload arrow on the extension's card.

## Install (Firefox)

Firefox does not run Manifest V3 service workers, so it needs its own manifest:
copy `extension/manifest.firefox.json` over `extension/manifest.json` (in a copy of the
folder if you also use Chrome), then `about:debugging` → This Firefox → **Load
Temporary Add-on** → pick that `manifest.json`. Then open `about:addons` → Defence →
**Permissions** and allow access to x.com and twitter.com: Firefox treats site access
as optional, and without it only the slower safety net works and the post-page
clean-up does nothing. Needs Firefox 128 or later. Temporary add-ons are removed when
Firefox restarts; for a permanent install the extension has to be signed through
addons.mozilla.org (free, "unlisted" self-distribution), which needs your own Mozilla
account. **The Firefox build has not been run**; only the Chrome one has (see below).

## Options

- **Where your Defence feed lives**: nothing is redirected until this is set. It must
  be an `https://` address (or `http://localhost`) and cannot be an X address.
- **Interception on**: the master switch for redirects and the post-page clean-up.
- **Let profile pages open**: off by default. A profile is a feed, and "open one post,
  then the author's profile" is the usual way to drift.
- **Let search and hashtags open**: off by default; results scroll like a feed.
- **End a post page where the conversation ends**: the content script described above.
- **I need X itself for 10 minutes**: removes the network rules, stops the in-page
  redirect and the clean-up, and ends by itself.

The counters (today, total) count one per redirect.

## Checking it

- `node --test tests/unit/extension.test.mjs`: the URL table (every case above,
  upper case, trailing slashes, query strings, subdomains, look-alike hosts), and that
  the network rules give the same answer as the in-page check for every URL.
- `node extension/test-reader.mjs`: a whole read of a stand-in for X, saved to a stand-in
  for GitHub: catching up, a refusal, the twice-a-day limit. Takes two minutes.
- `node extension/test-load.mjs`: loads the extension in a real headless Chromium
  (needs Playwright with its Chromium, and `openssl`). x.com is not contacted;
  Chromium is pointed at a local stub server instead. It checks that the manifest
  loads without errors or warnings, the service worker starts, Chrome accepts every
  rule, feeds redirect without X being requested, a post loads, a `pushState` to
  `/home` from a post is redirected, counting, each option, pause, and the fallback.
  Not part of `npm test`.

## What it cannot do

- It does nothing in the X mobile app (see `docs/iphone-shortcut.md`).
- Safari on Mac is not supported (Safari extensions need an Xcode build and a
  developer account).
- Private/incognito windows are only covered if you allow the extension there.
- In-page navigation inside X is redirected just after it happens, not before; the
  feed can be visible for a moment.
- A feed embedded in an allowed page is not caught by the address alone: the
  "Discover more" block (handled by the untested clean-up above), or anything X shows
  inside Messages or Settings.
- Pages reached with search or profiles switched on are feeds again; that is the
  point of leaving them off.
- A handle that X itself reserves as a page name (`/lists`, `/jobs`, `/live`…) is
  treated as that page, so with profiles switched on such a profile, if one exists,
  still redirects. Posts by that account open normally.
- Chrome limits each network rule's pattern to 2 KB compiled, which is why handle
  length is not checked and the word lists are split across several rules. If you add
  words in `rules.js`, run `test-load.mjs`: a rule Chrome rejects means none install
  and the slower fallback takes over (the options page reports it).

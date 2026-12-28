# Browser extension: X's feeds go to Defence, single posts still open

The `extension/` folder is a small Manifest V3 extension for Chrome, Edge, Brave, Arc
and Firefox. It never reads page content and makes no network requests; it looks at
the address of X/Twitter tabs and redirects the feed-like ones.

| You open | What happens |
| --- | --- |
| `x.com/someone/status/123…` (a single post, from any link) | opens as normal |
| `x.com`, `/home`, For you, Following | goes to Defence |
| `/explore`, trends, `/search` | goes to Defence |
| `/notifications` | goes to Defence |
| clicking the X logo or Home from an open post | goes to Defence |
| messages, settings, posting, login | open as normal |
| profiles | open by default; can be switched to redirect |

Every redirect lands on your Defence address with a `#from-x-home`, `#from-x-explore`
or `#from-x-notifications` marker, which is what the weekly scoreboard counts.

## Install (Chrome, Edge, Brave, Arc)

1. Download this repository (Code → Download ZIP) and unzip it, or clone it.
2. Go to `chrome://extensions`, turn on **Developer mode** (top right).
3. **Load unpacked** → choose the `extension` folder.
4. The options page opens. Paste your Defence address and press Save.
5. Open `x.com`. You should land in Defence.

Chrome shows a "developer mode extensions" reminder now and then for unpacked
extensions; that is expected.

## Install (Firefox)

`about:debugging` → This Firefox → **Load Temporary Add-on** → pick
`extension/manifest.json`. Temporary add-ons are removed when Firefox restarts; for a
permanent install the extension has to be signed through addons.mozilla.org (free,
"unlisted" self-distribution), which needs your own Mozilla account.

## Options

- **Interception on**: the master switch.
- **Let profile pages open**: on by default, because single posts often lead to the
  author's profile. Turn it off if profiles become your new feed.
- **Let search open**: off by default; search results scroll like a feed.
- **I need X itself for 10 minutes**: a deliberate pause that ends by itself.

## What it cannot do

- It does nothing in the X mobile app (see `docs/iphone-shortcut.md`).
- Safari on Mac is not supported (Safari extensions need an Xcode build and a
  developer account).
- Private/incognito windows are only covered if you allow the extension there.

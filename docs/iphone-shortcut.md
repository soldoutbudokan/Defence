# iPhone: open Defence when you open X

iOS cannot stop an app from opening, but Shortcuts can run something the moment it
does. This automation sends you to Defence every time X comes to the front. A tweet
link someone sends you still opens (see "Single posts" below).

Takes about three minutes. You need your Defence address: the website's
(`https://<you>.github.io/Defence/`), or the private `claude.ai/…` link.

## 1. Put Defence on your home screen (optional but worth it)

1. Open your Defence address in Safari.
2. Share button → **Add to Home Screen** → Add.
3. Open it from the icon once and connect it (`docs/website.md`). An app on the home
   screen has its own storage, so a key pasted in Safari does not carry over.
4. Move it to where the X icon used to be. Put X in a folder on the last page, or
   remove it from the home screen (long-press → Remove App → Remove from Home Screen).

Moving the icon matters more than it sounds: most opens are thumb memory.

## 2. The automation

1. Open **Shortcuts** → **Automation** tab → **+** (New Automation).
2. Scroll to **App** → choose **X** → tick **Is Opened** only → **Run Immediately**
   (not "Run After Confirmation") → turn **Notify When Run** off → Next.
3. **New Blank Automation** → **Add Action**. Search **Open App**, add it, tap the app
   name and look for **Defence** in the list. If it is there, choose it and stop here:
   X will hand over to the home-screen app. Not every iOS version lists web apps, so:
4. If it is not there, use **Open URLs** instead, with your address followed by
   `#from-ios`, for example

       https://<you>.github.io/Defence/#from-ios

   This opens in Safari, not in the home-screen app. Defence notices, and shows a short
   "caught" page that sends you to the icon. (With the `claude.ai` link, it opens the
   app itself.) Do not add anything else after the `#`.

Open X once to test.

**What gets counted.** The scoreboard counts an interception when the `#from-ios` address
opens a copy of Defence that is connected. The Open App route and an unconnected Safari
are not counted. To count them, connect Defence in Safari too: the key is the same one.

## Single posts

The automation fires whenever the X app opens, including when you tap a tweet link
and iOS hands it to the app. Two ways to keep single posts working:

- **Simplest: read tweet links in Safari.** Long-press a tweet link → Open in Safari,
  or delete the X app and use `x.com` in Safari with the content blocker below.
  Without the app, every link opens as a single post in the browser, and there is no
  home feed one tap away.
- **Keep the app, but only intercept during set hours.** In the automation, before
  *Open URLs*, add **If** → *Current Date* → *is between* the hours you never want X
  (for example 08:00 to 22:00), and move *Open URLs* inside the If. Outside those
  hours X opens normally.

There is no way on iOS to tell "opened from a link" from "opened from the icon", so
the app-based route is all-or-nothing. That is the honest limit of this method.

## Block the X home feed in Safari too

If you use x.com in Safari, add a second layer that works like the desktop extension:

1. Settings → **Screen Time** → **Content & Privacy Restrictions** → on.
2. This cannot allow single posts while blocking the home page, so use it only if you
   want X gone from Safari entirely: **App Store, Media, Web & Games (called “Store, Web, Siri & Game Center Content” on iOS 17 and earlier) → Web
   Content → Limit Adult Websites → Never Allow → add `x.com` and `twitter.com`**.

For "single posts yes, home feed no" on the phone, the cleanest setup is: no X app,
Safari for tweet links, and the Defence icon where X was.

## Make it harder to undo

- Shortcuts → the automation → leave **Run Immediately** on. If you find yourself
  switching it off, turn on Screen Time → App Limits → X → 1 minute as a backstop.
- Add a second automation with the same steps for **Twitter** if an old app is installed.

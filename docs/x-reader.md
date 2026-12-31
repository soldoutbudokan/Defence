# Reading your X accounts (no API, no cost)

The Defence browser extension reads the accounts on your list from **your own computer**,
in the browser where your burner is signed in to X. X refuses the machines GitHub runs
on (it answered 403 to every page on 28 December 2026), so a job in the cloud cannot do
this part. Everything else in Defence keeps running in the cloud.

## What it does

- At most twice in 22 hours, whenever the browser happens to be open, it opens one tab
  in the background, reads about 250 posts of X's home page (half from For you, half from Following), then every post and
  reply of each account back to its last read (30 hours the first time), opens its threads
  and what its replies answer, and closes the tab. Allow twenty to forty minutes for nine
  accounts. You can keep using the browser, and closing the tab stops the read.
- **Your computer can be off.** The next time the browser is open it goes back to each
  account's last good read, up to 30 days. A very busy account may have posted more than X
  shows in one go; the extension says so when that happens.
- It saves the posts to your private repository (`scans/`), and your phone gets them
  through the app's normal sync. A small job in the cloud then opens the links the
  accounts shared, and the next feed refresh writes the digest and picks from your X home
  page.
- It never likes, posts, follows or types anything. If X asks for a login, refuses a page
  or asks it to slow down, it stops and says so. It does not try to get past a refusal.

> This has been tested in a real Chromium against a stand-in for X, never against x.com
> itself. X may have details the stand-in does not; if a read comes back empty, that is
> the likely reason.

## Turn it on (Chrome, Edge, Brave or Arc on a computer)

1. Install the extension: `docs/extension.md`. If you already have it, replace the folder
   with the new one and press the reload arrow on its card.
2. On the extension's page press **Open X to sign in** and sign in **with your burner**. (It
   pauses the redirects for ten minutes, so X's pages load while you do.) The reader uses whichever
   account is signed in. If your main account lives in this browser, make a separate
   browser profile for the burner and install the extension there.
3. Open the extension's options. Under **Read my X accounts into Defence** the repository
   is filled in for you. For the key, open Defence on that computer, go to Settings and press
   **Copy key**, next to "Add another device". Paste it and press **Connect and turn on**.
4. Press **Read now** for the first read. After that it reads by itself.

The key stays in the extension's own storage, where X's pages cannot reach it, and is
sent only to GitHub. The extension refuses a repository that is not private.

X's terms do not allow automated reading, from any machine, and accounts used this way
can be limited or suspended. That is why this is for a burner, and why the volume is low.

## If something is wrong

| the extension says | what to do |
| --- | --- |
| X asked for a login | Sign in to X with the burner in that browser, then Read now |
| X refused a page (403) | Nothing; it stopped. If it happens every time, switch the reader off |
| X asked it to slow down | Nothing; it reads the rest next time |
| The reader's tab was closed | Nothing; the accounts it missed are caught up next time |
| Read 0 of N accounts | X has probably changed its pages; the reader needs an update |

## Changing the list

Add, remove or mute accounts in the app's settings. The next read uses the new list.

## The older reader on GitHub

`pipeline/x/scan.mjs` and `pipeline/x/data-repo/scan.yml` do the same from a GitHub
workflow with the burner's cookies in the private repository's secrets. X refused it, so
it has no schedule and is kept only to run by hand. The two secrets (`X_AUTH_TOKEN`,
`X_CT0`) are not used by the extension and can be deleted.

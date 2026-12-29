# The website, and putting it on your iPhone

The site is public, like every GitHub Pages site on a free account, and holds only code.
Your cards, ratings, facts, account list and time live in a second repository that is
private. The app refuses to connect to a repository that is not.

## Once, on GitHub

1. **Switch the site on.** In this repository: Settings → Pages → Build and deployment →
   Source → **GitHub Actions**. (With “Deploy from a branch” the address shows this
   repository's README instead of the app.) Then Actions → **Pages** → Run workflow (or push to
   `main`). The address is `https://<you>.github.io/Defence/`.
2. **Create the private repository**, named `defence-data`, and leave it empty.
3. **Make a key.** The app's "Make a key" link opens GitHub's form filled in. Choose
   *Only select repositories*, pick `defence-data`, and generate it. The key can read
   and write the contents of that one repository and nothing else.

GitHub shows the key once, so save it in your password manager. A connected device can
also hand it on: Settings → **Copy key**.

## On the iPhone

1. Open the address in **Safari**.
2. Share button → **Add to Home Screen** → leave *Open as Web App* on → Add.
3. **Open Defence from its icon**, and connect it there: Settings → *Connect your feed*,
   or the prompt during setup. An app on the home screen has its own storage, so a key
   pasted in Safari does not carry over.

After that it opens offline. Ratings and drills done offline are sent when you are back.

## On a computer

Open the same address in any browser and paste the same key. In Chrome and Edge you can
also install it from the address bar.

## What is stored where

| File in `defence-data` | Written by | Holds |
| --- | --- | --- |
| `feed/feed.json` | the feed agent | cards, digests, what was already shown |
| `feed/people.json`, `feed/candidates.json` | the gather job | what followed people wrote on other sites, and new links from your topics' sources |
| `app/state.json` | the app | topics, accounts, limits, levels |
| `app/days.json` | the app | minutes and counts per day |
| `app/ratings.json` | the app | alpha, slop and skip |
| `app/push.json` | the app | the push address of each device with alerts on |
| `app/srsFacts.json`, `app/srsState.json` | the app | your facts and their schedule |

The app saves within about 25 seconds of a change, and at once when you leave it. It picks
up what other devices saved when you open it, come back to it, and every four minutes
while it is open. Settings lists the connected devices.

Each save is a commit, so the repository's history is also a backup.

## Good to know

- **The key sits in the browser's storage on each device.** Every GitHub Pages site you
  publish under the same account shares that storage area, so do not publish code there
  that you do not trust. If a device is lost, delete the key on GitHub: it stops working
  at once.
- **Keys expire.** When yours does, the app says so and keeps your changes on the device
  until you paste a new one.
- **iOS removes a web app's storage** when you delete its icon, and may clear it to free
  space. Connected, nothing is lost. Without a private repository, it would be.

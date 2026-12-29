# Breaking-news alerts

A notification when something big happens in sport or the world, so there is no reason to
keep checking X for it.

```
news feeds ──every minute──> checker (Cloudflare Worker) ──push──> your phone
                                   ^
app ──push address──> defence-data ┘  (a workflow passes it on)
```

## The checker

`alerts/` is a small Cloudflare Worker on a one-minute timer. Each run:

1. reads the feeds in `alerts/src/sources.mjs`: the quickest every minute, the rest every three;
2. keeps headlines it has not seen, no older than 90 minutes, that are not previews, betting,
   opinion and the like;
3. has a small model on Workers AI score them, and a larger one confirm anything high;
4. sends what passes, once per story, to the devices that asked for that kind.

At most eight alerts go out in 24 hours. If the models cannot be asked (the free daily
allowance is used up, or the service is down), only a story three outlets carry in the
words of a big event is sent. The words of an alert are always the outlet's own headline
and summary, never a model's. Links go only to the outlets in `app/js/data/outlets.js`.

It is limited by how fast news outlets publish. When Anthony Davis was traded to the
Warriors on 29 December 2026, the story broke on X at 18:23:18 UTC. Yahoo Sports had it at
18:26:47, Sportsnet (from AP) at 18:33, ESPN at 18:34 and The Athletic at 18:40.

It runs on Cloudflare's free plan, which stops rather than bills when a limit is reached.

## Private things

The checker holds the push addresses of your devices and its own signing key, in its own
database. The addresses come from `app/push.json` in the private data repository, sent by
the workflow in `alerts/data-repo/alerts.yml`. That workflow proves who it is with the
token GitHub signs for each run, so there is no password to keep. The checker's public
address shows only its health and its public key.

## Setting it up

1. In `alerts/wrangler.jsonc`, set `SITE` and `DATA_REPO`, then `npx wrangler deploy` in `alerts/`
   (or upload the bundle through the Cloudflare API). The database is created with it.
2. Open `<worker address>/key` and put the key in `app/js/data/push.js`. Publish the app.
3. Copy `alerts/data-repo/alerts.yml` to `.github/workflows/` in the data repository and set `CHECKER`.
4. In the app on the phone, opened from its home screen icon: Settings, Breaking news, Turn on alerts.

`<worker address>/health` says when it last ran, how each feed did and whether the models answered.
The workflow looks at it once a day and fails, so GitHub emails you, if the checker has stopped.

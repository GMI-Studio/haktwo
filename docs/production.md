# Running Haktwo in public

**https://haktwo.vercel.app** runs on Vercel for now. The rest of this page describes the container setup in `ops/`, which is ready but not in use.

## Vercel

- `ops/vercel.sh` refreshes the feeds and publishes the current checkout. Pushing to GitHub does not publish anything.
- `api/index.py` wraps the same `production.py` app. A deployment's files are read-only, so it copies the catalog to `/tmp` and refetches feeds that are a day old after a reply goes out. A failed fetch keeps the last good feed.
- Vercel's CDN keeps public pages for five minutes. Calendar and plan requests always reach the app.
- Vercel's own request log shows full addresses, including saved event ids. The container setup drops them.
- Events that only MLH lists link to their MLH page. Choose MLH under Source to see just those.

## How it runs

```
visitor ── TLS ──> Caddy ──> Gunicorn, 4 workers ──> catalog held in memory
                                                       ▲
                             app.py refresh, daily ────┘ files on a volume
```

- `production.py` is read only. It keeps the catalog and its compressed responses in memory, never opens SQLite, and never serves project search or an imported archive.
- Saved events, the profile and the application kit stay in the visitor's browser. Any number of copies of the server can answer any request.
- `/events` and static files are the same for everyone and can be cached. `/plan`, `/saved.ics` and `/cutoffs.ics` carry a visitor's saved ids in the address, so they are `no-store`, and the server drops query strings before logging.
- A refresh keeps the last good feed when a source fails or shrinks. Running workers pick up new files within a minute, with no restart.

## Deploy

On a host with Docker and Python 3:

```sh
ops/deploy.sh        # build, refresh, check on a spare port, then swap
ops/rollback.sh      # put the previous container back
DOMAIN=guide.example.org caddy run --config ops/Caddyfile
```

Refresh once a day, off the hour, from cron:

```
17 4 * * * docker exec haktwo python3 app.py refresh
```

Then check the public address. It exits nonzero on a failure:

```sh
python3 ops/check.py https://guide.example.org
```

Swapping containers takes a few seconds of downtime on one host.

## Tested

December 28, 2026, on one Mac (Docker Desktop, 4 workers), with 264 events (281 now):

| Check | Result |
| --- | --- |
| Deploy, deploy again, roll back | `ops/check.py` passed after each |
| Refresh inside the running container | MLH and Hack Club both updated |
| `ops/loadtest.py`, 32 connections, 15 s | 4,729 requests/s, 0 errors, p95 15.5 ms |
| Caddy over HTTPS | Compressed `/events`, `no-store` on `/plan`, `/projects` returns 404 |
| `/events` | 45 KB compressed |
| Memory | 47 MB |

100,000 people opening the site ten times a month is about 23 visits a minute on average. At ten requests a visit, a busy hour with 100 times that traffic is about 390 requests a second, well below what one machine handled here. That is arithmetic from a local test: it leaves out the network, a real host and traffic from around the world.

## Before a public launch

1. Pick a host and a domain, run `ops/deploy.sh` there, and repeat `ops/check.py` and `ops/loadtest.py` on it.
2. Decide on MLH. Its terms restrict republishing listings and it has not given permission. To leave it out, refresh with `--provider globalfeed` and delete `mlh.json` from the volume.
3. Add uptime monitoring, and an alert when the daily refresh exits nonzero.
4. Add rate limiting at the host or a CDN. The server caps each request but does not limit how many one client sends.
5. Try it on real phones and in Safari. Browser tests so far run in Chrome.


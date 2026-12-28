# Haktwo production model

How Haktwo would run for a worldwide audience, and what must be true
before that happens. This document is a plan, not a report of a live
deployment: nothing here has been deployed, and the 100k-user figures
are a capacity model built on local measurements, not a certification.

## Shape

```
visitor ──TLS──> Caddy (ops/Caddyfile)
                   │  terminates TLS, sets cache policy, hides /projects
                   ▼
              Gunicorn (ops/gunicorn.conf.py)
                   │  `production:application`, N workers × M threads
                   ▼
              in-memory catalog snapshot   ← loaded once at worker boot
              events.sqlite (volume)       ← rewritten only by refresh
```

- **Runtime**: Python 3.12 stdlib only, plus Gunicorn as the WSGI
  server (`ops/requirements.txt`). The container is `ops/Containerfile`
  (`python:3.12-slim`, non-root uid 10001).
- **State**: the catalog is read into memory at worker boot; requests
  never touch SQLite. User state (saved selections) lives in the
  browser and travels in query strings, so any number of app replicas
  can serve any request. The only shared mutable file is
  `events.sqlite`, written exclusively by the daily refresh job.
- **Edge**: the proxy owns TLS, public caching and route policy. The
  app binds loopback only (`HAKTWO_BIND=127.0.0.1:8790`; inside the
  container the published port is mapped to host loopback).

## Public route surface

| Route | Public | Cache policy at the edge |
| --- | --- | --- |
| `/`, `/main.js`, `/main.css` | yes | `public, max-age=3600` for assets; HTML `no-store` |
| `/events`, `/features`, `/archive` | yes | `public, max-age=60, stale-while-revalidate=300` |
| `/plan`, `/saved.ics`, `/cutoffs.ics` | yes | `no-store` — the query string is the caller's saved selection |
| POST `/projects` | **no** | 404 at the proxy; the local search archive stays private |

The app sends `Cache-Control: no-store` on everything because it cannot
distinguish public bytes from private selections; the proxy overrides it
only for routes that are identical for every visitor (`ops/Caddyfile`).
`/plan` and both ICS routes must never gain a shared cache entry: their
query strings carry each visitor's selections.

## Capacity assumptions for 100k users

Measured on this machine (macOS, Python 3.13, development server): the
catalog is 8 events and `/events` is ~7.5 KB JSON; the full static
payload is ~60 KB. Both grow with the catalog — 500 events at the same
density is ~0.5 MB of JSON, which argues for the edge cache and gzip
above.

Working assumptions, stated so they can be challenged:

- 100k registered-equivalent users → ~10–15% daily actives → a peak of
  roughly **30–60 concurrent visitors** in the busiest minutes
  (launches and application-deadline weeks are the spiky seasons).
- Each visitor's session is a handful of reads: one `/` + assets +
  `/events` + `/features` + `/archive` on load, then `/plan` and ICS
  fetches per interaction. Say ~10 requests per visit, mostly `/events`.
- With `max-age=60` on `/events`, repeat and multi-visitor traffic
  collapses to near-static serving: Gunicorn sees only cache misses and
  personalized routes.
- Cost per request: measured locally (see *Measurements*). Even the
  single-threaded development handler served the mixed workload at
  hundreds of requests/second on loopback; four Gunicorn workers with
  threads leave orders of magnitude of headroom for the modeled peak.
- SQLite is not a read path bottleneck because reads are in-memory;
  the refresh job is a short single-writer transaction.

**What a local load test cannot show**: TLS handshake cost, real client
latency, upstream bandwidth, container host CPU share, or the behavior
of a real edge cache. A loopback run certifies the app's request
handling only. The contract is explicit that a local load test cannot
certify 100k real users; treat the numbers as a floor and re-measure on
the actual host before opening gates 4–5 below.

## Launch gates

Ordered; each gate must pass before the next means anything.

1. **Tests green** — the repo suite plus real-refresh, offline
   fallback, invalid feed and corrected-deadline coverage from the v2
   contract.
2. **Ops checks green locally** — `ops/check.py` passes against the
   WSGI build, including the required `/events` keys and the
   no-store cache policy on `/plan`.
3. **Bounded load test green** — `ops/loadtest.py --seconds 60
   --concurrency 16` on the deploy host (not a laptop): zero errors,
   p95 within budget, and a recorded RPS that leaves ≥10× headroom
   over the modeled peak above.
4. **Rollback rehearsed** — `ops/rollback.sh` (or the bare-metal
   equivalent) actually run once on the host before launch day.
5. **Refresh rehearsed** — `ops/refresh.sh` run once by hand: snapshot
   created, refresh exits 0, workers reload, `/events` still 200.
6. **Edge verified** — `ops/check.py https://DOMAIN`: HSTS present,
   certificate >14 days out, `/projects` 404, `/events` carries the
   public cache header, ICS downloads carry a filename.
7. **Baseline saved** — the load-test JSON and check output from the
   first healthy day stored outside the repo so regressions have a
   reference.

If any gate fails, the answer is to fix or delay — not to lower a
measured threshold quietly.

## Deployment

Reference flow on a single Docker host (`ops/deploy.sh` does each step
and stops on a failed smoke check):

1. Build `haktwo:<sha>` from `ops/Containerfile`.
2. Snapshot the catalog volume to `backups/pre-deploy-<ts>.sqlite`.
3. Rename the running container to `haktwo-previous`; start the new
   image as `haktwo-new` on host loopback with the same data volume.
4. `python3 ops/check.py http://127.0.0.1:8790` — only on PASS is the
   new container renamed to `haktwo` and the old one stopped.

The proxy never changes during a roll; the app port is stable, so there
is no edge cutover to fail.

## Rollback

`ops/rollback.sh` renames `haktwo-previous` back and restarts it —
seconds, no rebuild. Add `--db` to also restore the newest pre-deploy
catalog snapshot when the suspect deploy corrupted data rather than
code. After any rollback, rerun `ops/check.py` and record which gate
should have caught the problem.

## Refresh and data safety

- **Daily**: `haktwo-refresh.timer` → `ops/refresh.sh` → snapshot DB →
  `python3 app.py refresh` → `SIGHUP` Gunicorn so preloaded workers
  re-read the catalog gracefully.
- **Backups**: pre-refresh snapshots kept 14 days in `backups/`; the
  deploy script adds `pre-deploy-*` snapshots on top. A restore is a
  file copy plus a worker reload.
- **Sources**: refresh failures must leave the last good catalog
   serving — the app contract already requires deduplication, rollback
   and source health reporting; `ops/check.py`'s catalog-freshness
   check surfaces a stalled refresh.

## Measurements

Recorded 2026-12-28 on the author's machine (macOS arm64, Python
3.13.9) against `python3 app.py serve` — the development handler, which
serializes connections yet still saturated the bounded run:

| Command | Result |
| --- | --- |
| `python3 ops/loadtest.py --seconds 20 --concurrency 8` | 200,000 requests (hit `--max-requests`), 0 errors, ~10,009 req/s; per-route p95 1.0 ms, p99 ≤ 3.3 ms |
| `python3 ops/check.py http://127.0.0.1:8790` | 16 pass, 1 warn (TLS skipped on http), 1 expected FAIL on `events shape` pending the contract keys (`country`, `provider`, `source`, `applyUrl`) in `/events` |
| `/events` payload | ~7.5 KB for 8 events |

Gunicorn 23.0.0 boots cleanly with `ops/gunicorn.conf.py` (4 gthread
workers, verified against a stub WSGI app). The container image is
unbuilt locally (daemon not running) and the Caddyfile is reviewed but
unrun — verify both on the deploy host before gate 4.

## Known limits

- No `/healthz` route exists; `ops/check.py` uses `/features` for
  liveness and `/events` for readiness. A dedicated health route would
  be a small app change.
- Caddy does not rate-limit natively; if abuse ever matters, add a
  rate-limit plugin or move that concern to the edge of your choice.
- Bare-metal path (`ops/haktwo.service`) is provided alongside the
  container path; pick one per host, don't run both.

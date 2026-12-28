# Haktwo operations

Everything here assumes the app runs as a WSGI module,
`production:application`, behind a TLS reverse proxy, with the SQLite
catalog on persistent storage. See docs/production.md for the full
model, capacity assumptions and launch gates. Nothing in this directory
deploys anything on its own.

| File | Purpose |
| --- | --- |
| `Containerfile` | Python 3.12-slim image running Gunicorn as a non-root user |
| `requirements.txt` | The one non-stdlib dependency (Gunicorn, pinned) |
| `gunicorn.conf.py` | Workers, timeouts, reload behavior; env-tunable |
| `Caddyfile` | TLS edge: proxying, cache policy, private-route blocking |
| `check.py` | Stdlib operational checks; exits nonzero on failure |
| `loadtest.py` | Bounded loopback load test of the public read routes |
| `refresh.sh` | Daily refresh: backup → `python3 app.py refresh` → reload workers |
| `haktwo.service` | systemd unit for a bare-metal Gunicorn install |
| `haktwo-refresh.service` / `.timer` | systemd daily refresh schedule |
| `deploy.sh` / `rollback.sh` | Reference container deploy and revert |

## Quick local verification

```sh
python3 app.py serve --port 8790 &        # the dev handler shares the routes
python3 ops/check.py http://127.0.0.1:8790
python3 ops/loadtest.py --seconds 20 --concurrency 8
```

`loadtest.py` refuses non-loopback targets and caps duration,
concurrency and total requests.

At runtime the host's checkout also holds `backups/` (pre-refresh and
pre-deploy catalog snapshots) and `run/` (the Gunicorn pidfile). Both
are local state, never committed.

## Scheduled refresh

Bare metal: install both systemd units and enable
`haktwo-refresh.timer`. Container: same timer with a drop-in setting
`Environment=HAKTWO_CONTAINER=haktwo`, or a cron entry running
`HAKTWO_CONTAINER=haktwo ops/refresh.sh`. Either way the job snapshots
the database first and HUPs Gunicorn afterwards so workers re-read the
catalog without dropping requests.

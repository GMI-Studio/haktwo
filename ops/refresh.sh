#!/bin/sh
# Daily catalog refresh: snapshot the database, run `python3 app.py
# refresh`, then gracefully reload workers so they re-read it.
#
# Install via ops/haktwo-refresh.service + .timer, or a cron line such as
#   17 4 * * * /srv/haktwo/ops/refresh.sh >> /var/log/haktwo-refresh.log 2>&1
#
# Environment:
#   HAKTWO_ROOT       checkout directory            (default /srv/haktwo)
#   HAKTWO_DB         catalog database path         (default $ROOT/events.sqlite)
#   HAKTWO_CONTAINER  set to a Docker container name to refresh inside it
#   HAKTWO_PIDFILE    gunicorn pidfile for a bare-metal HUP reload
set -eu

ROOT=${HAKTWO_ROOT:-/srv/haktwo}
DB=${HAKTWO_DB:-$ROOT/events.sqlite}
STAMP=$(date -u +%Y%m%dT%H%M%SZ)

if [ -n "${HAKTWO_CONTAINER:-}" ]; then
    # The database lives on the named volume; copy it out, refresh inside
    # the running container, then reload workers in place.
    BACKUP_DIR=$ROOT/backups
    mkdir -p "$BACKUP_DIR"
    docker cp "$HAKTWO_CONTAINER:/srv/haktwo/events.sqlite" \
        "$BACKUP_DIR/events-$STAMP.sqlite" || true
    docker exec "$HAKTWO_CONTAINER" python3 app.py refresh --provider globalfeed
    docker kill --signal HUP "$HAKTWO_CONTAINER"
else
    mkdir -p "$ROOT/backups"
    [ -f "$DB" ] && cp "$DB" "$ROOT/backups/events-$STAMP.sqlite"
    cd "$ROOT"
    python3 app.py refresh --provider globalfeed
    PIDFILE=${HAKTWO_PIDFILE:-$ROOT/run/gunicorn.pid}
    if [ -f "$PIDFILE" ]; then
        kill -HUP "$(cat "$PIDFILE")"
    fi
fi

# Keep two weeks of pre-refresh snapshots.
find "$ROOT/backups" -name 'events-*.sqlite' -mtime +14 -delete 2>/dev/null || true
echo "refresh done $STAMP"

#!/bin/sh
# Restore the previous container after a bad deploy.
#
#   ./ops/rollback.sh            # swap containers back
#   ./ops/rollback.sh --db       # also restore the newest catalog backup
#
# Pairs with ops/deploy.sh, which keeps the outgoing container as
# haktwo-previous and writes pre-deploy-*.sqlite snapshots in backups/.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
DATA_VOLUME=${HAKTWO_VOLUME:-haktwo-data}
PORT=${HAKTWO_PORT:-8790}
cd "$ROOT"

if [ "${1:-}" = "--db" ]; then
    LATEST=$(ls -1 backups/pre-deploy-*.sqlite 2>/dev/null | tail -1)
    [ -n "$LATEST" ] || { echo "no pre-deploy snapshot found" >&2; exit 1; }
    echo "restoring catalog from $LATEST"
    docker run --rm -v "$DATA_VOLUME":/data -v "$PWD/backups":/in busybox \
        cp "/in/$(basename "$LATEST")" /data/events.sqlite
fi

docker rm -f haktwo 2>/dev/null || true
if docker start haktwo-previous; then
    docker rename haktwo-previous haktwo
else
    echo "no previous container; redeploy the last good tag instead" >&2
    exit 1
fi
sleep 2
python3 ops/check.py "http://127.0.0.1:$PORT"
echo "rolled back; investigate the failed image before retrying"

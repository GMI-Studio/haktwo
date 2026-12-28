#!/bin/sh
# Build, check on a spare loopback port, then swap. The old container is kept
# stopped as haktwo-previous for ops/rollback.sh. Swapping takes a few seconds
# of downtime on a single host.
#
#   ops/deploy.sh [TAG]
set -eu

cd "$(dirname "$0")/.."
TAG=${1:-$(git rev-parse --short HEAD)}
PORT=${HAKTWO_PORT:-8790}
SPARE=${HAKTWO_SPARE_PORT:-8791}
VOLUME=${HAKTWO_VOLUME:-haktwo-data}

run() {
    docker run -d --name "$1" -p "127.0.0.1:$2:8790" -v "$VOLUME:/data" \
        --restart unless-stopped "haktwo:$TAG" >/dev/null
}

docker build -f ops/Containerfile -t "haktwo:$TAG" .

docker rm -f haktwo-check >/dev/null 2>&1 || true
run haktwo-check "$SPARE"
trap 'docker rm -f haktwo-check >/dev/null 2>&1 || true' EXIT
docker exec haktwo-check python3 app.py refresh ||
    echo "refresh failed; serving the last good feeds" >&2
sleep 3
python3 ops/check.py "http://127.0.0.1:$SPARE"

docker rm -f haktwo-previous >/dev/null 2>&1 || true
if docker inspect haktwo >/dev/null 2>&1; then
    docker stop haktwo >/dev/null
    docker rename haktwo haktwo-previous
fi
run haktwo "$PORT"
sleep 3
python3 ops/check.py "http://127.0.0.1:$PORT"
echo "haktwo:$TAG is live on 127.0.0.1:$PORT"

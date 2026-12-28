#!/bin/sh
# Reference single-host deploy for the container image. Not run by CI;
# an operator runs it on the host after reviewing the release.
#
#   ./ops/deploy.sh                 # build + roll, tag = short git sha
#   ./ops/deploy.sh 2027-01-05      # explicit tag
#
# What it does: builds the image, snapshots the catalog volume, starts
# the new container alongside nothing (the old one is renamed, not
# deleted), runs ops/check.py against it, and leaves both containers so
# ops/rollback.sh is one command.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
TAG=${1:-$(git -C "$ROOT" rev-parse --short HEAD)}
IMAGE="haktwo:$TAG"
DATA_VOLUME=${HAKTWO_VOLUME:-haktwo-data}
PORT=${HAKTWO_PORT:-8790}

cd "$ROOT"
test -f production.py || {
    echo "production.py is missing; the WSGI module is required." >&2
    exit 1
}

echo "== build $IMAGE"
docker build -f ops/Containerfile -t "$IMAGE" .

echo "== snapshot catalog"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p backups
docker run --rm -v "$DATA_VOLUME":/data -v "$PWD/backups":/out busybox \
    sh -c 'cp /data/events.sqlite /out/pre-deploy-'"$STAMP"'.sqlite 2>/dev/null || true'

echo "== refresh catalog before first start"
docker run --rm \
    -v "$DATA_VOLUME":/srv/haktwo/data \
    "$IMAGE" \
    sh -c 'mkdir -p /srv/haktwo/data/catalog && cp -f /srv/haktwo/catalog/*.json /srv/haktwo/data/catalog/ 2>/dev/null || true; python3 app.py refresh || true'

echo "== roll container"
docker rename haktwo haktwo-previous 2>/dev/null || true
docker rm -f haktwo-new 2>/dev/null || true
docker run -d --name haktwo-new \
    -p 127.0.0.1:"$PORT":8790 \
    -v "$DATA_VOLUME":/srv/haktwo/data \
    --restart unless-stopped \
    "$IMAGE"

echo "== smoke check"
sleep 2
if python3 ops/check.py "http://127.0.0.1:$PORT"; then
    docker stop haktwo-previous 2>/dev/null || true
    docker rename haktwo-new haktwo
    echo "deployed $IMAGE; previous container kept as haktwo-previous"
else
    echo "check failed; leaving haktwo-new for inspection" >&2
    echo "run ./ops/rollback.sh to restore" >&2
    exit 1
fi

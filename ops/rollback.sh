#!/bin/sh
# Put the container that ops/deploy.sh replaced back.
set -eu

cd "$(dirname "$0")/.."
docker inspect haktwo-previous >/dev/null 2>&1 || {
    echo "no previous container to restore" >&2
    exit 1
}
docker rm -f haktwo >/dev/null 2>&1 || true
docker rename haktwo-previous haktwo
docker start haktwo >/dev/null
sleep 3
python3 ops/check.py "http://127.0.0.1:${HAKTWO_PORT:-8790}"
echo "previous release restored"

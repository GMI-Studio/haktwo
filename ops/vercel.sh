#!/bin/sh
# Refresh the feeds, then publish this checkout to https://haktwo.vercel.app.
# Needs the Vercel CLI, signed in to the account that owns the project.
set -eu
cd "$(dirname "$0")/.."
python3 app.py refresh || echo "Feed refresh failed. Publishing the last good feeds." >&2
exec vercel deploy --prod --yes "$@"

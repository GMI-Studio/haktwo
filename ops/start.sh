#!/bin/sh
# Container entry point. Reviewed files always come from the image; feeds on
# the volume are newer than the bundled ones, so they are only filled in once.
set -eu
mkdir -p "$HAKTWO_CATALOG"
for name in organizer links insights; do
    [ ! -f "catalog/$name.json" ] || cp "catalog/$name.json" "$HAKTWO_CATALOG/"
done
[ -f "$HAKTWO_CATALOG/globalfeed.json" ] ||
    cp catalog/globalfeed.json "$HAKTWO_CATALOG/"
exec gunicorn -c ops/gunicorn.conf.py production:application

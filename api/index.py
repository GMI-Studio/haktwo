"""Vercel entry point: `production.application` with a writable catalog.

A deployment's own files are read-only, so the bundled catalog is copied to
/tmp once per instance. When a feed is a day old it is fetched again after a
reply has gone out. A failed fetch keeps the last good feed.
"""

import os
import shutil
import sys
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import world  # noqa: E402
from production import make_app  # noqa: E402
from service import (  # noqa: E402
    PUBLIC_CATALOG_FILES,
    PUBLIC_STATUS_FILES,
    stale_providers,
)

CATALOG = Path(
    os.environ.get("HAKTWO_CATALOG") or tempfile.mkdtemp(prefix="haktwo-")
)
CATALOG.mkdir(parents=True, exist_ok=True)
for name in (*PUBLIC_CATALOG_FILES, *PUBLIC_STATUS_FILES):
    source = world.DIRECTORY / name
    if source.is_file() and not (CATALOG / name).exists():
        shutil.copyfile(source, CATALOG / name)

inner = make_app(CATALOG)
_busy = threading.Lock()


def refresh():
    """Fetch stale feeds, one request at a time."""
    if not _busy.acquire(blocking=False):
        return
    try:
        due = stale_providers(CATALOG)
        if due:
            report = world.refresh(due, directory=CATALOG)
            print("refresh", {k: v["error"] or v["count"] for k, v in report["sources"].items()})
    except Exception as err:  # The last good catalog keeps serving.
        print("refresh failed", type(err).__name__, err, file=sys.stderr)
    finally:
        _busy.release()


class Reply(list):
    """A response body that refreshes the feeds once it has been sent."""

    def close(self):
        refresh()


def app(environ, start_response):
    path = environ.get("PATH_INFO", "/")

    def start(status, headers, exc_info=None):
        # Let the CDN answer repeat visits. Each deployment clears its cache.
        if status.startswith("200") and any(
            k == "Cache-Control" and v.startswith("public") for k, v in headers
        ):
            headers = [
                *headers,
                (
                    "Vercel-CDN-Cache-Control",
                    "s-maxage=300, stale-while-revalidate=86400",
                ),
            ]
        return start_response(status, headers, exc_info) if exc_info else start_response(status, headers)

    body = inner(environ, start)
    return Reply(body) if path == "/events" else body

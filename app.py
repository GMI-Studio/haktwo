"""Private local catalog. Browsers get a read-only snapshot of the database."""

import argparse
import csv
import json
import os
import sys
import threading
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import world
from events import ROOT, catalog, events, ingest, revise
from planner import application
from providers.devpost import fetch_profile as fetch_devpost_profile
from providers.github import fetch_profile as fetch_github_profile
from service import (
    CSP,
    DEFAULT_REFRESH,
    REFRESH_MAX_AGE,
    STATIC_FILES,
    auth_config,
    build_csp,
    render_selection,
    select_rows,
    stale_providers,
)
from source_feed import snapshot, sync

DEFAULT_DB = "events.sqlite"

__all__ = [
    "DEFAULT_DB",
    "DEFAULT_REFRESH",
    "Handler",
    "instant",
    "open_guide",
    "read",
    "refresh_catalog",
    "select_rows",
    "start_background_refresh",
]


def instant(text):
    """Parse a fixed clock for tests and demos. The offset is required."""
    try:
        moment = datetime.fromisoformat(text)
    except ValueError as err:
        raise argparse.ArgumentTypeError("Use an ISO date and time") from err
    if moment.tzinfo is None:
        raise argparse.ArgumentTypeError("Include a UTC offset, such as Z")
    return moment.astimezone(UTC)


def read(path):
    """Return the text and whether it is JSON. ingest and revise cap the size."""
    with path.open("rb") as src:
        return src.read(500001).decode("utf-8-sig"), path.suffix.lower() == ".json"


def _load_local(db, managed):
    bundled = (ROOT / "events.csv").read_text(encoding="utf-8")
    if not events(db):
        ingest(db, bundled)
    elif managed:
        try:
            revise(db, bundled, apply=True)
        except ValueError as err:
            print(f"Bundled updates skipped. {err}", file=sys.stderr)
    return events(db)


def open_guide(db, managed, *, directory=None, now=None):
    """Load the catalog to serve. Only the default one follows bundled updates."""
    local = _load_local(db, managed)
    if managed or directory is not None:
        return world.combine(local, directory=directory or world.DIRECTORY, now=now)
    return local


def refresh_catalog(
    providers=None,
    directory=world.DIRECTORY,
    *,
    force=False,
    now=None,
    fetchers=None,
):
    """Refresh selected providers (defaults to all world.ADAPTERS)."""
    names = list(providers) if providers else list(DEFAULT_REFRESH)
    return world.refresh(
        names, directory=directory, force=force, now=now, fetchers=fetchers
    )


def start_background_refresh(
    server,
    local_events,
    *,
    directory=world.DIRECTORY,
    now_fn=None,
    fetchers=None,
    max_age=REFRESH_MAX_AGE,
):
    """Non-blockingly refresh missing or >24h feeds and swap server.items in place."""
    clock = now_fn or (lambda: getattr(server, "as_of", None) or datetime.now(UTC))
    due = stale_providers(directory=directory, now=clock(), max_age=max_age)
    if not due:
        return None

    def job():
        try:
            world.refresh(due, directory=directory, now=clock(), fetchers=fetchers)
            server.items = world.combine(
                local_events, directory=directory, now=clock()
            )
        except Exception as err:  # Keep serving last-good items on any failure.
            print(f"Background refresh skipped. {err}", file=sys.stderr)

    thread = threading.Thread(target=job, name="haktwo-refresh", daemon=True)
    thread.start()
    return thread


class Handler(BaseHTTPRequestHandler):
    timeout = 5

    def _now(self):
        return getattr(self.server, "as_of", None) or datetime.now(UTC)

    def log_request(self, code="-", size="-"):
        # Query strings include the calendar selections. Leave them out of logs.
        self.log_message(
            "%s %s %s",
            getattr(self, "command", "-"),
            getattr(self, "path", "-").partition("?")[0],
            code,
        )

    def _json(self, obj, status=200):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _local(self):
        port = self.server.server_port
        hosts = (f"localhost:{port}", f"127.0.0.1:{port}")
        return self.headers.get("Host") in hosts and self.headers.get("Origin") in (
            None,
            *("http://" + h for h in hosts),
        )

    def do_POST(self):
        if not self._local():
            return self.send_error(403)
        if self.path != "/projects" or self.server.index is None:
            return self.send_error(404)
        if self.headers.get_content_type() != "application/json":
            return self.send_error(415)
        try:
            n = int(self.headers.get("Content-Length", 0))
            if not 1 <= n <= 4096:
                raise ValueError()
            request = json.loads(self.rfile.read(n))
            if not isinstance(request, dict):
                return self._json({"error": "Expected search fields."}, 400)
            page = self.server.index.search(
                request.get("query", ""),
                request.get("event", ""),
                limit=10,
                mode=request.get("mode", "any"),
                offset=request.get("offset", 0),
            )
        except (ValueError, RecursionError):
            return self._json({"error": "Check your search and page."}, 400)
        self._json(page)

    def do_GET(self):
        if not self._local():
            return self.send_error(403)
        url = urlsplit(self.path)
        filename = None
        if url.path in STATIC_FILES:
            file, mime = STATIC_FILES[url.path]
            body = (ROOT / "static" / file).read_bytes()
        elif url.path == "/features":
            return self._json({"search": self.server.index is not None})
        elif url.path == "/auth-config":
            return self._json(auth_config())
        elif url.path == "/devpost-profile":
            handle = parse_qs(url.query).get("handle", [""])[0]
            try:
                return self._json(fetch_devpost_profile(handle))
            except ValueError as err:
                return self._json({"ok": False, "error": str(err)}, 400)
        elif url.path == "/github-profile":
            handle = parse_qs(url.query).get("handle", [""])[0]
            try:
                return self._json(fetch_github_profile(handle))
            except ValueError as err:
                return self._json({"ok": False, "error": str(err)}, 400)
        elif url.path == "/catalog-health":
            directory = getattr(self.server, "catalog_dir", world.DIRECTORY)
            return self._json(world.health(directory=directory, now=self._now()))
        elif url.path == "/archive":
            body = json.dumps(snapshot(self.server.db)).encode()
            mime = "application/json"
        elif url.path == "/events":
            now = self._now()
            body = json.dumps(
                [dict(e, application=application(e, now)) for e in self.server.items]
            ).encode()
            mime = "application/json"
        elif url.path in ("/saved.ics", "/cutoffs.ics", "/plan"):
            try:
                body, mime, filename = render_selection(
                    url.path, self.server.items, url.query, self._now()
                )
            except ValueError:
                return self.send_error(400)
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Security-Policy", build_csp())
        self.send_header("Cache-Control", "no-store")
        if filename:
            self.send_header(
                "Content-Disposition", f'attachment; filename="{filename}"'
            )
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "action",
        choices=["health", "import", "list", "refresh", "serve", "sync", "update"],
        nargs="?",
        default="serve",
    )
    cli.add_argument("source", type=Path, nargs="?")
    cli.add_argument(
        "--db", help=f"Catalog file. {DEFAULT_DB} also receives bundled corrections"
    )
    cli.add_argument(
        "--catalog",
        type=Path,
        default=Path(os.environ["HAKTWO_CATALOG"])
        if os.environ.get("HAKTWO_CATALOG")
        else None,
        help="Worldwide catalog directory (default: catalog/)",
    )
    cli.add_argument(
        "--provider",
        action="append",
        choices=world.ADAPTERS,
        help="Provider to refresh (default: all configured providers)",
    )
    cli.add_argument(
        "--force",
        action="store_true",
        help="Accept an older or smaller provider feed during refresh",
    )
    cli.add_argument(
        "--offline",
        action="store_true",
        help="Do not refresh missing or stale feeds in the background on startup",
    )
    cli.add_argument(
        "--apply", action="store_true", help="Write the changes shown by update"
    )
    cli.add_argument(
        "--as-of", type=instant, help="Fixed clock for tests, such as 2027-01-05T12:00Z"
    )
    cli.add_argument("--port", type=int, default=8790)
    cli.add_argument(
        "--projects",
        type=Path,
        help="Local archive for the optional project_search module on PYTHONPATH",
    )
    args = cli.parse_args()
    catalog_dir = args.catalog or world.DIRECTORY

    if args.action in ("refresh", "health"):
        try:
            if args.action == "refresh":
                report = refresh_catalog(
                    args.provider,
                    directory=catalog_dir,
                    force=args.force,
                    now=args.as_of,
                )
                print(json.dumps(report, indent=2))
                if not report["ok"]:
                    sys.exit(1)
            else:
                print(
                    json.dumps(
                        world.health(directory=catalog_dir, now=args.as_of), indent=2
                    )
                )
        except (ValueError, OSError) as exc:
            cli.error(str(exc))
        sys.exit(0)

    index = None
    if args.projects is not None:
        try:
            from project_search import ProjectIndex

            index = ProjectIndex(args.projects)
        except (
            ImportError,
            OSError,
            ValueError,
            KeyError,
            TypeError,
            csv.Error,
        ) as exc:
            cli.error(
                "Cannot load project index. Check the private module and source file. "
                + str(exc)
            )
    db = catalog(args.db or DEFAULT_DB)
    try:
        if args.action == "sync":
            print(json.dumps(sync(db), indent=2))
        elif args.action in ("import", "update"):
            if not args.source:
                cli.error("Provide a CSV or JSON path")
            text, as_json = read(args.source)
            if args.action == "import":
                print(ingest(db, text, as_json=as_json))
            else:
                result = revise(db, text, as_json=as_json, apply=args.apply)
                print(json.dumps(result, indent=2, ensure_ascii=False))
                if not args.apply and (
                    result["added"] or result["changed"] or result["rechecked"]
                ):
                    print("Nothing saved. Add --apply to save.", file=sys.stderr)
        elif args.action == "list":
            print(json.dumps(events(db), indent=2))
        else:
            managed = args.db is None
            local_items = _load_local(db, managed)
            items = (
                world.combine(local_items, directory=catalog_dir, now=args.as_of)
                if (managed or args.catalog is not None)
                else local_items
            )
            with HTTPServer(("127.0.0.1", args.port), Handler) as httpd:
                httpd.index = index
                httpd.db = db
                httpd.items = items
                httpd.as_of = args.as_of
                httpd.catalog_dir = catalog_dir
                if managed and not args.offline:
                    start_background_refresh(
                        httpd, local_items, directory=catalog_dir
                    )
                print(f"http://127.0.0.1:{httpd.server_port}", flush=True)
                httpd.serve_forever()
    except (ValueError, csv.Error, OSError, RecursionError) as exc:
        cli.error(str(exc))
    finally:
        if index is not None:
            index.close()
        db.close()

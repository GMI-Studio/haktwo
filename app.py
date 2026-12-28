"""Private local catalog. Browsers get a read-only snapshot of the database."""

import argparse
import csv
import json
import sys
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from events import ROOT, catalog, cutoff_ical, events, ical, ingest, revise
from planner import application, decide
from source_feed import snapshot, sync

DEFAULT_DB = "events.sqlite"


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


def open_guide(db, managed):
    """Load the catalog to serve. Only the default one follows bundled updates."""
    bundled = (ROOT / "events.csv").read_text(encoding="utf-8")
    if not events(db):
        ingest(db, bundled)
    elif managed:
        try:
            revise(db, bundled, apply=True)
        except ValueError as err:
            print(f"Bundled updates skipped. {err}", file=sys.stderr)
    return events(db)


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
        if url.path in ("/", "/main.js", "/main.css"):
            file, mime = {
                "/": ("index.html", "text/html"),
                "/main.js": ("main.js", "text/javascript"),
                "/main.css": ("main.css", "text/css"),
            }[url.path]
            body = (ROOT / "static" / file).read_bytes()
        elif url.path == "/features":
            return self._json({"search": self.server.index is not None})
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
            args = parse_qs(url.query)
            ids = set(args.get("id", []))
            rows = [e for e in self.server.items if e["id"] in ids]
            if not ids or len(ids) != len(rows):
                return self.send_error(400)
            if url.path == "/plan":
                try:
                    plan = decide(
                        rows,
                        self._now(),
                        args.get("pin", [""])[0],
                        int(args.get("hours", [0])[0]),
                    )
                except ValueError:
                    return self.send_error(400)
                body = json.dumps(plan).encode()
                mime = "application/json"
            else:
                try:
                    body = (
                        ical(rows)
                        if url.path == "/saved.ics"
                        else cutoff_ical(rows, self._now())
                    )
                except ValueError:
                    return self.send_error(400)
                mime = "text/calendar"
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; frame-ancestors 'none'; img-src 'self' data:",
        )
        self.send_header("Cache-Control", "no-store")
        if mime == "text/calendar":
            name = "haktwo" if url.path == "/saved.ics" else "haktwo-cutoffs"
            self.send_header(
                "Content-Disposition", f'attachment; filename="{name}.ics"'
            )
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "action",
        choices=["import", "list", "serve", "sync", "update"],
        nargs="?",
        default="serve",
    )
    cli.add_argument("source", type=Path, nargs="?")
    cli.add_argument(
        "--db", help=f"Catalog file. {DEFAULT_DB} also receives bundled corrections"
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
            items = open_guide(db, managed=args.db is None)
            with HTTPServer(("127.0.0.1", args.port), Handler) as httpd:
                httpd.index = index
                httpd.db = db
                httpd.items = items
                httpd.as_of = args.as_of
                print(f"http://127.0.0.1:{httpd.server_port}", flush=True)
                httpd.serve_forever()
    except (ValueError, csv.Error, OSError, RecursionError) as exc:
        cli.error(str(exc))
    finally:
        if index is not None:
            index.close()
        db.close()

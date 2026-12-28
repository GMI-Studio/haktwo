"""WSGI tests for production.py: allowlist, MLH shaping, reload pickup, gzip/ETag and bounds."""

import gzip
import io
import json
import tempfile
import threading
import unittest
from datetime import UTC, datetime, timedelta
from http.client import HTTPConnection
from pathlib import Path
from wsgiref.simple_server import WSGIRequestHandler, make_server

from events import catalog, ingest
from production import make_app


def _row(
    slug,
    *,
    title=None,
    city="Online",
    mode="Online",
    country="",
    provider="Hack Club Hackathons",
    source="https://hackathons.hackclub.com/",
    url=None,
    apply_url="",
    eligibility="",
    cutoffs=None,
):
    return {
        "id": slug,
        "title": title or ("Public " + slug),
        "start": "2027-02-20",
        "end": "2027-02-21",
        "zone": "UTC",
        "city": city,
        "region": country or "XX",
        "mode": mode,
        "topic": "General",
        "venue": "",
        "url": url or f"https://example.org/{slug}",
        "checked": "2026-12-28",
        "eligibility": eligibility,
        "cutoffs": cutoffs or [],
        "country": country,
        "source": source,
        "provider": provider,
        "applyUrl": apply_url,
    }


class ProductionWsgiTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.cat = Path(self.folder.name) / "catalog"
        self.cat.mkdir()

        cutoff = {
            "id": "regular",
            "label": "Regular",
            "opens": "",
            "closes": "2027-01-10T12:00",
            "zone": "UTC",
            "source": "https://example.org/org-alpha",
            "checked": "2026-12-28",
            "note": "",
            "status": "",
        }
        (self.cat / "organizer.json").write_text(
            json.dumps(
                {
                    "fetched": "2026-12-28T10:00:00+00:00",
                    "rows": [_row("org-alpha", provider="Organizer", cutoffs=[cutoff])],
                }
            ),
            encoding="utf-8",
        )
        (self.cat / "globalfeed.json").write_text(
            json.dumps(
                {
                    "fetched": "2026-12-28T11:00:00+00:00",
                    "rows": [_row("globalfeed-beta")],
                }
            ),
            encoding="utf-8",
        )
        (self.cat / "links.json").write_text(
            json.dumps({"makeuoft27": "https://makeuoft.ca/registration/signup/"}),
            encoding="utf-8",
        )
        # Unlisted file and private SQLite DB must never be loaded by production.py.
        (self.cat / "unlisted.json").write_text(
            json.dumps([_row("unlisted-event", provider="Unlisted")]),
            encoding="utf-8",
        )

        private_db_path = Path(self.folder.name) / "events.sqlite"
        private_db = catalog(private_db_path)
        try:
            ingest(
                private_db,
                json.dumps(
                    [
                        {
                            "id": "private-local-only",
                            "title": "Private Local Hackathon",
                            "start": "2027-03-01",
                            "end": "2027-03-02",
                            "zone": "UTC",
                            "city": "Online",
                            "region": "XX",
                            "mode": "Online",
                            "topic": "General",
                            "venue": "",
                            "url": "https://example.org/private",
                            "checked": "2026-12-28",
                            "eligibility": "",
                            "cutoffs": [],
                        }
                    ]
                ),
                as_json=True,
            )
        finally:
            private_db.close()

        self.clock = [datetime(2026, 12, 28, 12, 0, tzinfo=UTC)]
        self.app = make_app(self.cat, clock=lambda: self.clock[0])

    def call(self, path="/", *, query="", method="GET", headers=None, body=b""):
        headers = headers or {}
        raw_uri = f"{path}?{query}" if query else path
        env = {
            "REQUEST_METHOD": method,
            "PATH_INFO": path,
            "QUERY_STRING": query,
            "RAW_URI": raw_uri,
            "REQUEST_URI": raw_uri,
            "SERVER_NAME": "127.0.0.1",
            "SERVER_PORT": "8790",
            "SERVER_PROTOCOL": "HTTP/1.1",
            "wsgi.version": (1, 0),
            "wsgi.url_scheme": "https",
            "wsgi.input": io.BytesIO(body),
            "wsgi.errors": io.StringIO(),
            "wsgi.multithread": True,
            "wsgi.multiprocess": True,
            "wsgi.run_once": False,
        }
        for k, v in headers.items():
            key = k.upper().replace("-", "_")
            if key in ("CONTENT_TYPE", "CONTENT_LENGTH"):
                env[key] = v
            else:
                env["HTTP_" + key] = v
        captured = {}

        def start_response(status, resp_headers, exc_info=None):
            captured["status"] = int(status.split(" ", 1)[0])
            captured["headers"] = dict(resp_headers)

        payload = b"".join(self.app(env, start_response))
        return captured["status"], captured["headers"], payload, env

    def test_allowlist_works_without_mlh_then_picks_up_refreshed_mlh_with_index_shaping(self):
        # Initially mlh.json is absent: serves reviewed + organizer + globalfeed, ignores unlisted & private DB.
        status, _, body, _ = self.call("/events")
        self.assertEqual(status, 200)
        events = json.loads(body)
        ids = {e["id"] for e in events}
        self.assertIn("mc14", ids)
        self.assertIn("org-alpha", ids)
        self.assertIn("globalfeed-beta", ids)
        self.assertNotIn("unlisted-event", ids)
        self.assertNotIn("private-local-only", ids)
        makeuoft = next(e for e in events if e["id"] == "makeuoft27")
        self.assertEqual(
            makeuoft["applyUrl"], "https://makeuoft.ca/registration/signup/"
        )

        # Now a refresh writes mlh.json; on next tick / worker reload it is picked up and shaped.
        (self.cat / "mlh.json").write_text(
            json.dumps(
                {
                    "fetched": "2026-12-28T12:01:00+00:00",
                    "rows": [
                        _row(
                            "mlh-oxford-2027",
                            title="Oxford Hack 2027",
                            city="Oxford",
                            mode="In person",
                            country="GB",
                            provider="MLH",
                            source="https://www.mlh.com/events/oxford-hack-2027",
                            url="https://oxfordhack.co.uk/",
                            apply_url="https://oxfordhack.co.uk/apply",
                            eligibility="MLH listing tags: University",
                        )
                    ],
                }
            ),
            encoding="utf-8",
        )
        self.clock[0] = self.clock[0] + timedelta(minutes=1)
        status, _, body2, _ = self.call("/events")
        self.assertEqual(status, 200)
        by_id = {e["id"]: e for e in json.loads(body2)}
        self.assertIn("mlh-oxford-2027", by_id)
        oxford = by_id["mlh-oxford-2027"]
        self.assertEqual(
            oxford["url"], "https://www.mlh.com/events/oxford-hack-2027"
        )
        self.assertEqual(
            oxford["source"], "https://www.mlh.com/events/oxford-hack-2027"
        )
        self.assertEqual(oxford["applyUrl"], "")
        self.assertEqual(oxford["eligibility"], "")

        status, _, health_body, _ = self.call("/catalog-health")
        self.assertEqual(status, 200)
        health = json.loads(health_body)
        self.assertEqual(health["sources"]["mlh"]["status"], "ok")
        self.assertEqual(health["sources"]["globalfeed"]["status"], "ok")
        self.assertEqual(health["sources"]["organizer"]["status"], "ok")

    def test_no_private_feed_project_index_or_write_access(self):
        status, _, feat_body, _ = self.call("/features")
        self.assertEqual((status, json.loads(feat_body)), (200, {"search": False}))

        status, _, arch_body, _ = self.call("/archive")
        self.assertEqual(
            (status, json.loads(arch_body)),
            (200, {"rows": [], "fetched": None, "source": ""}),
        )

        self.assertEqual(self.call("/projects", method="POST")[0], 404)
        self.assertEqual(self.call("/projects", method="GET")[0], 404)
        for method in ("POST", "PUT", "DELETE", "PATCH"):
            status, headers, _, _ = self.call("/events", method=method)
            self.assertEqual(status, 405)
            self.assertEqual(headers.get("Allow"), "GET, HEAD")

    def test_static_caching_gzip_etag_304_and_head(self):
        for route in ("/", "/main.js", "/main.css", "/match.js", "/skyline.js"):
            status, headers, plain, _ = self.call(route)
            self.assertEqual(status, 200, route)
            self.assertIn("public", headers["Cache-Control"])
            self.assertIn("ETag", headers)
            self.assertIn("default-src 'self'", headers["Content-Security-Policy"])

            status304, _, empty, _ = self.call(
                route, headers={"If-None-Match": headers["ETag"]}
            )
            self.assertEqual((status304, empty), (304, b""))

            head_status, head_headers, head_body, _ = self.call(route, method="HEAD")
            self.assertEqual((head_status, head_body), (200, b""))
            self.assertEqual(int(head_headers["Content-Length"]), len(plain))

        status, gz_headers, gz_body, _ = self.call(
            "/events", headers={"Accept-Encoding": "br, gzip;q=0.9"}
        )
        self.assertEqual(status, 200)
        self.assertEqual(gz_headers.get("Content-Encoding"), "gzip")
        self.assertEqual(gz_headers.get("Vary"), "Accept-Encoding")
        decoded = json.loads(gzip.decompress(gz_body))
        self.assertGreaterEqual(len(decoded), 10)

        status304, _, empty, _ = self.call(
            "/events",
            headers={
                "Accept-Encoding": "gzip",
                "If-None-Match": gz_headers["ETag"],
            },
        )
        self.assertEqual((status304, empty), (304, b""))

        status, no_gz_headers, plain_body, _ = self.call(
            "/events", headers={"Accept-Encoding": "gzip;q=0"}
        )
        self.assertEqual(status, 200)
        self.assertNotIn("Content-Encoding", no_gz_headers)
        self.assertEqual(len(json.loads(plain_body)), len(decoded))

    def test_application_state_transitions_at_exact_cutoff_minute(self):
        self.clock[0] = datetime(2027, 1, 10, 11, 59, 59, tzinfo=UTC)
        _, h1, body1, _ = self.call("/events")
        alpha1 = next(e for e in json.loads(body1) if e["id"] == "org-alpha")
        self.assertEqual(alpha1["application"]["state"], "before")

        self.clock[0] = datetime(2027, 1, 10, 12, 0, 0, tzinfo=UTC)
        status, h2, body2, _ = self.call(
            "/events", headers={"If-None-Match": h1["ETag"]}
        )
        self.assertEqual(status, 200)
        self.assertNotEqual(h1["ETag"], h2["ETag"])
        alpha2 = next(e for e in json.loads(body2) if e["id"] == "org-alpha")
        self.assertEqual(alpha2["application"]["state"], "closed")

    def test_plan_exports_bounds_no_store_and_no_query_logs(self):
        status, headers, body, env = self.call(
            "/plan", query="id=mc14&id=org-alpha&hours=48"
        )
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertNotIn("ETag", headers)
        self.assertIn("org-alpha", json.loads(body)["applyOrder"])
        self.assertEqual(env["QUERY_STRING"], "")
        self.assertNotIn("mc14", env["RAW_URI"])
        self.assertNotIn("mc14", env["REQUEST_URI"])

        status, ics_headers, ics_body, _ = self.call(
            "/saved.ics", query="id=mc14&id=org-alpha"
        )
        self.assertEqual(status, 200)
        self.assertEqual(ics_headers["Cache-Control"], "no-store")
        self.assertIn(b"BEGIN:VCALENDAR", ics_body)

        status, cut_headers, cut_body, _ = self.call(
            "/cutoffs.ics", query="id=org-alpha"
        )
        self.assertEqual(status, 200)
        self.assertEqual(cut_headers["Cache-Control"], "no-store")
        self.assertIn(b"BEGIN:VCALENDAR", cut_body)

        many = "&".join(f"id=e{i}" for i in range(101))
        for bad_query in (
            "",
            "id=missing",
            "id=mc14&hours=7",
            many,
            "id=mc14&" + "a" * 9000,
        ):
            self.assertEqual(self.call("/plan", query=bad_query)[0], 400)

        log_buf = io.StringIO()

        class Handler(WSGIRequestHandler):
            def log_message(self, fmt, *args):
                log_buf.write((fmt % args) + "\n")

            def log_request(self, code="-", size="-"):
                self.log_message("%s %s", self.command, self.path.partition("?")[0])

        with make_server("127.0.0.1", 0, self.app, handler_class=Handler) as srv:
            t = threading.Thread(target=srv.handle_request, daemon=True)
            t.start()
            con = HTTPConnection("127.0.0.1", srv.server_port, timeout=4)
            try:
                con.request("GET", "/saved.ics?id=mc14&id=delta13")
                res = con.getresponse()
                res.read()
                self.assertEqual(res.status, 200)
            finally:
                con.close()
            t.join(2)
        self.assertNotIn("mc14", log_buf.getvalue())
        self.assertNotIn("delta13", log_buf.getvalue())


if __name__ == "__main__":
    unittest.main()

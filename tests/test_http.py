"""Exercise the actual loopback handler and CLI refresh/health behavior."""

import io
import json
import subprocess
import sys
import tempfile
import threading
import unittest
from datetime import UTC, datetime
from http.client import HTTPConnection
from http.server import HTTPServer
from pathlib import Path
from unittest.mock import patch

from app import Handler, open_guide, refresh_catalog
from events import ROOT, catalog


def _provider_row(slug, provider="Hack Club Hackathons", source="https://hackathons.hackclub.com/"):
    return {
        "id": slug,
        "title": "Global " + slug,
        "start": "2027-03-13",
        "end": "2027-03-14",
        "zone": "Europe/Berlin",
        "city": "Berlin",
        "region": "DE",
        "mode": "In person",
        "topic": "General",
        "venue": "Hub",
        "url": f"https://example.org/{slug}",
        "checked": "2026-12-28",
        "eligibility": "",
        "cutoffs": [],
        "country": "DE",
        "source": source,
        "provider": provider,
        "applyUrl": "",
    }


class HttpTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.catalog_dir = Path(self.folder.name) / "catalog"
        self.catalog_dir.mkdir()
        (self.catalog_dir / "globalfeed.json").write_text(
            json.dumps(
                {
                    "fetched": "2026-12-28T12:00:00+00:00",
                    "rows": [_provider_row("globalfeed-berlin")],
                }
            ),
            encoding="utf-8",
        )

        server = HTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        self.log = io.StringIO()
        logs = patch("sys.stderr", self.log)
        logs.start()
        self.addCleanup(logs.stop)
        self.db = catalog()
        self.addCleanup(self.db.close)
        server.items = open_guide(
            self.db,
            managed=True,
            directory=self.catalog_dir,
            now=datetime(2026, 12, 28, 12, tzinfo=UTC),
        )
        server.db = self.db
        server.catalog_dir = self.catalog_dir
        server.as_of = datetime(2026, 12, 28, 12, tzinfo=UTC)
        server.index = None
        self.port = server.server_port
        job = threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True)
        job.start()
        self.addCleanup(job.join, 2)
        self.addCleanup(server.shutdown)

    def request(self, path, headers=None, method="GET"):
        con = HTTPConnection("127.0.0.1", self.port, timeout=4)
        try:
            con.request(method, path, headers=headers or {})
            r = con.getresponse()
            return r.status, r.read(), r.headers
        finally:
            con.close()

    def test_static_assets_and_catalog_health_served(self):
        for path, expected_type, snippet in (
            ("/", "text/html", b"haktwo"),
            ("/main.js", "text/javascript", b"catalog-health"),
            ("/main.css", "text/css", b"--"),
            ("/match.js", "text/javascript", b"HaktwoMatch"),
            ("/skyline.js", "text/javascript", b"skyline"),
        ):
            status, body, headers = self.request(path)
            self.assertEqual(status, 200, path)
            self.assertIn(expected_type, headers["Content-Type"])
            self.assertIn(snippet.lower(), body.lower())

        status, body, _ = self.request("/catalog-health")
        self.assertEqual(status, 200)
        health = json.loads(body)
        self.assertEqual(health["sources"]["globalfeed"]["status"], "ok")
        self.assertEqual(health["sources"]["globalfeed"]["upcoming"], 1)

    def test_default_merges_world_while_explicit_db_stays_isolated(self):
        status, body, _ = self.request("/events")
        self.assertEqual(status, 200)
        rows = json.loads(body)
        ids = {e["id"] for e in rows}
        self.assertIn("mc14", ids)
        self.assertIn("globalfeed-berlin", ids)
        sample = next(e for e in rows if e["id"] == "mc14")
        for key in ("country", "provider", "source", "applyUrl", "listings", "aliases"):
            self.assertIn(key, sample)

        isolated_db = catalog()
        try:
            isolated = open_guide(isolated_db, managed=False)
            self.assertEqual(len(isolated), 8)
            self.assertNotIn("globalfeed-berlin", {e["id"] for e in isolated})
        finally:
            isolated_db.close()

    def test_plain_refresh_never_calls_mlh_adapter(self):
        called = []

        def fake_mlh():
            called.append("mlh")
            return [_provider_row("mlh-secret", provider="MLH", source="https://www.mlh.com/events")]

        def fake_global():
            called.append("globalfeed")
            return [_provider_row("globalfeed-tokyo")]

        fetchers = {"mlh": fake_mlh, "globalfeed": fake_global}
        cat = Path(self.folder.name) / "refresh_cat"
        report = refresh_catalog(
            directory=cat,
            now=datetime(2026, 12, 28, 12, tzinfo=UTC),
            fetchers=fetchers,
        )
        self.assertTrue(report["ok"])
        self.assertEqual(called, ["globalfeed"])
        self.assertEqual(set(report["sources"]), {"globalfeed"})
        self.assertFalse((cat / "mlh.json").exists())

        # CLI plain `app.py refresh` also must never import or invoke providers.mlh.
        cli_cat = Path(self.folder.name) / "cli_cat"
        script = (
            "import json, sys, types, pathlib\n"
            "mlh_mod = types.ModuleType('providers.mlh')\n"
            "def boom(): raise AssertionError('mlh.fetch must not be called by plain refresh')\n"
            "mlh_mod.fetch = boom\n"
            "gf_mod = types.ModuleType('providers.globalfeed')\n"
            f"gf_mod.fetch = lambda: {json.dumps([_provider_row('globalfeed-cli')])}\n"
            "sys.modules['providers.mlh'] = mlh_mod\n"
            "sys.modules['providers.globalfeed'] = gf_mod\n"
            "import runpy\n"
            f"sys.argv = ['app.py', 'refresh', '--catalog', {str(cli_cat)!r}, '--as-of', '2026-12-28T12:00Z']\n"
            "try:\n"
            "    runpy.run_path('app.py', run_name='__main__')\n"
            "except SystemExit as e:\n"
            "    assert e.code in (0, None), e.code\n"
        )
        proc = subprocess.run(
            [sys.executable, "-c", script],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=15,
            check=True,
        )
        cli_report = json.loads(proc.stdout)
        self.assertTrue(cli_report["ok"])
        self.assertEqual(set(cli_report["sources"]), {"globalfeed"})
        self.assertFalse((cli_cat / "mlh.json").exists())

        # Explicit --provider mlh opts in for personal local use.
        called.clear()
        opt_in = refresh_catalog(
            ["mlh"],
            directory=cat,
            now=datetime(2026, 12, 28, 12, tzinfo=UTC),
            fetchers=fetchers,
        )
        self.assertTrue(opt_in["ok"])
        self.assertEqual(called, ["mlh"])
        self.assertTrue((cat / "mlh.json").exists())

        # CLI health works without creating events.sqlite.
        health_out = subprocess.check_output(
            [
                sys.executable,
                str(ROOT / "app.py"),
                "health",
                "--catalog",
                str(cli_cat),
                "--as-of",
                "2026-12-28T12:00Z",
            ],
            text=True,
            timeout=15,
        )
        self.assertEqual(
            json.loads(health_out)["sources"]["globalfeed"]["status"], "ok"
        )

    def test_selection_is_private(self):
        status, body, _ = self.request("/saved.ics?id=mc14&id=delta13")
        self.assertEqual(status, 200)
        self.assertEqual(body.count(b"BEGIN:VEVENT"), 2)
        self.assertNotIn("mc14", self.log.getvalue())
        self.assertNotIn("delta13", self.log.getvalue())

    def test_plan(self):
        for hours, kept in ((48, ["delta13", "mc14"]), (168, ["delta13"])):
            path = f"/plan?id=hackcanada27&id=delta13&id=mc14&pin=delta13&hours={hours}"
            status, body, _ = self.request(path)
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body)["keep"], kept)

    def test_unknown_or_unbounded_event_rejected(self):
        many = "&".join(f"id=e{i}" for i in range(105))
        huge = "id=mc14&" + ("x=" + "a" * 9000)
        for url in (
            "/saved.ics",
            "/saved.ics?id=mc14&id=missing",
            "/plan?id=mc14&pin=delta13",
            "/plan?id=mc14&hours=3",
            f"/plan?{many}",
            f"/plan?{huge}",
        ):
            self.assertEqual(self.request(url)[0], 400, url)

    def test_no_optional_index(self):
        self.assertEqual(json.loads(self.request("/features")[1]), {"search": False})
        self.assertEqual(self.request("/projects", method="POST")[0], 404)

    def test_loopback_origin_and_host(self):
        for headers in ({"Origin": "https://example.org"}, {"Host": "example.org"}):
            self.assertEqual(self.request("/events", headers)[0], 403)


if __name__ == "__main__":
    unittest.main()

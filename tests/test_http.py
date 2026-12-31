"""Exercise the actual loopback handler, CLI refresh/health and background refresh."""

import io
import json
import subprocess
import sys
import tempfile
import threading
import unittest
from datetime import UTC, datetime, timedelta
from http.client import HTTPConnection
from http.server import HTTPServer
from pathlib import Path
from unittest.mock import patch

from app import Handler, open_guide, refresh_catalog, start_background_refresh
from events import ROOT, catalog, events, ingest


def _provider_row(
    slug,
    *,
    city="Berlin",
    provider="Hack Club Hackathons",
    source="https://hackathons.hackclub.com/",
    url=None,
    eligibility="",
    apply_url="",
    checked="2026-12-28",
):
    return {
        "id": slug,
        "title": "Global " + slug,
        "start": "2027-03-13",
        "end": "2027-03-14",
        "zone": "Europe/Berlin",
        "city": city,
        "region": "DE",
        "mode": "In person",
        "topic": "General",
        "venue": "",
        "url": url or f"https://example.org/{slug}",
        "checked": checked,
        "eligibility": eligibility,
        "cutoffs": [],
        "country": "DE",
        "source": source,
        "provider": provider,
        "applyUrl": apply_url,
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
        submission = _provider_row(
            "devpost-cloud9",
            city="Online",
            provider="Devpost",
            source="https://devpost.com/hackathons",
        )
        submission.update(start="2026-11-17", end="2027-01-12", mode="Online")
        (self.catalog_dir / "devpost.json").write_text(
            json.dumps([submission]), encoding="utf-8",
        )

        self.server = server = HTTPServer(("127.0.0.1", 0), Handler)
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

    def test_plain_refresh_covers_mlh_and_globalfeed_with_mlh_index_shaping(self):
        called = []

        def fake_mlh():
            called.append("mlh")
            return [
                _provider_row(
                    "mlh-munich",
                    city="Munich",
                    provider="MLH",
                    source="https://www.mlh.com/events/munich-2027",
                    url="https://munichhacks.org/",
                    eligibility="MLH listing tags: High School",
                    apply_url="https://munichhacks.org/apply",
                )
            ]

        def fake_global():
            called.append("globalfeed")
            return [_provider_row("globalfeed-tokyo", city="Tokyo")]

        fetchers = {"mlh": fake_mlh, "globalfeed": fake_global}
        cat = Path(self.folder.name) / "refresh_cat"
        now = datetime(2026, 12, 28, 12, tzinfo=UTC)
        report = refresh_catalog(directory=cat, now=now, fetchers=fetchers)
        self.assertTrue(report["ok"])
        self.assertEqual(called, ["mlh", "globalfeed"])
        self.assertEqual(set(report["sources"]), {"mlh", "globalfeed"})
        self.assertTrue((cat / "mlh.json").exists())
        self.assertTrue((cat / "globalfeed.json").exists())
        self.assertFalse((cat / "devpost.json").exists())
        with self.assertRaisesRegex(ValueError, "Unknown provider"):
            refresh_catalog(["devpost"], directory=cat, now=now)

        local_db = catalog()
        try:
            combined = {
                e["id"]: e
                for e in open_guide(local_db, managed=True, directory=cat, now=now)
            }
        finally:
            local_db.close()
        mlh_row = combined["mlh-munich"]
        self.assertEqual(mlh_row["url"], "https://www.mlh.com/events/munich-2027")
        self.assertEqual(mlh_row["applyUrl"], "")
        self.assertEqual(mlh_row["eligibility"], "")

        # CLI health works without creating events.sqlite.
        health_out = subprocess.check_output(
            [
                sys.executable,
                str(ROOT / "app.py"),
                "health",
                "--catalog",
                str(cat),
                "--as-of",
                "2026-12-28T12:00Z",
            ],
            text=True,
            timeout=15,
        )
        self.assertEqual(json.loads(health_out)["sources"]["mlh"]["status"], "ok")

    def test_background_refresh_is_nonblocking_swaps_items_and_keeps_24h_limit(self):
        local_db = catalog()
        self.addCleanup(local_db.close)
        ingest(local_db, (ROOT / "events.csv").read_text(encoding="utf-8"))
        local_items = events(local_db)

        started = threading.Event()
        release = threading.Event()
        calls = []

        def slow_mlh():
            calls.append("mlh")
            started.set()
            release.wait(timeout=3)
            return [
                _provider_row(
                    "mlh-live",
                    city="Hamburg",
                    provider="MLH",
                    source="https://www.mlh.com/events/hamburg-2027",
                    url="https://hamburghacks.de/",
                    eligibility="MLH listing tags: College",
                )
            ]

        def unexpected_global():
            calls.append("globalfeed")
            return [_provider_row("globalfeed-berlin")]

        now = datetime(2026, 12, 28, 12, tzinfo=UTC)
        # globalfeed.json is already fresh (<24h), mlh.json is missing -> only mlh refreshes.
        thread = start_background_refresh(
            self.server,
            local_items,
            directory=self.catalog_dir,
            now_fn=lambda: now,
            fetchers={"mlh": slow_mlh, "globalfeed": unexpected_global},
        )
        self.assertIsNotNone(thread)
        self.assertTrue(started.wait(timeout=2))

        # While the network fetch is blocked, /events immediately serves existing data!
        status, body, _ = self.request("/events")
        self.assertEqual(status, 200)
        self.assertNotIn("mlh-live", {e["id"] for e in json.loads(body)})

        # Once the fetch finishes, /events serves the new MLH row without a restart.
        release.set()
        thread.join(timeout=3)
        self.assertEqual(calls, ["mlh"])
        status, body, _ = self.request("/events")
        by_id = {e["id"]: e for e in json.loads(body)}
        self.assertIn("mlh-live", by_id)
        self.assertEqual(
            by_id["mlh-live"]["url"], "https://www.mlh.com/events/hamburg-2027"
        )
        self.assertEqual(by_id["mlh-live"]["eligibility"], "")

        # Within 24h, another startup check does nothing (once-a-day limit).
        self.assertIsNone(
            start_background_refresh(
                self.server,
                local_items,
                directory=self.catalog_dir,
                now_fn=lambda: now + timedelta(hours=12),
                fetchers={"mlh": slow_mlh, "globalfeed": unexpected_global},
            )
        )

        # After >24h, a failed fetch keeps the last-good MLH and globalfeed data intact.
        later = now + timedelta(hours=25)
        fail_thread = start_background_refresh(
            self.server,
            local_items,
            directory=self.catalog_dir,
            now_fn=lambda: later,
            fetchers={
                "mlh": lambda: (_ for _ in ()).throw(TimeoutError("down")),
                "globalfeed": lambda: (_ for _ in ()).throw(TimeoutError("down")),
            },
        )
        self.assertIsNotNone(fail_thread)
        fail_thread.join(timeout=3)
        status, body, _ = self.request("/events")
        surviving = {e["id"] for e in json.loads(body)}
        self.assertIn("mlh-live", surviving)
        self.assertIn("globalfeed-berlin", surviving)

    def test_offline_and_db_flags_skip_background_refresh(self):
        # Spawn real subprocesses with --offline (and with --db) against an empty catalog
        # and a poisoned providers.mlh module if imported: neither may fetch!
        empty_cat = Path(self.folder.name) / "empty_cat"
        empty_cat.mkdir()
        iso_db = Path(self.folder.name) / "iso.sqlite"
        subprocess.run(
            [
                sys.executable,
                str(ROOT / "app.py"),
                "import",
                str(ROOT / "events.csv"),
                "--db",
                str(iso_db),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        for extra in (
            ["--offline", "--catalog", str(empty_cat)],
            ["--db", str(iso_db), "--catalog", str(empty_cat)],
        ):
            with subprocess.Popen(
                [sys.executable, str(ROOT / "app.py"), "serve", "--port", "0", *extra],
                stdout=subprocess.PIPE,
                text=True,
            ) as proc:
                try:
                    line = proc.stdout.readline().strip()
                    self.assertTrue(line.startswith("http://127.0.0.1:"))
                    self.assertFalse((empty_cat / "mlh.status").exists())
                    self.assertFalse((empty_cat / "globalfeed.status").exists())
                finally:
                    proc.terminate()
                    proc.wait(timeout=5)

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

    def test_submission_window_cannot_reserve_attendance(self):
        status, body, _ = self.request("/events")
        self.assertEqual(status, 200)
        event = next(e for e in json.loads(body) if e["id"] == "devpost-cloud9")
        self.assertEqual(event["dateKind"], "submission")
        self.assertEqual(event["cutoffs"], [])

        ids = "id=devpost-cloud9&id=hackcanada27"
        status, body, _ = self.request(f"/plan?{ids}&pin=devpost-cloud9")
        self.assertEqual(status, 200)
        plan = json.loads(body)
        self.assertEqual(plan["keep"], ["hackcanada27"])
        self.assertEqual(plan["unscheduled"], ["devpost-cloud9"])
        self.assertEqual(plan["excluded"], {})

        status, body, _ = self.request(f"/saved.ics?{ids}")
        self.assertEqual(status, 200)
        self.assertEqual(body.count(b"BEGIN:VEVENT"), 1)
        self.assertIn(b"SUMMARY:Hack Canada", body)
        self.assertEqual(self.request("/saved.ics?id=devpost-cloud9")[0], 400)

    def test_devpost_profile_route_returns_manual_link(self):
        status, body, _ = self.request("/devpost-profile?handle=synthetic")
        self.assertEqual(status, 200)
        profile = json.loads(body)
        self.assertTrue(profile["disabled"])
        self.assertFalse(profile["ok"])
        self.assertEqual(profile["profileUrl"], "https://devpost.com/synthetic")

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

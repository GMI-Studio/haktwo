"""Cutoffs, corrections, saves and exports through the real handler and CLI."""

import io
import json
import re
import sqlite3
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

from app import Handler, open_guide
from events import ROOT, catalog, events, ingest, revise

LEGACY = [
    "id", "title", "start", "end", "zone", "city", "region", "mode", "topic",
    "venue", "url", "checked", "eligibility", "deadline",
]  # fmt: skip


def cutoff(slug, closes, zone="America/Toronto", **extra):
    return {
        "id": slug,
        "label": slug.title(),
        "opens": "",
        "closes": closes,
        "zone": zone,
        "source": "https://example.org/apply",
        "checked": "2026-12-01",
        "note": "",
        **extra,
    }


def record(slug, start, end, *cutoffs, **extra):
    return {
        "id": slug,
        "title": "Synthetic " + slug,
        "start": start,
        "end": end,
        "zone": "America/Toronto",
        "city": "Toronto",
        "region": "ON",
        "mode": "In person",
        "topic": "General",
        "venue": "",
        "url": "https://example.org/" + slug,
        "checked": "2026-12-01",
        "eligibility": "",
        "cutoffs": list(cutoffs),
        **extra,
    }


ALPHA = record(
    "alpha", "2027-01-15", "2027-01-17", cutoff("regular", "2027-01-08T23:59")
)
BETA = record(
    "beta",
    "2027-01-16",
    "2027-01-17",
    cutoff("priority", "2026-12-20T23:59"),
    cutoff("regular", "2027-01-06T17:00"),
)
GAMMA = record(
    "gamma", "2027-02-06", "2027-02-07", cutoff("regular", "2027-01-05", zone="")
)
DELTA = record("delta", "2027-02-20", "2027-02-21")
NOW = datetime(2026, 12, 28, 12, tzinfo=UTC)


class Journey(unittest.TestCase):
    def setUp(self):
        self.db = catalog()
        self.addCleanup(self.db.close)
        ingest(self.db, json.dumps([ALPHA, BETA, GAMMA, DELTA]), as_json=True)
        server = self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        self.log = io.StringIO()
        logs = patch("sys.stderr", self.log)
        logs.start()
        self.addCleanup(logs.stop)
        server.index = None
        server.items = events(self.db)
        server.as_of = NOW
        job = threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True)
        job.start()
        self.addCleanup(job.join, 2)
        self.addCleanup(server.shutdown)

    def get(self, path):
        con = HTTPConnection("127.0.0.1", self.server.server_port, timeout=4)
        try:
            con.request("GET", path)
            r = con.getresponse()
            return r.status, r.read(), r.headers
        finally:
            con.close()

    def data(self, path):
        status, body, _ = self.get(path)
        self.assertEqual(status, 200)
        return json.loads(body)

    def application(self, slug):
        return next(e["application"] for e in self.data("/events") if e["id"] == slug)

    def correct(self, item):
        result = revise(self.db, json.dumps([item]), as_json=True, apply=True)
        self.server.items = events(self.db)
        return result

    def test_clash_does_not_block_applications(self):
        plan = self.data("/plan?id=alpha&id=beta&id=gamma&id=delta&pin=alpha")
        self.assertEqual(plan["keep"], ["alpha", "gamma", "delta"])
        self.assertEqual(plan["excluded"]["beta"], [{"id": "alpha", "reason": "dates"}])
        self.assertEqual(plan["applyOrder"], ["gamma", "beta", "alpha"])
        for hours in (0, 168):
            plan = self.data(f"/plan?id=alpha&id=beta&pin=beta&hours={hours}")
            self.assertEqual(plan["applyOrder"], ["beta", "alpha"])

    def test_multiple_windows(self):
        beta = self.application("beta")
        self.assertEqual(beta["windows"], {"priority": "closed", "regular": "before"})
        self.assertEqual((beta["state"], beta["next"]), ("before", "regular"))
        delta = self.application("delta")
        self.assertEqual((delta["state"], delta["next"]), ("unknown", None))

    def test_unzoned_date_is_never_closed_early(self):
        for moment, state in [
            ("2027-01-04T09:59", "before"),
            ("2027-01-04T10:00", "check"),
            ("2027-01-06T11:59", "check"),
            ("2027-01-06T12:00", "closed"),
        ]:
            with self.subTest(moment=moment):
                self.server.as_of = datetime.fromisoformat(moment + "+00:00")
                self.assertEqual(self.application("gamma")["state"], state)

    def test_correction_keeps_the_save(self):
        before = events(self.db)
        uid = next(e["uid"] for e in before if e["id"] == "alpha")
        self.assertEqual(self.application("alpha")["state"], "before")
        moved = dict(
            ALPHA,
            title="Synthetic alpha, renamed",
            start="2027-01-14",
            checked="2026-12-27",
            cutoffs=[cutoff("regular", "2026-12-26T23:59", checked="2026-12-27")],
        )
        self.assertEqual([c["id"] for c in self.correct(moved)["changed"]], ["alpha"])
        after = next(e for e in events(self.db) if e["id"] == "alpha")
        self.assertEqual((after["uid"], after["rev"]), (uid, 1))
        self.assertEqual(self.application("alpha")["state"], "closed")
        plan = self.data("/plan?id=alpha&id=delta")
        self.assertEqual(plan["keep"], ["alpha", "delta"])
        self.assertEqual(plan["applyOrder"], [])
        self.assertIn(uid.encode(), self.get("/saved.ics?id=alpha")[1])
        self.assertEqual(self.correct(ALPHA)["stale"], ["alpha"])

    def test_two_calendars(self):
        query = "?id=alpha&id=beta&id=gamma&id=delta"
        status, saved, headers = self.get("/saved.ics" + query)
        self.assertEqual((status, saved.count(b"BEGIN:VEVENT")), (200, 4))
        self.assertIn('"haktwo.ics"', headers["Content-Disposition"])
        status, cutoffs, headers = self.get("/cutoffs.ics" + query)
        # Priority has passed and delta has nothing published.
        self.assertEqual((status, cutoffs.count(b"BEGIN:VEVENT")), (200, 3))
        self.assertIn('"haktwo-cutoffs.ics"', headers["Content-Disposition"])
        self.assertIn(b"DTSTART:20270106T220000Z", cutoffs)
        self.assertIn(b"DTSTART;VALUE=DATE:20270105", cutoffs)

        def uids(body):
            return set(re.findall(rb"UID:(\S+)", body.replace(b"\r\n ", b"")))

        self.assertEqual((len(uids(saved)), len(uids(cutoffs))), (4, 3))
        self.assertFalse(uids(saved) & uids(cutoffs))
        self.assertEqual(uids(cutoffs), uids(self.get("/cutoffs.ics" + query)[1]))
        for path in ("/cutoffs.ics?id=delta", "/cutoffs.ics?id=no", "/cutoffs.ics"):
            self.assertEqual(self.get(path)[0], 400)
        self.assertNotIn("alpha", self.log.getvalue())


class Upgrade(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "events.sqlite"

    def old_catalog(self):
        """Write rows exactly as the first release stored them."""
        rows = [
            ("hackcanada27", "Hack Canada 2027", "2027-01-08", "2027-01-10", ""),
            ("mine", "My local jam", "2027-03-06", "2027-03-07", "2027-02-20"),
        ]
        db = sqlite3.connect(self.path)
        db.execute(
            "CREATE TABLE events(id TEXT PRIMARY KEY, match_key TEXT UNIQUE, data TEXT NOT NULL)"
        )
        for slug, title, start, end, deadline in rows:
            values = [slug, title, start, end, "America/Toronto", "Toronto", "ON",
                      "In person", "General", "", "https://example.org/", "2026-12-12",
                      "", deadline]  # fmt: skip
            item = dict(zip(LEGACY, values, strict=True))
            item["key"] = f"{title.replace(' ', '').lower()}|{start}|toronto"
            item["startUTC"] = start + "T05:00:00+00:00"
            item["endUTC"] = end[:-2] + f"{int(end[-2:]) + 1:02}T05:00:00+00:00"
            db.execute(
                "INSERT INTO events VALUES (?,?,?)",
                (slug, item["key"], json.dumps(item)),
            )
        db.commit()
        db.close()

    def test_old_catalog_gains_corrections_and_keeps_ids(self):
        self.old_catalog()
        db = catalog(self.path)
        self.addCleanup(db.close)
        before = {e["id"]: e for e in events(db)}
        old = before["mine"]["cutoffs"]
        self.assertEqual([(c["id"], c["closes"], c["zone"]) for c in old],
                         [("deadline", "2027-02-20", "")])  # fmt: skip
        after = {e["id"]: e for e in open_guide(db, managed=True)}
        self.assertIn("mine", after)
        self.assertGreater(len(after), 2)
        self.assertEqual(after["hackcanada27"]["uid"], before["hackcanada27"]["uid"])
        self.assertGreater(after["hackcanada27"]["checked"], "2026-12-12")
        self.assertEqual({e["id"] for e in open_guide(db, managed=True)}, set(after))

    def test_chosen_catalog_is_left_alone(self):
        self.old_catalog()
        db = catalog(self.path)
        self.addCleanup(db.close)
        self.assertEqual(len(open_guide(db, managed=False)), 2)

    def test_update_command_previews_first(self):
        source = self.path.with_suffix(".json")

        def run(action, item, *flags):
            source.write_text(json.dumps([item]))
            return subprocess.run(
                [sys.executable, ROOT / "app.py", action, source, "--db", self.path, *flags],
                capture_output=True, text=True, timeout=20, check=True,
            ).stdout  # fmt: skip

        def closes():
            db = catalog(self.path)
            try:
                return events(db)[0]["cutoffs"][0]["closes"]
            finally:
                db.close()

        run("import", ALPHA)
        moved = dict(
            ALPHA,
            cutoffs=[cutoff("regular", "2027-01-09T23:59", checked="2026-12-27")],
        )
        preview = json.loads(run("update", moved))
        self.assertEqual((preview["applied"], len(preview["changed"])), (False, 1))
        self.assertEqual(closes(), "2027-01-08T23:59")
        self.assertTrue(json.loads(run("update", moved, "--apply"))["applied"])
        self.assertEqual(closes(), "2027-01-09T23:59")


if __name__ == "__main__":
    unittest.main()

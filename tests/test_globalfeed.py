"""Fixture and contract tests for providers/globalfeed.py (Hack Club Hackathons)."""

from __future__ import annotations

import json
import unittest
from datetime import UTC, datetime
from email.message import Message
from urllib.error import URLError

import events
from providers import globalfeed

NOW = datetime(2026, 12, 28, 12, 0, tzinfo=UTC)
EXPECTED_KEYS = set(events.FIELDS) | {"country", "source", "provider", "applyUrl"}


def _fake_response(body: bytes, *, status: int = 200, content_type: str = "application/json; charset=utf-8"):
    class FakeResponse:
        def __init__(self):
            self.status = status
            self.headers = Message()
            self.headers["Content-Type"] = content_type
            self._body = body

        def read(self, amt: int = -1) -> bytes:
            return self._body if amt < 0 else self._body[:amt]

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    return FakeResponse()


FIXTURE_ITEMS = [
    {
        "id": "pMkIJX",
        "name": "Syntax Hacks 2026",
        "website": "https://www.syntaxhacks.org",
        "start": "2026-12-14T05:00:00.000Z",
        "end": "2027-01-17T22:00:00.000Z",
        "logo": "https://example.invalid/logo.png",
        "banner": "https://example.invalid/banner.png",
        "city": None,
        "state": None,
        "country": None,
        "countryCode": None,
        "latitude": None,
        "longitude": None,
        "virtual": True,
        "hybrid": False,
        "mlhAssociated": False,
        "apac": False,
    },
    {
        "id": "pmyIlv",
        "name": "Earth Hacks 2027",
        "website": "https://earthhacks.dev",
        "start": "2027-01-23T17:00:00.000Z",
        "end": "2027-01-24T05:30:00.000Z",
        "city": "San Francisco",
        "state": "California",
        "country": "United States",
        "countryCode": "US",
        "latitude": 37.7800771,
        "longitude": -122.4201615,
        "virtual": False,
        "hybrid": False,
        "mlhAssociated": False,
        "apac": False,
    },
    {
        "id": "01xIOo",
        "name": "checkpoint journeys — hanoi",
        "website": "https://hanoi.checkpointhacks.org/",
        "start": "2027-03-20T02:00:00.000Z",
        "end": "2027-03-20T11:00:00.000Z",
        "city": "Hà Đông",
        "state": "Hà Nội",
        "country": "Vietnam",
        "countryCode": "VN",
        "latitude": 20.977547,
        "longitude": 105.782808,
        "virtual": False,
        "hybrid": False,
        "mlhAssociated": False,
        "apac": True,
    },
    {
        "id": "3aDIGP",
        "name": "Pakistan Hardware Hack 27",
        "website": "https://teenhacks.org/",
        "start": "2027-02-27T08:00:00.000Z",
        "end": "2027-02-28T20:00:00.000Z",
        "city": "Lahore",
        "state": "Punjab",
        "country": "Pakistan",
        "countryCode": "PK",
        "latitude": 31.45088,
        "longitude": 74.31629,
        "virtual": False,
        "hybrid": False,
        "mlhAssociated": False,
        "apac": True,
    },
    {
        "id": "hyb001",
        "name": "NorthBridge Hybrid Hack",
        "website": "https://northbridge.example.org/",
        "start": "2027-03-06T14:00:00.000Z",
        "end": "2027-03-08T05:00:00.000Z",
        "city": "Toronto",
        "state": "Ontario",
        "country": "Canada",
        "countryCode": "CA",
        "latitude": 43.6532,
        "longitude": -79.3832,
        "virtual": True,
        "hybrid": True,
        "mlhAssociated": False,
        "apac": False,
    },
]


class GlobalFeedParserTests(unittest.TestCase):
    def test_contract_and_events_validation(self):
        rows = globalfeed.parse(json.dumps(FIXTURE_ITEMS), now=NOW)
        self.assertEqual(len(rows), 5)

        db = events.catalog()
        self.addCleanup(db.close)
        core_rows = []
        for row in rows:
            self.assertEqual(set(row.keys()), EXPECTED_KEYS)
            self.assertTrue(row["id"].startswith("hackclub-"))
            self.assertNotIn("_", row["id"])
            self.assertLessEqual(len(row["id"]), 60)
            self.assertEqual(row["checked"], "2026-12-28")
            self.assertEqual(row["cutoffs"], [])
            self.assertEqual(row["source"], "https://hackathons.hackclub.com/")
            self.assertEqual(row["provider"], "Hack Club Hackathons")
            self.assertEqual(row["applyUrl"], "")
            self.assertNotIn("logo", row)
            self.assertNotIn("banner", row)
            core = {k: row[k] for k in events.FIELDS}
            validated = events.validate(core)
            self.assertEqual(validated["id"], row["id"])
            core_rows.append(core)

        result = events.ingest(db, json.dumps(core_rows), as_json=True)
        self.assertEqual(result["added"], 5)

    def test_timezone_and_inclusive_local_dates(self):
        rows = {r["title"]: r for r in globalfeed.parse(FIXTURE_ITEMS, now=NOW)}

        # Ongoing global online event
        syntax = rows["Syntax Hacks 2026"]
        self.assertEqual(syntax["mode"], "Online")
        self.assertEqual(syntax["city"], "Online")
        self.assertEqual(syntax["region"], "Global")
        self.assertEqual(syntax["country"], "")
        self.assertEqual(syntax["zone"], "UTC")
        self.assertEqual((syntax["start"], syntax["end"]), ("2026-12-14", "2027-01-17"))

        # Single-day California event crossing UTC midnight stays Jan 23 locally
        earth = rows["Earth Hacks 2027"]
        self.assertEqual(earth["mode"], "In person")
        self.assertEqual(earth["city"], "San Francisco")
        self.assertEqual(earth["region"], "CA")
        self.assertEqual(earth["country"], "US")
        self.assertEqual(earth["zone"], "America/Los_Angeles")
        self.assertEqual((earth["start"], earth["end"]), ("2027-01-23", "2027-01-23"))

        # Vietnam APAC event
        hanoi = rows["checkpoint journeys — hanoi"]
        self.assertEqual(hanoi["zone"], "Asia/Ho_Chi_Minh")
        self.assertEqual(hanoi["country"], "VN")
        self.assertEqual(hanoi["region"], "Hà Nội")
        self.assertEqual((hanoi["start"], hanoi["end"]), ("2027-03-20", "2027-03-20"))

        # Hybrid Canadian event ending at exact local midnight (2027-03-08 00:00 EST) -> inclusive Mar 7
        hybrid = rows["NorthBridge Hybrid Hack"]
        self.assertEqual(hybrid["mode"], "Hybrid")
        self.assertEqual(hybrid["region"], "ON")
        self.assertEqual(hybrid["country"], "CA")
        self.assertEqual(hybrid["zone"], "America/Toronto")
        self.assertEqual((hybrid["start"], hybrid["end"]), ("2027-03-06", "2027-03-07"))

    def test_case_sensitive_ids_do_not_collide(self):
        items = [
            {
                "id": "AbC123",
                "name": "Alpha Hack",
                "website": "https://alpha.example.org/",
                "start": "2027-02-01T10:00:00Z",
                "end": "2027-02-02T10:00:00Z",
                "virtual": True,
                "hybrid": False,
            },
            {
                "id": "abc123",
                "name": "Beta Hack",
                "website": "https://beta.example.org/",
                "start": "2027-02-01T10:00:00Z",
                "end": "2027-02-02T10:00:00Z",
                "virtual": True,
                "hybrid": False,
            },
        ]
        rows = globalfeed.parse(items, now=NOW)
        self.assertEqual(len(rows), 2)
        self.assertNotEqual(rows[0]["id"], rows[1]["id"])

    def test_filters_past_uncertain_and_invalid_items(self):
        items = [
            # Past event
            {
                "id": "past1",
                "name": "Past Hack",
                "website": "https://past.example.org/",
                "start": "2026-12-01T10:00:00Z",
                "end": "2026-12-02T10:00:00Z",
                "virtual": True,
                "hybrid": False,
            },
            # Non-HTTPS URL
            {
                "id": "http1",
                "name": "Insecure Hack",
                "website": "http://insecure.example.org/",
                "start": "2027-02-01T10:00:00Z",
                "end": "2027-02-02T10:00:00Z",
                "virtual": True,
                "hybrid": False,
            },
            # Placeholder title
            {
                "id": "tba1",
                "name": "TBA",
                "website": "https://tba.example.org/",
                "start": "2027-02-01T10:00:00Z",
                "end": "2027-02-02T10:00:00Z",
                "virtual": True,
                "hybrid": False,
            },
            # Over 60 days (long submission contest, not a hackathon weekend/sprint)
            {
                "id": "long1",
                "name": "90 Day Challenge",
                "website": "https://long.example.org/",
                "start": "2027-01-01T00:00:00Z",
                "end": "2027-04-15T00:00:00Z",
                "virtual": True,
                "hybrid": False,
            },
            # In-person with missing location
            {
                "id": "noloc1",
                "name": "Mystery Venue Hack",
                "website": "https://mystery.example.org/",
                "start": "2027-02-10T10:00:00Z",
                "end": "2027-02-11T10:00:00Z",
                "virtual": False,
                "hybrid": False,
            },
            # Naive timestamps
            {
                "id": "naive1",
                "name": "Naive Time Hack",
                "website": "https://naive.example.org/",
                "start": "2027-02-10T10:00:00",
                "end": "2027-02-11T10:00:00",
                "virtual": True,
                "hybrid": False,
            },
            # Reversed dates
            {
                "id": "rev1",
                "name": "Backwards Hack",
                "website": "https://rev.example.org/",
                "start": "2027-02-15T10:00:00Z",
                "end": "2027-02-10T10:00:00Z",
                "virtual": True,
                "hybrid": False,
            },
            # One valid survivor (plus duplicate below)
            {
                "id": "ok1",
                "name": "Valid Global Hack",
                "website": "https://valid.example.org/",
                "start": "2027-02-20T10:00:00Z",
                "end": "2027-02-21T10:00:00Z",
                "virtual": True,
                "hybrid": False,
                "submissionDeadline": "2027-02-21T10:00:00Z",
            },
            {
                "id": "ok2",
                "name": "Valid Global Hack",
                "website": "https://valid.example.org/",
                "start": "2027-02-20T10:00:00Z",
                "end": "2027-02-21T10:00:00Z",
                "virtual": True,
                "hybrid": False,
            },
        ]
        rows = globalfeed.parse(items, now=NOW)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["title"], "Valid Global Hack")
        # Never turn a submission deadline or event date into an application cutoff
        self.assertEqual(rows[0]["cutoffs"], [])

    def test_parse_errors(self):
        with self.assertRaises(ValueError):
            globalfeed.parse("not json", now=NOW)
        with self.assertRaises(ValueError):
            globalfeed.parse("{}", now=NOW)
        with self.assertRaises(ValueError):
            globalfeed.parse([123], now=NOW)
        with self.assertRaises(ValueError):
            globalfeed.parse(b"[" + b" " * (globalfeed.MAX_BYTES + 10), now=NOW)
        with self.assertRaises(ValueError):
            globalfeed.parse([{}] * (globalfeed.MAX_ITEMS + 1), now=NOW)
        with self.assertRaises(ValueError):
            globalfeed.parse([], now=datetime(2026, 12, 28, 12, 0))


class GlobalFeedFetchTests(unittest.TestCase):
    def test_fetch_passes_headers_and_timeout(self):
        captured = {}
        body = json.dumps(FIXTURE_ITEMS).encode("utf-8")

        def opener(req, timeout):
            captured["url"] = req.full_url
            captured["timeout"] = timeout
            captured["ua"] = req.get_header("User-agent")
            captured["accept"] = req.get_header("Accept")
            return _fake_response(body)

        rows = globalfeed.fetch(timeout=7, now=NOW, opener=opener)
        self.assertEqual(len(rows), 5)
        self.assertEqual(captured["url"], globalfeed.FEED_URL)
        self.assertEqual(captured["timeout"], 7)
        self.assertIn("Haktwo", captured["ua"])
        self.assertEqual(captured["accept"], "application/json")

    def test_fetch_raises_on_http_and_payload_failures(self):
        # Non-JSON response
        with self.assertRaisesRegex(ValueError, "application/json"):
            globalfeed.fetch(
                now=NOW,
                opener=lambda req, timeout: _fake_response(b"<html></html>", content_type="text/html"),
            )

        # Non-200 HTTP status
        with self.assertRaisesRegex(ValueError, "HTTP status"):
            globalfeed.fetch(
                now=NOW,
                opener=lambda req, timeout: _fake_response(b"[]", status=503),
            )

        # Oversize response
        with self.assertRaisesRegex(ValueError, "size limit"):
            globalfeed.fetch(
                now=NOW,
                opener=lambda req, timeout: _fake_response(b"x" * (globalfeed.MAX_BYTES + 5)),
            )

        # Empty valid events after filtering
        with self.assertRaisesRegex(ValueError, "no valid"):
            globalfeed.fetch(
                now=NOW,
                opener=lambda req, timeout: _fake_response(b"[]"),
            )

        # Network / timeout failure propagates
        def failing_opener(req, timeout):
            raise URLError("timed out")

        with self.assertRaises(URLError):
            globalfeed.fetch(now=NOW, opener=failing_opener)


if __name__ == "__main__":
    unittest.main()

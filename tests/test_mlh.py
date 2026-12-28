"""The MLH adapter, on made-up listings shaped like the real pages. No network."""

import json
from datetime import UTC, datetime
from unittest import TestCase
from unittest.mock import patch

import events
from providers import mlh

NOW = datetime(2026, 12, 28, 12, tzinfo=UTC)
ROBOTS = "User-agent: *\nDisallow: /account/\nAllow: /\n"


def listing(slug="demo-hacks", **changes):
    raw = {
        "id": slug,
        "slug": slug,
        "name": "Demo Hacks",
        "status": "pending",
        "startsAt": "2027-01-16T14:00:00Z",
        "endsAt": "2027-01-17T21:00:00Z",
        "dateRange": "JAN 16 - 17",
        "formatType": "physical",
        "websiteUrl": "https://demo.example/",
        "venueAddress": {"city": "Toronto", "state": "Ontario ", "country": "CA"},
        "customFields": {"hackathon_focus": ["AI"], "underserved_types": []},
        "logoUrl": "https://images.example/logo.png",
    }
    return dict(raw, **changes)


def place(city, state, country):
    return {"venueAddress": {"city": city, "state": state, "country": country}}


def row(series="season", **changes):
    return mlh.normalize_event(listing(**changes), series, now=NOW)


def html(batch, current=1, following=None, component="SeasonEvents/Index"):
    data = {
        "component": component,
        "props": {"upcomingEvents": batch},
        "scrollProps": {
            "upcomingEvents": {"currentPage": current, "nextPage": following}
        },
    }
    return (
        f'<script data-page="app" type="application/json">{json.dumps(data)}</script>'
    )


class Site:
    """Stands in for mlh.get and records what was asked for."""

    def __init__(self, season, hackdays=None, robots=ROBOTS):
        self.pages = {
            "https://www.mlh.com/robots.txt": (None, "text/plain", robots),
            "https://www.mlh.com/events": (
                "https://www.mlh.com/seasons/2027/events/",
                "text/html",
                season[0],
            ),
            "https://www.mlh.com/programs/hack-days/events": (
                None,
                "text/html",
                hackdays or html([], component="ProgramEvents/Index"),
            ),
        }
        for number, text in enumerate(season[1:], 2):
            url = f"https://www.mlh.com/seasons/2027/events/?upcoming_page={number}"
            self.pages[url] = (None, "text/html", text)
        self.asked = []

    def __call__(self, url):
        self.asked.append(url)
        final, kind, text = self.pages[url]
        return final or url, kind, text

    def fetch(self):
        return mlh.fetch(self, sleep=lambda _: None, now=NOW)


class RowTests(TestCase):
    def test_contract_row(self):
        got = row()
        self.assertEqual(
            set(got), set(events.FIELDS) | {"country", "source", "provider", "applyUrl"}
        )
        self.assertEqual(
            (got["id"], got["start"], got["end"], got["zone"], got["region"]),
            ("mlh-demo-hacks", "2027-01-16", "2027-01-17", "America/Toronto", "ON"),
        )
        self.assertEqual(got["url"], "https://demo.example/")
        self.assertEqual(got["source"], "https://www.mlh.com/events/demo-hacks")
        self.assertEqual((got["cutoffs"], got["applyUrl"]), ([], ""))
        self.assertNotIn("logo", json.dumps(got))
        events.validate({k: got[k] for k in events.FIELDS})

    def test_published_days_win_over_placeholder_timestamps(self):
        # 01:11Z is still January 15 in California. MLH shows January 16.
        got = row(
            startsAt="2027-01-16T01:11:11Z",
            endsAt="2027-01-17T23:59:59Z",
            **place("Davis", "California", "US"),
        )
        self.assertEqual((got["start"], got["end"]), ("2027-01-16", "2027-01-17"))
        one = row(
            "hackday",
            dateRange="JAN 17",
            startsAt="2027-01-17T19:30:00Z",
            endsAt="2027-01-18T02:30:00Z",
        )
        self.assertEqual((one["start"], one["end"]), ("2027-01-17", "2027-01-17"))
        year = row(
            dateRange="DEC 31 - JAN 01",
            startsAt="2026-12-31T20:00:00Z",
            endsAt="2027-01-01T20:00:00Z",
        )
        self.assertEqual((year["start"], year["end"]), ("2026-12-31", "2027-01-01"))

    def test_places(self):
        for city, state, country, region, zone in [
            ("Austin", "TX", "US", "TX", "America/Chicago"),
            ("El Paso", "Texas", "US", "TX", "America/Denver"),
            ("Vancouver", "British Columbia", "CA", "BC", "America/Vancouver"),
            ("pune", "MAHARASHTRA", "IN", "Maharashtra", "Asia/Kolkata"),
            ("Monrovia", "", "LR", "LR", "Africa/Monrovia"),
            ("A Coruña", "A Coruña", "ES", "A Coruña", "Europe/Madrid"),
        ]:
            got = row(**place(city, state, country))
            self.assertEqual((got["region"], got["zone"]), (region, zone), city)
        self.assertEqual(row(**place("pune", "", "IN"))["city"], "Pune")
        typed = place("Surat, Gujarat, India - 395007", "Gujarat", "IN")
        self.assertEqual(row(**typed)["city"], "Surat")

    def test_online_drops_the_placeholder_country(self):
        got = row(formatType="digital", **place("Everywhere", "Worldwide", "US"))
        self.assertEqual(
            (got["mode"], got["country"], got["city"], got["zone"]),
            ("Online", "", "Online", "UTC"),
        )

    def test_links_topics_and_ids(self):
        for bad in ("http://demo.example/", "javascript:alert(1)", "", None):
            self.assertEqual(
                row(websiteUrl=bad)["url"], "https://www.mlh.com/events/demo-hacks"
            )
        self.assertEqual(row(customFields={})["topic"], "General")
        self.assertEqual(row("hackday", customFields={})["topic"], "Hack Day")
        tagged = row(customFields={"underserved_types": ["Women Only"]})
        self.assertEqual(tagged["eligibility"], "MLH listing tags: Women Only")
        self.assertEqual(row(slug="hack_ncstate-e7")["id"], "mlh-hack-ncstate-e7")
        a, b = (row(slug="x" * 80 + end)["id"] for end in "ab")
        self.assertNotEqual(a, b)
        self.assertLessEqual(len(a), 60)

    def test_ongoing_is_kept(self):
        got = row(
            status="in_progress",
            dateRange="DEC 27 - 29",
            startsAt="2026-12-27T14:00:00Z",
            endsAt="2026-12-29T20:00:00Z",
        )
        self.assertEqual(got["start"], "2026-12-27")

    def test_doubtful_listings_are_refused(self):
        old = {
            "dateRange": "DEC 05 - 06",
            "startsAt": "2026-12-05T14:00:00Z",
            "endsAt": "2026-12-06T20:00:00Z",
        }
        for changes in [
            {"status": "ended"},
            {"status": "draft"},
            old,
            {"name": "Demo Hacks 2026"},
            {"dateRange": "MAR 16 - 17"},
            {"dateRange": "TBA"},
            {"startsAt": None},
            {"formatType": "mystery"},
            {"venueAddress": None},
            place("Somewhere", "", "US"),
            place("Perth", "Unknown", "AU"),
        ]:
            with self.assertRaises(mlh.Skip, msg=changes):
                row(**changes)


class FetchTests(TestCase):
    def test_pages_both_directories_and_deduplicates(self):
        second = listing("other", name="Other Hacks")
        site = Site(
            [html([listing()], 1, 2), html([listing(), second], 2)],
            html([listing("day", name="Day")], component="ProgramEvents/Index"),
        )
        self.assertEqual(
            [r["id"] for r in site.fetch()],
            ["mlh-day", "mlh-demo-hacks", "mlh-other"],
        )
        self.assertEqual(len(site.asked), 4)

    def test_failures_raise(self):
        good = html([listing()])
        moved = Site([good])
        moved.pages["https://www.mlh.com/events"] = (
            "https://login.example/",
            "text/html",
            good,
        )
        for site in [
            Site([good], robots="User-agent: *\nDisallow: /\n"),
            moved,
            Site(["<html>maintenance</html>"]),
            Site([html([listing()], 1, 2), html([listing()], 1, 2)]),
            Site([html([])]),
            Site(
                [html([listing(str(i), status="new") for i in range(4)] + [listing()])]
            ),
        ]:
            with self.assertRaises(ValueError):
                site.fetch()

    def test_get_is_bounded_and_identified(self):
        class Response:
            headers = type("H", (), {"get_content_type": lambda _: "text/html"})()

            def __enter__(self):
                return self

            def __exit__(self, *_):
                return False

            def geturl(self):
                return "https://www.mlh.com/events"

            def read(self, size):
                return b"x" * size

        def opened(request, timeout):
            self.assertEqual(request.get_header("User-agent"), mlh.AGENT)
            self.assertEqual(timeout, mlh.TIMEOUT)
            return Response()

        with patch.object(mlh, "urlopen", opened), self.assertRaises(ValueError):
            mlh.get("https://www.mlh.com/events")

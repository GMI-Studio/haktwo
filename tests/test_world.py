"""Worldwide merge, stable identities and last-good provider refresh."""

import json
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest import mock

import world
from events import FIELDS, ROOT, catalog, cutoff_ical, events, ical, ingest

NOW = datetime(2026, 12, 28, 12, tzinfo=UTC)


def row(slug="mlh-alpha", title="Alpha Hacks", start="2027-03-06", **changes):
    return {
        "id": slug,
        "title": title,
        "start": start,
        "end": start,
        "zone": "Europe/Berlin",
        "city": "Berlin",
        "region": "DE",
        "mode": "In person",
        "topic": "General",
        "venue": "",
        "url": f"https://{slug}.example.org/",
        "checked": "2026-12-20",
        "eligibility": "",
        "cutoffs": [],
        "country": "DE",
        "source": f"https://listing.example.org/{slug}",
        "provider": "Globalfeed" if slug.startswith("global") else "MLH",
        "applyUrl": "",
        **changes,
    }


def cutoff(closes="2027-02-01", checked="2026-12-20"):
    return {
        "id": "regular",
        "label": "Regular",
        "opens": "",
        "closes": closes,
        "zone": "Europe/Berlin",
        "source": "https://example.org/apply",
        "checked": checked,
        "note": "",
        "status": "",
    }


def feed(count, prefix="mlh-e"):
    return [
        row(f"{prefix}{n}", f"Event {chr(65 + n)} Jam", city=f"City{chr(65 + n)}")
        for n in range(count)
    ]


def by_id(items):
    return {e["id"]: e for e in items}


class Base(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)

    def put(self, name, value):
        (self.dir / f"{name}.json").write_text(json.dumps(value), encoding="utf-8")

    def combine(self, local=()):
        return world.combine(list(local), directory=self.dir, now=NOW)

    def refresh(self, force=False, **feeds):
        fetchers = {
            name: value if callable(value) else lambda value=value: value
            for name, value in feeds.items()
        }
        return world.refresh(
            list(feeds), self.dir, force=force, now=NOW, fetchers=fetchers
        )


class Merge(Base):
    def local(self):
        db = catalog()
        self.addCleanup(db.close)
        ingest(db, (ROOT / "events.csv").read_text(encoding="utf-8"))
        return events(db)

    def test_reviewed_eight_keep_facts_and_absorb_listings(self):
        local = self.local()
        twin = row(
            "mlh-mchacks-14",
            "McHacks",
            "2027-01-16",
            city="Montreal",
            region="QC",
            country="CA",
            zone="America/Toronto",
            topic="Other",
            cutoffs=[cutoff("2027-01-01")],
        )
        self.put("mlh", [twin])
        self.put("organizer", [dict(twin, id="org-mchacks", provider="Organizer")])
        merged = by_id(self.combine(local))
        self.assertEqual(set(merged), {e["id"] for e in local})
        for event in local:
            for name in [*FIELDS, "uid", "rev", "startUTC", "endUTC"]:
                self.assertEqual(merged[event["id"]][name], event[name])
        self.assertEqual(merged["mc14"]["aliases"], ["mlh-mchacks-14", "org-mchacks"])
        self.assertEqual(merged["mc14"]["country"], "CA")
        self.assertEqual(merged["illinois27"]["country"], "US")
        ical(list(merged.values()))
        cutoff_ical(list(merged.values()), NOW)

    def test_organizer_date_replaces_an_old_directory_date(self):
        url = "https://wehack.example.org/"
        own = row("org-wehack", "WEHack 2027", "2027-04-17", url=url)
        old = row("mlh-wehack", "WEHack", "2027-04-10", url=url)
        self.put("organizer", [dict(own, provider="Organizer")])
        self.put("mlh", [old])
        (event,) = self.combine()
        self.assertEqual((event["id"], event["start"]), ("org-wehack", "2027-04-17"))
        self.assertEqual(event["aliases"], ["mlh-wehack"])
        self.put("mlh", [dict(old, start="2027-02-10", end="2027-02-10")])
        self.assertEqual(len(self.combine()), 2)

    def test_cross_source_duplicate_merges_and_fills_gaps(self):
        self.put("mlh", [row(title="Alpha Hacks 2027", city="München")])
        self.put(
            "globalfeed",
            {
                "rows": [
                    row(
                        "global-alpha",
                        "AlphaHacks",
                        city="Munchen",
                        venue="Hall 1",
                        cutoffs=[cutoff()],
                    )
                ]
            },
        )
        [event] = self.combine()
        self.assertEqual(event["id"], "mlh-alpha")
        self.assertEqual(event["aliases"], ["global-alpha"])
        self.assertEqual(event["venue"], "Hall 1")
        self.assertEqual(event["cutoffs"][0]["closes"], "2027-02-01")
        self.assertEqual(
            [x["provider"] for x in event["listings"]], ["MLH", "Globalfeed"]
        )

    def test_hybrid_organizer_merges_online_directory_duplicate_on_exact_dates(self):
        self.put(
            "organizer",
            [
                row(
                    "org-devweek",
                    "DeveloperWeek 2027 Hackathon",
                    "2027-01-25",
                    end="2027-02-11",
                    city="Santa Clara",
                    region="CA",
                    country="US",
                    mode="Hybrid",
                    provider="Organizer",
                )
            ],
        )
        self.put(
            "devpost",
            [
                row(
                    "devpost-30463",
                    "DeveloperWeek 2027 Hackathon",
                    "2027-01-25",
                    end="2027-02-11",
                    city="Online",
                    region="Global",
                    country="",
                    mode="Online",
                    provider="Devpost",
                )
            ],
        )
        [event] = self.combine()
        self.assertEqual(event["id"], "org-devweek")
        self.assertEqual(event["mode"], "Hybrid")
        self.assertEqual(event["aliases"], ["devpost-30463"])
        self.assertNotIn("dateKind", event)

    def test_doubtful_matches_stay_apart(self):
        self.put("mlh", [row(title="Alpha Hacks 3")])
        for other in (
            {"title": "Alpha Hacks 4"},
            {"city": "Hamburg"},
            {"country": "US"},
            {"start": "2027-03-20"},
            {"mode": "Online", "city": "Online"},
            {
                "title": "Beta Jam",
                "url": "https://mlh-alpha.example.org/",
                "city": "Bonn",
            },
        ):
            with self.subTest(other):
                start = other.pop("start", "2027-03-06")
                changes = {"title": "Alpha Hacks", "start": start, **other}
                self.put("globalfeed", [row("global-alpha", **changes)])
                self.assertEqual(len(self.combine()), 2)

    def test_two_events_under_one_id_are_both_kept(self):
        self.put("mlh", [row("shared")])
        self.put("globalfeed", [row("shared", "Other Jam", city="Bonn")])
        ids = [e["id"] for e in self.combine()]
        self.assertEqual(len(set(ids)), 2)
        self.assertIn("shared", ids)

    def test_ended_and_invalid_rows_are_left_out_without_writing(self):
        self.put(
            "mlh",
            [
                row("mlh-old", start="2026-12-01"),
                row(url="http://x.org"),
                row("mlh-ok"),
            ],
        )
        before = sorted(p.name for p in self.dir.iterdir())
        self.assertEqual([e["id"] for e in self.combine()], ["mlh-ok"])
        self.assertEqual(before, sorted(p.name for p in self.dir.iterdir()))

    def test_links_apply_to_reviewed_records_only(self):
        local = self.local()
        self.put("mlh", [row()])
        self.put(
            "links",
            {
                "delta13": "https://portal.deltahacks.com/",
                "mc14": "http://insecure.example.org/",
                "mlh-alpha": "https://example.org/apply",
            },
        )
        merged = by_id(self.combine(local))
        self.assertEqual(
            merged["delta13"]["applyUrl"], "https://portal.deltahacks.com/"
        )
        self.assertEqual(merged["mc14"]["applyUrl"], "")
        self.assertEqual(merged["mlh-alpha"]["applyUrl"], "")
        self.assertEqual(
            world.health(self.dir, NOW)["links"], {"count": 2, "invalid": 1}
        )

    def test_mlh_public_rows_send_to_mlh_while_reviewed_rows_keep_organizer_links(self):
        local = self.local()
        self.put(
            "mlh",
            [
                row(
                    "mlh-external",
                    "External Hacks 2027",
                    url="https://externalhacks.org/",
                    source="https://www.mlh.com/events/external-hacks-2027",
                    applyUrl="https://externalhacks.org/apply",
                    eligibility="MLH listing tags: High School",
                ),
                row(
                    "mlh-hackday",
                    "Global Hack Day 2027",
                    city="Hamburg",
                    url="https://events.mlh.io/events/12345-global-hack-day",
                    source="https://www.mlh.com/events/global-hack-day-2027",
                    eligibility="MLH listing tags: Beginner",
                ),
                row(
                    "mlh-mchacks-14",
                    "McHacks",
                    "2027-01-16",
                    city="Montreal",
                    region="QC",
                    country="CA",
                    zone="America/Toronto",
                    url="https://mchacks.ca/",
                    source="https://www.mlh.com/events/mchacks-14",
                    eligibility="MLH listing tags: College",
                ),
                row(
                    "mlh-org-dup",
                    "Zurich Open 2027",
                    city="Zurich",
                    region="ZH",
                    country="CH",
                    zone="Europe/Zurich",
                    url="https://zurichopen.ch/",
                    source="https://www.mlh.com/events/zurich-open-2027",
                    eligibility="MLH listing tags: University",
                ),
            ],
        )
        self.put(
            "organizer",
            [
                row(
                    "org-zurich",
                    "Zurich Open 2027",
                    city="Zurich",
                    region="ZH",
                    country="CH",
                    zone="Europe/Zurich",
                    provider="Organizer",
                    url="https://zurichopen.ch/",
                    source="https://zurichopen.ch/",
                    applyUrl="https://zurichopen.ch/apply",
                    eligibility="University students",
                )
            ],
        )
        merged = by_id(self.combine(local))
        ext = merged["mlh-external"]
        self.assertEqual(ext["url"], "https://www.mlh.com/events/external-hacks-2027")
        self.assertEqual(
            ext["source"], "https://www.mlh.com/events/external-hacks-2027"
        )
        self.assertEqual(ext["applyUrl"], "")
        self.assertEqual(ext["eligibility"], "")

        hackday = merged["mlh-hackday"]
        self.assertEqual(
            hackday["url"], "https://events.mlh.io/events/12345-global-hack-day"
        )
        self.assertEqual(hackday["applyUrl"], "")
        self.assertEqual(hackday["eligibility"], "")

        # Reviewed local and organizer records win over MLH duplicates and keep organizer links.
        self.assertEqual(merged["mc14"]["url"], "https://mchacks.ca/")
        self.assertIn("CEGEP", merged["mc14"]["eligibility"])
        self.assertEqual(merged["org-zurich"]["url"], "https://zurichopen.ch/")
        self.assertEqual(
            merged["org-zurich"]["applyUrl"], "https://zurichopen.ch/apply"
        )
        self.assertEqual(merged["org-zurich"]["eligibility"], "University students")


class Refresh(Base):
    def saved(self, name="mlh"):
        return (self.dir / f"{name}.json").read_bytes()

    def test_failed_source_keeps_prior_while_another_updates(self):
        self.put("mlh", [row()])
        before = self.saved()

        def down():
            raise TimeoutError("slow")

        report = self.refresh(
            mlh=down, globalfeed=[row("global-b", "Beta", city="Bonn")]
        )
        json.dumps(report)
        self.assertFalse(report["ok"])
        self.assertIn("slow", report["sources"]["mlh"]["error"])
        self.assertTrue(report["sources"]["globalfeed"]["ok"])
        self.assertEqual(self.saved(), before)
        self.assertEqual(len(self.combine()), 2)
        state = world.health(self.dir, NOW)["sources"]
        self.assertEqual((state["mlh"]["status"], state["mlh"]["count"]), ("failed", 1))
        self.assertEqual(state["globalfeed"]["status"], "ok")

    def test_bad_feeds_are_rejected(self):
        self.assertTrue(self.refresh(mlh=feed(8))["ok"])
        before = self.saved()
        older = [dict(r, checked="2026-11-01") for r in feed(8)]
        for name, bad in {
            "empty": [],
            "shape": {"rows": feed(8)},
            "invalid row": [*feed(8), row("mlh-bad", start="soon")],
            "repeated id": [row(), row()],
            "truncated": feed(3),
            "stale": older,
            "all ended": [row(start="2026-01-05", checked="2026-01-01")],
        }.items():
            with self.subTest(name):
                self.assertFalse(self.refresh(mlh=bad)["ok"])
                self.assertEqual(self.saved(), before)
        self.assertTrue(self.refresh(force=True, mlh=feed(3))["ok"])
        self.assertEqual(len(self.combine()), 3)
        self.assertFalse(self.refresh(force=True, mlh=[])["ok"])

    def test_interrupted_write_leaves_the_old_file_and_no_scraps(self):
        self.refresh(mlh=[row()])
        before = self.saved()
        real = world.os.replace

        def fail(source, target):
            if Path(target).name == "mlh.json":
                raise OSError("disk full")
            real(source, target)

        with mock.patch.object(world.os, "replace", fail):
            report = self.refresh(mlh=[row(title="Renamed")])
        self.assertIn("disk full", report["sources"]["mlh"]["error"])
        self.assertEqual(self.saved(), before)
        self.assertEqual(list(self.dir.glob("*.tmp")), [])

    def test_corrected_deadline_advances_revision_and_keeps_uid(self):
        # A hand-populated file has no registry yet.
        self.put("mlh", [row(cutoffs=[cutoff()])])
        [first] = self.combine()
        self.refresh(mlh=[row(cutoffs=[cutoff("2027-01-15", "2026-12-27")])])
        [second] = self.combine()
        self.assertEqual((first["rev"], second["rev"]), (0, 1))
        self.assertEqual(first["uid"], second["uid"])
        self.refresh(mlh=[row(cutoffs=[cutoff("2027-01-15", "2026-12-28")])])
        self.assertEqual(self.combine()[0]["rev"], 1)

    def test_first_identity_survives_source_changes(self):
        globalfeed = row("global-alpha")
        self.refresh(globalfeed=[globalfeed])
        [first] = self.combine()
        self.refresh(mlh=[row()])
        [both] = self.combine()
        self.assertEqual((both["id"], both["aliases"]), ("global-alpha", ["mlh-alpha"]))
        self.refresh(globalfeed=[row("global-b", "Beta", city="Bonn")])
        after = by_id(self.combine())
        self.assertEqual(after["global-alpha"]["uid"], first["uid"])
        self.assertEqual(after["global-alpha"]["aliases"], ["mlh-alpha"])

    def test_organizer_is_read_only_leads_and_keeps_the_saved_identity(self):
        self.refresh(mlh=[row()])
        [first] = self.combine()
        self.put("organizer", [row("org-alpha", venue="Hall 2", provider="Organizer")])
        before = self.saved("organizer")
        self.assertTrue(self.refresh(mlh=[row(venue="Hall 9")])["ok"])
        [event] = self.combine()
        self.assertEqual((event["id"], event["venue"]), ("org-alpha", "Hall 2"))
        self.assertEqual(event["aliases"], ["mlh-alpha"])
        self.assertEqual(event["uid"], first["uid"])
        self.assertEqual(event["rev"], 1)
        self.assertEqual(self.saved("organizer"), before)
        with self.assertRaises(ValueError):
            self.refresh(organizer=[row()])

    def test_unknown_names_change_nothing(self):
        for name in ("os", "../events"):
            with self.assertRaises(ValueError):
                world.refresh([name], self.dir, fetchers={})
        self.assertEqual(list(self.dir.iterdir()), [])

    def test_health_reports_missing_damaged_and_old(self):
        (self.dir / "mlh.json").write_text("{", encoding="utf-8")
        self.put("globalfeed", [row("global-a", checked="2026-11-01")])
        state = world.health(self.dir, NOW)["sources"]
        self.assertEqual(state["mlh"]["status"], "invalid")
        self.assertEqual(state["globalfeed"]["status"], "stale")
        self.assertEqual(state["organizer"]["status"], "missing")
        self.assertEqual(len(self.combine()), 1)


class InsightTest(unittest.TestCase):
    def test_organizer_facts_attach_through_aliases_and_bad_entries_are_skipped(self):
        proof = {"url": "https://alpha.example.org/faq", "checked": "2026-12-28"}
        good = {**proof, "level": "beginner", "levelWhy": "No experience", "size": 500}
        good |= {"stage": "school", "countries": ["DE"], "group": "Women only"}
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            feeds = {
                "mlh": [row(), row("mlh-beta", "Beta Jam", city="Bonn")],
                "globalfeed": [row("globalfeed-alpha")],
                "insights": {
                    "globalfeed-alpha": good,
                    "mlh-beta": {**proof, "level": "expert"},
                },
            }
            for name, data in feeds.items():
                (directory / f"{name}.json").write_text(json.dumps(data))
            found = {e["title"]: e for e in world.combine([], directory, NOW)}
            self.assertEqual(found["Alpha Hacks"]["insight"], good)
            self.assertIsNone(found["Beta Jam"]["insight"])
            for bad in ({"stage": "nursery"}, {"countries": ["Germany"]}):
                (directory / "insights.json").write_text(
                    json.dumps({"mlh-alpha": {**proof, **bad}})
                )
                rows = world.combine([], directory, NOW)
                self.assertEqual([e["insight"] for e in rows], [None, None])
            for broken in ("[]", "{", '{"mlh-alpha": 3}'):
                (directory / "insights.json").write_text(broken)
                rows = world.combine([], directory, NOW)
                self.assertEqual([e["insight"] for e in rows], [None, None])


if __name__ == "__main__":
    unittest.main()

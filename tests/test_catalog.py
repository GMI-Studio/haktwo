"""Application cutoffs, reviewed corrections, old databases and calendars."""

import csv
import io
import json
import sqlite3
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path

from events import (
    CUTOFF_FIELDS,
    FIELDS,
    LEGACY_FIELDS,
    ROOT,
    calendar_stem,
    catalog,
    cutoff_ical,
    events,
    ical,
    ingest,
    revise,
    validate,
)


def cut(slug="regular", closes="2027-01-15", zone="America/Toronto", **changes):
    return {
        "id": slug,
        "label": slug.title(),
        "opens": "",
        "closes": closes,
        "zone": zone,
        "source": "https://example.org/apply",
        "checked": "2026-12-01",
        "note": "",
        **changes,
    }


def event(slug="alpha", title="Alpha Hacks", cutoffs=None, **changes):
    return {
        "id": slug,
        "title": title,
        "start": "2027-02-06",
        "end": "2027-02-07",
        "zone": "America/Toronto",
        "city": "Toronto",
        "region": "ON",
        "mode": "In person",
        "topic": "General",
        "venue": "",
        "url": "https://example.org/",
        "checked": "2026-12-01",
        "eligibility": "",
        "cutoffs": [cut()] if cutoffs is None else cutoffs,
        **changes,
    }


def old_row(slug, title, deadline):
    """An event exactly as the first release stored it in SQLite."""
    record = event(slug, title)
    del record["cutoffs"]
    record["deadline"] = deadline
    record["key"] = f"{title.replace(' ', '').lower()}|2027-02-06|toronto"
    record["startUTC"] = "2027-02-06T05:00:00+00:00"
    record["endUTC"] = "2027-02-08T05:00:00+00:00"
    return record


def unfold(calendar):
    return calendar.decode().replace("\r\n ", "")


class Base(unittest.TestCase):
    def setUp(self):
        self.db = catalog()
        self.addCleanup(self.db.close)

    def add(self, *records):
        return ingest(self.db, json.dumps(records), as_json=True)

    def fix(self, *records, apply=True):
        return revise(self.db, json.dumps(records), as_json=True, apply=apply)

    def only(self):
        (record,) = events(self.db)
        return record

    def dump(self):
        return list(self.db.iterdump())


class Cutoffs(unittest.TestCase):
    def bounds(self, **changes):
        c = validate(event(cutoffs=[cut(**changes)]))["cutoffs"][0]
        return c["closesFrom"], c["closesTo"]

    def test_bounds_follow_what_was_published(self):
        for closes, zone, first, last in [
            ("2027-01-15T23:59", "America/Toronto", "16T04:59", "16T04:59"),
            ("2027-01-15", "America/Toronto", "15T05:00", "16T05:00"),
            ("2027-01-15T23:59", "", "15T09:59", "16T11:59"),
            ("2027-01-15", "", "14T10:00", "16T12:00"),
            ("2027-01-15T23:59", "Etc/GMT+12", "16T11:59", "16T11:59"),
        ]:
            with self.subTest(closes=closes, zone=zone):
                self.assertEqual(
                    self.bounds(closes=closes, zone=zone),
                    (f"2027-01-{first}:00+00:00", f"2027-01-{last}:00+00:00"),
                )
        self.assertEqual(self.bounds(closes="", zone=""), (None, None))

    def test_repeated_hour_spans_both_instants(self):
        self.assertEqual(
            self.bounds(closes="2026-11-01T01:30"),
            ("2026-11-01T05:30:00+00:00", "2026-11-01T06:30:00+00:00"),
        )

    def test_bad_cutoffs(self):
        cases = [
            [cut(id="Bad ID")],
            [cut(label="")],
            [cut(label="x" * 41)],
            [cut(note="x" * 201)],
            [cut(closes="January 15")],
            [cut(closes="2027-02-30")],
            [cut(closes="2027-01-15T24:00")],
            [cut(closes="2027-03-14T02:30")],
            [cut(closes="2027-02-08")],
            [cut(opens="2027-01-16")],
            [cut(opens="2027-01-15T12:00", closes="2027-01-15T11:00")],
            [cut(zone="Eastern")],
            [cut(source="http://example.org/")],
            [cut(checked="2300-01-01")],
            [cut(), cut()],
            [cut(status="open")],
            [cut(status="closed")],
            [cut(str(i)) for i in range(7)],
            [{"id": "regular"}],
            "not json",
            {},
        ]
        for cutoffs in cases:
            with self.subTest(cutoffs=cutoffs), self.assertRaises(ValueError):
                validate(event(cutoffs=cutoffs))

    def test_status_is_optional_and_needs_no_close_time(self):
        (plain,) = validate(event())["cutoffs"]
        self.assertEqual(plain["status"], "")
        closed = cut(closes="", status="closed")
        (c,) = validate(event(cutoffs=[closed]))["cutoffs"]
        self.assertEqual((c["status"], c["closesTo"]), ("closed", None))

    def test_cell_forms(self):
        self.assertEqual(validate(event(cutoffs=""))["cutoffs"], [])
        cells = json.dumps([cut(), cut("late", note="x" * 200)] * 1)
        self.assertEqual(len(validate(event(cutoffs=cells))["cutoffs"]), 2)

    def test_old_header_becomes_one_cutoff(self):
        record = event()
        del record["cutoffs"]
        out = io.StringIO()
        writer = csv.DictWriter(out, LEGACY_FIELDS)
        writer.writeheader()
        writer.writerow(dict(record, deadline="2027-01-20"))
        db = catalog()
        self.addCleanup(db.close)
        ingest(db, out.getvalue())
        (saved,) = events(db)
        self.assertNotIn("deadline", saved)
        (c,) = saved["cutoffs"]
        self.assertEqual(
            {k: c[k] for k in CUTOFF_FIELDS},
            cut(
                "deadline",
                "2027-01-20",
                "",
                label="Applications",
                source="https://example.org/",
                status="",
            ),
        )


class Corrections(Base):
    def moved(self, **changes):
        return event(
            cutoffs=[cut(closes="2027-01-22", checked="2026-12-20")], **changes
        )

    def test_preview_writes_nothing_then_apply_keeps_identity(self):
        self.add(event())
        first, before = self.only(), self.dump()
        report = self.fix(self.moved(), event("beta", "Beta Hacks"), apply=False)
        self.assertEqual(self.dump(), before)
        self.assertEqual((report["added"], report["applied"]), (["beta"], False))
        old, new = report["changed"][0]["fields"]["cutoffs"]
        self.assertEqual(
            (old[0]["closes"], new[0]["closes"]), ("2027-01-15", "2027-01-22")
        )

        self.assertTrue(self.fix(self.moved())["applied"])
        saved = self.only()
        self.assertEqual(
            (saved["id"], saved["uid"], saved["rev"]), ("alpha", first["uid"], 1)
        )
        ((kept,),) = self.db.execute("SELECT data FROM revisions")
        self.assertEqual(json.loads(kept)["cutoffs"][0]["closes"], "2027-01-15")

    def test_title_and_date_changes_keep_id_and_uid(self):
        self.add(event())
        uid = self.only()["uid"]
        renamed = event(title="Alpha Two", start="2027-02-13", end="2027-02-14")
        renamed["checked"] = "2026-12-20"
        self.fix(renamed)
        self.assertEqual((self.only()["uid"], self.only()["id"]), (uid, "alpha"))
        # The old title is free again and must not reuse the first calendar UID.
        self.fix(event("gamma"))
        self.assertEqual(len({e["uid"] for e in events(self.db)}), 2)

    def test_match_by_key_keeps_stored_id(self):
        self.add(event())
        report = self.fix(
            event("other", cutoffs=[cut(closes="2027-01-22")], checked="2026-12-20")
        )
        self.assertEqual(report["changed"][0]["id"], "alpha")
        self.assertEqual(self.only()["id"], "alpha")

    def test_stale_and_rechecked(self):
        self.add(event())
        stale = event(cutoffs=[cut(closes="2027-01-01", checked="2026-11-01")])
        stale["checked"] = "2026-11-01"
        self.assertEqual(self.fix(stale)["stale"], ["alpha"])
        self.assertEqual(self.only()["cutoffs"][0]["closes"], "2027-01-15")
        report = self.fix(event(checked="2026-12-20"))
        self.assertEqual((report["rechecked"], report["changed"]), (1, []))
        saved = self.only()
        self.assertEqual((saved["checked"], saved["rev"]), ("2026-12-20", 0))
        self.assertEqual(self.fix(event(checked="2026-12-20"))["rechecked"], 0)

    def test_any_refusal_writes_nothing(self):
        self.add(event(), event("beta", "Beta Hacks"))
        before = self.dump()
        for reason, bad in [
            (
                "same day",
                event("beta", "Beta Hacks", [cut(closes="2027-01-09")]),
            ),
            ("two events", event("beta", checked="2026-12-20")),
            ("repeats", self.moved()),
            (
                "another edition",
                event(
                    "beta",
                    "Beta Hacks",
                    start="2028-02-05",
                    end="2028-02-06",
                    checked="2026-12-20",
                ),
            ),
            ("Record 2", event("beta", "Beta Hacks", [cut(zone="Nowhere")])),
        ]:
            with self.subTest(reason=reason):
                with self.assertRaisesRegex(ValueError, reason):
                    self.fix(self.moved(), bad)
                self.assertEqual(self.dump(), before)

    def test_closing_without_a_time_is_a_revised_fact(self):
        self.add(event(cutoffs=[cut(closes="")]))
        shut = cut(closes="", status="closed", checked="2026-12-20")
        report = self.fix(event(cutoffs=[shut]))
        old, new = report["changed"][0]["fields"]["cutoffs"]
        self.assertEqual((old[0]["status"], new[0]["status"]), ("", "closed"))
        self.assertEqual(self.only()["cutoffs"][0]["status"], "closed")
        self.assertEqual(self.only()["rev"], 1)
        ((kept,),) = self.db.execute("SELECT data FROM revisions")
        self.assertEqual(json.loads(kept)["cutoffs"][0]["status"], "")
        with self.assertRaises(ValueError):
            cutoff_ical(events(self.db), datetime(2026, 12, 28, tzinfo=UTC))

    def test_missing_records_stay(self):
        self.add(event(), event("beta", "Beta Hacks"))
        self.fix(self.moved())
        self.assertEqual(len(events(self.db)), 2)


class OldDatabase(unittest.TestCase):
    def test_opens_unchanged_and_accepts_corrections(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "events.sqlite"
            row = old_row("alpha", "Alpha Hacks", "2027-01-20")
            db = sqlite3.connect(path)
            db.execute(
                "CREATE TABLE events(id TEXT PRIMARY KEY, match_key TEXT UNIQUE, data TEXT NOT NULL)"
            )
            db.execute(
                "INSERT INTO events VALUES (?,?,?)",
                ("alpha", row["key"], json.dumps(row)),
            )
            db.commit()
            db.close()
            original = path.read_bytes()

            db = catalog(path)
            (seen,) = events(db)
            self.assertEqual((seen["uid"], seen["rev"]), (calendar_stem(row["key"]), 0))
            self.assertEqual(seen["cutoffs"][0]["id"], "deadline")
            db.close()
            self.assertEqual(path.read_bytes(), original)

            db = catalog(path)
            better = event(checked="2026-12-20")
            revise(db, json.dumps([better]), as_json=True, apply=True)
            (after,) = events(db)
            ((kept,),) = db.execute("SELECT data FROM revisions")
            db.close()
            self.assertEqual((after["id"], after["uid"]), ("alpha", seen["uid"]))
            self.assertIn("deadline", json.loads(kept))


class Calendars(Base):
    def test_attendance_uses_uid_and_revision(self):
        self.add(event())
        text = unfold(ical(events(self.db)))
        self.assertIn(f"UID:{self.only()['uid']}@haktwo.local", text)
        self.assertIn("SEQUENCE:0", text)

    def test_cutoff_entries(self):
        self.add(
            event(
                cutoffs=[
                    cut("timed", "2027-01-15T23:59"),
                    cut("dated", "2027-01-20", ""),
                    cut("floating", "2027-01-21T17:00", ""),
                    cut("gone", "2026-01-01"),
                    cut("unknown", ""),
                ]
            )
        )
        uid = self.only()["uid"]
        now = datetime(2026, 12, 28, tzinfo=UTC)
        text = unfold(cutoff_ical(events(self.db), now))
        self.assertEqual(text.count("BEGIN:VEVENT"), 3)
        for part in [
            f"UID:{uid}-timed@haktwo.local",
            "DTSTART:20270116T045900Z",
            "DTSTART;VALUE=DATE:20270120",
            "Closing time and time zone not published.",
            "Published time 17:00. Time zone not published.",
            "SUMMARY:Apply: Alpha Hacks · Timed",
            "URL:https://example.org/apply",
        ]:
            self.assertIn(part, text)
        with self.assertRaises(ValueError):
            cutoff_ical(events(self.db), datetime(2026, 12, 28))
        with self.assertRaises(ValueError):
            cutoff_ical(events(self.db), datetime(2027, 3, 1, tzinfo=UTC))


class Bundled(Base):
    def test_catalog(self):
        ingest(self.db, (ROOT / "events.csv").read_text(encoding="utf-8"))
        rows = {e["id"]: e for e in events(self.db)}
        self.assertEqual(
            set(rows),
            {
                "hackcanada27",
                "delta13",
                "mc14",
                "tn6",
                "vision27",
                "conu11",
                "makeuoft27",
                "illinois27",
            },
        )
        closes = {
            i: [(c["id"], c["closes"], c["zone"]) for c in e["cutoffs"]]
            for i, e in rows.items()
        }
        self.assertEqual(closes["hackcanada27"], [("hacker", "", "")])
        self.assertEqual(rows["hackcanada27"]["cutoffs"][0]["status"], "closed")
        self.assertEqual(rows["delta13"]["cutoffs"][0]["status"], "")
        self.assertEqual(closes["delta13"], [("hacker", "", "")])
        self.assertEqual(
            closes["illinois27"],
            [("priority", "2027-01-15", ""), ("regular", "2027-01-29", "")],
        )
        self.assertEqual(closes["vision27"] + closes["conu11"], [])
        self.assertEqual(list(FIELDS)[-1], "cutoffs")


if __name__ == "__main__":
    unittest.main()

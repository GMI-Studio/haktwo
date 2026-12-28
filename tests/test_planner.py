import itertools
import random
from datetime import UTC, datetime, timedelta, timezone
from unittest import TestCase

from planner import application, decide, schedule


class Schedule(TestCase):
    def test_pinned_optimum(self):
        rng = random.Random(29)
        for _ in range(120):
            ranges = [(i, i + rng.randint(1, 5)) for i in rng.choices(range(20), k=7)]
            pin = rng.choice(["", "1", "4"])
            days = rng.choice([0, 1, 2, 5, 7])

            def instant(day):
                return (
                    datetime(2027, 1, 1, tzinfo=UTC) + timedelta(days=day)
                ).isoformat()

            events = [
                {"id": str(i), "startUTC": instant(a), "endUTC": instant(b)}
                for i, (a, b) in enumerate(ranges)
            ]
            result = schedule(events, pin, days * 24)

            def valid(ids, pin=pin, ranges=ranges, days=days):
                return (not pin or pin in ids) and all(
                    ranges[int(a)][1] + days <= ranges[int(b)][0]
                    or ranges[int(b)][1] + days <= ranges[int(a)][0]
                    for a, b in itertools.combinations(ids, 2)
                )

            best = max(
                k
                for k in range(8)
                if any(valid(ids) for ids in itertools.combinations("0123456", k))
            )
            self.assertTrue(valid(result["keep"]))
            self.assertEqual(len(result["keep"]), best)
            self.assertEqual(len(result["excluded"]), 7 - best)
            self.assertTrue(all(result["excluded"].values()))

    def test_invalid(self):
        with self.assertRaises(ValueError):
            schedule([], hours=-24)
        with self.assertRaises(ValueError):
            schedule([], pin="missing")

    def test_touching(self):
        events = [
            {
                "id": str(i),
                "startUTC": f"2027-01-0{i}T00:00:00+00:00",
                "endUTC": f"2027-01-0{i + 1}T00:00:00+00:00",
            }
            for i in (1, 2)
        ]
        self.assertEqual(schedule(events)["keep"], ["1", "2"])
        self.assertEqual(
            schedule(events, "2", 24)["excluded"]["1"],
            [{"id": "2", "reason": "buffer"}],
        )


NOW = datetime(2026, 12, 28, 6, tzinfo=UTC)


def cutoff(key, closes=None, closes_to=None, opens=None, opens_to=None):
    """A validated cutoff. One value is an exact instant, two bound an uncertain one."""
    return {
        "id": key,
        "opensFrom": opens,
        "opensTo": opens_to or opens,
        "closesFrom": closes,
        "closesTo": closes_to or closes,
    }


def hackathon(key, first, last, *cutoffs):
    return {
        "id": key,
        "startUTC": f"2027-02-{first:02}T00:00:00+00:00",
        "endUTC": f"2027-02-{last:02}T00:00:00+00:00",
        "cutoffs": list(cutoffs),
    }


class Decisions(TestCase):
    def state(self, *cutoffs, now=NOW):
        return application(hackathon("h", 1, 2, *cutoffs), now)

    def test_attendance_conflict_keeps_both_applications(self):
        opened = "2026-12-01T00:00:00+00:00"
        events = [
            hackathon(
                "a", 5, 7, cutoff("r", "2027-01-20T00:00:00+00:00", opens=opened)
            ),
            hackathon(
                "b", 6, 8, cutoff("r", "2027-01-10T00:00:00+00:00", opens=opened)
            ),
        ]
        result = decide(events, NOW)
        self.assertEqual(result["keep"], ["a"])
        self.assertEqual(result["excluded"], {"b": [{"id": "a", "reason": "dates"}]})
        self.assertEqual(result["applyOrder"], ["b", "a"])
        self.assertEqual(
            {i: a["state"] for i, a in result["applications"].items()},
            {"a": "open", "b": "open"},
        )
        # Pinning changes the weekend plan, never the applications.
        pinned = decide(events, NOW, "b", 24)
        self.assertEqual(pinned["keep"], ["b"])
        for key in ("applications", "applyOrder", "asOf"):
            self.assertEqual(pinned[key], result[key])

    def test_corrected_deadline_changes_recommendation(self):
        def plan(a_closes):
            return decide(
                [
                    hackathon("a", 5, 7, cutoff("r", a_closes)),
                    hackathon("b", 6, 8, cutoff("r", "2027-01-10T00:00:00+00:00")),
                ],
                NOW,
            )

        before = plan("2027-01-05T00:00:00+00:00")
        later = plan("2027-01-15T00:00:00+00:00")
        passed = plan("2026-12-27T00:00:00+00:00")
        self.assertEqual(before["applyOrder"], ["a", "b"])
        self.assertEqual(later["applyOrder"], ["b", "a"])
        self.assertEqual(passed["applyOrder"], ["b"])
        self.assertEqual(passed["applications"]["a"]["state"], "closed")
        self.assertIsNone(passed["applications"]["a"]["next"])
        for result in (later, passed):
            self.assertEqual(result["keep"], before["keep"])
            self.assertEqual(result["excluded"], before["excluded"])

    def test_boundaries(self):
        window = cutoff(
            "r",
            "2027-01-10T00:00:00+00:00",
            "2027-01-11T02:00:00+00:00",
            "2027-01-01T00:00:00+00:00",
            "2027-01-02T02:00:00+00:00",
        )
        second = timedelta(seconds=1)
        for bound, earlier, at in [
            ("opensFrom", "upcoming", "before"),
            ("opensTo", "before", "open"),
            ("closesFrom", "open", "check"),
            ("closesTo", "check", "closed"),
        ]:
            instant = datetime.fromisoformat(window[bound])
            self.assertEqual(
                self.state(window, now=instant - second)["windows"]["r"], earlier
            )
            self.assertEqual(self.state(window, now=instant)["windows"]["r"], at)

    def test_clock_zone(self):
        window = cutoff("r", "2026-12-28T06:00:00+00:00")
        toronto = NOW.astimezone(timezone(timedelta(hours=-5)))
        self.assertEqual(self.state(window, now=toronto), self.state(window))
        self.assertEqual(self.state(window)["asOf"], "2026-12-28T06:00:00+00:00")
        self.assertEqual(self.state(window)["state"], "closed")
        for naive in (datetime(2026, 12, 28, 6), None):
            with self.assertRaises(ValueError):
                decide([], naive)
            with self.assertRaises(ValueError):
                application(hackathon("h", 1, 2), naive)

    def test_multiple_windows(self):
        priority = cutoff("priority", "2026-12-01T00:00:00+00:00")
        regular = cutoff("regular", "2027-01-20T00:00:00+00:00")
        result = self.state(priority, regular)
        self.assertEqual(
            (result["state"], result["next"], result["windows"]),
            ("before", "regular", {"priority": "closed", "regular": "before"}),
        )
        # "open" and "before" tie, so the earlier close wins over verified opening.
        verified = cutoff(
            "late", "2027-01-25T00:00:00+00:00", opens="2026-12-01T00:00:00+00:00"
        )
        self.assertEqual(self.state(verified, regular)["next"], "regular")
        # An actionable window beats an earlier one that may have closed.
        unsure = cutoff(
            "unsure", "2026-12-28T00:00:00+00:00", "2026-12-29T00:00:00+00:00"
        )
        later = cutoff(
            "z", "2027-03-01T00:00:00+00:00", opens="2027-02-01T00:00:00+00:00"
        )
        self.assertEqual(self.state(unsure, regular)["next"], "regular")
        self.assertEqual(self.state(unsure, later)["next"], "unsure")
        self.assertEqual(self.state(later, cutoff("x"))["state"], "upcoming")
        twin = cutoff("again", regular["closesTo"])
        self.assertEqual(self.state(regular, twin)["next"], "again")

    def test_unknown(self):
        opening_only = cutoff("o", opens="2026-12-01T00:00:00+00:00")
        for cutoffs in ([], [opening_only], [cutoff("b"), cutoff("a")]):
            result = self.state(*cutoffs)
            self.assertEqual((result["state"], result["next"]), ("unknown", None))
            self.assertEqual(result["windows"], {c["id"]: "unknown" for c in cutoffs})
        gone = cutoff("gone", "2026-12-01T00:00:00+00:00")
        self.assertEqual(self.state(gone, opening_only)["state"], "unknown")
        events = [hackathon("a", 1, 2), hackathon("b", 3, 4, gone)]
        self.assertEqual(decide(events, NOW)["applyOrder"], [])

    def test_organizer_closed_without_a_timestamp(self):
        notice = dict(cutoff("hacker"), status="closed", checked="2026-12-20")
        event = hackathon("a", 1, 2, notice)
        earlier = datetime(2026, 12, 19, tzinfo=UTC)
        self.assertEqual(application(event, earlier)["state"], "unknown")
        result = decide([event], datetime(2026, 12, 28, tzinfo=UTC))
        self.assertEqual(result["applications"]["a"]["state"], "closed")
        self.assertEqual(result["applyOrder"], [])
        self.assertEqual(result["keep"], ["a"])

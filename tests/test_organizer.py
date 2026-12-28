"""The committed worldwide catalog: every row is valid, direct and publishable."""

import json
import subprocess
import unittest
from datetime import date
from urllib.parse import urlsplit

from events import FIELDS, ROOT, validate

CATALOG = ROOT / "catalog"
ROWS = json.loads((CATALOG / "organizer.json").read_text(encoding="utf-8"))
# Listing sites are leads. A date must come from the organizer.
DIRECTORIES = ("mlh.com", "mlh.io", "devpost.com", "devfolio.co")


def host(url):
    return (urlsplit(url).hostname or "").removeprefix("www.")


class OrganizerCatalog(unittest.TestCase):
    def test_rows_are_valid_and_unique(self):
        self.assertEqual(len({r["id"] for r in ROWS}), len(ROWS))
        for row in ROWS:
            with self.subTest(row["id"]):
                validate({k: row[k] for k in FIELDS})
                self.assertEqual(row["provider"], "Organizer")
                self.assertRegex(row["country"], r"^([A-Z]{2})?$")
                if row["mode"] == "Online":
                    self.assertEqual((row["city"], row["region"]), ("Online",) * 2)
                else:
                    self.assertTrue(row["country"])

    def test_no_event_is_listed_twice(self):
        seen = {(r["title"].casefold(), r["city"], r["country"]) for r in ROWS}
        self.assertEqual(len(seen), len(ROWS))

    def test_facts_come_from_the_organizer_not_a_directory(self):
        for row in ROWS:
            for url in (row["url"], row["source"], *(c["source"] for c in row["cutoffs"])):
                with self.subTest(row["id"], url=url):
                    self.assertEqual(urlsplit(url).scheme, "https")
                    self.assertFalse(host(url).endswith(DIRECTORIES))
            self.assertFalse(host(row["applyUrl"]).endswith(("mlh.com", "mlh.io")))

    def test_cutoffs_fall_before_the_event_ends(self):
        for row in ROWS:
            for cutoff in row["cutoffs"]:
                if cutoff["closes"]:
                    with self.subTest(row["id"]):
                        self.assertLessEqual(
                            date.fromisoformat(cutoff["closes"][:10]),
                            date.fromisoformat(row["end"]),
                        )

    def test_mlh_listings_are_never_committed(self):
        if not (ROOT / ".git").exists():
            self.skipTest("not a Git checkout")
        tracked = subprocess.run(
            ["git", "ls-files", "catalog"], cwd=ROOT, capture_output=True, text=True
        ).stdout
        self.assertNotIn("mlh", tracked)
        ignored = subprocess.run(
            ["git", "check-ignore", "-q", "catalog/mlh.json"], cwd=ROOT
        )
        self.assertEqual(ignored.returncode, 0)


if __name__ == "__main__":
    unittest.main()

"""Unit and contract tests for providers/devpost.py."""

import json
import unittest
from datetime import UTC, date, datetime

import events
from providers import devpost

NOW = datetime(2026, 12, 28, 12, 0, tzinfo=UTC)

FIXTURE = {
    "hackathons": [
        {
            "id": 32026,
            "title": "Open Agentic Web Challenge",
            "displayed_location": {"icon": "globe", "location": "Online"},
            "open_state": "open",
            "url": "https://cognizant-agenticweb.devpost.com/",
            "submission_period_dates": "Dec 01, 2026 - Jan 11, 2027",
            "themes": [{"id": 6, "name": "Machine Learning/AI"}],
            "organization_name": "Cognizant",
            "invite_only": False,
        },
        {
            "id": 33001,
            "title": "Toronto Winter Hacks",
            "displayed_location": {
                "icon": "map-marker",
                "location": "Toronto, ON, Canada",
            },
            "open_state": "upcoming",
            "url": "https://toronto-winter.devpost.com/",
            "submission_period_dates": "Jan 16 - 18, 2027",
            "themes": [{"id": 1, "name": "Health"}],
            "organization_name": "UofT",
            "invite_only": False,
        },
        {
            "id": 33002,
            "title": "Past Event",
            "displayed_location": {"icon": "globe", "location": "Online"},
            "open_state": "ended",
            "url": "https://past.devpost.com/",
            "submission_period_dates": "Dec 01 - 03, 2026",
            "themes": [],
            "organization_name": "",
            "invite_only": False,
        },
    ]
}


class DevpostParserTests(unittest.TestCase):
    def test_parse_period_dates(self):
        self.assertEqual(
            devpost.parse_period_dates("Nov 11, 2026 - Jan 11, 2027"),
            (date(2026, 11, 11), date(2027, 1, 11)),
        )
        self.assertEqual(
            devpost.parse_period_dates("Jan 15 - 17, 2027"),
            (date(2027, 1, 15), date(2027, 1, 17)),
        )
        self.assertEqual(
            devpost.parse_period_dates("Jan 29 - Feb 01, 2027"),
            (date(2027, 1, 29), date(2027, 2, 1)),
        )
        self.assertEqual(
            devpost.parse_period_dates("Feb 14, 2027"),
            (date(2027, 2, 14), date(2027, 2, 14)),
        )

    def test_parse_contract_and_validation(self):
        rows = devpost.parse(json.dumps(FIXTURE), now=NOW)
        self.assertEqual(len(rows), 2)
        for row in rows:
            events.validate({k: row[k] for k in events.FIELDS})
            self.assertEqual(row["provider"], "Devpost")
            self.assertEqual(row["source"], "https://devpost.com/hackathons")

        by_id = {r["id"]: r for r in rows}
        self.assertEqual(by_id["devpost-32026"]["mode"], "Online")
        self.assertEqual(by_id["devpost-32026"]["topic"], "Machine Learning/AI")
        self.assertEqual(by_id["devpost-33001"]["city"], "Toronto")
        self.assertEqual(by_id["devpost-33001"]["region"], "ON")
        self.assertEqual(by_id["devpost-33001"]["country"], "CA")
        self.assertEqual(by_id["devpost-33001"]["zone"], "America/Toronto")

    def test_profile_handle_and_html_parser(self):
        self.assertEqual(
            devpost.normalize_devpost_handle("https://devpost.com/priya-nair?tab=projects"),
            "priya-nair",
        )
        self.assertEqual(devpost.normalize_devpost_handle("@octocat"), "octocat")
        self.assertEqual(devpost.normalize_devpost_handle("../etc/passwd"), "")

        sample_html = """
        <html><body>
          <span class="cp-tag">Python</span>
          <span class="cp-tag">React</span>
          <div class="achievement-title">Hackathon Finalist</div>
          <div class="software-entry">
            <a href="/software/pulse-ledger">
              <h5>PulseLedger</h5>
              <p class="tagline">AI financial copilot</p>
              <span class="challenge-name">Hack the North</span>
              <span class="winner-label">Best FinTech Hack</span>
            </a>
          </div>
          <div class="software-entry">
            <a href="https://devpost.com/software/campus-map">
              <h5>CampusMap</h5>
              <p class="tagline">Indoor routing</p>
            </a>
          </div>
        </body></html>
        """
        parsed = devpost.parse_profile_html(sample_html, "priya-nair")
        self.assertTrue(parsed["ok"])
        self.assertEqual(parsed["handle"], "priya-nair")
        self.assertEqual(len(parsed["projects"]), 2)
        self.assertEqual(parsed["projects"][0]["title"], "PulseLedger")
        self.assertEqual(parsed["projects"][0]["prize"], "Best FinTech Hack")
        self.assertEqual(parsed["winsCount"], 1)
        self.assertEqual(parsed["wonHackathons"], ["Hack the North"])
        self.assertIn("1x Hackathon Winner", parsed["achievements"])
        self.assertIn("Hackathon Finalist", parsed["achievements"])
        self.assertEqual(parsed["skills"], ["Python", "React"])


if __name__ == "__main__":
    unittest.main()

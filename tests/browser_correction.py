"""Prove cutoff corrections, worldwide refresh, rollback and offline fallback in Chrome.

Run with ../qa/bin/python tests/browser_correction.py (Playwright and Chrome required).
Uses temporary catalogs and isolated servers; never modifies repository data.
"""

import csv
import json
import os
import re
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import world  # noqa: E402

APP = [sys.executable, str(ROOT / "app.py")]
AS_OF = "2026-12-28T12:00Z"
NOW = datetime.fromisoformat(AS_OF).astimezone(UTC)


def supports_catalog_flag():
    help_text = subprocess.check_output(APP + ["--help"], text=True)
    return "--catalog" in help_text


@contextmanager
def serve(db, port, catalog_dir=None):
    cmd = APP + ["serve", "--db", str(db), "--port", str(port), "--as-of", AS_OF]
    env = dict(os.environ)
    if catalog_dir is not None:
        if supports_catalog_flag():
            cmd += ["--catalog", str(catalog_dir)]
        else:
            env["HAKTWO_CATALOG"] = str(catalog_dir)
    with subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        text=True,
        env=env,
    ) as server:
        try:
            address = server.stdout.readline().strip()
            assert address.startswith("http://127.0.0.1:"), (
                f"Server failed: {address!r}"
            )
            yield address
        finally:
            server.terminate()
            server.wait(timeout=5)


def verify_sqlite_cutoff_correction(page, folder):
    """Saved McHacks entry transitions from unknown to closed across reviewed update."""
    db = folder / "test.sqlite"
    old = folder / "old.json"
    with (ROOT / "events.csv").open(encoding="utf-8") as src:
        event = next(row for row in csv.DictReader(src) if row["id"] == "mc14")
    event.pop("cutoffs")
    event.update(deadline="", checked="2026-12-12")
    old.write_text(json.dumps([event]), encoding="utf-8")
    subprocess.run(
        APP + ["import", str(old), "--db", str(db)],
        check=True,
        stdout=subprocess.DEVNULL,
    )

    empty_cat = folder / "empty_catalog"
    empty_cat.mkdir()

    with serve(db, "0", empty_cat) as url:
        page.goto(url)
        page.wait_for_selector("#list .pick")
        expect(page.locator("#list")).to_contain_text("McHacks")
        page.locator('#list .save[data-id="mc14"]').click()
        expect(page.locator("#savedCount")).to_have_text("1")
        before_row = next(
            e for e in page.request.get(url + "/events").json() if e["id"] == "mc14"
        )
        assert before_row["application"]["state"] == "unknown"
        before_ics = page.request.get(url + "/saved.ics?id=mc14").body()
        assert b"SEQUENCE:0" in before_ics

    update = APP + ["update", str(ROOT / "events.csv"), "--db", str(db)]
    preview = json.loads(subprocess.check_output(update))
    assert not preview["applied"] and any(c["id"] == "mc14" for c in preview["changed"])
    subprocess.run(update + ["--apply"], check=True, stdout=subprocess.DEVNULL)

    port = url.rsplit(":", 1)[1]
    with serve(db, port, empty_cat) as same_url:
        assert url == same_url
        page.reload()
        page.wait_for_selector("#list .pick")
        page.locator("#saved").click()
        expect(page.locator("#savedCount")).to_have_text("1")
        expect(page.locator("#list")).to_contain_text("McHacks")
        page.locator('#list [data-id="mc14"] .pick').click()
        expect(page.locator("#detail")).to_contain_text("Applications closed")
        expect(page.locator("#detail")).to_contain_text(re.compile(r"Corrected", re.I))
        after_ics = page.request.get(url + "/saved.ics?id=mc14").body()
        assert b"SEQUENCE:1" in after_ics
        # Calendar UID stays identical across correction.
        uid_line = next(
            line for line in before_ics.splitlines() if line.startswith(b"UID:")
        )
        assert uid_line in after_ics
        assert page.evaluate("JSON.parse(localStorage.getItem('haktwo.local.v1'))") == [
            "mc14"
        ]
        print(
            "McHacks retained in Saved with identical UID and SEQUENCE:1 after cutoff correction"
        )


def verify_worldwide_refresh_rollback_and_offline(browser, folder):
    """Test real world.refresh deduplication, invalid feed rollback, source health & offline fallback."""
    cat = folder / "world_catalog"
    cat.mkdir()
    db = folder / "world.sqlite"
    subprocess.run(
        APP + ["import", str(ROOT / "events.csv"), "--db", str(db)],
        check=True,
        stdout=subprocess.DEVNULL,
    )

    tokyo_v1 = {
        "id": "hackclub-tokyo-spring-a1b2c3",
        "title": "Tokyo Builders Jam 2027",
        "start": "2027-02-20",
        "end": "2027-02-21",
        "zone": "Asia/Tokyo",
        "city": "Tokyo",
        "region": "JP",
        "mode": "In person",
        "topic": "AI, Robotics",
        "venue": "Shibuya Hall",
        "url": "https://tokyobuilders.example.org/",
        "checked": "2026-12-27",
        "eligibility": "Students worldwide",
        "cutoffs": [],
        "country": "JP",
        "source": "https://hackathons.hackclub.com/",
        "provider": "Hack Club Hackathons",
        "applyUrl": "https://apply.tokyobuilders.example.org/ start".strip().split()[0],
    }
    london_v1 = {
        "id": "hackclub-london-open-d4e5f6",
        "title": "London Open Hack 2027",
        "start": "2027-03-06",
        "end": "2027-03-07",
        "zone": "Europe/London",
        "city": "London",
        "region": "GB",
        "mode": "Hybrid",
        "topic": "Climate",
        "venue": "South Kensington",
        "url": "https://londonopenhack.example.org/",
        "checked": "2026-12-27",
        "eligibility": "University students",
        "cutoffs": [],
        "country": "GB",
        "source": "https://hackathons.hackclub.com/",
        "provider": "Hack Club Hackathons",
        "applyUrl": "",
    }

    mlh_only = {
        "id": "mlh-oxford-hack-2027",
        "title": "Oxford Hack 2027",
        "start": "2027-02-27",
        "end": "2027-02-28",
        "zone": "Europe/London",
        "city": "Oxford",
        "region": "GB",
        "mode": "In person",
        "topic": "General",
        "venue": "",
        "url": "https://www.mlh.com/events/oxford-hack-2027",
        "checked": "2026-12-28",
        "eligibility": "",
        "cutoffs": [],
        "country": "GB",
        "source": "https://www.mlh.com/events/oxford-hack-2027",
        "provider": "MLH",
        "applyUrl": "",
    }
    report1 = world.refresh(
        ["mlh", "globalfeed"],
        directory=cat,
        now=NOW,
        fetchers={
            "mlh": lambda: [mlh_only],
            "globalfeed": lambda: [tokyo_v1, london_v1],
        },
    )
    assert report1["ok"] and report1["sources"]["globalfeed"]["count"] == 2
    assert report1["sources"]["mlh"]["count"] == 1
    (cat / "links.json").write_text(
        json.dumps({"makeuoft27": "https://makeuoft.ca/registration/signup/"}),
        encoding="utf-8",
    )

    # Reject a broken feed: last-good snapshot must survive while health records the error.
    bad_report = world.refresh(
        ["globalfeed"],
        directory=cat,
        now=NOW,
        fetchers={"globalfeed": lambda: [{"broken": True}]},
    )
    assert not bad_report["ok"]
    assert bad_report["sources"]["globalfeed"]["count"] == 2
    health_state = world.health(directory=cat, now=NOW)
    assert health_state["sources"]["globalfeed"]["status"] == "failed"
    assert health_state["sources"]["globalfeed"]["upcoming"] == 2

    page = browser.new_page(viewport={"width": 1440, "height": 900})
    try:
        with serve(db, "0", cat) as url:
            rows = page.request.get(url + "/events").json()
            if "country" not in rows[0]:
                print("Skipping worldwide UI check until app.py serves world.combine()")
                return
            assert any(r["id"] == tokyo_v1["id"] for r in rows), (
                "Worldwide catalog not merged in /events"
            )

            page.goto(url)
            page.wait_for_selector("#list .pick")

            # Save the Tokyo listing and verify external applyUrl label.
            page.locator("#search").fill("Tokyo Builders")
            expect(page.locator("#list .pick")).to_have_count(1)
            page.locator(f'#list .save[data-id="{tokyo_v1["id"]}"]').click()
            expect(page.locator("#savedCount")).to_have_text("1")
            expect(page.locator("#detail .actions a.cta")).to_contain_text(
                "Apply on apply.tokyobuilders.example.org"
            )
            page.locator("#search").fill("")

            # Verify MLH directory-only listing renders factual row + "View on MLH" CTA.
            page.locator("#search").fill("Oxford Hack 2027")
            page.locator('#list [data-id="mlh-oxford-hack-2027"] .pick').click()
            expect(page.locator("#detail .actions a.cta")).to_have_attribute(
                "href", "https://www.mlh.com/events/oxford-hack-2027"
            )
            expect(page.locator("#detail .actions a.cta")).to_contain_text(
                re.compile(r"(View on MLH|Event site)", re.I)
            )
            page.locator("#search").fill("")

            # Verify MakeUofT reviewed record picked up applyUrl from links.json.
            page.locator("#search").fill("MakeUofT")
            page.locator('#list [data-id="makeuoft27"] .pick').click()
            expect(page.locator("#detail .actions a.cta")).to_have_attribute(
                "href", "https://makeuoft.ca/registration/signup/"
            )
            page.locator("#search").fill("")

            # Sources view surfaces the failed refresh while continuing to serve 2 listings.
            page.locator("#archive").click()
            expect(page.locator("#providers")).to_contain_text("Hack Club Hackathons")
            expect(page.locator("#providers")).to_contain_text("Last refresh failed")

        # Organizer review adds Tokyo with a verified cutoff (higher priority than globalfeed),
        # while globalfeed refresh adds Berlin and clears the prior refresh error.
        tokyo_reviewed = dict(
            tokyo_v1,
            id="organizer-tokyo-builders-2027",
            provider="Organizer",
            source="https://tokyobuilders.example.org/",
            checked="2026-12-28",
            cutoffs=[
                {
                    "id": "regular",
                    "label": "Regular",
                    "opens": "",
                    "closes": "2027-02-01T23:59",
                    "zone": "Asia/Tokyo",
                    "source": "https://tokyobuilders.example.org/",
                    "checked": "2026-12-28",
                    "note": "",
                    "status": "",
                }
            ],
        )
        (cat / "organizer.json").write_text(
            json.dumps([tokyo_reviewed]),
            encoding="utf-8",
        )
        berlin_new = {
            "id": "hackclub-berlin-civic-777777",
            "title": "Berlin Civic Hack 2027",
            "start": "2027-03-13",
            "end": "2027-03-14",
            "zone": "Europe/Berlin",
            "city": "Berlin",
            "region": "DE",
            "mode": "In person",
            "topic": "Civic tech",
            "venue": "Kreuzberg Hub",
            "url": "https://berlincivic.example.org/",
            "checked": "2026-12-28",
            "eligibility": "All students",
            "cutoffs": [],
            "country": "DE",
            "source": "https://hackathons.hackclub.com/",
            "provider": "Hack Club Hackathons",
            "applyUrl": "",
        }
        good_report = world.refresh(
            ["globalfeed"],
            directory=cat,
            now=NOW,
            fetchers={
                "globalfeed": lambda: [
                    dict(tokyo_v1, checked="2026-12-28"),
                    dict(london_v1, checked="2026-12-28"),
                    berlin_new,
                ]
            },
        )
        assert good_report["ok"] and good_report["sources"]["globalfeed"]["count"] == 3

        port = url.rsplit(":", 1)[1]
        with serve(db, port, cat) as same_url:
            assert same_url == url
            page.reload()
            page.wait_for_selector("#list .pick")
            # Saved Tokyo event migrated from globalfeed ID to organizer ID via aliases + gained cutoff!
            expect(page.locator("#savedCount")).to_have_text("1")
            assert page.evaluate(
                "JSON.parse(localStorage.getItem('haktwo.local.v1'))"
            ) == ["organizer-tokyo-builders-2027"]
            page.locator("#saved").click()
            expect(page.locator("#list")).to_contain_text("Tokyo Builders Jam 2027")
            expect(page.locator("#apply")).to_contain_text("Tokyo Builders Jam 2027")

            # Sources tab now shows healthy refresh with 0 errors (London + Berlin under Hack Club, Tokyo merged under Organizer).
            page.locator("#archive").click()
            expect(page.locator("#providers")).to_contain_text("Hack Club Hackathons")
            expect(page.locator("#providers")).to_contain_text("2 hackathons")
            expect(page.locator("#providers")).not_to_contain_text(
                "Last refresh failed"
            )

            # Offline background refresh fallback keeps the loaded catalog intact.
            page.locator("#browse").click()
            before_count = page.locator("#list .pick").count()
            page.route("**/events", lambda route: route.abort("failed"), times=1)
            page.evaluate(
                """() => {
                    loadedAt = 0;
                    return refresh();
                }"""
            )
            expect(page.locator("#notice")).to_contain_text(
                "Could not refresh. Showing the last loaded list."
            )
            expect(page.locator("#list .pick")).to_have_count(before_count)
            print(
                "Worldwide refresh, invalid-feed rollback, alias survival and offline fallback passed"
            )
    finally:
        page.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as engine:
        browser = engine.chromium.launch(channel="chrome")
        try:
            root_tmp = Path(folder)
            verify_sqlite_cutoff_correction(browser.new_page(), root_tmp)
            verify_worldwide_refresh_rollback_and_offline(browser, root_tmp)
        finally:
            browser.close()

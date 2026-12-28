"""Prove a real cutoff correction survives reload in the same browser.

Run with python3 tests/browser_correction.py (Playwright and Chrome required).
The temporary catalog starts with the original McHacks row and no cutoff.
"""

import csv
import json
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
APP = [sys.executable, str(ROOT / "app.py")]


@contextmanager
def serve(db, port):
    with subprocess.Popen(
        APP
        + ["serve", "--db", str(db), "--port", port, "--as-of", "2026-12-28T12:00Z"],
        stdout=subprocess.PIPE,
        text=True,
    ) as server:
        try:
            address = server.stdout.readline().strip()
            assert address.startswith("http://127.0.0.1:"), address
            yield address
        finally:
            server.terminate()


def journey(page, folder):
    db = folder / "test.sqlite"
    old = folder / "old.json"
    with (ROOT / "events.csv").open() as src:
        event = next(row for row in csv.DictReader(src) if row["id"] == "mc14")
    event.pop("cutoffs")
    event.update(deadline="", checked="2026-12-12")
    old.write_text(json.dumps([event]))
    subprocess.run(APP + ["import", str(old), "--db", str(db)], check=True)
    with serve(db, "0") as url:
        page.goto(url)
        expect(page.locator("#list")).to_contain_text("McHacks")
        page.locator("#list .save").first.click()
        expect(page.locator("#savedCount")).to_have_text("1")
        assert (
            page.request.get(url + "/events").json()[0]["application"]["state"]
            == "unknown"
        )
    update = APP + ["update", str(ROOT / "events.csv"), "--db", str(db)]
    preview = json.loads(subprocess.check_output(update))
    assert not preview["applied"] and preview["changed"][0]["id"] == "mc14"
    subprocess.run(update + ["--apply"], check=True, stdout=subprocess.DEVNULL)
    with serve(db, url.rsplit(":", 1)[1]) as same_url:
        assert url == same_url
        page.reload()
        page.locator("#saved").click()
        expect(page.locator("#savedCount")).to_have_text("1")
        expect(page.locator("#list")).to_contain_text("McHacks")
        expect(page.locator("#list")).to_contain_text("closed", ignore_case=True)
        assert page.evaluate("JSON.parse(localStorage.getItem('haktwo.local.v1'))") == [
            "mc14"
        ]
        print(
            "McHacks retained in Saved after verified correction from unknown to closed"
        )


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as engine:
        browser = engine.chromium.launch(channel="chrome")
        try:
            journey(browser.new_page(), Path(folder))
        finally:
            browser.close()

"""Run with the eight-event server, optional project index and/or source sync."""

import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

DOCS = Path(__file__).resolve().parents[1] / "docs"
ORIGIN = os.environ.get("HAKTWO_URL", "http://127.0.0.1:8790")


def journey(b, width, height, record=False):
    size = {"width": width, "height": height}
    opts = {"record_video_dir": DOCS, "record_video_size": size} if record else {}
    p = b.new_page(viewport=size, **opts)
    errors = []
    p.on("pageerror", lambda err: errors.append(str(err)))
    p.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    p.goto(ORIGIN)
    p.wait_for_selector("#weeks button")
    small = width <= 1020
    name = "mobile" if small else "desktop"

    def check():
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")

    def rest(ms=1500):
        if record:
            p.wait_for_timeout(ms)

    def capture(label):
        check()
        if width in (1440, 390) and "--capture" in sys.argv:
            p.wait_for_timeout(320)
            p.screenshot(path=DOCS / (name + label + ".png"))

    def past():
        if p.locator(".pick").count() < 8:
            if not p.locator("#filters").is_visible():
                p.locator("#filtersBtn").click()
            p.locator("#past").check()

    past()
    expect(p.locator(".pick")).to_have_count(8)
    expect(p.locator(".pick").first).to_contain_text("HackIllinois")
    capture("")
    p.locator("#filtersBtn").click()
    p.locator("#sort").select_option("date")
    p.locator("#filtersBtn").click()
    p.locator(".pick").first.press("ArrowDown")
    expect(p.locator(".pick").nth(1)).to_be_focused()
    if small:
        expect(p.locator("#mobile")).to_be_hidden()
    else:
        expect(p.locator("#detail h3")).to_contain_text("DeltaHacks")
    p.locator(".pick").nth(1).press("Home")
    expect(p.locator(".pick").first).to_be_focused()
    if not small:
        expect(p.locator("#detail h3")).to_contain_text("Hack Canada")
    p.locator(".pick").first.blur()
    rest(2000)
    for i in (0, 1, 2):
        p.locator("#list .save").nth(i).click()
        rest(1100)
    expect(p.locator("#notice")).to_contain_text("clash")
    p.locator("#saved").click()
    if p.locator(".pick").count() < 3:
        past()
    expect(p.locator("#planExport")).to_contain_text("2 hackathons")
    rest()
    p.locator("#pin").select_option("delta13")
    expect(p.locator(".excluded")).to_contain_text("Hack Canada")
    capture("-saved")
    rest(2100)
    p.locator("#gap").select_option("168")
    expect(p.locator("#planExport")).to_contain_text("1 hackathon")
    expect(p.locator("#list")).to_contain_text("Too close")
    rest(2100)
    p.locator("#gap").select_option("48")
    expect(p.locator("#planExport")).to_contain_text("2 hackathons")
    rest()
    with p.expect_download() as download:
        p.locator("#planExport").click()
    calendar = download.value.path().read_bytes()
    assert calendar.count(b"BEGIN:VEVENT") == 2
    assert (
        b"Hack Canada" not in calendar
        and b"DeltaHacks" in calendar
        and b"McHacks" in calendar
    )
    assert b"DTEND;VALUE=DATE:20270111" in calendar
    with p.expect_download() as download:
        p.locator("#export").click()
    assert download.value.path().read_bytes().count(b"BEGIN:VEVENT") == 3
    rest()
    p.reload()
    expect(p.locator("#savedCount")).to_have_text("3")
    if not record:
        p.locator("#saved").click()
        if p.locator(".pick").count() < 3:
            past()
        expect(p.locator("#pin")).to_have_value("delta13")
        expect(p.locator("#gap")).to_have_value("48")
        expect(p.locator("#planExport")).to_contain_text("2 hackathons")
        p.locator("#browse").click()
    past()
    p.locator("#search").press_sequentially("montreal", delay=130 if record else 0)
    expect(p.locator(".pick")).to_have_count(2)
    rest()
    p.locator(".pick").filter(has_text="ConUHacks").click()
    scope = "#sheet" if small else "#detail"
    expect(p.locator(scope + " h3")).to_have_text("ConUHacks XI")
    expect(p.locator(scope + " a").first).to_have_attribute(
        "href", "https://www.conuhacks.io/"
    )
    rest()
    if small:
        capture("-detail")
        p.keyboard.press("Escape")
    if record:
        assert not errors, errors
        video = p.video
        p.close()
        video.path().rename(DOCS / "run.webm")
        return
    if not p.locator("#filters").is_visible():
        p.locator("#filtersBtn").click()
    p.locator("#clear").click()
    past()
    p.locator("#weeks button").nth(1).click()
    expect(p.locator(".pick")).to_have_count(2)
    p.locator("#region").select_option(label="Hamilton")
    expect(p.locator(".pick")).to_have_count(1)
    p.locator("#search").fill("unknown")
    expect(p.locator("#list .empty")).to_be_visible()
    p.locator("#clear").click()
    past()
    p.locator("#sort").select_option("az")
    p.locator("#mode").select_option("In person")
    if small:
        p.locator("#saved").click()
        if p.locator(".pick").count() < 3:
            past()
        p.locator(".pick").first.click()
        p.locator("#sheet button.save").click()
        expect(p.locator("#mobile")).to_be_hidden()
        expect(p.locator(".pick")).to_have_count(2)
        expect(p.locator("#notice")).to_be_empty()
    p.locator("#browse").click()
    p.locator("#search").fill("Toronto Hardware")
    expect(p.locator("#list .pick")).to_have_count(1)
    expect(p.locator("#list")).to_contain_text("MakeUofT")
    p.locator("#search").fill("no matches for this")
    p.locator("#list .empty button").click()
    p.locator('#application [data-value="possible"]').click()
    expect(p.locator("#list .pick")).to_have_count(2)
    for slug in ("illinois27", "makeuoft27"):
        p.locator(f'#list .save[data-id="{slug}"]').click()
    p.locator("#saved").click()
    expect(p.locator("#apply .applyPick")).to_have_count(2)
    with p.expect_download() as download:
        p.locator("#cutoffExport").click()
    deadlines = download.value.path().read_bytes()
    assert deadlines.count(b"BEGIN:VEVENT") == 3
    assert b"DTSTART;VALUE=DATE:20270115" in deadlines
    assert b"DTSTART;VALUE=DATE:20270129" in deadlines
    assert b"DTSTART:20270122T045900Z" in deadlines
    p.get_by_role("button", name="Applied: HackIllinois 2027").click()
    expect(p.locator("#apply .applyPick")).to_have_count(1)
    expect(p.locator("#apply")).to_contain_text("MakeUofT")
    expect(p.locator("#cutoffExport")).to_have_attribute(
        "href", "/cutoffs.ics?id=makeuoft27"
    )
    p.get_by_role("button", name="Skip: MakeUofT 2027").click()
    expect(p.locator("#cutoffExport")).to_be_hidden()
    expect(p.locator("#apply .applyPick")).to_have_count(0)
    expect(p.locator("#planExport")).to_be_visible()
    assert "makeuoft27" not in p.locator("#planExport").get_attribute("href")
    p.locator('#list [data-id="makeuoft27"] .pick').click()
    p.locator(scope + ' [data-mark="skipped"]').click()
    if small:
        p.keyboard.press("Escape")
    p.locator("#search").fill("Toronto Hardware")
    expect(p.locator("#planExport")).to_have_attribute(
        "href", "/saved.ics?id=makeuoft27"
    )
    if not small:
        expect(p.locator("#detail")).to_contain_text("MakeUofT")
    p.locator("#search").fill("no such hackathon")
    expect(p.locator("#planExport")).to_be_hidden()
    expect(p.locator("#detail")).to_be_hidden()
    p.locator("#list .empty button").click()
    p.reload()
    p.locator("#saved").click()
    expect(p.locator("#apply .applyPick")).to_have_count(1)
    p.locator('#list [data-id="illinois27"] .pick').click()
    expect(p.locator(scope)).to_contain_text("Regular")
    expect(p.locator(scope)).to_contain_text("Priority")
    p.locator(scope + ' [data-mark="applied"]').click()
    if small:
        p.keyboard.press("Escape")
    expect(p.locator("#apply .applyPick")).to_have_count(2)
    check()
    # Force one failed plan request. Saves and the unfiltered export must
    # survive, and trying again must restore the computed plan.
    p.route(
        "**/plan?*", lambda route: route.fulfill(status=200, body="invalid"), times=1
    )
    p.locator("#gap").select_option("24")
    expect(p.locator("#notice")).to_contain_text("Schedule unavailable")
    expect(p.locator("#export")).to_be_visible()
    expect(p.locator("#planExport")).to_be_hidden()
    p.locator("#retryPlan").click()
    expect(p.locator("#planExport")).to_be_visible()
    expect(p.locator("#notice")).to_be_empty()
    p.locator("#archive").click()
    check()
    if p.locator(".archiveRow").count():
        p.locator("#partial").check()
        expect(p.locator(".archiveRow")).to_have_count(3)
        p.locator("#partial").uncheck()
        p.locator("#lookup").fill("hackillinois")
        p.locator(".archiveRow button").click()
        expect(p.locator(".pick")).to_have_count(1)
        p.locator(".pick").first.click()
        expect(p.locator(scope)).to_contain_text("Jan 29")
        expect(p.locator(scope)).to_contain_text("2026")
        if small:
            p.keyboard.press("Escape")
    if p.locator("#projects").is_visible():
        p.locator("#projects").click()
        expect(p.locator("#matches")).to_have_text("244 projects")
        p.locator("#idea").fill("real time")
        expect(p.locator("#matches")).to_have_text("22 projects")
        p.locator("#matchMode").select_option("all")
        expect(p.locator("#matches")).to_have_text("14 projects")
        expect(p.locator("#hits mark").first).to_be_visible()
        check()
        p.locator("#next").click()
        expect(p.locator(".hit")).to_have_count(4)
        p.locator("#competition").select_option(index=1)
        expect(p.locator(".hit").first).to_be_visible()
        check()
        p.locator("#idea").fill("zzzznonexistent")
        expect(p.locator("#hits .empty")).to_be_visible()
        p.locator("#idea").fill("")
        expect(p.locator("#matches")).to_have_text("244 projects")
    assert not errors, errors
    print(width, "passed")
    p.close()


with sync_playwright() as engine:
    b = engine.chromium.launch(channel="chrome")
    for w, h in [(1440, 900), (390, 844), (375, 667), (320, 710), (1024, 780)]:
        journey(b, w, h)
    if "--record" in sys.argv:
        journey(b, 1440, 900, True)
    b.close()

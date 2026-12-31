"""Adaptive live browser acceptance for Haktwo across desktop and phone widths.

Exercises the worldwide catalog, local preference matching ("For you"), source
and direct application links, personal filters, weekend clash planning, cutoff
and attendance calendar exports, failed-request recovery, keyboard navigation,
pixel skyline artwork and layout bounds at 1440, 1024, 390, 375 and 320 px.

Run against a running server (`python3 app.py`) or let it spawn a temporary one:
    ../qa/bin/python tests/browser.py
    ../qa/bin/python tests/browser.py --capture
    ../qa/bin/python tests/browser.py --record
"""

import contextlib
import os
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
DEFAULT_ORIGIN = os.environ.get("HAKTWO_URL", "http://127.0.0.1:8790")
REVIEWED_IDS = {
    "hackcanada27",
    "delta13",
    "mc14",
    "tn6",
    "vision27",
    "conu11",
    "makeuoft27",
    "illinois27",
}
POSSIBLE_STATES = {"open", "before", "check", "upcoming"}


def server_reachable(origin):
    try:
        with urllib.request.urlopen(origin + "/features", timeout=1.0) as res:
            return res.status == 200
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


@contextlib.contextmanager
def ensure_origin():
    if "HAKTWO_URL" in os.environ or server_reachable(DEFAULT_ORIGIN):
        yield DEFAULT_ORIGIN
        return
    with tempfile.TemporaryDirectory() as tmp:
        db = Path(tmp) / "events.sqlite"
        cmd = [
            sys.executable,
            str(ROOT / "app.py"),
            "serve",
            "--db",
            str(db),
            "--catalog",
            str(ROOT / "catalog"),
            "--port",
            "0",
            "--as-of",
            "2026-12-28T12:00Z",
        ]
        # Copy bundled events.csv into temp DB first so custom --db has data.
        subprocess.run(
            [
                sys.executable,
                str(ROOT / "app.py"),
                "import",
                str(ROOT / "events.csv"),
                "--db",
                str(db),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        with subprocess.Popen(cmd, stdout=subprocess.PIPE, text=True) as proc:
            try:
                line = proc.stdout.readline().strip()
                assert line.startswith("http://127.0.0.1:"), (
                    f"Unexpected server output: {line!r}"
                )
                yield line
            finally:
                proc.terminate()
                proc.wait(timeout=5)


def verify_catalog_contract(rows):
    assert isinstance(rows, list) and len(rows) >= 8, (
        "Expected at least the reviewed 8 events"
    )
    by_id = {e["id"]: e for e in rows}
    missing = REVIEWED_IDS - set(by_id)
    assert not missing, f"Missing reviewed IDs: {sorted(missing)}"

    # Verify twice-checked TechNova Dec 6 cutoff is preserved.
    tn6_cutoffs = by_id["tn6"].get("cutoffs") or []
    assert tn6_cutoffs and tn6_cutoffs[0]["closes"] == "2026-12-06T23:59", tn6_cutoffs
    assert tn6_cutoffs[0]["zone"] == "America/Toronto", tn6_cutoffs

    # Verify no fabricated deadlines on unknown-cutoff reviewed listings.
    for slug in ("vision27", "conu11"):
        assert by_id[slug].get("cutoffs") == [], f"Unexpected cutoff on {slug}"
    delta_cutoffs = by_id["delta13"].get("cutoffs") or []
    assert all(not c.get("closes") for c in delta_cutoffs), delta_cutoffs

    # If v2 worldwide fields are active, validate every row's metadata and provenance.
    v2_api = "country" in rows[0]
    if v2_api:
        for row in rows:
            for key in ("country", "provider", "source", "applyUrl"):
                assert key in row and isinstance(row[key], str), (row["id"], key)
            assert row["source"].startswith("https://"), (row["id"], row["source"])
            assert row["url"].startswith("https://"), (row["id"], row["url"])
            if row["applyUrl"]:
                assert row["applyUrl"].startswith("https://"), (
                    row["id"],
                    row["applyUrl"],
                )
            if row["country"]:
                assert len(row["country"]) == 2 and row["country"].isupper(), (
                    row["id"],
                    row["country"],
                )
    return by_id, v2_api


def is_past(event, as_of_iso):
    now = datetime.fromisoformat(as_of_iso) if as_of_iso else datetime.now(UTC)
    return datetime.fromisoformat(event["endUTC"]) <= now


def bucket_of(event):
    state = (event.get("application") or {}).get("state", "unknown")
    return "possible" if state in POSSIBLE_STATES else state


def journey(b, origin, width, height, record=False):
    size = {"width": width, "height": height}
    opts = {"record_video_dir": DOCS, "record_video_size": size} if record else {}
    p = b.new_page(viewport=size, **opts)
    errors = []
    unexpected_requests = []
    allowed_host = urlsplit(origin).netloc

    p.on("pageerror", lambda err: errors.append(str(err)))
    p.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

    def on_request(req):
        if req.url.startswith("data:"):
            return
        parsed = urlsplit(req.url)
        if parsed.netloc != allowed_host:
            unexpected_requests.append(req.url)
        if req.method not in ("GET", "HEAD") and not parsed.path.startswith(
            "/projects"
        ):
            unexpected_requests.append(f"{req.method} {req.url}")

    p.on("request", on_request)
    p.goto(origin)
    p.wait_for_selector("#weeks button")

    catalog_rows = p.request.get(origin + "/events").json()
    by_id, v2_api = verify_catalog_contract(catalog_rows)
    as_of_iso = (catalog_rows[0].get("application") or {}).get("asOf")
    v2_ui = p.locator("#forYou").count() > 0

    small = width <= 1020
    name = "mobile" if small else "desktop"
    scope = "#sheet" if small else "#detail"

    def check_bounds():
        overflow = p.evaluate(
            """() => ({
                docOverflow: document.documentElement.scrollWidth - window.innerWidth,
                dialogOverflow: (() => {
                    const d = document.getElementById('mobile');
                    if (!d || !d.open) return 0;
                    return d.getBoundingClientRect().width - window.innerWidth;
                })()
            })"""
        )
        assert overflow["docOverflow"] <= 0, (
            f"Horizontal overflow at {width}px: {overflow}"
        )
        assert overflow["dialogOverflow"] <= 0.5, (
            f"Dialog overflow at {width}px: {overflow}"
        )

    def set_filters_open(want_open):
        is_open = p.locator("#filters").is_visible()
        if is_open != want_open:
            p.locator("#filtersBtn").click()
        expect(p.locator("#filtersBtn")).to_have_attribute(
            "aria-expanded", "true" if want_open else "false"
        )

    def ensure_reviewed_active():
        if any(is_past(by_id[slug], as_of_iso) for slug in REVIEWED_IDS):
            if (
                not p.locator("#past").is_Checked()
                if hasattr(p.locator("#past"), "is_Checked")
                else not p.locator("#past").is_checked()
            ):
                was_open = p.locator("#filters").is_visible()
                set_filters_open(True)
                p.locator("#past").check()
                if not was_open:
                    set_filters_open(False)

    def active_rows():
        include_past = p.evaluate("document.getElementById('past').checked")
        return [e for e in catalog_rows if include_past or not is_past(e, as_of_iso)]

    def save_by_id(slug):
        btn = p.locator(f'#list .save[data-id="{slug}"]')
        if btn.count() == 0:
            prev = p.locator("#search").input_value()
            p.locator("#search").fill(by_id[slug]["title"])
            expect(btn).to_have_count(1)
            btn.click()
            p.locator("#search").fill(prev)
        else:
            btn.click()

    def rest(ms=1500):
        if record:
            p.wait_for_timeout(ms)

    def capture(label):
        check_bounds()
        if width in (1440, 390) and "--capture" in sys.argv:
            p.wait_for_timeout(320)
            p.screenshot(path=DOCS / (name + label + ".png"))

    ensure_reviewed_active()
    live = active_rows()
    if v2_ui:
        expect(p.locator("#result")).to_have_text(
            f"{len(live)} hackathon" + ("" if len(live) == 1 else "s")
        )
        initial_rows = p.locator("#list .pick").count()
        assert 1 <= initial_rows <= 40, f"Unexpected initial row count: {initial_rows}"
    else:
        expect(p.locator("#list .pick")).to_have_count(len(live))

    # Upcoming deadlines sort ahead of unknown/closed listings by default.
    possible_live = [e for e in live if bucket_of(e) == "possible"]
    assert len(possible_live) >= 2, (
        "Expected at least HackIllinois and MakeUofT upcoming"
    )
    first_title = p.locator("#list .pick strong").first.inner_text()
    assert any(e["title"] == first_title for e in possible_live), (
        f"Expected an upcoming-deadline event first, got {first_title!r}"
    )

    # Verify c245414 aesthetic baseline: warm paper, red period, skyline artwork, desktop red selection bar.
    if v2_ui:
        visual = p.evaluate(
            """(isSmall) => {
                const bodyBg = getComputedStyle(document.body).backgroundColor;
                const dot = getComputedStyle(document.getElementById('headline'), '::after');
                const selectedRow = document.querySelector('#list .row.selected');
                const rowShadow = selectedRow ? getComputedStyle(selectedRow).boxShadow : '';
                const canvas = isSmall
                    ? document.querySelector('#list .thumbnail canvas.print')
                    : document.querySelector('#detail canvas.print');
                let painted = false;
                if (canvas && canvas.width === 240 && canvas.height === 101) {
                    const data = canvas.getContext('2d').getImageData(0, 0, 240, 101).data;
                    const colors = new Set();
                    for (let i = 0; i < data.length; i += 64) {
                        if (data[i + 3] > 0) colors.add(`${data[i]},${data[i+1]},${data[i+2]}`);
                    }
                    painted = colors.size >= 4;
                }
                return {
                    bodyBg,
                    dotContent: dot.content,
                    dotColor: dot.color,
                    rowShadow,
                    painted,
                    canvasSize: canvas ? [canvas.width, canvas.height] : null,
                };
            }""",
            small,
        )
        assert visual["bodyBg"] != "rgb(255, 255, 255)", (
            f"Expected warm paper bg: {visual}"
        )
        assert "." in visual["dotContent"], (
            f"Missing signature red period on h1: {visual}"
        )
        assert visual["dotColor"] == "rgb(198, 54, 27)", (
            f"Expected red period accent: {visual}"
        )
        assert visual["painted"], (
            f"Expected painted 240x101 pixel skyline canvas: {visual}"
        )
        if not small:
            assert "198, 54, 27" in visual["rowShadow"], (
                f"Missing red selection bar: {visual}"
            )

    capture("")

    # Keyboard navigation & date sort.
    set_filters_open(True)
    p.locator("#sort").select_option("date")
    set_filters_open(False)

    first_row_title = p.locator("#list .pick strong").nth(0).inner_text()
    second_row_title = p.locator("#list .pick strong").nth(1).inner_text()
    p.locator("#list .pick").first.focus()
    p.locator("#list .pick").first.press("ArrowDown")
    expect(p.locator("#list .pick").nth(1)).to_be_focused()
    if small:
        expect(p.locator("#mobile")).to_be_hidden()
    else:
        expect(p.locator("#detail h3")).to_have_text(second_row_title)
        expect(p.locator("#list .pick").nth(1)).to_have_attribute(
            "aria-expanded", "true"
        )

    p.locator("#list .pick").nth(1).press("Home")
    expect(p.locator("#list .pick").first).to_be_focused()
    if not small:
        expect(p.locator("#detail h3")).to_have_text(first_row_title)
    p.locator("#list .pick").first.blur()

    # Slash shortcut focuses search input.
    p.keyboard.press("/")
    expect(p.locator("#search")).to_be_focused()
    p.locator("#search").blur()

    rest(1500)
    for slug in ("hackcanada27", "delta13", "mc14"):
        save_by_id(slug)
        rest(900)
    expect(p.locator("#notice")).to_contain_text("clash")
    expect(p.locator("#savedCount")).to_have_text("3")

    # Saved view & weekend clash planning.
    p.locator("#saved").click()
    ensure_reviewed_active()
    expect(p.locator("#list .pick")).to_have_count(3)
    expect(p.locator("#planExport")).to_contain_text("2 hackathons")
    rest()
    p.locator("#pin").select_option("delta13")
    expect(p.locator(".excluded")).to_contain_text("Hack Canada")
    capture("-saved")
    rest(1800)

    p.locator("#gap").select_option("168")
    expect(p.locator("#planExport")).to_contain_text("1 hackathon")
    expect(p.locator("#list")).to_contain_text("Too close")
    rest(1800)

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

    # Reload preserves saves, pin and travel buffer.
    p.reload()
    p.wait_for_selector("#weeks button")
    expect(p.locator("#savedCount")).to_have_text("3")
    if not record:
        p.locator("#saved").click()
        ensure_reviewed_active()
        expect(p.locator("#pin")).to_have_value("delta13")
        expect(p.locator("#gap")).to_have_value("48")
        expect(p.locator("#planExport")).to_contain_text("2 hackathons")
        p.locator("#browse").click()

    # Personalization ("For you") ranking, match explanation, persistence and clear.
    if v2_ui and not record:
        ensure_reviewed_active()
        api_ok = p.evaluate(
            """() => {
                const m = window.HaktwoMatch;
                if (!m) return false;
                const empty = m.load();
                const bad = m.save({ availableFrom: '2027-02-10', availableUntil: '2027-02-01' });
                const fitOk = typeof m.fit !== 'function' || m.fit({}, empty).roi === '';
                return !m.active(empty) && bad === false && fitOk;
            }"""
        )
        assert api_ok, "window.HaktwoMatch contract check failed"

        expect(p.locator("#forYou")).to_be_visible()
        p.locator("#forYou").click()
        expect(p.locator("#prefs")).to_be_visible()
        expect(p.locator("#forYou")).to_have_attribute("aria-expanded", "true")

        p.locator("#prefCountry").select_option("CA")
        p.locator("#prefStage").select_option("university")
        p.locator("#prefCity").fill("Toronto")
        p.locator("#prefMode").select_option("In person")
        p.locator("#prefInterests").fill("Hardware, AI")
        has_kit = p.locator("#kitName").count() > 0
        if has_kit:
            p.locator("#kitName").fill("Ada Lovelace")
        p.get_by_role("button", name="Save profile", exact=True).click()

        expect(p.locator("#profileSavedNote")).to_contain_text("Saved")
        p.locator("#profileBack").press("Enter")
        expect(p.locator("#prefs")).to_be_hidden()
        expect(p.locator("#forYou")).to_be_focused()
        expect(p.locator("#forYou")).to_contain_text("Toronto")
        expect(p.locator("#sort")).to_have_value("match")
        # MakeUofT 2027 matches CA + Toronto + In person + Hardware and is open.
        expect(p.locator("#list .pick strong").first).to_have_text("MakeUofT 2027")
        expect(p.locator("#list .row").first).to_contain_text("Toronto")

        p.locator('#list [data-id="makeuoft27"] .pick').click()
        expect(p.locator(scope)).to_contain_text("Hardware")
        expect(p.locator(scope)).to_contain_text("Toronto")
        if has_kit:
            copy_btn = p.locator(scope + ' .kit button[aria-label="Copy Name"]')
            expect(copy_btn).to_be_visible()
            copy_btn.click()
            expect(p.locator(scope + " .kit")).to_contain_text("Copied")
        if small:
            p.keyboard.press("Escape")
            expect(p.locator("#mobile")).to_be_hidden()

        # Saved decisions must remain completely independent of preference ranking.
        expect(p.locator("#savedCount")).to_have_text("3")
        p.reload()
        p.wait_for_selector("#weeks button")
        expect(p.locator("#sort")).to_have_value("match")
        expect(p.locator("#forYou")).to_contain_text("Toronto")
        expect(p.locator("#savedCount")).to_have_text("3")

        # Edit and clear preferences (and application kit if present).
        p.locator("#forYou").click()
        if has_kit and p.locator("#kitClear").is_visible():
            p.locator("#kitClear").click()
            p.locator("#kitClear").click()
            expect(p.locator("#kitName")).to_have_value("")
        p.locator("#prefClear").click()
        p.locator("#profileBack").click()
        expect(p.locator("#forYou")).not_to_contain_text("Toronto")
        expect(p.locator("#sort")).to_have_value("cutoff")
        expect(p.locator("#savedCount")).to_have_text("3")

    # Search, external link safety and mobile detail capture.
    ensure_reviewed_active()
    p.locator("#search").press_sequentially("montreal", delay=120 if record else 0)
    expect(p.locator("#list")).to_contain_text("ConUHacks XI")
    expect(p.locator("#list")).to_contain_text("McHacks 14")
    rest()
    p.locator("#list .pick").filter(has_text="ConUHacks").click()
    expect(p.locator(scope + " h3")).to_have_text("ConUHacks XI")
    conu = by_id["conu11"]
    if v2_ui and conu.get("applyUrl"):
        cta_link = p.locator(scope + " .actions a.cta")
        expect(cta_link).to_have_attribute("href", conu["applyUrl"])
        expect(cta_link).to_contain_text("Apply on register.conuhacks.io")
        expect(cta_link).to_have_attribute("rel", "noopener noreferrer")
        site_link = p.locator(scope + " .actions .links a").first
        expect(site_link).to_have_attribute("href", "https://www.conuhacks.io/")
        expect(site_link).to_have_attribute("rel", "noopener noreferrer")
    else:
        cta_link = (
            p.locator(scope + " .actions a.cta")
            if v2_ui
            else p.locator(scope + " a").first
        )
        expect(cta_link).to_have_attribute("href", "https://www.conuhacks.io/")
        expect(cta_link).to_have_attribute("rel", "noopener noreferrer")
        expect(cta_link).to_have_attribute("target", "_blank")
    expect(p.locator(scope)).to_contain_text("2026-12-28")
    rest()
    if small:
        capture("-detail")
        p.keyboard.press("Escape")
        expect(p.locator("#mobile")).to_be_hidden()

    if record:
        assert not errors, errors
        assert not unexpected_requests, unexpected_requests
        video = p.video
        p.close()
        video.path().rename(DOCS / "run.webm")
        return

    # Personal & worldwide filters: country, city, topic, format, provider, week strip & pagination.
    set_filters_open(True)
    p.locator("#clear").click()
    ensure_reviewed_active()
    live = active_rows()

    if v2_ui and p.locator("#more").is_visible():
        before_more = p.locator("#list .pick").count()
        p.locator("#moreBtn").click()
        assert p.locator("#list .pick").count() > before_more
        if p.locator("#list .row.group .pick").count():
            grp = p.locator("#list .row.group .pick").first
            grp.click()
            expect(grp).to_have_attribute("aria-expanded", "true")
            assert p.locator("#list .row.hub").count() > 1
        p.locator("#clear").click()
        ensure_reviewed_active()

    if v2_ui:
        if p.locator('#country option[value="CA"]').count():
            p.locator("#country").select_option("CA")
            ca_count = sum(1 for e in live if e.get("country") == "CA")
            expect(p.locator("#result")).to_have_text(
                f"{ca_count} hackathon" + ("" if ca_count == 1 else "s")
            )
        p.locator("#region").select_option("Hamilton")
        hamilton_ca = [
            e
            for e in live
            if e["city"] == "Hamilton" and (not v2_api or e.get("country") == "CA")
        ]
        expect(p.locator("#list .pick")).to_have_count(len(hamilton_ca))
        expect(p.locator("#list")).to_contain_text("DeltaHacks 13")

        p.locator("#clear").click()
        ensure_reviewed_active()
        p.locator("#topic").select_option("Hardware")
        expect(p.locator("#list")).to_contain_text("MakeUofT 2027")

        p.locator("#topic").select_option("")
        provider_options = p.evaluate(
            "Array.from(document.getElementById('provider').options).slice(1).map(o => o.value)"
        )
        if len(provider_options) > 1:
            p.locator("#provider").select_option(provider_options[0])
            assert p.locator("#list .pick").count() >= 1
    else:
        p.locator("#weeks button").nth(1).click()
        p.locator("#region").select_option(label="Hamilton")
        expect(p.locator("#list .pick")).to_have_count(1)

    # Week strip filter & empty state reset.
    p.locator("#clear").click()
    ensure_reviewed_active()
    p.locator("#weeks button").nth(1).click()
    expect(p.locator("#weeks button").nth(1)).to_have_attribute("aria-pressed", "true")
    p.locator("#search").fill("zzzz-no-such-event-anywhere")
    expect(p.locator("#list .empty")).to_be_visible()
    p.locator("#list .empty button").click()
    ensure_reviewed_active()

    p.locator("#sort").select_option("az")
    p.locator("#mode").select_option("In person")
    expect(p.locator("#list .pick").first).to_be_visible()
    p.locator("#mode").select_option("")
    p.locator("#sort").select_option("cutoff")
    set_filters_open(False)

    # Direct applyUrl labeling check if any active event supplies an external applyUrl.
    if v2_api and v2_ui:
        with_apply = [
            e
            for e in live
            if e.get("applyUrl")
            and (e.get("application") or {}).get("state") not in ("closed", "upcoming")
        ]
        if with_apply:
            target = with_apply[0]
            p.locator("#search").fill(target["title"])
            p.locator(f'#list [data-id="{target["id"]}"] .pick').click()
            apply_cta = p.locator(scope + " .actions a.cta")
            expect(apply_cta).to_have_attribute("href", target["applyUrl"])
            apply_host = urlsplit(target["applyUrl"]).hostname.removeprefix("www.")
            site_host = urlsplit(target["url"]).hostname.removeprefix("www.")
            if apply_host != site_host:
                expect(apply_cta).to_contain_text(f"Apply on {apply_host}")
            else:
                expect(apply_cta).to_contain_text("Apply")
            if small:
                p.keyboard.press("Escape")
            p.locator("#search").fill("")

    # Mobile sheet unsave flow.
    if small:
        p.locator("#saved").click()
        ensure_reviewed_active()
        p.locator("#list .pick").first.click()
        p.locator("#sheet button.save").click()
        expect(p.locator("#mobile")).to_be_hidden()
        expect(p.locator("#list .pick")).to_have_count(2)
        expect(p.locator("#notice")).to_be_empty()

    # Multi-field search & application cutoff filter + reminders queue + multiple windows.
    p.locator("#browse").click()
    ensure_reviewed_active()
    p.locator("#search").fill("Toronto Hardware")
    expect(p.locator("#list")).to_contain_text("MakeUofT 2027")
    p.locator("#search").fill("no matches for this query")
    p.locator("#list .empty button").click()
    ensure_reviewed_active()

    if not p.locator('#application [data-value="possible"]').is_visible():
        set_filters_open(True)
    p.locator('#application [data-value="possible"]').click()
    if p.locator("#filters").is_visible():
        set_filters_open(False)

    for slug in ("illinois27", "makeuoft27"):
        save_by_id(slug)

    p.locator("#saved").click()
    ensure_reviewed_active()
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
    ensure_reviewed_active()

    p.reload()
    p.wait_for_selector("#weeks button")
    p.locator("#saved").click()
    ensure_reviewed_active()
    expect(p.locator("#apply .applyPick")).to_have_count(1)

    p.locator('#list [data-id="illinois27"] .pick').click()
    expect(p.locator(scope)).to_contain_text("Regular")
    expect(p.locator(scope)).to_contain_text("Priority")
    p.locator(scope + ' [data-mark="applied"]').click()
    if small:
        p.keyboard.press("Escape")
    expect(p.locator("#apply .applyPick")).to_have_count(2)
    check_bounds()

    # Force one failed /plan request: saves and unfiltered export must survive, retry restores plan.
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

    # Sources tab: worldwide provider health + optional historical public sheet.
    p.locator("#archive").click()
    check_bounds()
    if v2_ui:
        expect(p.locator("#providerCount")).not_to_be_empty()
        expect(p.locator(".providerRow").first).to_be_visible()
    if p.locator(".archiveRow").count():
        p.locator("#partial").check()
        expect(p.locator(".archiveRow")).to_have_count(3)
        p.locator("#partial").uncheck()
        p.locator("#lookup").fill("hackillinois")
        p.locator(".archiveRow button").click()
        expect(p.locator("#list .pick")).to_have_count(1)
        p.locator("#list .pick").first.click()
        expect(p.locator(scope)).to_contain_text("Jan 29")
        expect(p.locator(scope)).to_contain_text("2026")
        if small:
            p.keyboard.press("Escape")

    # Optional private Past Projects archive check when enabled.
    if p.locator("#projects").is_visible():
        p.locator("#projects").click()
        expect(p.locator("#matches")).to_have_text("244 projects")
        p.locator("#idea").fill("real time")
        expect(p.locator("#matches")).to_have_text("22 projects")
        p.locator("#matchMode").select_option("all")
        expect(p.locator("#matches")).to_have_text("14 projects")
        expect(p.locator("#hits mark").first).to_be_visible()
        check_bounds()
        p.locator("#next").click()
        expect(p.locator(".hit")).to_have_count(4)
        p.locator("#competition").select_option(index=1)
        expect(p.locator(".hit").first).to_be_visible()
        check_bounds()
        p.locator("#idea").fill("zzzznonexistent")
        expect(p.locator("#hits .empty")).to_be_visible()
        p.locator("#idea").fill("")
        expect(p.locator("#matches")).to_have_text("244 projects")

    assert not errors, f"Console/page errors at {width}px: {errors}"
    assert not unexpected_requests, (
        f"Unexpected network writes/origins: {unexpected_requests}"
    )
    print(width, "passed")
    p.close()


if __name__ == "__main__":
    with ensure_origin() as live_origin, sync_playwright() as engine:
        browser = engine.chromium.launch(channel="chrome")
        try:
            for w, h in [(1440, 900), (390, 844), (375, 667), (320, 710), (1024, 780)]:
                journey(browser, live_origin, w, h)
            if "--record" in sys.argv:
                journey(browser, live_origin, 1440, 900, True)
        finally:
            browser.close()

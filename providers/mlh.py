"""Upcoming and ongoing hackathons from Major League Hacking's public schedules.

Reads the structured data MLH embeds in its season and Hack Days pages. Only
names, dates, places and links are kept: no logos, artwork or descriptions.
MLH's terms allow personal, non-commercial use: https://www.mlh.com/terms
"""

import hashlib
import json
import logging
import re
import time
from datetime import UTC, date, datetime
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from urllib.robotparser import RobotFileParser
from zoneinfo import TZPATH, ZoneInfo

import events

SITE = "https://www.mlh.com"
AGENT = "HaktwoBot/0.1 (local hackathon finder)"
# /events redirects to the current season, so no year is written down here.
DIRECTORIES = (
    ("season", SITE + "/events", r"/seasons/\d{4}/events/?"),
    ("hackday", SITE + "/programs/hack-days/events", r"/programs/hack-days/events/?"),
)
COMPONENTS = {"SeasonEvents/Index", "ProgramEvents/Index"}
TIMEOUT = 20
MAX_BYTES = 2_000_000
MAX_PAGES = 10
MAX_EVENTS = 600
DELAY = 1.0

MODES = {
    "physical": "In person",
    "digital": "Online",
    "hybrid": "Hybrid",
    "hybrid_physical": "Hybrid",
    "hybrid_digital": "Hybrid",
}
LIVE = {"pending", "in_progress"}
OVER = {"ended", "cancelled", "canceled"}
MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split()


def _table(text):
    """'ON Ontario|QC Quebec' -> both spellings, casefolded, to the code."""
    out = {}
    for item in text.split("|"):
        code, name = item.split(" ", 1)
        out[code.casefold()] = out[name.casefold()] = code
    return out


US = _table(
    "AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|"
    "CT Connecticut|DE Delaware|DC District of Columbia|FL Florida|GA Georgia|"
    "HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|"
    "LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|"
    "MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|"
    "NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|"
    "OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|"
    "SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|"
    "VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming"
)
CA = _table(
    "AB Alberta|BC British Columbia|MB Manitoba|NB New Brunswick|"
    "NL Newfoundland and Labrador|NS Nova Scotia|NT Northwest Territories|"
    "NU Nunavut|ON Ontario|PE Prince Edward Island|QC Quebec|SK Saskatchewan|"
    "YT Yukon"
)
# The predominant zone of each state. MLH publishes no zone of its own.
US_ZONES = {
    code: zone
    for zone, codes in {
        "America/New_York": "CT DE DC FL GA KY ME MD MA NH NJ NY NC OH PA RI SC VT VA WV",
        "America/Detroit": "MI",
        "America/Indiana/Indianapolis": "IN",
        "America/Chicago": "AL AR IL IA KS LA MN MS MO NE ND OK SD TN TX WI",
        "America/Denver": "CO MT NM UT WY",
        "America/Boise": "ID",
        "America/Phoenix": "AZ",
        "America/Los_Angeles": "CA NV OR WA",
        "America/Anchorage": "AK",
        "Pacific/Honolulu": "HI",
    }.items()
    for code in codes.split()
}
CA_ZONES = {
    "AB": "America/Edmonton",
    "BC": "America/Vancouver",
    "MB": "America/Winnipeg",
    "NB": "America/Moncton",
    "NL": "America/St_Johns",
    "NS": "America/Halifax",
    "NT": "America/Edmonton",
    "NU": "America/Iqaluit",
    "ON": "America/Toronto",
    "PE": "America/Halifax",
    "QC": "America/Toronto",
    "SK": "America/Regina",
    "YT": "America/Whitehorse",
}
CITY_ZONES = {
    ("US", "TX", "el paso"): "America/Denver",
    ("US", "FL", "pensacola"): "America/Chicago",
    ("US", "TN", "knoxville"): "America/New_York",
    ("US", "TN", "chattanooga"): "America/New_York",
    ("US", "IN", "evansville"): "America/Chicago",
    ("US", "IN", "gary"): "America/Chicago",
    ("US", "KY", "bowling green"): "America/Chicago",
}
# Countries with several zones but one where most people live.
MAIN_ZONES = {
    "AR": "America/Argentina/Buenos_Aires",
    "BR": "America/Sao_Paulo",
    "CL": "America/Santiago",
    "CN": "Asia/Shanghai",
    "CY": "Asia/Nicosia",
    "DE": "Europe/Berlin",
    "EC": "America/Guayaquil",
    "ES": "Europe/Madrid",
    "MX": "America/Mexico_City",
    "MY": "Asia/Kuala_Lumpur",
    "NZ": "Pacific/Auckland",
    "PT": "Europe/Lisbon",
    "UA": "Europe/Kyiv",
}
REGION_ZONES = {
    ("AU", "new south wales"): "Australia/Sydney",
    ("AU", "victoria"): "Australia/Melbourne",
    ("AU", "queensland"): "Australia/Brisbane",
    ("AU", "south australia"): "Australia/Adelaide",
    ("AU", "western australia"): "Australia/Perth",
    ("AU", "tasmania"): "Australia/Hobart",
    ("BR", "amazonas"): "America/Manaus",
    ("ES", "las palmas"): "Atlantic/Canary",
    ("ES", "santa cruz de tenerife"): "Atlantic/Canary",
    ("MX", "baja california"): "America/Tijuana",
    ("MX", "quintana roo"): "America/Cancun",
    ("MX", "sonora"): "America/Hermosillo",
    ("CD", "kinshasa"): "Africa/Kinshasa",
    ("CD", "haut katanga"): "Africa/Lubumbashi",
    ("CD", "haut-katanga"): "Africa/Lubumbashi",
}


class Skip(ValueError):
    """One listing that cannot be trusted. `drift` means it may be our fault."""

    def __init__(self, reason, drift=True):
        super().__init__(reason)
        self.drift = drift


@lru_cache(maxsize=1)
def single_zones():
    """Countries the system's zone.tab gives exactly one zone."""
    for root in TZPATH:
        table = Path(root, "zone.tab")
        if table.is_file():
            found = {}
            for line in table.read_text(encoding="utf-8").splitlines():
                if line and not line.startswith("#"):
                    country, _, zone = line.split("\t")[:3]
                    found.setdefault(country, []).append(zone)
            return {c: z[0] for c, z in found.items() if len(z) == 1}
    raise ValueError("The system time zone table is missing")


def place_zone(country, region, city):
    if country == "US":
        zone = CITY_ZONES.get((country, region, city.casefold())) or US_ZONES.get(
            region
        )
    elif country == "CA":
        zone = CA_ZONES.get(region)
    else:
        zone = (
            REGION_ZONES.get((country, region.casefold()))
            or MAIN_ZONES.get(country)
            or single_zones().get(country)
        )
    if not zone:
        raise Skip("no unambiguous time zone", drift=False)
    return zone


def tidy(value):
    text = " ".join(str(value or "").split())
    # Organizers type these by hand. Fix only all-lower and all-upper words.
    return (
        text.title() if len(text) > 3 and (text.islower() or text.isupper()) else text
    )


def published_dates(raw):
    """The calendar days MLH displays, with the year taken from the timestamps.

    The timestamps themselves are often placeholders, so converting them to a
    local zone would move some events by a day.
    """
    shown = re.fullmatch(
        r"([A-Z]{3}) (\d{1,2})(?: - (?:([A-Z]{3}) )?(\d{1,2}))?",
        str(raw.get("dateRange", "")).strip().upper(),
    )
    if not shown:
        raise Skip("unreadable date range")
    month, first, last_month, last = shown.groups()

    def near(name, number, stamp):
        stamp = datetime.fromisoformat(stamp).astimezone(UTC).date()
        choices = []
        for year in (stamp.year - 1, stamp.year, stamp.year + 1):
            try:
                choices.append(date(year, MONTHS.index(name) + 1, int(number)))
            except ValueError:
                pass
        best = min(choices, key=lambda d: abs(d - stamp), default=None)
        if best is None or abs((best - stamp).days) > 1:
            raise Skip("published dates disagree with timestamps")
        return best

    try:
        start = near(month, first, raw["startsAt"])
        end = near(last_month or month, last, raw["endsAt"]) if last else start
    except Skip:
        raise
    except (KeyError, TypeError, ValueError) as err:
        raise Skip("unreadable timestamps") from err
    if not 0 <= (end - start).days <= 60:
        raise Skip("implausible date range")
    return start, end


def web_link(value):
    value = str(value or "").strip()
    try:
        events.public_url(value)
    except ValueError:
        return ""
    return value if "." in urlsplit(value).hostname and len(value) <= 350 else ""


def event_id(slug):
    name = "mlh-" + re.sub(r"[^a-z0-9]+", "-", slug.lower()).strip("-")
    if len(name) <= 60:
        return name
    return name[:51].rstrip("-") + "-" + hashlib.sha256(slug.encode()).hexdigest()[:8]


def normalize_event(raw, series, today=None, now=None):
    """One listing as a catalog row, or Skip."""
    now = now or datetime.now(UTC)
    status = raw.get("status")
    if status in OVER:
        raise Skip("over or cancelled", drift=False)
    if status not in LIVE:
        raise Skip(f"unknown status {status!r}")
    slug = str(raw.get("slug") or "")
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,200}", slug):
        raise Skip("unusable slug")
    title = " ".join(str(raw.get("name") or "").split())
    mode = MODES.get(raw.get("formatType"))
    if not title or not mode:
        raise Skip("missing name or unknown format")
    start, end = published_dates(raw)
    years = {int(y) for y in re.findall(r"(?<!\d)20\d\d(?!\d)", title)}
    if years and not years & {start.year, end.year}:
        raise Skip("title names another edition", drift=False)

    if mode == "Online":
        # MLH fills online venues with placeholders such as country US.
        country, city, region, zone = "", "Online", "Online", "UTC"
    else:
        address = raw.get("venueAddress") or {}
        country = str(address.get("country") or "").strip().upper()
        if not re.fullmatch(r"[A-Z]{2}", country):
            raise Skip("no venue country")
        # Some organizers type a whole address into the city field.
        city = tidy(str(address.get("city") or "").split(",")[0])
        region = tidy(address.get("state"))
        codes = {"US": US, "CA": CA}.get(country, {})
        region = codes.get(region.casefold(), region) or country
        if not city:
            raise Skip("no venue city")
        zone = place_zone(country, region, city)
    if end < (today or now.astimezone(ZoneInfo(zone)).date()):
        raise Skip("over or cancelled", drift=False)

    custom = raw.get("customFields") or {}
    focus = ", ".join(custom.get("hackathon_focus") or [])
    tags = ", ".join(custom.get("underserved_types") or [])
    listing = f"{SITE}/events/{slug}"
    row = {
        "id": event_id(slug),
        "title": title,
        "start": start.isoformat(),
        "end": end.isoformat(),
        "zone": zone,
        "city": city,
        "region": region,
        "mode": mode,
        "topic": focus or ("Hack Day" if series == "hackday" else "General"),
        "venue": "",
        "url": web_link(raw.get("websiteUrl")) or listing,
        "checked": now.astimezone(UTC).date().isoformat(),
        "eligibility": f"MLH listing tags: {tags}" if tags else "",
        "cutoffs": [],
        "country": country,
        "source": listing,
        "provider": "MLH",
        "applyUrl": "",
    }
    try:
        events.validate({k: row[k] for k in events.FIELDS})
    except ValueError as err:
        raise Skip(f"catalog rejects it: {err}") from err
    return row


def parse_page(text):
    """Return (upcoming listings, current page, next page or None)."""
    found = re.search(
        r'<script data-page="app" type="application/json">(.*?)</script>', text, re.S
    )
    if not found:
        raise ValueError("MLH page data is missing")
    try:
        data = json.loads(found[1])
        listings = data["props"]["upcomingEvents"]
        paging = data["scrollProps"]["upcomingEvents"]
        current, following = paging["currentPage"], paging["nextPage"]
        component = data["component"]
    except (KeyError, TypeError, json.JSONDecodeError) as err:
        raise ValueError("MLH page shape changed") from err
    if component not in COMPONENTS or not isinstance(listings, list):
        raise ValueError("MLH page shape changed")
    if not all(isinstance(e, dict) and e.get("id") for e in listings):
        raise ValueError("MLH listing shape changed")
    return listings, current, following


def get(url):
    """One bounded request. Returns (final URL, content type, text)."""
    request = Request(url, headers={"User-Agent": AGENT})
    with urlopen(request, timeout=TIMEOUT) as response:
        final = response.geturl()
        kind = response.headers.get_content_type()
        body = response.read(MAX_BYTES + 1)
    if len(body) > MAX_BYTES:
        raise ValueError("MLH response too large")
    return final, kind, body.decode("utf-8")


def listings(fetcher=get, sleep=time.sleep):
    """Every upcoming listing as {(series, MLH id): raw}."""
    robots = RobotFileParser()

    def request(url, kind):
        final, got, text = fetcher(url)
        parts = urlsplit(final)
        if parts.scheme != "https" or parts.netloc != "www.mlh.com" or got != kind:
            raise ValueError(f"Unexpected response for {url}")
        return parts, text

    def page(url):
        if not robots.can_fetch(AGENT, url):
            raise ValueError(f"robots.txt disallows {url}")
        sleep(DELAY)
        return request(url, "text/html")

    robots.parse(request(SITE + "/robots.txt", "text/plain")[1].splitlines())
    found = {}
    for series, start, path in DIRECTORIES:
        parts, text = page(start)
        if not re.fullmatch(path, parts.path):
            raise ValueError(f"{start} moved to {parts.path}")
        base = SITE + parts.path
        number = 1
        while True:
            batch, current, following = parse_page(text)
            if current != number:
                raise ValueError("MLH pagination changed")
            for raw in batch:
                found.setdefault((series, raw["id"]), raw)
            if len(found) > MAX_EVENTS:
                raise ValueError("Too many MLH listings")
            if following is None:
                break
            if following != number + 1 or following > MAX_PAGES:
                raise ValueError("MLH pagination changed or too long")
            number = following
            text = page(f"{base}?upcoming_page={number}")[1]
    return found


def normalize(found, today=None, now=None):
    """Return (rows, skipped), skipped being (title, reason, drift) tuples."""
    rows, skipped, seen = [], [], set()
    for (series, _), raw in found.items():
        try:
            row = normalize_event(raw, series, today, now)
        except Skip as err:
            skipped.append((str(raw.get("name")), str(err), err.drift))
            continue
        key = events.validate({k: row[k] for k in events.FIELDS})["key"]
        if row["id"] in seen or key in seen:
            skipped.append((row["title"], "duplicate listing", False))
            continue
        seen |= {row["id"], key}
        rows.append(row)
    return sorted(rows, key=lambda r: (r["start"], r["id"])), skipped


def fetch(fetcher=get, sleep=time.sleep, now=None):
    """Live catalog rows. Raises instead of returning a doubtful partial list."""
    found = listings(fetcher, sleep)
    rows, skipped = normalize(found, now=now)
    for title, reason, _ in skipped:
        logging.getLogger(__name__).warning("Skipped %r: %s", title, reason)
    broken = sum(drift for *_, drift in skipped)
    if not rows or broken > max(3, len(found) // 10):
        raise ValueError(f"MLH data looks wrong: {len(rows)} usable, {broken} rejected")
    return rows

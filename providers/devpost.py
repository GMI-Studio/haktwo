"""Public hackathon directory adapter for Devpost (https://devpost.com/hackathons).

Uses Devpost's public unauthenticated JSON listing API
(https://devpost.com/api/hackathons?status[]=upcoming&status[]=open) to fetch
upcoming and currently open hackathons. Attribution: "Devpost"
(https://devpost.com/hackathons).
"""

from __future__ import annotations

from html.parser import HTMLParser
import json
import re
from datetime import UTC, date, datetime
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

from providers.globalfeed import (
    CA_PROVINCE_CODES,
    COUNTRY_ZONES,
    US_STATE_CODES,
    _abbreviate_region,
    _clean_text,
    _country_code,
    _norm_key,
    resolve_zone,
)

COUNTRY_NAMES = {
    "united states": "US",
    "usa": "US",
    "u.s.a.": "US",
    "canada": "CA",
    "united kingdom": "GB",
    "uk": "GB",
    "india": "IN",
    "germany": "DE",
    "france": "FR",
    "australia": "AU",
    "singapore": "SG",
    "japan": "JP",
    "south korea": "KR",
    "brazil": "BR",
    "netherlands": "NL",
    "spain": "ES",
    "italy": "IT",
    "switzerland": "CH",
    "sweden": "SE",
    "poland": "PL",
    "mexico": "MX",
    "ireland": "IE",
    "israel": "IL",
    "united arab emirates": "AE",
    "uae": "AE",
    "nigeria": "NG",
    "kenya": "KE",
    "pakistan": "PK",
    "bangladesh": "BD",
    "china": "CN",
    "taiwan": "TW",
    "hong kong": "HK",
    "portugal": "PT",
    "belgium": "BE",
    "austria": "AT",
    "norway": "NO",
    "denmark": "DK",
    "finland": "FI",
    "vietnam": "VN",
    "rwanda": "RW",
    "philippines": "PH",
    "malaysia": "MY",
    "indonesia": "ID",
    "thailand": "TH",
    "turkey": "TR",
    "south africa": "ZA",
    "egypt": "EG",
    "new zealand": "NZ",
    "colombia": "CO",
    "argentina": "AR",
    "chile": "CL",
    "peru": "PE",
    "romania": "RO",
    "czechia": "CZ",
    "czech republic": "CZ",
    "ukraine": "UA",
    "greece": "GR",
}

# Known cities & university/campus venues that Devpost frequently prints as
# displayed_location without "City, State, Country".
KNOWN_CITIES: dict[str, tuple[str, str, str]] = {
    "singapore": ("Singapore", "SG", "SG"),
    "hong kong": ("Hong Kong", "HK", "HK"),
    "dubai": ("Dubai", "AE", "AE"),
    "london": ("London", "GB", "GB"),
    "toronto": ("Toronto", "ON", "CA"),
    "vancouver": ("Vancouver", "BC", "CA"),
    "waterloo": ("Waterloo", "ON", "CA"),
    "montreal": ("Montréal", "QC", "CA"),
    "montréal": ("Montréal", "QC", "CA"),
    "ottawa": ("Ottawa", "ON", "CA"),
    "calgary": ("Calgary", "AB", "CA"),
    "winnipeg": ("Winnipeg", "MB", "CA"),
    "mississauga": ("Mississauga", "ON", "CA"),
    "oakville": ("Oakville", "ON", "CA"),
    "hamilton": ("Hamilton", "ON", "CA"),
    "bengaluru": ("Bengaluru", "IN", "IN"),
    "bangalore": ("Bengaluru", "IN", "IN"),
    "chennai": ("Chennai", "IN", "IN"),
    "gurugram": ("Gurugram", "IN", "IN"),
    "gurgaon": ("Gurugram", "IN", "IN"),
    "delhi": ("New Delhi", "IN", "IN"),
    "new delhi": ("New Delhi", "IN", "IN"),
    "mumbai": ("Mumbai", "IN", "IN"),
    "hyderabad": ("Hyderabad", "IN", "IN"),
    "pune": ("Pune", "IN", "IN"),
    "jaipur": ("Jaipur", "IN", "IN"),
    "kolkata": ("Kolkata", "IN", "IN"),
    "hanoi": ("Hanoi", "VN", "VN"),
    "ho chi minh": ("Ho Chi Minh City", "VN", "VN"),
    "kigali": ("Kigali", "RW", "RW"),
    "philadelphia": ("Philadelphia", "PA", "US"),
    "san francisco": ("San Francisco", "CA", "US"),
    "new york": ("New York", "NY", "US"),
    "boston": ("Boston", "MA", "US"),
    "seattle": ("Seattle", "WA", "US"),
    "chicago": ("Chicago", "IL", "US"),
    "austin": ("Austin", "TX", "US"),
    "atlanta": ("Atlanta", "GA", "US"),
    "washington": ("Washington", "DC", "US"),
    "las vegas": ("Las Vegas", "NV", "US"),
    "san diego": ("San Diego", "CA", "US"),
    "san jose": ("San Jose", "CA", "US"),
    "mountain view": ("Mountain View", "CA", "US"),
    "santa cruz": ("Santa Cruz", "CA", "US"),
    "santa clara": ("Santa Clara", "CA", "US"),
    "berkeley": ("Berkeley", "CA", "US"),
    "stanford": ("Stanford", "CA", "US"),
    "cambridge": ("Cambridge", "MA", "US"),
    "tokyo": ("Tokyo", "JP", "JP"),
    "seoul": ("Seoul", "KR", "KR"),
    "berlin": ("Berlin", "DE", "DE"),
    "munich": ("Munich", "DE", "DE"),
    "paris": ("Paris", "FR", "FR"),
    "amsterdam": ("Amsterdam", "NL", "NL"),
    "zurich": ("Zurich", "CH", "CH"),
    "sydney": ("Sydney", "AU", "AU"),
    "melbourne": ("Melbourne", "AU", "AU"),
}

# Campus / venue patterns -> (city, state/region, country)
KNOWN_VENUES: tuple[tuple[str, tuple[str, str, str]], ...] = (
    ("uc santa cruz", ("Santa Cruz", "CA", "US")),
    ("stevenson event center", ("Santa Cruz", "CA", "US")),
    ("ubc", ("Vancouver", "BC", "CA")),
    ("university of british columbia", ("Vancouver", "BC", "CA")),
    ("university of delaware", ("Newark", "DE", "US")),
    ("kent state", ("Kent", "OH", "US")),
    ("michigan state", ("East Lansing", "MI", "US")),
    ("msu - stem", ("East Lansing", "MI", "US")),
    ("spartahack", ("East Lansing", "MI", "US")),
    ("healey family student center", ("Washington", "DC", "US")),
    ("georgetown", ("Washington", "DC", "US")),
    ("hoya hacks", ("Washington", "DC", "US")),
    ("howard university", ("Washington", "DC", "US")),
    ("drexel university", ("Philadelphia", "PA", "US")),
    ("pennovation", ("Philadelphia", "PA", "US")),
    ("columbia university", ("New York", "NY", "US")),
    ("boston university", ("Boston", "MA", "US")),
    ("university of manitoba", ("Winnipeg", "MB", "CA")),
    ("university of nevada las vegas", ("Las Vegas", "NV", "US")),
    ("unlv", ("Las Vegas", "NV", "US")),
    ("college of new jersey", ("Ewing", "NJ", "US")),
    ("wpi", ("Worcester", "MA", "US")),
    ("worcester polytechnic", ("Worcester", "MA", "US")),
    ("sheridan college hazel mccallion", ("Mississauga", "ON", "CA")),
    ("rpi dcc", ("Troy", "NY", "US")),
    ("rensselaer", ("Troy", "NY", "US")),
    ("babbio building", ("Hoboken", "NJ", "US")),
    ("stevens institute", ("Hoboken", "NJ", "US")),
    ("sears think[box]", ("Cleveland", "OH", "US")),
    ("case western", ("Cleveland", "OH", "US")),
    ("hackcwru", ("Cleveland", "OH", "US")),
    ("jacobs hall", ("San Diego", "CA", "US")),
    ("uc san diego", ("San Diego", "CA", "US")),
    ("northern virginia community college", ("Annandale", "VA", "US")),
    ("rice hall", ("Charlottesville", "VA", "US")),
    ("university of virginia", ("Charlottesville", "VA", "US")),
    ("@ uva", ("Charlottesville", "VA", "US")),
    ("ischool hub", ("Champaign", "IL", "US")),
    ("build for illinois", ("Champaign", "IL", "US")),
    ("university of waterloo", ("Waterloo", "ON", "CA")),
    ("wilfrid laurier", ("Waterloo", "ON", "CA")),
    ("university of toronto", ("Toronto", "ON", "CA")),
    ("mcmaster university", ("Hamilton", "ON", "CA")),
    ("western university", ("London", "ON", "CA")),
    ("mcgill university", ("Montréal", "QC", "CA")),
    ("vit chennai", ("Chennai", "IN", "IN")),
    ("ojone building", ("Bengaluru", "IN", "IN")),
    ("highline beta", ("Toronto", "ON", "CA")),
    ("true north international school", ("Hanoi", "VN", "VN")),
    ("interlake high school", ("Bellevue", "WA", "US")),
    ("tully community branch library", ("San Jose", "CA", "US")),
    ("south plainfield", ("South Plainfield", "NJ", "US")),
    ("watt family innovation center", ("Clemson", "SC", "US")),
)

_BUILDING_WORD_RE = re.compile(
    r"\b(building|hall|center|centre|library|theatre|theater|hub|floor|room|campus|school|college|university|institute|academy|ctr|lab|auditorium|plaza|tower|tbd|tba)\b",
    re.IGNORECASE,
)


def _resolve_country(name: str) -> str:
    raw = _clean_text(name)
    if not raw:
        return ""
    code = _country_code(raw)
    if code:
        return code
    return COUNTRY_NAMES.get(raw.lower(), "")

API_URL = "https://devpost.com/api/hackathons"
SOURCE_URL = "https://devpost.com/hackathons"
PROVIDER = "Devpost"
USER_AGENT = "Haktwo/2.0 (+https://devpost.com/hackathons; public API client)"
TIMEOUT_SECONDS = 15
MAX_BYTES = 2_000_000
MAX_PAGES = 3
PER_PAGE = 40
MAX_DURATION_DAYS = 60

MONTHS = {
    "jan": 1,
    "feb": 2,
    "mar": 3,
    "apr": 4,
    "may": 5,
    "jun": 6,
    "jul": 7,
    "aug": 8,
    "sep": 9,
    "oct": 10,
    "nov": 11,
    "dec": 12,
}

_RANGE_FULL_RE = re.compile(
    r"^([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})\s*[-–]\s*([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})$"
)
_RANGE_CROSS_MONTH_RE = re.compile(
    r"^([A-Za-z]{3})\s+(\d{1,2})\s*[-–]\s*([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})$"
)
_RANGE_SAME_MONTH_RE = re.compile(
    r"^([A-Za-z]{3})\s+(\d{1,2})\s*[-–]\s*(\d{1,2}),\s*(\d{4})$"
)
_SINGLE_DAY_RE = re.compile(r"^([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})$")


def _month_num(token: str) -> int | None:
    return MONTHS.get(token.strip().lower()[:3])


def parse_period_dates(text: str) -> tuple[date, date] | None:
    """Parse Devpost's `submission_period_dates` string into (start_date, end_date)."""
    raw = _clean_text(text)
    if not raw:
        return None

    m = _RANGE_FULL_RE.match(raw)
    if m:
        m1, d1, y1, m2, d2, y2 = m.groups()
        mo1, mo2 = _month_num(m1), _month_num(m2)
        if mo1 and mo2:
            try:
                return date(int(y1), mo1, int(d1)), date(int(y2), mo2, int(d2))
            except ValueError:
                return None

    m = _RANGE_CROSS_MONTH_RE.match(raw)
    if m:
        m1, d1, m2, d2, y = m.groups()
        mo1, mo2 = _month_num(m1), _month_num(m2)
        if mo1 and mo2:
            year = int(y)
            start_year = year - 1 if mo1 > mo2 else year
            try:
                return date(start_year, mo1, int(d1)), date(year, mo2, int(d2))
            except ValueError:
                return None

    m = _RANGE_SAME_MONTH_RE.match(raw)
    if m:
        m1, d1, d2, y = m.groups()
        mo = _month_num(m1)
        if mo:
            try:
                return date(int(y), mo, int(d1)), date(int(y), mo, int(d2))
            except ValueError:
                return None

    m = _SINGLE_DAY_RE.match(raw)
    if m:
        m1, d1, y = m.groups()
        mo = _month_num(m1)
        if mo:
            try:
                day_val = date(int(y), mo, int(d1))
                return day_val, day_val
            except ValueError:
                return None

    return None


def _parse_location(
    location_text: str, *, title: str = "", org: str = ""
) -> tuple[str, str, str, str, str, str] | None:
    """Return (mode, city, region, country, zone, venue) for a Devpost listing.

    Returns ``None`` if an in-person location is only an unrecognizable building
    or TBD string with no resolvable city and country (preventing buildings from
    polluting the city list without a country).
    """
    loc = _clean_text(location_text)
    low = loc.lower()
    if not loc or low == "online" or "online" in low:
        return "Online", "Online", "Global", "", "UTC", ""

    if low in ("tbd", "tba", "to be announced", "to be determined"):
        return None

    # 1. Check explicit university/venue/building patterns across location, org, title
    combined = f"{loc} {org} {title}".lower()
    for needle, (v_city, v_state, v_country) in KNOWN_VENUES:
        if needle in combined:
            zone = (
                resolve_zone("In person", v_country, v_state, None)
                if v_country in COUNTRY_ZONES or v_country in ("US", "CA")
                else "UTC"
            )
            region = _abbreviate_region(v_country, v_state) or v_country
            venue = loc if loc.lower() != v_city.lower() else org
            return "In person", v_city, region[:40], v_country, zone, venue[:100]

    # 2. Structured "City, State[, Country]" or "City - State/Region"
    cleaned_loc = re.sub(r"\([^)]*\)", "", loc).strip(" .,;-–")
    parts = [p.strip(" .") for p in re.split(r",|\s*[-–]\s*", cleaned_loc) if p.strip(" .")]
    city = parts[0] if parts else cleaned_loc
    state = ""
    country = ""
    venue = ""

    if len(parts) >= 3:
        state = parts[-2]
        country = _resolve_country(parts[-1])
        if _BUILDING_WORD_RE.search(parts[0]):
            venue = loc
            city = parts[1]
    elif len(parts) == 2:
        first, second = parts[0], parts[1]
        second_low = second.lower()
        if second_low in US_STATE_CODES or second.upper() in US_STATE_CODES.values():
            state = second
            country = "US"
        elif second_low in CA_PROVINCE_CODES or second.upper() in CA_PROVINCE_CODES.values():
            state = second
            country = "CA"
        else:
            country = _resolve_country(second)
            if not country:
                # Handle "Building, City" (e.g., "OJone Building, Bengaluru") or "City, Indian State"
                if second_low in KNOWN_CITIES:
                    city, state, country = KNOWN_CITIES[second_low]
                    venue = first
                elif first.lower() in KNOWN_CITIES:
                    city, state, country = KNOWN_CITIES[first.lower()]
                elif second_low in ("tamilnadu", "tamil nadu", "karnataka", "maharashtra", "delhi", "delhi ncr", "telangana", "rajasthan", "kerala", "gujarat", "haryana", "uttar pradesh", "west bengal"):
                    country = "IN"
                    state = "IN"
                else:
                    state = second

    # 3. Single token or "City Country" (e.g., "Singapore", "Kigali Rwanda")
    if not country:
        if cleaned_loc.lower() in KNOWN_CITIES:
            city, state, country = KNOWN_CITIES[cleaned_loc.lower()]
        else:
            tokens = cleaned_loc.split()
            if len(tokens) >= 2:
                tail_country = _resolve_country(tokens[-1])
                if not tail_country and len(tokens) >= 3:
                    tail_country = _resolve_country(" ".join(tokens[-2:]))
                    if tail_country:
                        city = " ".join(tokens[:-2])
                        country = tail_country
                elif tail_country:
                    city = " ".join(tokens[:-1])
                    country = tail_country
            if not country:
                # Check if any known city appears as a whole word in location or title
                for cname, (k_city, k_state, k_country) in KNOWN_CITIES.items():
                    if re.search(r"\b" + re.escape(cname) + r"\b", combined):
                        city, state, country = k_city, k_state, k_country
                        if loc.lower() != k_city.lower():
                            venue = loc
                        break

    # Refuse doubtful venue-only in-person listings with no resolvable country or building-as-city
    if not country or not city or _BUILDING_WORD_RE.search(city):
        return None

    if country not in COUNTRY_ZONES and country not in ("US", "CA"):
        zone = "UTC"
    else:
        zone = resolve_zone("In person", country, state, None)

    region = _abbreviate_region(country, state) or country or state or "Global"
    return "In person", city[:80], region[:40], country, zone, (venue or org)[:100]


def _clean_url(value: Any) -> str:
    raw = _clean_text(value)
    if not raw:
        return ""
    parts = urlsplit(raw)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return ""
    return raw


def parse(payload: bytes | str | dict[str, Any] | list[dict[str, Any]], *, now: datetime | None = None) -> list[dict[str, Any]]:
    """Parse one Devpost API JSON response (or list of hackathon dicts) into Haktwo rows."""
    current = (now or datetime.now(UTC)).astimezone(UTC)
    checked_day = current.date().isoformat()
    today = current.date()

    if isinstance(payload, (bytes, bytearray)):
        try:
            data = json.loads(payload.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as err:
            raise ValueError("Invalid Devpost JSON payload") from err
    elif isinstance(payload, str):
        try:
            data = json.loads(payload)
        except json.JSONDecodeError as err:
            raise ValueError("Invalid Devpost JSON payload") from err
    else:
        data = payload

    if isinstance(data, dict):
        items = data.get("hackathons")
    elif isinstance(data, list):
        items = data
    else:
        raise ValueError("Expected Devpost response object or list")

    if not isinstance(items, list):
        raise ValueError("Devpost payload missing hackathons list")

    records: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    seen_keys: set[str] = set()

    for item in items:
        if not isinstance(item, dict):
            continue
        raw_id = item.get("id")
        if raw_id is None or str(raw_id).strip() == "":
            continue
        title = _clean_text(item.get("title"))
        if not title or len(title) < 2:
            continue
        url = _clean_url(item.get("url"))
        if not url:
            continue

        dates = parse_period_dates(item.get("submission_period_dates", ""))
        if not dates:
            continue
        start_date, end_date = dates
        if end_date < start_date or end_date < today:
            continue
        if (end_date - start_date).days > MAX_DURATION_DAYS:
            continue
        if not (1971 <= start_date.year <= 2099 and 1971 <= end_date.year <= 2099):
            continue

        org = _clean_text(item.get("organization_name"))
        loc_obj = item.get("displayed_location")
        loc_text = loc_obj.get("location", "") if isinstance(loc_obj, dict) else ""
        parsed_loc = _parse_location(loc_text, title=title, org=org)
        if parsed_loc is None:
            continue
        mode, city, region, country, zone, venue = parsed_loc

        themes = item.get("themes")
        topic = "General"
        if isinstance(themes, list):
            for t in themes:
                if isinstance(t, dict) and _clean_text(t.get("name")):
                    topic = _clean_text(t["name"])[:48]
                    break

        eligibility = (
            "Invite only"
            if item.get("invite_only")
            else (f"Hosted by {org}" if org else "")
        )

        event_id = f"devpost-{str(raw_id).strip()}"[:60]
        match_key = "|".join([_norm_key(title), start_date.isoformat(), _norm_key(city)])
        if event_id in seen_ids or match_key in seen_keys:
            continue
        seen_ids.add(event_id)
        seen_keys.add(match_key)

        records.append(
            {
                "id": event_id,
                "title": title[:140],
                "start": start_date.isoformat(),
                "end": end_date.isoformat(),
                "zone": zone,
                "city": city,
                "region": region,
                "mode": mode,
                "topic": topic,
                "venue": "" if mode == "Online" else venue,
                "url": url,
                "checked": checked_day,
                "eligibility": eligibility[:200],
                "cutoffs": [],
                "country": country,
                "source": SOURCE_URL,
                "provider": PROVIDER,
                "applyUrl": url,
            }
        )

    records.sort(key=lambda r: (r["start"], r["title"].casefold(), r["id"]))
    return records


def download_page(
    page: int = 1,
    *,
    per_page: int = PER_PAGE,
    timeout: float = TIMEOUT_SECONDS,
    opener: Any = None,
) -> bytes:
    """Download one page of upcoming/open hackathons from Devpost."""
    query = urlencode(
        [
            ("status[]", "upcoming"),
            ("status[]", "open"),
            ("per_page", str(per_page)),
            ("page", str(page)),
        ]
    )
    req = Request(
        f"{API_URL}?{query}",
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/json",
        },
    )
    open_fn = opener if opener is not None else urlopen
    with open_fn(req, timeout=timeout) as response:
        status = getattr(response, "status", 200)
        if status != 200:
            raise ValueError(f"Unexpected HTTP status {status} from Devpost")
        raw = response.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("Devpost response exceeds size limit")
    return raw


def fetch(
    *,
    timeout: float = TIMEOUT_SECONDS,
    now: datetime | None = None,
    opener: Any = None,
    max_pages: int = MAX_PAGES,
) -> list[dict[str, Any]]:
    """Fetch and normalize upcoming/open hackathons from Devpost."""
    all_items: list[dict[str, Any]] = []
    for page in range(1, max_pages + 1):
        raw = download_page(page, timeout=timeout, opener=opener)
        try:
            body = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as err:
            raise ValueError("Invalid Devpost JSON response") from err
        batch = body.get("hackathons") if isinstance(body, dict) else None
        if not isinstance(batch, list) or not batch:
            break
        all_items.extend(batch)
        if len(batch) < PER_PAGE:
            break

    records = parse(all_items, now=now)
    if not records:
        raise ValueError("Devpost returned no valid upcoming or open hackathons")
    return records


_HANDLE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$")


def normalize_devpost_handle(raw: str) -> str:
    """Validate and extract a clean Devpost username from a handle or profile URL."""
    text = _clean_text(raw, max_len=200)
    if not text:
        return ""
    text = re.sub(r"^https?://(www\.)?devpost\.com/", "", text, flags=re.IGNORECASE)
    text = text.lstrip("@").split("/")[0].split("?")[0].split("#")[0].strip()
    if not _HANDLE_RE.match(text):
        return ""
    return text


class _DevpostProfileHTMLParser(HTMLParser):
    """Lightweight stdlib HTML parser for public Devpost profile pages."""

    def __init__(self) -> None:
        super().__init__()
        self.projects: list[dict[str, Any]] = []
        self.achievements: list[str] = []
        self.skills: list[str] = []
        self._in_entry = False
        self._entry_depth = 0
        self._current: dict[str, Any] | None = None
        self._capture_field: str | None = None
        self._buf: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr = {k: (v or "") for k, v in attrs}
        cls = set(attr.get("class", "").split())

        if "software-entry" in cls or "gallery-item" in cls:
            self._in_entry = True
            self._entry_depth = 1
            self._current = {
                "title": "",
                "tagline": "",
                "url": "",
                "hackathon": "",
                "prize": "",
                "winner": False,
                "builtWith": [],
            }
            return

        if self._in_entry and self._current is not None:
            self._entry_depth += 1
            if tag == "a" and not self._current["url"]:
                href = attr.get("href", "")
                if "/software/" in href:
                    self._current["url"] = (
                        href if href.startswith("http") else "https://devpost.com" + href
                    )
            if "winner" in cls or "winner-label" in cls:
                self._current["winner"] = True
                self._capture_field = "prize"
                self._buf = []
            elif tag in ("h5", "h4", "h3") and not self._current["title"]:
                self._capture_field = "title"
                self._buf = []
            elif "tagline" in cls and not self._current["tagline"]:
                self._capture_field = "tagline"
                self._buf = []
            elif "challenge-name" in cls or "hackathon-name" in cls:
                self._capture_field = "hackathon"
                self._buf = []
            return

        if "cp-tag" in cls or "skill-tag" in cls:
            self._capture_field = "skill"
            self._buf = []
        elif "achievement-title" in cls or "badge-name" in cls:
            self._capture_field = "achievement"
            self._buf = []

    def handle_data(self, data: str) -> None:
        if self._capture_field is not None:
            self._buf.append(data)

    def handle_endtag(self, tag: str) -> None:
        if self._capture_field is not None:
            text = _clean_text("".join(self._buf), max_len=200)
            if text:
                if self._capture_field == "skill" and text not in self.skills:
                    self.skills.append(text)
                elif self._capture_field == "achievement" and text not in self.achievements:
                    self.achievements.append(text)
                elif self._current is not None and self._capture_field in (
                    "title",
                    "tagline",
                    "hackathon",
                    "prize",
                ):
                    self._current[self._capture_field] = text
            self._capture_field = None
            self._buf = []

        if self._in_entry:
            self._entry_depth -= 1
            if self._entry_depth <= 0:
                if self._current and self._current.get("title"):
                    self.projects.append(self._current)
                self._in_entry = False
                self._current = None


def parse_profile_html(html: str, handle: str) -> dict[str, Any]:
    """Extract public projects, wins, achievements, and skills from Devpost HTML."""
    parser = _DevpostProfileHTMLParser()
    parser.feed(html)
    projects = parser.projects[:12]
    wins = [
        p["hackathon"] or p["title"]
        for p in projects
        if p.get("winner") or p.get("prize")
    ]
    achievements = list(parser.achievements[:12])
    if wins and not any("winner" in a.lower() for a in achievements):
        achievements.insert(0, f"{len(wins)}x Hackathon Winner")
    return {
        "ok": True,
        "handle": handle,
        "profileUrl": f"https://devpost.com/{handle}",
        "projects": projects,
        "winsCount": len(wins),
        "wonHackathons": wins[:8],
        "achievements": achievements,
        "skills": parser.skills[:8],
    }


def fetch_profile(
    raw_handle: str,
    *,
    timeout: float = 10.0,
    opener: Any = None,
) -> dict[str, Any]:
    """Attempt a polite public GET of https://devpost.com/<handle>.

    Devpost protects profile HTML behind bot-mitigation (HTTP 403) for automated
    clients; when blocked, returns a clean structured fallback without bypassing.
    """
    handle = normalize_devpost_handle(raw_handle)
    if not handle:
        raise ValueError("Enter a valid Devpost username.")

    profile_url = f"https://devpost.com/{handle}"
    req = Request(
        profile_url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html",
        },
    )
    open_fn = opener if opener is not None else urlopen
    try:
        with open_fn(req, timeout=timeout) as response:
            status = getattr(response, "status", 200)
            if status != 200:
                return {
                    "ok": False,
                    "blocked": status == 403,
                    "handle": handle,
                    "profileUrl": profile_url,
                    "message": "Devpost limits automatic profile imports. You can still link your handle and add your projects & wins directly.",
                }
            raw = response.read(MAX_BYTES + 1)
        html = raw.decode("utf-8", errors="ignore")
        return parse_profile_html(html, handle)
    except HTTPError as err:
        return {
            "ok": False,
            "blocked": err.code == 403,
            "notFound": err.code == 404,
            "handle": handle,
            "profileUrl": profile_url,
            "message": (
                f"No Devpost profile found for @{handle}."
                if err.code == 404
                else "Devpost doesn't offer a public profile API for automated imports — your handle is linked, and you can add your Devpost projects & wins below."
            ),
        }
    except (URLError, TimeoutError, OSError):
        return {
            "ok": False,
            "blocked": False,
            "handle": handle,
            "profileUrl": profile_url,
            "message": "Could not reach Devpost right now. Your handle is linked — add your projects & wins below.",
        }

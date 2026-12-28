"""Public global hackathon feed adapter for the Hack Club Hackathons API.

Uses the official, documented, unauthenticated Hack Club Hackathons JSON API
(https://hackathons.hackclub.com/data, MIT-licensed open-source directory).
Attribution: "Hack Club Hackathons" (https://hackathons.hackclub.com/).

The API publishes curated upcoming and ongoing global hackathons with direct
organizer URLs and UTC event timestamps, and does not publish application
cutoffs (so ``cutoffs`` is always ``[]`` to avoid conflating event dates or
submission deadlines with application cutoffs).
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

FEED_URL = "https://hackathons.hackclub.com/api/events/upcoming"
SOURCE_URL = "https://hackathons.hackclub.com/"
PROVIDER = "Hack Club Hackathons"
USER_AGENT = "Haktwo/2.0 (+https://hackathons.hackclub.com/; public API client)"
TIMEOUT_SECONDS = 15
MAX_BYTES = 1_000_000
MAX_ITEMS = 500
MAX_DURATION_DAYS = 60

UNCERTAIN_TITLES = {"tba", "tbd", "to be announced", "coming soon", "test"}

# Single-zone (or primary-zone) IANA mapping for ISO 3166-1 alpha-2 country codes.
COUNTRY_ZONES: dict[str, str] = {
    "AE": "Asia/Dubai",
    "AR": "America/Argentina/Buenos_Aires",
    "AT": "Europe/Vienna",
    "BD": "Asia/Dhaka",
    "BE": "Europe/Brussels",
    "BG": "Europe/Sofia",
    "CH": "Europe/Zurich",
    "CL": "America/Santiago",
    "CN": "Asia/Shanghai",
    "CO": "America/Bogota",
    "CR": "America/Costa_Rica",
    "CZ": "Europe/Prague",
    "DE": "Europe/Berlin",
    "DK": "Europe/Copenhagen",
    "DO": "America/Santo_Domingo",
    "EC": "America/Guayaquil",
    "EE": "Europe/Tallinn",
    "EG": "Africa/Cairo",
    "ES": "Europe/Madrid",
    "FI": "Europe/Helsinki",
    "FR": "Europe/Paris",
    "GB": "Europe/London",
    "GH": "Africa/Accra",
    "GR": "Europe/Athens",
    "HK": "Asia/Hong_Kong",
    "HR": "Europe/Zagreb",
    "HU": "Europe/Budapest",
    "IE": "Europe/Dublin",
    "IL": "Asia/Jerusalem",
    "IN": "Asia/Kolkata",
    "IS": "Atlantic/Reykjavik",
    "IT": "Europe/Rome",
    "JM": "America/Jamaica",
    "JO": "Asia/Amman",
    "JP": "Asia/Tokyo",
    "KE": "Africa/Nairobi",
    "KR": "Asia/Seoul",
    "KW": "Asia/Kuwait",
    "LK": "Asia/Colombo",
    "LT": "Europe/Vilnius",
    "LU": "Europe/Luxembourg",
    "LV": "Europe/Riga",
    "MA": "Africa/Casablanca",
    "MY": "Asia/Kuala_Lumpur",
    "NG": "Africa/Lagos",
    "NL": "Europe/Amsterdam",
    "NO": "Europe/Oslo",
    "NP": "Asia/Kathmandu",
    "NZ": "Pacific/Auckland",
    "PA": "America/Panama",
    "PE": "America/Lima",
    "PH": "Asia/Manila",
    "PK": "Asia/Karachi",
    "PL": "Europe/Warsaw",
    "PR": "America/Puerto_Rico",
    "PT": "Europe/Lisbon",
    "QA": "Asia/Qatar",
    "RO": "Europe/Bucharest",
    "RS": "Europe/Belgrade",
    "SA": "Asia/Riyadh",
    "SE": "Europe/Stockholm",
    "SG": "Asia/Singapore",
    "SI": "Europe/Ljubljana",
    "SK": "Europe/Bratislava",
    "TH": "Asia/Bangkok",
    "TR": "Europe/Istanbul",
    "TW": "Asia/Taipei",
    "UA": "Europe/Kyiv",
    "UG": "Africa/Kampala",
    "UY": "America/Montevideo",
    "VN": "Asia/Ho_Chi_Minh",
    "ZA": "Africa/Johannesburg",
}

US_STATE_CODES: dict[str, str] = {
    "alabama": "AL",
    "alaska": "AK",
    "arizona": "AZ",
    "arkansas": "AR",
    "california": "CA",
    "colorado": "CO",
    "connecticut": "CT",
    "delaware": "DE",
    "district of columbia": "DC",
    "florida": "FL",
    "georgia": "GA",
    "hawaii": "HI",
    "idaho": "ID",
    "illinois": "IL",
    "indiana": "IN",
    "iowa": "IA",
    "kansas": "KS",
    "kentucky": "KY",
    "louisiana": "LA",
    "maine": "ME",
    "maryland": "MD",
    "massachusetts": "MA",
    "michigan": "MI",
    "minnesota": "MN",
    "mississippi": "MS",
    "missouri": "MO",
    "montana": "MT",
    "nebraska": "NE",
    "nevada": "NV",
    "new hampshire": "NH",
    "new jersey": "NJ",
    "new mexico": "NM",
    "new york": "NY",
    "north carolina": "NC",
    "north dakota": "ND",
    "ohio": "OH",
    "oklahoma": "OK",
    "oregon": "OR",
    "pennsylvania": "PA",
    "puerto rico": "PR",
    "rhode island": "RI",
    "south carolina": "SC",
    "south dakota": "SD",
    "tennessee": "TN",
    "texas": "TX",
    "utah": "UT",
    "vermont": "VT",
    "virginia": "VA",
    "washington": "WA",
    "west virginia": "WV",
    "wisconsin": "WI",
    "wyoming": "WY",
}

US_STATE_ZONES: dict[str, str] = {
    "AK": "America/Anchorage",
    "AL": "America/Chicago",
    "AR": "America/Chicago",
    "AZ": "America/Phoenix",
    "CA": "America/Los_Angeles",
    "CO": "America/Denver",
    "CT": "America/New_York",
    "DC": "America/New_York",
    "DE": "America/New_York",
    "FL": "America/New_York",
    "GA": "America/New_York",
    "HI": "Pacific/Honolulu",
    "IA": "America/Chicago",
    "ID": "America/Boise",
    "IL": "America/Chicago",
    "IN": "America/Indiana/Indianapolis",
    "KS": "America/Chicago",
    "KY": "America/New_York",
    "LA": "America/Chicago",
    "MA": "America/New_York",
    "MD": "America/New_York",
    "ME": "America/New_York",
    "MI": "America/Detroit",
    "MN": "America/Chicago",
    "MO": "America/Chicago",
    "MS": "America/Chicago",
    "MT": "America/Denver",
    "NC": "America/New_York",
    "ND": "America/Chicago",
    "NE": "America/Chicago",
    "NH": "America/New_York",
    "NJ": "America/New_York",
    "NM": "America/Denver",
    "NV": "America/Los_Angeles",
    "NY": "America/New_York",
    "OH": "America/New_York",
    "OK": "America/Chicago",
    "OR": "America/Los_Angeles",
    "PA": "America/New_York",
    "PR": "America/Puerto_Rico",
    "RI": "America/New_York",
    "SC": "America/New_York",
    "SD": "America/Chicago",
    "TN": "America/Chicago",
    "TX": "America/Chicago",
    "UT": "America/Denver",
    "VA": "America/New_York",
    "VT": "America/New_York",
    "WA": "America/Los_Angeles",
    "WI": "America/Chicago",
    "WV": "America/New_York",
    "WY": "America/Denver",
}

CA_PROVINCE_CODES: dict[str, str] = {
    "alberta": "AB",
    "british columbia": "BC",
    "manitoba": "MB",
    "new brunswick": "NB",
    "newfoundland and labrador": "NL",
    "northwest territories": "NT",
    "nova scotia": "NS",
    "nunavut": "NU",
    "ontario": "ON",
    "prince edward island": "PE",
    "quebec": "QC",
    "québec": "QC",
    "saskatchewan": "SK",
    "yukon": "YT",
}

CA_PROVINCE_ZONES: dict[str, str] = {
    "AB": "America/Edmonton",
    "BC": "America/Vancouver",
    "MB": "America/Winnipeg",
    "NB": "America/Moncton",
    "NL": "America/St_Johns",
    "NS": "America/Halifax",
    "NT": "America/Yellowknife",
    "NU": "America/Iqaluit",
    "ON": "America/Toronto",
    "PE": "America/Halifax",
    "QC": "America/Toronto",
    "SK": "America/Regina",
    "YT": "America/Whitehorse",
}

AU_STATE_CODES: dict[str, str] = {
    "australian capital territory": "ACT",
    "new south wales": "NSW",
    "northern territory": "NT",
    "queensland": "QLD",
    "south australia": "SA",
    "tasmania": "TAS",
    "victoria": "VIC",
    "western australia": "WA",
}

AU_STATE_ZONES: dict[str, str] = {
    "ACT": "Australia/Sydney",
    "NSW": "Australia/Sydney",
    "NT": "Australia/Darwin",
    "QLD": "Australia/Brisbane",
    "SA": "Australia/Adelaide",
    "TAS": "Australia/Hobart",
    "VIC": "Australia/Melbourne",
    "WA": "Australia/Perth",
}


def _clean_text(value: Any, *, max_len: int = 350) -> str:
    if not isinstance(value, str):
        return ""
    cleaned = " ".join(
        "".join(" " if ord(c) < 32 else c for c in value).split()
    ).strip()
    if len(cleaned) > max_len:
        cleaned = cleaned[:max_len].rstrip()
    return cleaned


def _norm_key(text: str) -> str:
    return "".join(
        c for c in unicodedata.normalize("NFKD", text.casefold()) if c.isalnum()
    )


def _public_https_url(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    candidate = value.strip()
    if not candidate or len(candidate) > 350 or "\\" in candidate:
        return ""
    if any(c.isspace() or ord(c) < 32 for c in candidate):
        return ""
    try:
        parsed = urlsplit(candidate)
    except ValueError:
        return ""
    if parsed.scheme != "https" or not parsed.hostname or parsed.username is not None:
        return ""
    host = parsed.hostname.lower()
    if host in {"localhost", "127.0.0.1", "::1"} or "." not in host:
        return ""
    return candidate


def _country_code(value: Any) -> str:
    code = _clean_text(value, max_len=8).upper()
    return code if re.fullmatch(r"[A-Z]{2}", code) else ""


def _abbreviate_region(country: str, state: str) -> str:
    if not state:
        return ""
    low = state.casefold()
    if country == "US":
        if state.upper() in US_STATE_ZONES:
            return state.upper()
        return US_STATE_CODES.get(low, state)
    if country == "CA":
        if state.upper() in CA_PROVINCE_ZONES:
            return state.upper()
        return CA_PROVINCE_CODES.get(low, state)
    if country == "AU":
        if state.upper() in AU_STATE_ZONES:
            return state.upper()
        return AU_STATE_CODES.get(low, state)
    return state


def _float_or_none(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def resolve_zone(
    mode: str,
    country: str,
    state: str,
    longitude: float | None = None,
) -> str:
    """Resolve an IANA time zone for an event using stdlib zoneinfo."""
    if mode == "Online":
        return "UTC"
    region = _abbreviate_region(country, state)
    zone = ""
    if country == "US":
        zone = US_STATE_ZONES.get(region, "")
        if not zone and longitude is not None:
            if longitude <= -130:
                zone = "America/Anchorage"
            elif longitude <= -115:
                zone = "America/Los_Angeles"
            elif longitude <= -102:
                zone = "America/Denver"
            elif longitude <= -87:
                zone = "America/Chicago"
            else:
                zone = "America/New_York"
    elif country == "CA":
        zone = CA_PROVINCE_ZONES.get(region, "")
    elif country == "AU":
        zone = AU_STATE_ZONES.get(region, "")
    elif country == "BR":
        zone = "America/Sao_Paulo"
    elif country == "MX":
        zone = "America/Mexico_City"
    elif country == "ID":
        zone = "Asia/Jakarta"
    elif country == "RU":
        zone = "Europe/Moscow"
    else:
        zone = COUNTRY_ZONES.get(country, "")

    if not zone and longitude is not None and -180.0 <= longitude <= 180.0:
        offset_hours = max(-12, min(14, round(longitude / 15.0)))
        # POSIX Etc/GMT sign is inverted: UTC+5 is Etc/GMT-5.
        if offset_hours == 0:
            zone = "UTC"
        elif offset_hours > 0:
            zone = f"Etc/GMT-{offset_hours}"
        else:
            zone = f"Etc/GMT+{abs(offset_hours)}"

    zone = zone or "UTC"
    try:
        ZoneInfo(zone)
    except (ValueError, OSError, ZoneInfoNotFoundError):
        return "UTC"
    return zone


def _parse_iso_datetime(value: Any) -> datetime | None:
    if not isinstance(value, str):
        return None
    raw = value.strip()
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if dt.utcoffset() is None:
        return None
    return dt


def _stable_id(raw_id: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", raw_id.casefold()).strip("-")[:35]
    digest = hashlib.sha256(raw_id.encode("utf-8")).hexdigest()[:6]
    return f"hackclub-{slug}-{digest}" if slug else f"hackclub-{digest}"


def _local_bounds(start_dt: datetime, end_dt: datetime, tz: ZoneInfo) -> tuple[date, date]:
    start_local = start_dt.astimezone(tz)
    end_local = end_dt.astimezone(tz)
    if end_local > start_local and end_local.time() == time.min:
        end_local = end_local - timedelta(seconds=1)
    return start_local.date(), end_local.date()


def parse(
    payload: bytes | str | list[dict[str, Any]],
    *,
    now: datetime | None = None,
    checked: str | None = None,
) -> list[dict[str, Any]]:
    """Parse and normalize a Hack Club Hackathons API payload.

    Keeps upcoming and ongoing events with valid organizer HTTPS URLs and
    concrete dates; skips past or uncertain records. Raises ValueError on
    malformed or oversized payloads.
    """
    current = now if now is not None else datetime.now(UTC)
    if current.utcoffset() is None:
        raise ValueError("now must be timezone-aware")

    if isinstance(payload, (bytes, bytearray)):
        if len(payload) > MAX_BYTES:
            raise ValueError("Feed response exceeds size limit")
        try:
            items = json.loads(payload.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as err:
            raise ValueError("Invalid JSON from Hack Club feed") from err
    elif isinstance(payload, str):
        if len(payload.encode("utf-8")) > MAX_BYTES:
            raise ValueError("Feed response exceeds size limit")
        try:
            items = json.loads(payload)
        except json.JSONDecodeError as err:
            raise ValueError("Invalid JSON from Hack Club feed") from err
    else:
        items = payload

    if not isinstance(items, list):
        raise ValueError("Expected a JSON list from Hack Club feed")
    if len(items) > MAX_ITEMS:
        raise ValueError("Hack Club feed exceeds maximum item limit")

    checked_day = checked if checked is not None else current.astimezone(UTC).date().isoformat()
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", checked_day):
        raise ValueError("checked must be YYYY-MM-DD")

    records: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    seen_keys: set[str] = set()

    for item in items:
        if not isinstance(item, dict):
            raise ValueError("Expected event objects in Hack Club feed")

        raw_id = _clean_text(item.get("id"), max_len=120)
        title = _clean_text(item.get("name"))
        url = _public_https_url(item.get("website"))
        if not raw_id or not title or not _norm_key(title) or not url:
            continue
        if title.casefold() in UNCERTAIN_TITLES:
            continue

        start_dt = _parse_iso_datetime(item.get("start"))
        end_dt = _parse_iso_datetime(item.get("end"))
        if start_dt is None or end_dt is None or end_dt < start_dt:
            continue

        virtual = bool(item.get("virtual"))
        hybrid = bool(item.get("hybrid"))
        raw_city = _clean_text(item.get("city"))
        raw_state = _clean_text(item.get("state"))
        raw_country_name = _clean_text(item.get("country"))
        country = _country_code(item.get("countryCode"))
        lon = _float_or_none(item.get("longitude"))

        if hybrid and (raw_city or raw_state or country):
            mode = "Hybrid"
        elif virtual:
            mode = "Online"
        else:
            mode = "In person"

        if mode in {"In person", "Hybrid"}:
            if not country or not (raw_city or raw_state):
                continue

        zone = resolve_zone(mode, country, raw_state, lon)
        tz = ZoneInfo(zone)
        start_date, end_date = _local_bounds(start_dt, end_dt, tz)

        if not (1971 <= start_date.year <= 2099 and 1971 <= end_date.year <= 2099):
            continue
        span = (end_date - start_date).days
        if not 0 <= span <= MAX_DURATION_DAYS:
            continue

        today_local = current.astimezone(tz).date()
        if end_date < today_local:
            continue

        if mode == "Online":
            city = "Online"
            region = country or "Global"
        else:
            city = raw_city or raw_state or raw_country_name or country
            if not _norm_key(city):
                continue
            region = _abbreviate_region(country, raw_state) or country

        event_id = _stable_id(raw_id)
        match_key = "|".join([_norm_key(title), start_date.isoformat(), _norm_key(city)])
        if event_id in seen_ids or match_key in seen_keys:
            continue
        seen_ids.add(event_id)
        seen_keys.add(match_key)

        records.append(
            {
                "id": event_id,
                "title": title,
                "start": start_date.isoformat(),
                "end": end_date.isoformat(),
                "zone": zone,
                "city": city,
                "region": region,
                "mode": mode,
                "topic": "General",
                "venue": "",
                "url": url,
                "checked": checked_day,
                "eligibility": "High school students (Hack Club directory)",
                "cutoffs": [],
                "country": country,
                "source": SOURCE_URL,
                "provider": PROVIDER,
                "applyUrl": "",
            }
        )

    records.sort(key=lambda r: (r["start"], r["title"].casefold(), r["id"]))
    return records


def download(*, url: str = FEED_URL, timeout: float = TIMEOUT_SECONDS, opener: Any = None) -> bytes:
    """Fetch raw JSON bytes from the Hack Club Hackathons API with size and timeout limits."""
    req = Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/json",
        },
    )
    open_fn = opener if opener is not None else urlopen
    with open_fn(req, timeout=timeout) as response:
        status = getattr(response, "status", 200)
        if status != 200:
            raise ValueError(f"Unexpected HTTP status {status} from Hack Club feed")
        content_type = response.headers.get_content_type()
        if content_type != "application/json":
            raise ValueError(f"Expected application/json, got {content_type!r}")
        raw = response.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("Feed response exceeds size limit")
    return raw


def fetch(
    *,
    timeout: float = TIMEOUT_SECONDS,
    now: datetime | None = None,
    opener: Any = None,
) -> list[dict[str, Any]]:
    """Fetch and normalize live upcoming/ongoing global hackathons from Hack Club."""
    raw = download(timeout=timeout, opener=opener)
    records = parse(raw, now=now)
    if not records:
        raise ValueError("Hack Club feed returned no valid upcoming or ongoing events")
    return records

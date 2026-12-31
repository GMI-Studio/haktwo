"""Shared HTTP route helpers, refresh staleness and allowlisted catalog loading."""

import json
import os
import shutil
import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import world
from events import ROOT, catalog, cutoff_ical, events, ical, ingest
from planner import decide


def _env_value(key):
    """Read a public config key from os.environ or gitignored .env.local."""
    val = os.environ.get(key, "").strip()
    if val:
        return val
    env_file = ROOT / ".env.local"
    if not env_file.is_file():
        return ""
    try:
        for line in env_file.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                continue
            k, v = stripped.split("=", 1)
            if k.strip() == key:
                return v.strip().strip('"').strip("'")
    except OSError:
        return ""
    return ""


def auth_config():
    """Return public auth configuration for the browser (never secrets)."""
    url = _env_value("SUPABASE_URL").rstrip("/")
    anon_key = _env_value("SUPABASE_ANON_KEY")
    configured = bool(url and anon_key)
    return {
        "mode": "supabase" if configured else "disabled",
        "enabled": configured,
        "supabaseUrl": url if configured else "",
        "supabaseAnonKey": anon_key if configured else "",
        "providers": ["google", "github", "email"] if configured else [],
    }


def build_csp(supabase_url=None):
    """Build Content-Security-Policy allowing Supabase auth/data calls when configured."""
    raw = (
        supabase_url
        if supabase_url is not None
        else _env_value("SUPABASE_URL")
    )
    connect = ["'self'"]
    if raw:
        parts = urlsplit(raw)
        if parts.scheme in ("http", "https") and parts.netloc:
            connect.append(f"{parts.scheme}://{parts.netloc}")
    return (
        "default-src 'self'; "
        f"connect-src {' '.join(connect)}; "
        "frame-ancestors 'none'; "
        "img-src 'self' data: https:"
    )


CSP = build_csp()
DEFAULT_REFRESH = world.ADAPTERS
REFRESH_MAX_AGE = timedelta(hours=24)

# Explicit allowlist for public production deployments: never list catalog/ blindly.
PUBLIC_CATALOG_FILES = (
    "organizer.json",
    "globalfeed.json",
    "devpost.json",
    "links.json",
    "insights.json",
    "mlh.json",
    "registry.json",
)
PUBLIC_STATUS_FILES = ("mlh.status", "globalfeed.status", "devpost.status")
EMPTY_ARCHIVE = {"rows": [], "fetched": None, "source": ""}

MAX_QUERY_BYTES = 8192
MAX_QUERY_FIELDS = 128
MAX_SELECTION_IDS = 100

STATIC_FILES = {
    "/": ("index.html", "text/html"),
    "/main.js": ("main.js", "text/javascript"),
    "/main.css": ("main.css", "text/css"),
    "/match.js": ("match.js", "text/javascript"),
    "/auth.js": ("auth.js", "text/javascript"),
    "/teams.js": ("teams.js", "text/javascript"),
    "/skyline.js": ("skyline.js", "text/javascript"),
}


def bundled_events():
    """Load the reviewed events.csv baseline in memory without touching events.sqlite."""
    bundled = (ROOT / "events.csv").read_text(encoding="utf-8")
    mem = catalog(":memory:")
    try:
        ingest(mem, bundled)
        return events(mem)
    finally:
        mem.close()


def catalog_signature(directory=world.DIRECTORY):
    """Stat signature of the allowlisted public catalog files."""
    src_dir = Path(directory)
    sig = []
    for name in (*PUBLIC_CATALOG_FILES, *PUBLIC_STATUS_FILES):
        try:
            st = (src_dir / name).stat()
        except OSError:
            continue
        sig.append((name, st.st_mtime_ns, st.st_size))
    return tuple(sig)


def load_public_world(directory=world.DIRECTORY, *, now=None):
    """Build the public catalog and health summary using an explicit file allowlist."""
    reviewed = bundled_events()
    src_dir = Path(directory)
    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp)
        for name in (*PUBLIC_CATALOG_FILES, *PUBLIC_STATUS_FILES):
            candidate = src_dir / name
            if candidate.is_file():
                shutil.copyfile(candidate, stage / name)
        items = world.combine(reviewed, directory=stage, now=now)
        report = world.health(directory=stage, now=now)
    return items, report


def _parse_stamp(value):
    if not value or not isinstance(value, str):
        return None
    try:
        dt = datetime.fromisoformat(value)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def stale_providers(directory=world.DIRECTORY, *, now=None, max_age=REFRESH_MAX_AGE):
    """Providers in world.ADAPTERS whose feed is missing or older than max_age.

    Respects a once-per-max_age cooldown via lastAttempt so repeated startups
    do not hammer an upstream source after a recent attempt.
    """
    current = (now or datetime.now(UTC)).astimezone(UTC)
    report = world.health(directory=directory, now=current)
    sources = report.get("sources", {})
    due = []
    for name in world.ADAPTERS:
        info = sources.get(name, {})
        attempt_at = _parse_stamp(info.get("lastAttempt"))
        if attempt_at is not None and (current - attempt_at) < max_age:
            continue
        if info.get("status") in ("missing", "invalid") or not info.get("upcoming"):
            due.append(name)
            continue
        fetched_at = _parse_stamp(info.get("fetched"))
        if fetched_at is None and info.get("checked"):
            fetched_at = _parse_stamp(f"{info['checked']}T00:00:00+00:00")
        if fetched_at is None or (current - fetched_at) > max_age:
            due.append(name)
    return due


def select_rows(items, query, *, by_id=None):
    """Parse and bound ?id=... query selections. Raise ValueError when invalid."""
    if len(query) > MAX_QUERY_BYTES:
        raise ValueError("Query string too large")
    args = parse_qs(query, max_num_fields=MAX_QUERY_FIELDS)
    raw_ids = args.get("id", [])
    if not 1 <= len(raw_ids) <= MAX_SELECTION_IDS:
        raise ValueError("Invalid selection size")
    ids = set(raw_ids)
    if any(not 1 <= len(i) <= 60 for i in ids):
        raise ValueError("Invalid event ID")
    if by_id is not None:
        if not ids <= by_id.keys():
            raise ValueError("Unknown event ID")
        rows = [e for e in items if e["id"] in ids]
    else:
        rows = [e for e in items if e["id"] in ids]
        if len(rows) != len(ids):
            raise ValueError("Unknown event ID")
    return rows, args


def render_selection(path, items, query, now, *, by_id=None):
    """Compute /plan, /saved.ics or /cutoffs.ics payload for a bounded selection."""
    rows, args = select_rows(items, query, by_id=by_id)
    if path == "/plan":
        pin = args.get("pin", [""])[0]
        hours_raw = args.get("hours", ["0"])[0]
        if len(pin) > 60 or len(hours_raw) > 6:
            raise ValueError("Invalid plan parameter")
        plan = decide(rows, now, pin, int(hours_raw))
        return json.dumps(plan).encode("utf-8"), "application/json", None
    if path == "/saved.ics":
        return ical(rows), "text/calendar", "haktwo.ics"
    if path == "/cutoffs.ics":
        return cutoff_ical(rows, now), "text/calendar", "haktwo-cutoffs.ics"
    raise ValueError("Unknown selection route")

"""Worldwide catalog: last-good provider snapshots merged under reviewed events.

Each ``catalog/NAME.json`` is one provider's last accepted feed, either a plain
list of rows or ``{"fetched": ..., "rows": [...]}``. A refresh replaces a file
atomically or not at all. ``organizer.json`` holds manually reviewed rows that
refresh never writes, and ``links.json`` maps reviewed event IDs to application
URLs. ``registry.json`` remembers which ID and calendar UID a listing first had,
so saved choices survive later feeds.
"""

import contextlib
try:
    import fcntl
except ImportError:  # Windows does not ship POSIX fcntl.
    fcntl = None
import hashlib
import importlib
import json
import os
import re
import tempfile
import unicodedata
from datetime import UTC, date, datetime
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit

from events import (
    CUTOFF_FIELDS,
    FIELDS,
    ROOT,
    bounds,
    calendar_stem,
    clean,
    day,
    facts,
    has_attendance_dates,
    public_url,
    validate,
)

DIRECTORY = ROOT / "catalog"
# The only modules refresh may import. Earlier names win when two list an event.
ADAPTERS = ("mlh", "globalfeed")
PROVIDERS = (*ADAPTERS, "devpost")
INSIGHT_CHOICES = {
    "level": ("beginner", "intermediate", "advanced"),
    "travel": ("covered", "partial", "none"),
    "stage": ("school", "university"),
}
META = ["country", "source", "provider", "applyUrl"]
MAX_BYTES = 8_000_000
MAX_ROWS = 5000
# Below this many upcoming rows, a smaller feed is not evidence of truncation.
TRUNCATION_FLOOR = 4
STALE_DAYS = 14
LOCAL_COUNTRY = {
    ("America/Toronto", "ON"): "CA",
    ("America/Toronto", "QC"): "CA",
    ("America/Chicago", "IL"): "US",
}


def _now(now):
    now = now or datetime.now(UTC)
    if now.utcoffset() is None:
        raise ValueError("Supply a time with a zone")
    return now.astimezone(UTC)


def _ended(event, now):
    end = (
        event["endUTC"]
        if has_attendance_dates(event)
        else bounds(event["end"], "")[1]
    )
    return datetime.fromisoformat(end) <= now


def _row(raw):
    """Validate one provider row into the stored event shape plus metadata."""
    if not isinstance(raw, dict) or set(raw) != set(FIELDS + META):
        raise ValueError("Expected the event columns plus " + ", ".join(META))
    if not isinstance(raw["cutoffs"], list):
        raise ValueError("cutoffs must be a list")
    event = validate({k: raw[k] for k in FIELDS})
    meta = {k: clean(raw[k], k) for k in META}
    if meta["country"] and not re.fullmatch(r"[A-Z]{2}", meta["country"]):
        raise ValueError("country is a two letter code or empty")
    if not 1 <= len(meta["provider"]) <= 40:
        raise ValueError("Missing or long provider")
    public_url(meta["source"])
    if meta["applyUrl"]:
        public_url(meta["applyUrl"])
    if meta["provider"] == "Devpost":
        # Legacy snapshots stored submission_period_dates as start/end.
        # Retain the range for discovery and identity matching.
        meta["dateKind"] = "submission"
    return {**event, **meta}


# Matching


def _plain(text):
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    return "".join(c for c in decomposed if not unicodedata.combining(c))


def _roman(word):
    if not re.fullmatch(r"x{0,2}(ix|iv|v?i{0,3})", word) or not word:
        return None
    total, previous = 0, 0
    for char in reversed(word):
        value = {"i": 1, "v": 5, "x": 10}[char]
        total += value if value >= previous else -value
        previous = max(previous, value)
    return total


def _title(title):
    """Split a title into a comparable name and an edition number, if any."""
    text = re.sub(r"['’]\d\d\b|\b20\d\d\b", " ", _plain(title))
    words = re.findall(r"[^\W_]+", text)
    edition = None
    if len(words) > 1:
        last = words[-1]
        number = re.fullmatch(r"(\d{1,3})(st|nd|rd|th)?", last)
        edition = int(number[1]) if number else _roman(last)
        if edition is not None:
            words = words[:-1]
    for i, word in enumerate(words):
        ordinal = re.fullmatch(r"(\d{1,3})(st|nd|rd|th)", word)
        if ordinal and len(words) > 1:
            edition = int(ordinal[1])
            del words[i]
            break
    kept = [w for w in words if w not in {"hackathon", "annual"}]
    return "".join(kept or words), edition


def _link(url):
    u = urlsplit(url)
    query = urlencode(
        sorted(
            (k, v)
            for k, v in parse_qsl(u.query)
            if not k.startswith("utm_") and k not in {"ref", "source"}
        )
    )
    host = (u.hostname or "").removeprefix("www.")
    return host, u.path.rstrip("/"), query


def _cities(city):
    parts = re.split(r"[-/,&–]", _plain(city))
    return {
        re.sub(r"\bcity\b|[\W_]", "", p) or re.sub(r"[\W_]", "", p) for p in parts
    } - {""}


def _editions_clash(a, b):
    x, y = _title(a["title"])[1], _title(b["title"])[1]
    return x is not None and y is not None and x != y


def _same(a, b):
    """Whether two listings describe one event. Doubt keeps them apart."""
    if a["country"] and b["country"] and a["country"] != b["country"]:
        return False
    if _editions_clash(a, b):
        return False
    starts = day(a["start"]), day(b["start"])
    ends = day(a["end"]), day(b["end"])
    exact = starts[0] == starts[1] and ends[0] == ends[1]
    if a["provider"] == b["provider"]:
        near = exact
    else:
        near = (
            abs((starts[0] - starts[1]).days) <= 1
            and (max(starts) - min(ends)).days <= 1
        )
    moved = (
        a["provider"] != b["provider"]
        and "Organizer" in (a["provider"], b["provider"])
        and _title(a["title"])[0] == _title(b["title"])[0]
        and _link(a["url"]) == _link(b["url"])
        and _cities(a["city"]) & _cities(b["city"])
        and abs((starts[0] - starts[1]).days) <= 14
    )
    if moved:  # A directory still shows old dates; the organizer's own dates win.
        return True
    if not near:
        return False
    modes = {a["mode"], b["mode"]}
    if modes == {"Online"}:
        place = True
    elif modes == {"Online", "Hybrid"} and exact:
        # Directories frequently list a Hybrid event as Online on identical dates.
        place = True
    else:
        place = "Online" not in modes and bool(_cities(a["city"]) & _cities(b["city"]))
    link = _link(a["url"]) == _link(b["url"])
    if _title(a["title"])[0] == _title(b["title"])[0]:
        return place or link
    return link and place and exact


# Files


def _write(path, value):
    """Replace a JSON file in one step, leaving the old one on any failure."""
    body = json.dumps(value, indent=1, ensure_ascii=False, allow_nan=False) + "\n"
    handle, temp = tempfile.mkstemp(dir=path.parent, prefix=".", suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as out:
            if hasattr(os, "fchmod"):
                os.fchmod(out.fileno(), 0o644)
            out.write(body)
            out.flush()
            os.fsync(out.fileno())
        os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)


def _read(path):
    with path.open("rb") as src:
        body = src.read(MAX_BYTES + 1)
    if len(body) > MAX_BYTES:
        raise ValueError(f"{path.name} is too large")
    try:
        return json.loads(body.decode("utf-8-sig"))
    except RecursionError as err:
        raise ValueError(f"{path.name} is nested too deeply") from err


def _snapshot(directory, name):
    """Return (rows, fetched, invalid count). Missing files raise OSError."""
    data = _read(Path(directory) / f"{name}.json")
    fetched = None
    if isinstance(data, dict):
        data, fetched = data.get("rows"), data.get("fetched")
    if not isinstance(data, list) or len(data) > MAX_ROWS:
        raise ValueError(f"{name}.json does not hold a list of events")
    rows, invalid, seen = [], 0, set()
    for raw in data:
        try:
            event = _row(raw)
        except ValueError:
            invalid += 1
            continue
        if event["id"] in seen:
            invalid += 1
            continue
        seen.add(event["id"])
        rows.append(event)
    return rows, fetched, invalid


def _provider_rows(directory):
    found = []
    for name in PROVIDERS:
        try:
            rows = _snapshot(directory, name)[0]
        except (OSError, ValueError):
            continue
        found += sorted(rows, key=lambda e: e["id"])
    return found


def _organizer_rows(directory):
    try:
        return sorted(_snapshot(directory, "organizer")[0], key=lambda e: e["id"])
    except (OSError, ValueError):
        return []


def _links(directory):
    """Return the usable entries of links.json and how many were refused."""
    try:
        data = _read(Path(directory) / "links.json")
    except FileNotFoundError:
        return {}, 0
    except (OSError, ValueError):
        return {}, 1
    if not isinstance(data, dict):
        return {}, 1
    links = {}
    for key, value in data.items():
        try:
            url = clean(value, "link")
            public_url(url)
        except ValueError:
            continue
        links[key] = url
    return links, len(data) - len(links)


def _insight(raw):
    """Validate one insights.json entry. Organizer facts only, all but two optional."""
    if not isinstance(raw, dict):
        raise ValueError("Expected an object")
    date.fromisoformat(raw["checked"])
    fact = {"url": clean(raw["url"], "url"), "checked": raw["checked"]}
    public_url(fact["url"])
    for name, choices in INSIGHT_CHOICES.items():
        if raw.get(name):
            if raw[name] not in choices:
                raise ValueError(f"Unknown {name}")
            fact[name] = raw[name]
    for name, limit in (("levelWhy", 80), ("prizes", 60), ("group", 60)):
        if raw.get(name):
            fact[name] = clean(raw[name], name)
            if len(fact[name]) > limit:
                raise ValueError(f"Long {name}")
    if raw.get("size") is not None:
        if type(raw["size"]) is not int or not 1 <= raw["size"] <= 100000:
            raise ValueError("Invalid size")
        fact["size"] = raw["size"]
    if raw.get("countries"):
        codes = raw["countries"]
        if not all(re.fullmatch("[A-Z]{2}", code) for code in codes):
            raise ValueError("Invalid countries")
        fact["countries"] = codes
    if len(fact) == 2:
        raise ValueError("No facts")
    return fact


def _insights(directory):
    """Return usable insights.json entries by event ID. A bad entry is skipped."""
    try:
        data = _read(Path(directory) / "insights.json")
    except (OSError, ValueError):
        return {}
    found = {}
    for key, raw in data.items() if isinstance(data, dict) else ():
        try:
            found[key] = _insight(raw)
        except (KeyError, TypeError, ValueError):
            continue
    return found


def _registry(directory):
    try:
        entries = _read(Path(directory) / "registry.json")["events"]
        if all(
            isinstance(v["ids"], list)
            and isinstance(v["uid"], str)
            and isinstance(v["rev"], int)
            and isinstance(v["digest"], str)
            for v in entries.values()
        ):
            return entries
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        pass
    return {}


# Merge


def _digest(event):
    claim = [facts(event), event["country"], event["applyUrl"]]
    return hashlib.sha256(json.dumps(claim, sort_keys=True).encode()).hexdigest()[:16]


def _local(event):
    country = LOCAL_COUNTRY.get((event["zone"], event["region"]), "")
    return {
        **event,
        "country": event.get("country") or country,
        "source": event.get("source") or event["url"],
        "provider": event.get("provider") or "Haktwo",
        "applyUrl": event.get("applyUrl", ""),
    }


def _evidence(event):
    return max((c["checked"] for c in event["cutoffs"]), default="")


def _listing(event):
    return {"provider": event["provider"], "source": event["source"]}


def _mlh_listing_url(url, source):
    host = (urlsplit(url).hostname or "").casefold()
    if host in {"mlh.com", "www.mlh.com", "events.mlh.io"} or host.endswith(
        (".mlh.com", ".mlh.io")
    ):
        return url
    return source


def _strip_mlh_tags(text):
    return "" if text.startswith("MLH listing tags") else text


def _group(local_events, reviewed, rows, now):
    """Put listings of one event together. Reviewed records are never combined."""
    groups = [{"kind": "local", "members": [_local(e)]} for e in local_events]
    for kind, candidates in (("organizer", reviewed), ("provider", rows)):
        # Reviewed records can only join a local event, never each other.
        open_to = ("local",) if kind == "organizer" else ("local", "organizer", kind)
        for row in candidates:
            if _ended(row, now):
                continue
            for group in groups:
                members = group["members"]
                if (
                    group["kind"] in open_to
                    and any(_same(row, m) for m in members)
                    and not any(_editions_clash(row, m) for m in members)
                ):
                    members.append(row)
                    break
            else:
                groups.append({"kind": kind, "members": [row]})
    return groups


def _identify(groups, known):
    """Choose one ID per group, keeping the one saved choices already use."""
    taken = set()
    for group in groups:
        group["id"] = None
        if group["kind"] == "local":
            group["id"] = group["members"][0]["id"]
            taken.add(group["id"])
    for group in groups:
        first = group["members"][0]["id"]
        if group["kind"] == "organizer" and first not in taken:
            group["id"] = first
            taken.add(first)
    present = {m["id"] for g in groups for m in g["members"]}
    # Groups that still hold their remembered ID claim it before any others.
    for group in groups:
        ids = [m["id"] for m in group["members"]]
        if group["id"] is None and group["kind"] == "provider":
            group["id"] = next(
                (
                    known[i]
                    for i in ids
                    if known.get(i) in ids and known[i] not in taken
                ),
                None,
            )
            if group["id"]:
                taken.add(group["id"])
    for group in groups:
        if group["id"]:
            continue
        ids = [m["id"] for m in group["members"]]
        options = [known[i] for i in ids if i in known and known[i] not in present]
        choice = next((i for i in options + ids if i not in taken), None)
        if choice is None:
            # Two different events arrived under one ID. Keep both.
            seed = "|".join([ids[0], group["members"][0]["key"]])
            choice = ids[0][:51] + "-" + calendar_stem(seed)[:8]
        group["id"] = choice
        taken.add(choice)
    return taken, present


def _merge(local_events, reviewed, rows, registry, links, now):
    """Group listings, then give each group one stable identity."""
    groups = _group(local_events, reviewed, rows, now)
    known = {i: key for key, entry in registry.items() for i in entry["ids"]}
    taken, present = _identify(groups, known)

    merged, claimed, inherited = [], set(taken), set()
    for group in groups:
        members, canonical, kind = group["members"], group["id"], group["kind"]
        first = next((m for m in members if has_attendance_dates(m)), members[0])
        event = dict(first, id=canonical)
        if kind == "provider":
            if event["provider"] == "MLH":
                event["eligibility"] = _strip_mlh_tags(event["eligibility"])
            for other in members:
                if other is first:
                    continue
                other_elig = (
                    _strip_mlh_tags(other["eligibility"])
                    if other["provider"] == "MLH"
                    else other["eligibility"]
                )
                event["venue"] = event["venue"] or other["venue"]
                event["eligibility"] = event["eligibility"] or other_elig
                event["country"] = event["country"] or other["country"]
                if event["provider"] != "MLH":
                    event["applyUrl"] = event["applyUrl"] or other["applyUrl"]
            # The most recently checked application evidence wins.
            event["cutoffs"] = max(members, key=_evidence)["cutoffs"]
            if event["provider"] == "MLH":
                event["url"] = _mlh_listing_url(event["url"], event["source"])
                event["applyUrl"] = ""
        else:
            event["applyUrl"] = links.get(canonical, event["applyUrl"])

        ids = {m["id"] for m in members}
        owners = [canonical, *(known[i] for i in sorted(ids) if i in known)]
        owner = next(
            (
                k
                for k in owners
                if k in registry
                and k not in inherited
                and (k == canonical or k not in taken)
            ),
            None,
        )
        entry = registry.get(owner)
        if owner:
            inherited.add(owner)
            ids |= set(entry["ids"]) - present
        aliases = sorted(ids - claimed - {canonical})
        claimed.update(aliases)
        event["aliases"] = aliases
        listings = [_listing(m) for m in members]
        event["listings"] = [x for n, x in enumerate(listings) if x not in listings[:n]]
        if kind != "local":
            event["uid"] = (
                entry["uid"] if entry else calendar_stem("world|" + canonical)
            )
            event["rev"] = (
                entry["rev"] + (entry["digest"] != _digest(event)) if entry else 0
            )
        event["cutoffs"] = [dict(c) for c in event["cutoffs"]]
        merged.append(event)
    return sorted(merged, key=lambda e: (e["start"], e["title"], e["id"]))


def _valid(raw_rows):
    rows = []
    for raw in raw_rows:
        try:
            rows.append(_row(raw))
        except ValueError:
            continue
    return rows


def compile_rows(local_events, raw_rows, now=None, registry=None):
    """Merge raw provider rows, highest priority first, under local events.

    Invalid rows are left out so that one bad listing cannot hide the rest.
    """
    return _merge(local_events, [], _valid(raw_rows), registry or {}, {}, _now(now))


def combine(local_events, directory=DIRECTORY, now=None):
    """Return reviewed events plus last-good listings. Never writes."""
    insights = _insights(directory)
    merged = _merge(
        local_events,
        _organizer_rows(directory),
        _provider_rows(directory),
        _registry(directory),
        _links(directory)[0],
        _now(now),
    )
    for event in merged:
        ids = (event["id"], *event["aliases"])
        event["insight"] = next((insights[i] for i in ids if i in insights), None)
    return merged


# Refresh


def _remember(registry, directory, now):
    """Record the identity of every listed event currently on disk."""
    reviewed, rows = _organizer_rows(directory), _provider_rows(directory)
    links = _links(directory)[0]
    for event in _merge([], reviewed, rows, registry, links, now):
        ids = {event["id"], *event["aliases"]}
        for key, entry in registry.items():
            if key != event["id"]:
                entry["ids"] = [i for i in entry["ids"] if i not in ids]
        registry[event["id"]] = {
            "ids": sorted(ids),
            "uid": event["uid"],
            "rev": event["rev"],
            "digest": _digest(event),
        }
    for key in [k for k, v in registry.items() if not v["ids"]]:
        del registry[key]


def _accept(raw_rows, directory, name, now, force):
    """Check a fetched feed against the last good one. Return (rows, previous)."""
    if not isinstance(raw_rows, list) or not raw_rows:
        raise ValueError("Empty feed")
    if len(raw_rows) > MAX_ROWS:
        raise ValueError("Feed has too many rows")
    keep, events, seen = [], [], set()
    for n, raw in enumerate(raw_rows, 1):
        try:
            event = _row(raw)
        except ValueError as err:
            raise ValueError(f"Row {n} · {err}") from err
        if event["id"] in seen:
            raise ValueError(f"Row {n} repeats {event['id']}")
        seen.add(event["id"])
        if not _ended(event, now):
            events.append(event)
            written = dict(
                raw,
                cutoffs=[{k: c[k] for k in CUTOFF_FIELDS} for c in event["cutoffs"]],
            )
            keep.append(written)
    if not keep:
        raise ValueError("Stale feed: every event has ended")
    try:
        old = _snapshot(directory, name)[0]
    except (OSError, ValueError):
        old = []
    if old and not force:
        newest = max(e["checked"] for e in events)
        if newest < max(e["checked"] for e in old):
            raise ValueError(f"Stale feed: last checked {newest}")
        live = [e for e in old if not _ended(e, now)]
        names = {(_title(e["title"])[0], e["start"]) for e in events}
        kept = sum(
            e["id"] in seen or (_title(e["title"])[0], e["start"]) in names
            for e in live
        )
        if len(live) >= TRUNCATION_FLOOR and kept * 2 < len(live):
            raise ValueError(
                f"Truncated feed: only {kept} of {len(live)} upcoming events remain"
            )
    if len(json.dumps(keep).encode()) > MAX_BYTES // 2:
        raise ValueError("Feed is too large")
    return keep, len(old)


def _fetch(name):
    return importlib.import_module(f"providers.{name}").fetch()


@contextlib.contextmanager
def _locked(directory):
    if fcntl is None:
        yield
        return
    handle = os.open(directory, os.O_RDONLY)
    try:
        fcntl.flock(handle, fcntl.LOCK_EX)
        yield
    finally:
        os.close(handle)


def refresh(names=None, directory=DIRECTORY, *, force=False, now=None, fetchers=None):
    """Fetch providers one by one. A rejected feed leaves its last good file.

    ``force`` accepts a much smaller or older-dated feed after review. Invalid
    and empty feeds are always rejected. ``fetchers`` replaces live adapters.
    """
    names = list(dict.fromkeys(names or ADAPTERS))
    unknown = [n for n in names if n not in ADAPTERS]
    if unknown:
        raise ValueError("Unknown provider: " + ", ".join(map(str, unknown)))
    now = _now(now)
    stamp = now.isoformat(timespec="seconds")
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    report = {"at": stamp, "ok": True, "sources": {}}
    with _locked(directory):
        registry = _registry(directory)
        _remember(registry, directory, now)
        for name in names:
            try:
                fetch = fetchers[name] if fetchers is not None else None
                raw = fetch() if fetch else _fetch(name)
                rows, previous = _accept(raw, directory, name, now, force)
                _write(directory / f"{name}.json", {"fetched": stamp, "rows": rows})
                result = {
                    "ok": True,
                    "count": len(rows),
                    "previous": previous,
                    "error": "",
                }
            except Exception as err:  # An adapter failure must not stop the others.
                try:
                    previous = len(_snapshot(directory, name)[0])
                except (OSError, ValueError):
                    previous = 0
                error = f"{type(err).__name__}: {err}"[:300]
                result = {
                    "ok": False,
                    "count": previous,
                    "previous": previous,
                    "error": error,
                }
                report["ok"] = False
            report["sources"][name] = result
            _write(
                directory / f"{name}.status",
                {"lastAttempt": stamp, "error": result["error"]},
            )
        _remember(registry, directory, now)
        _write(directory / "registry.json", {"events": registry})
    return report


def health(directory=DIRECTORY, now=None):
    """Summarize each provider without fetching anything."""
    now = _now(now)
    sources = {}
    for name in (*PROVIDERS, "organizer"):
        info = {
            "status": "missing",
            "count": 0,
            "upcoming": 0,
            "invalid": 0,
            "fetched": None,
            "checked": None,
            "lastAttempt": None,
            "error": "",
            "refreshEnabled": name in ADAPTERS,
        }
        attempted = ""
        try:
            attempt = _read(Path(directory) / f"{name}.status")
            info["lastAttempt"] = attempt["lastAttempt"]
            info["error"] = attempted = attempt["error"]
        except (OSError, ValueError, KeyError, TypeError):
            pass
        try:
            rows, info["fetched"], info["invalid"] = _snapshot(directory, name)
        except FileNotFoundError:
            pass
        except (OSError, ValueError) as err:
            info["status"] = "invalid"
            info["error"] = info["error"] or str(err)[:300]
        else:
            info["count"] = len(rows)
            info["upcoming"] = sum(not _ended(e, now) for e in rows)
            info["checked"] = max((e["checked"] for e in rows), default=None)
            old = info["checked"] is None or (
                (now.date() - day(info["checked"])).days > STALE_DAYS
            )
            info["status"] = "stale" if old or not info["upcoming"] else "ok"
            if info["invalid"]:
                info["status"] = "invalid"
        if attempted:
            info["status"] = "failed"
        sources[name] = info
    links, refused = _links(directory)
    return {
        "asOf": now.isoformat(timespec="seconds"),
        "sources": sources,
        "links": {"count": len(links), "invalid": refused},
    }

"""Event catalog with application cutoffs, deduplication and reviewed corrections."""

import csv
import hashlib
import io
import json
import re
import sqlite3
import unicodedata
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

ROOT = Path(__file__).resolve().parent
FIELDS = [
    "id",
    "title",
    "start",
    "end",
    "zone",
    "city",
    "region",
    "mode",
    "topic",
    "venue",
    "url",
    "checked",
    "eligibility",
    "cutoffs",
]
# The first published header. Those files and SQLite rows must keep loading.
LEGACY_FIELDS = [*FIELDS[:-1], "deadline"]
CUTOFF_FIELDS = [
    "id",
    "label",
    "opens",
    "closes",
    "zone",
    "source",
    "checked",
    "note",
    "status",
]
MODES = {"In person", "Online", "Hybrid"}
MOMENT = r"\d{4}-\d{2}-\d{2}(T([01]\d|2[0-3]):[0-5]\d)?"


def normalize(text):
    return "".join(
        c for c in unicodedata.normalize("NFKD", text.casefold()) if c.isalnum()
    )


def day(value):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("Use YYYY-MM-DD")
    d = date.fromisoformat(value)
    if not 1971 <= d.year <= 2099:
        raise ValueError("Only dates between 1971 and 2099 are supported")
    return d


def clean(value, name):
    if (
        not isinstance(value, str)
        or len(value) > 350
        or any(ord(c) < 32 for c in value)
    ):
        raise ValueError(f"Invalid {name}")
    return value.strip()


def public_url(value):
    url = urlsplit(value)
    if (
        url.scheme != "https"
        or not url.hostname
        or url.username is not None
        or any(c.isspace() for c in value)
        or chr(92) in value
    ):
        raise ValueError("Supply a public HTTPS event URL without credentials")


def time_zone(name):
    try:
        return ZoneInfo(name)
    except (ValueError, OSError, ZoneInfoNotFoundError) as err:
        raise ValueError("Unknown time zone") from err


def checked_day(value):
    if day(value) > datetime.now(UTC).date() + timedelta(days=1):
        raise ValueError("Source check is in the future")


def bounds(value, zone):
    """Earliest and latest UTC instant that a published moment could mean."""
    if not value:
        return None, None
    if "T" in value:
        first = last = datetime.fromisoformat(value)
    else:
        first = datetime.combine(day(value), time.min)
        last = first + timedelta(days=1)
    if not zone:
        first = first.replace(tzinfo=UTC) - timedelta(hours=14)
        last = last.replace(tzinfo=UTC) + timedelta(hours=12)
    else:
        tz = time_zone(zone)
        if "T" in value:
            # A repeated local hour has two instants.
            first, last = sorted(
                first.replace(tzinfo=tz, fold=f).astimezone(UTC) for f in (0, 1)
            )
        else:
            first = first.replace(tzinfo=tz).astimezone(UTC)
            last = last.replace(tzinfo=tz).astimezone(UTC)
    return first.isoformat(), last.isoformat()


def bounded(cutoff):
    opens = bounds(cutoff["opens"], cutoff["zone"])
    closes = bounds(cutoff["closes"], cutoff["zone"])
    return dict(
        cutoff,
        opensFrom=opens[0],
        opensTo=opens[1],
        closesFrom=closes[0],
        closesTo=closes[1],
    )


def legacy_cutoffs(deadline, url, checked):
    if not deadline:
        return []
    return [
        {
            "id": "deadline",
            "label": "Applications",
            "opens": "",
            "closes": deadline,
            "zone": "",
            "source": url,
            "checked": checked,
            "note": "",
            "status": "",
        }
    ]


def validate_cutoff(raw, last):
    required = set(CUTOFF_FIELDS) - {"status"}
    if not isinstance(raw, dict) or not required <= set(raw) <= set(CUTOFF_FIELDS):
        raise ValueError("Each cutoff needs: " + ", ".join(CUTOFF_FIELDS[:-1]))
    raw = {"status": "", **raw}
    c = {k: clean(raw[k], f"cutoff {k}") for k in CUTOFF_FIELDS}
    if not re.fullmatch(r"[a-z0-9-]{1,30}", c["id"]):
        raise ValueError("Use a lowercase cutoff ID with digits or dashes")
    if not 1 <= len(c["label"]) <= 40 or len(c["note"]) > 200:
        raise ValueError("Cutoff label or note is missing or too long")
    # "closed" records an organizer saying so without publishing when.
    if c["status"] not in {"", "closed"} or (c["status"] and c["closes"]):
        raise ValueError("Cutoff status is empty, or closed with no closes value")
    tz = time_zone(c["zone"]) if c["zone"] else None
    for name in ("opens", "closes"):
        value = c[name]
        if not value:
            continue
        if not re.fullmatch(MOMENT, value):
            raise ValueError("Use YYYY-MM-DD or YYYY-MM-DDTHH:MM for cutoffs")
        day(value[:10])
        if tz and "T" in value:
            local = datetime.fromisoformat(value)
            back = local.replace(tzinfo=tz).astimezone(UTC).astimezone(tz)
            if back.replace(tzinfo=None) != local:
                raise ValueError(f"Cutoff {name} is skipped by daylight saving time")
    # Compare only as precisely as the less precise of the two was published.
    shared = min(len(c["opens"]), len(c["closes"]))
    if c["opens"][:shared] > c["closes"][:shared]:
        raise ValueError("Cutoff opens after it closes")
    if c["closes"][:10] > last.isoformat():
        raise ValueError("Application date is after the event")
    public_url(c["source"])
    checked_day(c["checked"])
    return bounded(c)


def validate_cutoffs(value, last):
    if isinstance(value, str):
        try:
            value = json.loads(value) if value.strip() else []
        except json.JSONDecodeError as err:
            raise ValueError("Invalid cutoffs JSON") from err
    if not isinstance(value, list) or len(value) > 6:
        raise ValueError("Cutoffs must be a list of at most 6")
    cutoffs = [validate_cutoff(c, last) for c in value]
    if len({c["id"] for c in cutoffs}) != len(cutoffs):
        raise ValueError("Cutoff IDs must be unique within an event")
    return cutoffs


def validate(event):
    if not isinstance(event, dict) or set(event) not in (
        set(FIELDS),
        set(LEGACY_FIELDS),
    ):
        raise ValueError("Expected the columns from events.csv")
    e = {}
    for name, v in event.items():
        if name == "cutoffs":
            continue
        e[name] = clean(v, name)
        if not e[name] and name not in {"deadline", "eligibility", "venue"}:
            raise ValueError(f"Missing {name}")
    if not re.fullmatch(r"[a-z0-9-]{1,60}", e["id"]):
        raise ValueError("Use a lowercase ID with digits or dashes")
    if e["mode"] not in MODES or not normalize(e["title"]) or not normalize(e["city"]):
        raise ValueError("Invalid mode, title or city")
    public_url(e["url"])
    zone = time_zone(e["zone"])
    first, last = day(e["start"]), day(e["end"])
    if not 0 <= (last - first).days <= 60:
        raise ValueError("Invalid event range")
    checked_day(e["checked"])
    if "deadline" in e:
        deadline = e.pop("deadline")
        if deadline:
            day(deadline)
        value = legacy_cutoffs(deadline, e["url"], e["checked"])
    else:
        value = event["cutoffs"]
    e["cutoffs"] = validate_cutoffs(value, last)
    e = {name: e[name] for name in FIELDS}
    e["key"] = "|".join([normalize(e["title"]), e["start"], normalize(e["city"])])
    for field, d in [("startUTC", first), ("endUTC", last + timedelta(days=1))]:
        e[field] = (
            datetime.combine(d, datetime.min.time(), tzinfo=zone)
            .astimezone(UTC)
            .isoformat()
        )
    return e


def catalog(path=":memory:"):
    db = sqlite3.connect(path)
    db.execute(
        "CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY, match_key TEXT UNIQUE, data TEXT NOT NULL)"
    )
    return db


def calendar_stem(key):
    return hashlib.sha256(key.encode()).hexdigest()[:28]


def new_uid(e, taken):
    # A renamed record keeps its first UID, so its old key can come round again.
    uid = calendar_stem(e["key"])
    if uid in taken:
        uid = calendar_stem(e["key"] + "|" + e["id"])
    taken.add(uid)
    return uid


def stored(data):
    """Read a SQLite row, upgrading the first schema without writing to it."""
    e = json.loads(data)
    if "deadline" in e:
        old = legacy_cutoffs(e.pop("deadline"), e["url"], e["checked"])
        e["cutoffs"] = [bounded(c) for c in old]
    for c in e["cutoffs"]:
        c.setdefault("status", "")
    e.setdefault("uid", calendar_stem(e["key"]))
    e.setdefault("rev", 0)
    return e


def written(cutoffs):
    return [{k: c[k] for k in CUTOFF_FIELDS} for c in cutoffs]


def facts(e):
    """What a record claims, without its ID, check dates or computed fields."""
    claim = {k: e[k] for k in FIELDS if k not in {"id", "checked", "cutoffs"}}
    claim["cutoffs"] = sorted(
        ({k: c[k] for k in CUTOFF_FIELDS if k != "checked"} for c in e["cutoffs"]),
        key=lambda c: c["id"],
    )
    return claim


def evidence(e):
    return max([e["checked"], *(c["checked"] for c in e["cutoffs"])])


def merge_checks(old, new):
    """Advance check dates on two records with the same facts."""
    dates = {c["id"]: c["checked"] for c in new["cutoffs"]}
    moved = False
    for record, date_seen in [
        (old, new["checked"]),
        *((c, dates[c["id"]]) for c in old["cutoffs"]),
    ]:
        if date_seen > record["checked"]:
            record["checked"] = date_seen
            moved = True
    return moved


def parse(text, as_json):
    if len(text.encode()) > 500_000:
        raise ValueError("Maximum import is 500 KB")
    records = (
        json.loads(text)
        if as_json
        else list(csv.DictReader(io.StringIO(text), strict=True))
    )
    if not isinstance(records, list) or not 1 <= len(records) <= 500:
        raise ValueError("Import 1–500 events")
    valid = []
    for i, record in enumerate(records, 1):
        try:
            valid.append(validate(record))
        except ValueError as err:
            raise ValueError(f"Record {i} · {err}") from err
    return valid


def ingest(db, text, *, as_json=False):
    records = parse(text, as_json)
    added = duplicates = 0
    with db:
        taken = {stored(row[0])["uid"] for row in db.execute("SELECT data FROM events")}
        for i, e in enumerate(records, 1):
            matches = db.execute(
                "SELECT data FROM events WHERE id=? OR match_key=?", (e["id"], e["key"])
            ).fetchall()
            if matches:
                old = stored(matches[0][0])
                if (
                    len(matches) != 1
                    or facts(e) != facts(old)
                    or e["key"] != old["key"]
                ):
                    raise ValueError(
                        f"Record {i} conflicts with {old['id']}. No changes saved."
                    )
                if merge_checks(old, e):
                    db.execute(
                        "UPDATE events SET data=? WHERE id=?",
                        (json.dumps(old), old["id"]),
                    )
                duplicates += 1
            else:
                e = dict(e, uid=new_uid(e, taken), rev=0)
                db.execute(
                    "INSERT INTO events VALUES (?,?,?)",
                    (e["id"], e["key"], json.dumps(e)),
                )
                added += 1
    return {"added": added, "duplicates": duplicates}


def revise(db, text, *, as_json=False, apply=False):
    """Preview reviewed corrections, or with apply=True write them all at once.

    A record keeps its stored ID and calendar UID. Only newer evidence can
    change it, and records missing from the input are left alone.
    """
    records = parse(text, as_json)
    report = {"added": [], "changed": [], "rechecked": 0, "stale": [], "applied": apply}
    with db:
        if apply:
            db.execute("BEGIN IMMEDIATE")
        raw = dict(db.execute("SELECT id, data FROM events"))
        current = {i: stored(data) for i, data in raw.items()}
        by_key = {e["key"]: i for i, e in current.items()}
        keys = {i: e["key"] for i, e in current.items()}
        taken = {e["uid"] for e in current.values()}
        seen, inserts, updates = set(), [], []
        for n, e in enumerate(records, 1):

            def refuse(reason, n=n):
                raise ValueError(f"Record {n} {reason}. No changes saved.")

            hits = {i for i in (e["id"], by_key.get(e["key"])) if i in current}
            if len(hits) > 1:
                refuse("matches two events: " + " and ".join(sorted(hits)))
            target = hits.pop() if hits else e["id"]
            if target in seen:
                refuse(f"repeats {target}")
            seen.add(target)
            old = current.get(target)
            if old is None:
                inserts.append(dict(e, uid=new_uid(e, taken), rev=0))
                report["added"].append(target)
                keys[target] = e["key"]
                continue
            if abs((day(e["start"]) - day(old["start"])).days) > 180:
                refuse(f"looks like another edition of {target}. Give it a new ID")
            before, after = facts(old), facts(e)
            if evidence(e) < evidence(old):
                report["stale"].append(target)
            elif evidence(e) == evidence(old):
                if before != after:
                    refuse(f"disagrees with {target} checked the same day")
            elif before == after:
                merge_checks(old, e)
                updates.append(old)
                report["rechecked"] += 1
            else:
                fields = {
                    k: (
                        [written(old[k]), written(e[k])]
                        if k == "cutoffs"
                        else [old[k], e[k]]
                    )
                    for k in after
                    if before[k] != after[k]
                }
                report["changed"].append({"id": target, "fields": fields})
                updates.append(dict(e, id=target, uid=old["uid"], rev=old["rev"] + 1))
                keys[target] = e["key"]
        if len(set(keys.values())) != len(keys):
            raise ValueError(
                "Two events would share a title, start date and city. No changes saved."
            )
        if apply:
            db.execute(
                "CREATE TABLE IF NOT EXISTS revisions("
                "n INTEGER PRIMARY KEY, id TEXT NOT NULL, replaced TEXT NOT NULL, data TEXT NOT NULL)"
            )
            stamp = datetime.now(UTC).isoformat(timespec="seconds")
            for e in updates:
                db.execute(
                    "INSERT INTO revisions(id, replaced, data) VALUES (?,?,?)",
                    (e["id"], stamp, raw[e["id"]]),
                )
                db.execute(
                    "UPDATE events SET match_key=?, data=? WHERE id=?",
                    (e["key"], json.dumps(e), e["id"]),
                )
            for e in inserts:
                db.execute(
                    "INSERT INTO events VALUES (?,?,?)",
                    (e["id"], e["key"], json.dumps(e)),
                )
    return report


def events(db):
    return sorted(
        (stored(row[0]) for row in db.execute("SELECT data FROM events")),
        key=lambda e: (e["start"], e["title"]),
    )


def escape(text):
    return (
        text.replace(chr(92), chr(92) * 2)
        .replace(";", chr(92) + ";")
        .replace(",", chr(92) + ",")
    )


def fold(line):
    chunk = ""
    for char in line:
        if len((chunk + char).encode()) > 75:
            yield chunk
            chunk = " "
        chunk += char
    yield chunk


def calendar(entries):
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Haktwo//Schedule//EN",
        "CALSCALE:GREGORIAN",
    ]
    for entry in entries:
        lines += ["BEGIN:VEVENT", *entry, "END:VEVENT"]
    lines.append("END:VCALENDAR")
    return "".join(part + "\r\n" for line in lines for part in fold(line)).encode()


def all_day(value):
    end = day(value[1]) + timedelta(days=1)
    return [
        "DTSTART;VALUE=DATE:" + value[0].replace("-", ""),
        "DTEND;VALUE=DATE:" + end.strftime("%Y%m%d"),
    ]


def has_attendance_dates(event):
    return event.get("dateKind") != "submission"


def ical(selected):
    if not selected:
        raise ValueError("Select an event first")
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    entries = []
    for e in selected:
        if not has_attendance_dates(e):
            continue
        where = ", ".join(s for s in (e["venue"], e["city"], e["region"]) if s)
        entries.append(
            [
                f"UID:{e['uid']}@haktwo.local",
                f"SEQUENCE:{e['rev']}",
                "DTSTAMP:" + stamp,
                *all_day((e["start"], e["end"])),
                "SUMMARY:" + escape(e["title"]),
                "LOCATION:" + escape(where),
                "URL:" + e["url"],
            ]
        )
    if not entries:
        raise ValueError("No known attendance dates to export")
    return calendar(entries)


def cutoff_ical(selected, now):
    """One calendar entry per application cutoff that may still be ahead."""
    if now.utcoffset() is None:
        raise ValueError("Supply a time with a zone")
    stamp = now.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")
    entries = []
    for e in selected:
        for c in e["cutoffs"]:
            if not c["closes"] or datetime.fromisoformat(c["closesTo"]) <= now:
                continue
            published, zone = c["closes"], c["zone"]
            missing = ""
            if "T" in published and zone:
                instant = datetime.fromisoformat(c["closesFrom"])
                when = ["DTSTART:" + instant.strftime("%Y%m%dT%H%M%SZ")]
            else:
                when = all_day((published[:10], published[:10]))
                if "T" in published:
                    missing = (
                        f"Published time {published[11:]}. Time zone not published."
                    )
                elif zone:
                    missing = f"Closing time not published. Zone {zone}."
                else:
                    missing = "Closing time and time zone not published."
            about = " ".join(s for s in (missing, c["note"]) if s)
            entries.append(
                [
                    f"UID:{e['uid']}-{c['id']}@haktwo.local",
                    f"SEQUENCE:{e['rev']}",
                    "DTSTAMP:" + stamp,
                    *when,
                    "SUMMARY:" + escape(f"Apply: {e['title']} · {c['label']}"),
                    *(["DESCRIPTION:" + escape(about)] if about else []),
                    "URL:" + c["source"],
                ]
            )
    if not entries:
        raise ValueError("No upcoming published cutoffs to export")
    return calendar(entries)

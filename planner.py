"""Two independent questions: can I still apply, and can I attend?

Application state comes only from cutoffs, attendance only from event dates.
Nothing here reads a clock: the caller passes an aware ``now``.
"""

from datetime import UTC, datetime, timedelta

from events import has_attendance_dates

# Lower is better. A verified opening and an unverified one rank the same.
RANK = {"open": 0, "before": 0, "check": 1, "upcoming": 2, "unknown": 3, "closed": 4}


def schedule(events, pin="", hours=0):
    if hours not in (0, 24, 48, 120, 168):
        raise ValueError("Invalid travel buffer")
    if pin and not any(e["id"] == pin for e in events):
        raise ValueError("Unknown priority")
    unscheduled = [e["id"] for e in events if not has_attendance_dates(e)]
    if pin in unscheduled:
        pin = ""
    gap = timedelta(hours=hours)
    spans = {
        e["id"]: (
            datetime.fromisoformat(e["startUTC"]),
            datetime.fromisoformat(e["endUTC"]),
        )
        for e in events
        if has_attendance_dates(e)
    }

    def collides(a, b, buffer):
        x, y = spans[a]
        z, w = spans[b]
        return x < w + buffer and z < y + buffer

    # A required interval splits all compatible candidates into independent
    # left and right sets. Earliest finish maximizes cardinality on each side.
    ordered = sorted(spans, key=lambda i: (spans[i][1], spans[i][0], i))
    picks = []
    for key in ordered:
        if key != pin and pin and collides(key, pin, gap):
            continue
        if not picks or not collides(picks[-1], key, gap):
            picks.append(key)
    excluded = {}
    for key in ordered:
        if key not in picks:
            excluded[key] = [
                {
                    "id": k,
                    "reason": "dates" if collides(k, key, timedelta()) else "buffer",
                }
                for k in picks
                if collides(k, key, gap)
            ]
    return {"keep": picks, "excluded": excluded, "unscheduled": unscheduled}


def _utc(now):
    if not isinstance(now, datetime) or now.utcoffset() is None:
        raise ValueError("Supply a time with a time zone")
    return now.astimezone(UTC)


def _window(cutoff, now):
    """State of one cutoff from the UTC bounds of its opening and closing."""
    opens_from, opens_to, closes_from, closes_to = (
        datetime.fromisoformat(cutoff[k]) if cutoff[k] else None
        for k in ("opensFrom", "opensTo", "closesFrom", "closesTo")
    )
    if closes_to is None:
        # A dated organizer notice can establish closure without a timestamp.
        if (
            cutoff.get("status") == "closed"
            and cutoff["checked"] <= now.date().isoformat()
        ):
            return "closed"
        return "unknown"
    if now >= closes_to:
        return "closed"
    if now >= closes_from:
        return "check"
    if opens_from and now < opens_from:
        return "upcoming"
    if opens_to and now >= opens_to:
        return "open"
    return "before"


def application(event, now):
    now = _utc(now)
    cutoffs = event.get("cutoffs") or []
    windows = {c["id"]: _window(c, now) for c in cutoffs}

    def preference(c):
        state = windows[c["id"]]
        closes = c["closesTo"] or ""
        return RANK[state], closes, c["id"]

    best = min(cutoffs, key=preference, default=None)
    state = windows[best["id"]] if best else "unknown"
    return {
        "state": state,
        "next": None if state in ("unknown", "closed") else best["id"],
        "asOf": now.isoformat(timespec="seconds"),
        "windows": windows,
    }


def decide(events, now, pin="", hours=0):
    """The attendance plan plus every application still worth acting on."""
    now = _utc(now)
    applications = {e["id"]: application(e, now) for e in events}
    due = {
        e["id"]: datetime.fromisoformat(c["closesFrom"])
        for e in events
        for c in e.get("cutoffs") or []
        if c["id"] == applications[e["id"]]["next"]
    }
    return {
        **schedule(events, pin, hours),
        "asOf": now.isoformat(timespec="seconds"),
        "applications": applications,
        "applyOrder": sorted(due, key=lambda i: (due[i], i)),
    }

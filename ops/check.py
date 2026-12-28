"""Operational checks for a running Haktwo instance. Stdlib only.

Run against a candidate before a deploy, then on a schedule after one:

    python3 ops/check.py http://127.0.0.1:8790
    python3 ops/check.py https://guide.example.com --max-age-days 14

Covers liveness, the public read surface, plan and ICS correctness,
catalog freshness and the headers a deployment is expected to send.
TLS checks apply only to https targets. Prints PASS/WARN/FAIL lines;
exits 1 on any FAIL, and with --strict on any WARN too.
"""

import argparse
import json
import socket
import ssl
import sys
import time
from datetime import UTC, date, datetime
from http.client import HTTPConnection, HTTPSConnection
from urllib.parse import urlsplit

REQUIRED_EVENT_KEYS = {
    "id", "title", "start", "end", "zone", "city", "region", "mode",
    "topic", "venue", "url", "checked", "eligibility", "cutoffs",
    # Added by the worldwide contract.
    "country", "provider", "source", "applyUrl",
}


class Probe:
    def __init__(self, base, timeout):
        self.url = urlsplit(base)
        self.host = self.url.hostname
        self.port = self.url.port or (443 if self.url.scheme == "https" else 80)
        self.timeout = timeout
        self.results = []

    def emit(self, level, name, detail=""):
        print(f"{level:<5} {name:<28} {detail}")
        self.results.append((level, name))

    def get(self, path):
        cls = HTTPSConnection if self.url.scheme == "https" else HTTPConnection
        con = cls(self.host, self.port, timeout=self.timeout)
        start = time.perf_counter()
        try:
            con.request("GET", path)
            res = con.getresponse()
            body = res.read()
            return res.status, dict(res.getheaders()), body, time.perf_counter() - start
        except OSError:
            return 0, {}, b"", time.perf_counter() - start
        finally:
            con.close()

    def check(self, name, path, expect=200, budget_ms=None):
        try:
            status, headers, body, took = self.get(path)
        except OSError as exc:
            self.emit("FAIL", name, f"unreachable: {exc}")
            return None, {}, b""
        ms = took * 1000
        if status != expect:
            self.emit("FAIL", name, f"GET {path} -> {status}, want {expect}")
            return status, headers, body
        detail = f"{ms:.0f}ms"
        level = "PASS"
        if budget_ms and ms > budget_ms:
            level, detail = "WARN", detail + f" over {budget_ms}ms budget"
        self.emit(level, name, detail)
        return status, headers, body


def main():
    cli = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    cli.add_argument("base", help="http://127.0.0.1:8790 or https://host")
    cli.add_argument("--timeout", type=float, default=10.0)
    cli.add_argument("--budget-ms", type=float, default=1000.0,
                     help="warn when a read exceeds this")
    cli.add_argument("--max-age-days", type=int, default=14,
                     help="warn when newest 'checked' is older")
    cli.add_argument("--strict", action="store_true",
                     help="exit nonzero on WARN as well as FAIL")
    args = cli.parse_args()
    probe = Probe(args.base, args.timeout)

    status, _, body = probe.check("liveness /features", "/features",
                                  budget_ms=args.budget_ms)
    if status == 200:
        try:
            features = json.loads(body)
            if "search" not in features:
                probe.emit("FAIL", "features shape", "no 'search' key")
        except json.JSONDecodeError:
            probe.emit("FAIL", "features shape", "not JSON")

    probe.check("front page /", "/", budget_ms=args.budget_ms)
    probe.check("static /main.js", "/main.js", budget_ms=args.budget_ms)
    probe.check("static /skyline.js", "/skyline.js", budget_ms=args.budget_ms)
    probe.check("static /match.js", "/match.js", budget_ms=args.budget_ms)
    probe.check("health /catalog-health", "/catalog-health", budget_ms=args.budget_ms)
    status, headers, body = probe.check("catalog /events", "/events",
                                        budget_ms=args.budget_ms)
    rows = []
    upcoming = []
    if status == 200:
        try:
            rows = json.loads(body)
        except json.JSONDecodeError:
            probe.emit("FAIL", "events shape", "not JSON")
        if not isinstance(rows, list):
            rows = []
        if rows:
            missing = REQUIRED_EVENT_KEYS - set(rows[0])
            if missing:
                probe.emit("FAIL", "events shape",
                           "missing keys: " + ", ".join(sorted(missing)))
            else:
                probe.emit("PASS", "events shape", f"{len(rows)} rows")
            newest = max((e.get("checked", "") for e in rows), default="")
            try:
                age = (date.today() - date.fromisoformat(newest)).days
                level = "PASS" if age <= args.max_age_days else "WARN"
                probe.emit(level, "catalog freshness",
                           f"newest checked {newest} ({age}d ago)")
            except ValueError:
                probe.emit("FAIL", "catalog freshness", f"bad date {newest!r}")
            now = datetime.now(UTC)
            try:
                upcoming = [
                    e["id"]
                    for e in rows
                    if isinstance(e, dict)
                    and any(
                        c.get("closes") and c.get("closesTo")
                        and datetime.fromisoformat(c["closesTo"]) > now
                        for c in e.get("cutoffs", [])
                        if isinstance(c, dict)
                    )
                ]
            except (TypeError, ValueError):
                probe.emit("WARN", "cutoffs shape", "unreadable closesTo")
        else:
            probe.emit("FAIL", "events shape", "empty catalog")
    ids = sorted(
        e["id"] for e in rows if isinstance(e, dict) and e.get("id")
    )[:2]
    if len(ids) >= 2:
        sel = "&".join(f"id={i}" for i in ids)
        status, headers, body = probe.check(
            "plan /plan", f"/plan?{sel}&hours=48", budget_ms=args.budget_ms)
        if status == 200:
            try:
                plan = json.loads(body)
                if {"keep", "excluded", "applications", "applyOrder"} <= set(plan):
                    probe.emit("PASS", "plan shape",
                               f"keep={len(plan['keep'])}")
                else:
                    probe.emit("FAIL", "plan shape", "missing keys")
            except json.JSONDecodeError:
                probe.emit("FAIL", "plan shape", "not JSON")
        status, headers, body = probe.check(
            "ics /saved.ics", f"/saved.ics?{sel}", budget_ms=args.budget_ms)
        if status == 200 and body.startswith(b"BEGIN:VCALENDAR"):
            probe.emit("PASS", "saved.ics payload",
                       f"{body.count(b'BEGIN:VEVENT')} events")
        elif status == 200:
            probe.emit("FAIL", "saved.ics payload", "not a VCALENDAR")
        if upcoming:
            sel2 = "&".join(f"id={i}" for i in upcoming[:2])
            status, _, body = probe.check(
                "ics /cutoffs.ics", f"/cutoffs.ics?{sel2}",
                budget_ms=args.budget_ms)
            if status == 200 and body.startswith(b"BEGIN:VCALENDAR"):
                probe.emit("PASS", "cutoffs.ics payload",
                           f"{body.count(b'BEGIN:VEVENT')} reminders")
            elif status == 200:
                probe.emit("FAIL", "cutoffs.ics payload", "not a VCALENDAR")
        else:
            probe.emit("WARN", "ics /cutoffs.ics",
                       "no upcoming cutoffs in catalog; endpoint would 400")

    # The app marks personalised responses no-store; the proxy must keep it.
    headers = {}
    if ids:
        _, headers, _, _ = probe.get("/plan?id=" + ids[0])
    cache = headers.get("Cache-Control", "")
    if "no-store" in cache or "private" in cache:
        probe.emit("PASS", "plan cache policy", cache)
    else:
        probe.emit("FAIL", "plan cache policy", f"Cache-Control: {cache or 'absent'}")
    _, headers, _, _ = probe.get("/")
    csp = headers.get("Content-Security-Policy", "")
    probe.emit("PASS" if "default-src" in csp else "WARN",
               "content-security-policy", csp or "absent")

    status, _, _, _ = probe.get("/plan?id=bogus")
    probe.emit("PASS" if status == 400 else "FAIL", "bad id rejected",
               f"GET /plan?id=bogus -> {status}, want 400")
    status, _, _, _ = probe.get("/definitely-not-a-route")
    probe.emit("PASS" if status == 404 else "FAIL", "unknown route rejected",
               f"-> {status}, want 404")
    con_cls = HTTPSConnection if probe.url.scheme == "https" else HTTPConnection
    con = con_cls(probe.host, probe.port, timeout=probe.timeout)
    try:
        con.request("POST", "/projects", body=b"{}", headers={
            "Content-Type": "application/json"})
        status = con.getresponse().status
    except OSError:
        status = 0
    finally:
        con.close()
    probe.emit("PASS" if status in (400, 403, 404) else "WARN",
               "search stays private", f"POST /projects -> {status}")

    if probe.url.scheme == "https":
        _, headers, _, _ = probe.get("/")
        hsts = headers.get("Strict-Transport-Security", "")
        probe.emit("PASS" if "max-age" in hsts else "FAIL",
                   "hsts", hsts or "absent")
        try:
            ctx = ssl.create_default_context()
            with ctx.wrap_socket(
                socket.socket(), server_hostname=probe.host
            ) as tls:
                tls.connect((probe.host, probe.port))
                cert = tls.getpeercert()
                expiry = datetime.strptime(
                    cert["notAfter"], "%b %d %H:%M:%S %Y %Z").replace(tzinfo=UTC)
                days = (expiry - datetime.now(UTC)).days
                probe.emit("PASS" if days > 14 else "WARN", "certificate",
                           f"{cert.get('subject', '')} expires in {days}d")
        except (OSError, ssl.SSLError) as exc:
            probe.emit("FAIL", "certificate", str(exc))
    else:
        probe.emit("WARN", "tls", "http target; TLS checks skipped")

    fails = sum(1 for level, _ in probe.results if level == "FAIL")
    warns = sum(1 for level, _ in probe.results if level == "WARN")
    print(f"\n{len(probe.results)} checks: {fails} failed, {warns} warnings")
    return 1 if fails or (warns and args.strict) else 0


if __name__ == "__main__":
    sys.exit(main())

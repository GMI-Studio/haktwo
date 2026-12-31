"""Bounded, repeatable local load test for Haktwo public routes.

Targets a server already running on loopback: either the development
server (`python3 app.py serve`) or Gunicorn serving `production:application`.
Only loopback addresses are accepted; this tool cannot be pointed at a
public host.

A loopback run measures this application's request handling under the
route mix below. It cannot certify capacity for real users on real
networks; docs/production.md lists the gates that a local run feeds.

    python3 ops/loadtest.py --seconds 20 --concurrency 8
    python3 ops/loadtest.py --base http://127.0.0.1:8000 --json out.json

Exit status is 0 when every request returned the expected status and the
p95 latency stayed under --budget-ms, otherwise 2. Usage or target
errors exit 3.
"""

import argparse
import ipaddress
import json
import random
import socket
import sys
import threading
import time
from datetime import UTC, datetime
from http.client import HTTPConnection, HTTPException
from urllib.parse import urlsplit

VERSION = 1
# Upper bounds keep a run bounded even with a mistyped flag.
MAX_SECONDS = 600
MAX_CONCURRENCY = 64
MAX_REQUESTS = 200_000
LOOPBACK_NAMES = {"localhost", "localhost."}


def percentile(samples, q):
    """Nearest-rank percentile of sorted samples, or None."""
    if not samples:
        return None
    rank = max(1, round(q * len(samples)))
    return samples[min(rank, len(samples)) - 1]


def loopback_port(base):
    """Return (host, port) or raise for any non-loopback base URL."""
    url = urlsplit(base)
    if url.scheme != "http":
        raise ValueError("Load test only speaks plain http to loopback")
    host = url.hostname or ""
    try:
        address = ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        address = None
    if address is None:
        if host not in LOOPBACK_NAMES:
            raise ValueError(f"{host} is not a loopback address")
        resolved = socket.getaddrinfo(host, url.port, proto=socket.IPPROTO_TCP)
        if not resolved or not all(
            ipaddress.ip_address(info[4][0]).is_loopback for info in resolved
        ):
            raise ValueError(f"{host} does not resolve to loopback")
    elif not address.is_loopback:
        raise ValueError(f"{host} is not a loopback address")
    return host, url.port or 80


def fetch_json(host, port, path, timeout=10):
    con = HTTPConnection(host, port, timeout=timeout)
    try:
        con.request("GET", path)
        res = con.getresponse()
        body = res.read()
        if res.status != 200:
            raise ValueError(f"GET {path} -> {res.status}")
        return json.loads(body)
    finally:
        con.close()


def build_plan(host, port, seed):
    """Choose concrete request paths once, so every run uses the same mix."""
    rows = fetch_json(host, port, "/events")
    if not isinstance(rows, list) or not rows:
        raise ValueError("/events returned no rows to select from")
    ids = sorted(
        e["id"] for e in rows if isinstance(e, dict) and e.get("id")
    )
    if len(ids) < 3:
        raise ValueError("Need at least three event IDs for the plan routes")
    picked = ids[:3]
    now = datetime.now(UTC)
    try:
        cutoff_ids = [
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
        cutoff_ids = []
    selection = "&".join(f"id={i}" for i in picked)
    routes = [
        ("/events", 35),
        ("/", 15),
        ("/main.js", 8),
        ("/skyline.js", 5),
        ("/match.js", 4),
        ("/main.css", 4),
        ("/catalog-health", 4),
        (f"/plan?{selection}&hours=48", 10),
        (f"/saved.ics?{selection}", 10),
    ]
    skipped = []
    if cutoff_ids:
        # Match the saved shortlist above and keep the query within server limits
        # even when the worldwide catalog has hundreds of upcoming cutoffs.
        shortlist = random.Random(seed).sample(sorted(cutoff_ids), min(3, len(cutoff_ids)))
        routes.append(("/cutoffs.ics?" + "&".join(f"id={i}" for i in shortlist), 5))
    else:
        skipped.append("/cutoffs.ics (no upcoming cutoffs in this catalog)")
    random.Random(seed).shuffle(routes)
    return routes, skipped


def worker(host, port, routes, deadline, quota, seed, timeout, out):
    rng = random.Random(seed)
    paths, weights = zip(*routes)
    # One kept-alive connection per worker, like the proxy in front of Gunicorn.
    # A new connection per request runs out of local ports after about 16,000.
    con = HTTPConnection(host, port, timeout=timeout)
    while time.monotonic() < deadline:
        with quota["lock"]:
            if quota["left"] <= 0:
                return
            quota["left"] -= 1
        path = rng.choices(paths, weights)[0]
        start = time.perf_counter()
        status, size, error = 0, 0, None
        try:
            con.request("GET", path, headers={"Accept-Encoding": "gzip"})
            res = con.getresponse()
            body = res.read()
            status, size = res.status, len(body)
        except (HTTPException, OSError) as exc:
            con.close()
            error = type(exc).__name__
        elapsed = time.perf_counter() - start
        # First path segment groups the query-string routes for reporting.
        label = path.split("?", 1)[0]
        out.append((label, status, size, elapsed, error))
    con.close()


def report(samples):
    samples.sort(key=lambda s: s[3])
    stats = {}
    for label in {s[0] for s in samples}:
        rows = [s for s in samples if s[0] == label]
        times = sorted(s[3] for s in rows)
        stats[label] = {
            "requests": len(rows),
            "errors": sum(1 for s in rows if s[4] or s[1] != 200),
            "bytes": sum(s[2] for s in rows),
            "min_ms": round(times[0] * 1000, 1),
            "p50_ms": round(percentile(times, 0.50) * 1000, 1),
            "p90_ms": round(percentile(times, 0.90) * 1000, 1),
            "p95_ms": round(percentile(times, 0.95) * 1000, 1),
            "p99_ms": round(percentile(times, 0.99) * 1000, 1),
            "max_ms": round(times[-1] * 1000, 1),
        }
    times = sorted(s[3] for s in samples)
    stats["TOTAL"] = {
        "requests": len(samples),
        "errors": sum(1 for s in samples if s[4] or s[1] != 200),
        "bytes": sum(s[2] for s in samples),
        "min_ms": round(times[0] * 1000, 1),
        "p50_ms": round(percentile(times, 0.50) * 1000, 1),
        "p90_ms": round(percentile(times, 0.90) * 1000, 1),
        "p95_ms": round(percentile(times, 0.95) * 1000, 1),
        "p99_ms": round(percentile(times, 0.99) * 1000, 1),
        "max_ms": round(times[-1] * 1000, 1),
    }
    return stats


def main():
    cli = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    cli.add_argument("--base", default="http://127.0.0.1:8790", help="loopback URL")
    cli.add_argument("--seconds", type=int, default=20, help="<= 600")
    cli.add_argument("--concurrency", type=int, default=8, help="<= 64")
    cli.add_argument("--max-requests", type=int, default=MAX_REQUESTS)
    cli.add_argument("--timeout", type=float, default=10.0, help="per request")
    cli.add_argument("--budget-ms", type=float, default=500.0, help="p95 gate")
    cli.add_argument("--seed", type=int, default=20261228, help="route-mix seed")
    cli.add_argument("--json", help="also write the report to this path")
    args = cli.parse_args()
    if not 1 <= args.seconds <= MAX_SECONDS:
        cli.error(f"--seconds must be 1..{MAX_SECONDS}")
    if not 1 <= args.concurrency <= MAX_CONCURRENCY:
        cli.error(f"--concurrency must be 1..{MAX_CONCURRENCY}")
    if not 1 <= args.max_requests <= MAX_REQUESTS:
        cli.error(f"--max-requests must be 1..{MAX_REQUESTS}")
    try:
        host, port = loopback_port(args.base)
        routes, skipped = build_plan(host, port, args.seed)
    except (ValueError, OSError, HTTPException) as exc:
        print(f"Cannot prepare load test: {exc}", file=sys.stderr)
        return 3

    print(f"Target  {args.base}  ({len(routes)} routes, seed {args.seed})")
    for note in skipped:
        print("Skipped " + note)
    quota = {"left": args.max_requests, "lock": threading.Lock()}
    samples = []
    deadline = time.monotonic() + args.seconds
    start = time.monotonic()
    threads = [
        threading.Thread(
            target=worker,
            args=(host, port, routes, deadline, quota, args.seed + i,
                  args.timeout, samples),
            daemon=True,
        )
        for i in range(args.concurrency)
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    wall = time.monotonic() - start

    stats = report(samples)
    rps = len(samples) / wall if wall else 0.0
    errors = stats["TOTAL"]["errors"]
    header = f"{'route':<14}{'req':>7}{'err':>5}{'p50':>9}{'p95':>9}{'p99':>9}{'max':>9}"
    print(header)
    print("-" * len(header))
    for label in sorted(stats):
        s = stats[label]
        print(
            f"{label:<14}{s['requests']:>7}{s['errors']:>5}"
            f"{s['p50_ms']:>8.1f}{s['p95_ms']:>9.1f}{s['p99_ms']:>9.1f}"
            f"{s['max_ms']:>9.1f}"
        )
    print(
        f"\n{len(samples)} requests in {wall:.1f}s = {rps:.0f} req/s, "
        f"{errors} errors, {stats['TOTAL']['bytes']} bytes received"
    )
    payload = {
        "version": VERSION,
        "base": args.base,
        "seconds": round(wall, 2),
        "concurrency": args.concurrency,
        "seed": args.seed,
        "requests": len(samples),
        "errors": errors,
        "rps": round(rps, 1),
        "skipped": skipped,
        "routes": stats,
    }
    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, indent=2)
        print("Wrote " + args.json)
    if errors:
        print("FAIL: unexpected responses or connection errors")
        return 2
    if stats["TOTAL"]["p95_ms"] > args.budget_ms:
        print(f"FAIL: p95 {stats['TOTAL']['p95_ms']}ms over {args.budget_ms}ms")
        return 2
    print(f"PASS: p95 {stats['TOTAL']['p95_ms']}ms within {args.budget_ms}ms")
    return 0


if __name__ == "__main__":
    sys.exit(main())

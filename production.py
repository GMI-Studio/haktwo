"""Public read-only WSGI application for Gunicorn (`production:application`).

Builds the public catalog in memory at startup from bundled `events.csv` and
an explicit allowlist of public catalog files (`organizer.json`,
`globalfeed.json`, `links.json`, `mlh.json`, `registry.json`). Never opens
`events.sqlite`, never loads private sheet archives, never exposes project
search or writes, picks up refreshed catalog files across worker reloads, and
never logs query strings.
"""

import gzip
import hashlib
import json
import os
import threading
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import parse_qs

import world
from events import ROOT
from planner import application as event_application
from providers.devpost import fetch_profile as fetch_devpost_profile
from providers.github import fetch_profile as fetch_github_profile
from service import (
    CSP,
    EMPTY_ARCHIVE,
    STATIC_FILES,
    auth_config,
    build_csp,
    catalog_signature,
    load_public_world,
    render_selection,
)

SECURITY_HEADERS = (
    ("Content-Security-Policy", CSP),
    ("X-Content-Type-Options", "nosniff"),
    ("Referrer-Policy", "strict-origin-when-cross-origin"),
)
SELECTION_ROUTES = frozenset({"/plan", "/saved.ics", "/cutoffs.ics"})


def _etag(body):
    return f'"{hashlib.sha256(body).hexdigest()[:32]}"'


def _prepare_representation(raw, mime, cache_control):
    gz = gzip.compress(raw, compresslevel=6, mtime=0)
    use_gz = len(gz) < len(raw)
    return {
        "raw": raw,
        "raw_etag": _etag(raw),
        "gz": gz if use_gz else raw,
        "gz_etag": _etag(gz) if use_gz else _etag(raw),
        "can_gzip": use_gz,
        "content_type": f"{mime}; charset=utf-8",
        "cache_control": cache_control,
    }


def _accepts_gzip(header):
    if not header:
        return False
    for part in header.split(","):
        tokens = [t.strip().lower() for t in part.split(";") if t.strip()]
        if not tokens or tokens[0] not in ("gzip", "x-gzip"):
            continue
        q = 1.0
        for param in tokens[1:]:
            if param.startswith("q="):
                try:
                    q = float(param[2:])
                except ValueError:
                    q = 0.0
        if q > 0:
            return True
    return False


def _etag_matches(if_none_match, target_etag):
    if not if_none_match:
        return False
    raw = if_none_match.strip()
    if raw == "*":
        return True
    target = target_etag.removeprefix("W/").strip()
    for token in raw.split(","):
        candidate = token.strip().removeprefix("W/").strip()
        if candidate == target:
            return True
    return False


def _scrub_query_for_access_logs(environ):
    """Strip query strings from WSGI URI fields after reading so server logs stay private."""
    path = environ.get("PATH_INFO", "/") or "/"
    environ["QUERY_STRING"] = ""
    if "RAW_URI" in environ:
        environ["RAW_URI"] = path
    if "REQUEST_URI" in environ:
        environ["REQUEST_URI"] = path


def make_app(directory=None, *, clock=None):
    """Construct a stateless WSGI application with an in-memory public catalog."""
    catalog_dir = (
        Path(directory)
        if directory is not None
        else (
            Path(os.environ["HAKTWO_CATALOG"])
            if os.environ.get("HAKTWO_CATALOG")
            else world.DIRECTORY
        )
    )
    now_fn = clock or (lambda: datetime.now(UTC))
    boot_now = now_fn().astimezone(UTC)
    security_headers = (
        ("Content-Security-Policy", build_csp()),
        ("X-Content-Type-Options", "nosniff"),
        ("Referrer-Policy", "strict-origin-when-cross-origin"),
    )

    static_assets = {}
    for route, (filename, mime) in STATIC_FILES.items():
        raw = (ROOT / "static" / filename).read_bytes()
        ttl = "public, max-age=60" if route == "/" else "public, max-age=3600"
        static_assets[route] = _prepare_representation(raw, mime, ttl)

    fixed_routes = {
        "/features": _prepare_representation(
            json.dumps({"search": False}).encode("utf-8"),
            "application/json",
            "public, max-age=60",
        ),
        "/auth-config": _prepare_representation(
            json.dumps(auth_config()).encode("utf-8"),
            "application/json",
            "public, max-age=60",
        ),
        "/archive": _prepare_representation(
            json.dumps(EMPTY_ARCHIVE).encode("utf-8"),
            "application/json",
            "public, max-age=60",
        ),
    }
    known_routes = (
        set(static_assets)
        | set(fixed_routes)
        | {"/events", "/catalog-health", "/devpost-profile", "/github-profile"}
        | SELECTION_ROUTES
    )

    boot_items, boot_health = load_public_world(catalog_dir, now=boot_now)
    lock = threading.Lock()
    state = {
        "pid": os.getpid(),
        "sig": catalog_signature(catalog_dir),
        "items": boot_items,
        "by_id": {e["id"]: e for e in boot_items},
        "health_rep": _prepare_representation(
            json.dumps(boot_health).encode("utf-8"),
            "application/json",
            "public, max-age=60",
        ),
        "minute": None,
        "events_rep": None,
    }

    def current_snapshot(now):
        """Return (items, by_id, events_rep, health_rep), reloading after HUP or 60s tick."""
        pid = os.getpid()
        minute = int(now.timestamp()) // 60
        if (
            state["pid"] == pid
            and state["minute"] == minute
            and state["events_rep"] is not None
        ):
            return (
                state["items"],
                state["by_id"],
                state["events_rep"],
                state["health_rep"],
            )
        with lock:
            sig = state["sig"]
            if state["pid"] != pid or state["minute"] != minute:
                sig = catalog_signature(catalog_dir)
                state["pid"] = pid
            if sig != state["sig"]:
                new_items, new_health = load_public_world(catalog_dir, now=now)
                state["sig"] = sig
                state["items"] = new_items
                state["by_id"] = {e["id"]: e for e in new_items}
                state["health_rep"] = _prepare_representation(
                    json.dumps(new_health).encode("utf-8"),
                    "application/json",
                    "public, max-age=60",
                )
                state["minute"] = None
                state["events_rep"] = None
            if state["minute"] != minute or state["events_rep"] is None:
                active = [
                    dict(e, application=event_application(e, now))
                    for e in state["items"]
                    if datetime.fromisoformat(e["endUTC"]) > now
                    or e.get("provider") == "Haktwo"
                ]
                raw = json.dumps(active).encode("utf-8")
                state["events_rep"] = _prepare_representation(
                    raw, "application/json", "public, max-age=60"
                )
                state["minute"] = minute
            return (
                state["items"],
                state["by_id"],
                state["events_rep"],
                state["health_rep"],
            )

    def respond_simple(start_response, status_line, message, method, extra_headers=()):
        body = json.dumps({"error": message}).encode("utf-8")
        headers = [
            ("Content-Type", "application/json; charset=utf-8"),
            ("Content-Length", str(len(body))),
            ("Cache-Control", "no-store"),
            *security_headers,
            *extra_headers,
        ]
        start_response(status_line, headers)
        return [] if method == "HEAD" else [body]

    def respond_cached(environ, start_response, rep, method):
        want_gzip = rep["can_gzip"] and _accepts_gzip(
            environ.get("HTTP_ACCEPT_ENCODING", "")
        )
        body = rep["gz"] if want_gzip else rep["raw"]
        etag = rep["gz_etag"] if want_gzip else rep["raw_etag"]

        common_headers = [
            ("Cache-Control", rep["cache_control"]),
            ("ETag", etag),
            ("Vary", "Accept-Encoding"),
            *security_headers,
        ]
        if _etag_matches(environ.get("HTTP_IF_NONE_MATCH", ""), etag):
            start_response("304 Not Modified", common_headers)
            return []

        headers = [
            ("Content-Type", rep["content_type"]),
            ("Content-Length", str(len(body))),
            *common_headers,
        ]
        if want_gzip:
            headers.append(("Content-Encoding", "gzip"))
        start_response("200 OK", headers)
        return [] if method == "HEAD" else [body]

    def wsgi(environ, start_response):
        path = environ.get("PATH_INFO", "/") or "/"
        query = environ.get("QUERY_STRING", "")
        method = environ.get("REQUEST_METHOD", "GET").upper()
        _scrub_query_for_access_logs(environ)

        if path not in known_routes:
            return respond_simple(
                start_response, "404 Not Found", "Not found.", method
            )
        if method not in ("GET", "HEAD"):
            return respond_simple(
                start_response,
                "405 Method Not Allowed",
                "Read-only service.",
                method,
                extra_headers=(("Allow", "GET, HEAD"),),
            )

        if path in static_assets:
            return respond_cached(
                environ, start_response, static_assets[path], method
            )
        if path in fixed_routes:
            return respond_cached(
                environ, start_response, fixed_routes[path], method
            )

        now = now_fn().astimezone(UTC)
        cur_items, cur_by_id, events_rep, health_rep = current_snapshot(now)
        if path == "/events":
            return respond_cached(environ, start_response, events_rep, method)
        if path == "/catalog-health":
            return respond_cached(environ, start_response, health_rep, method)
        if path == "/devpost-profile":
            handle = parse_qs(query).get("handle", [""])[0]
            try:
                payload = fetch_devpost_profile(handle)
                body = json.dumps(payload).encode("utf-8")
                headers = [
                    ("Content-Type", "application/json; charset=utf-8"),
                    ("Content-Length", str(len(body))),
                    ("Cache-Control", "no-store"),
                    *security_headers,
                ]
                start_response("200 OK", headers)
                return [] if method == "HEAD" else [body]
            except ValueError as err:
                return respond_simple(
                    start_response, "400 Bad Request", str(err), method
                )
        if path == "/github-profile":
            handle = parse_qs(query).get("handle", [""])[0]
            try:
                payload = fetch_github_profile(handle)
                body = json.dumps(payload).encode("utf-8")
                headers = [
                    ("Content-Type", "application/json; charset=utf-8"),
                    ("Content-Length", str(len(body))),
                    ("Cache-Control", "no-store"),
                    *security_headers,
                ]
                start_response("200 OK", headers)
                return [] if method == "HEAD" else [body]
            except ValueError as err:
                return respond_simple(
                    start_response, "400 Bad Request", str(err), method
                )

        try:
            body, mime, filename = render_selection(
                path, cur_items, query, now, by_id=cur_by_id
            )
        except ValueError:
            return respond_simple(
                start_response, "400 Bad Request", "Invalid selection.", method
            )

        headers = [
            ("Content-Type", f"{mime}; charset=utf-8"),
            ("Content-Length", str(len(body))),
            ("Cache-Control", "no-store"),
            *security_headers,
        ]
        if filename:
            headers.append(
                ("Content-Disposition", f'attachment; filename="{filename}"')
            )
        start_response("200 OK", headers)
        return [] if method == "HEAD" else [body]

    return wsgi


application = make_app()

"""Provision and configure a Haktwo Supabase backend using the Management API.

Reads the Supabase Personal Access Token from a secret file (never printed or
committed), creates (or reuses) a `haktwo` project in the user's organization,
applies the SQL migrations in order, configures Auth redirect
URLs, and writes `.env.local` with `SUPABASE_URL` and `SUPABASE_ANON_KEY`.
"""

from __future__ import annotations

import argparse
import json
import os
import secrets
import string
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent
API = "https://api.supabase.com/v1"
MIGRATION_DIRECTORY = ROOT / "supabase" / "migrations"
ENV_LOCAL = ROOT / ".env.local"


def migration_sql() -> str:
    migrations = sorted(MIGRATION_DIRECTORY.glob("*.sql"))
    return "begin;\n" + "\n".join(p.read_text(encoding="utf-8") for p in migrations) + "\ncommit;\n"


def _api(token: str, method: str, path: str, body: dict | None = None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = Request(
        f"{API}{path}",
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "User-Agent": "Haktwo-Setup/1.0",
        },
    )
    try:
        with urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw.strip() else {}
    except HTTPError as err:
        detail = err.read().decode("utf-8", errors="ignore")
        raise RuntimeError(f"Supabase API {method} {path} failed ({err.code}): {detail}") from err


def _strong_db_password(length: int = 24) -> str:
    alphabet = string.ascii_letters + string.digits
    return "".join(secrets.choice(alphabet) for _ in range(length))


def _api_retry(token: str, method: str, path: str, body: dict | None = None, attempts: int = 4, delay: int = 5):
    last_err = None
    for idx in range(attempts):
        try:
            return _api(token, method, path, body)
        except RuntimeError as err:
            last_err = err
            if idx + 1 < attempts:
                time.sleep(delay)
    raise last_err


def list_account(token: str) -> dict:
    orgs = _api(token, "GET", "/organizations")
    projects = _api(token, "GET", "/projects")
    return {
        "organizations": [{"id": o.get("id"), "name": o.get("name")} for o in orgs],
        "projects": [
            {
                "id": p.get("id"),
                "name": p.get("name"),
                "region": p.get("region"),
                "status": p.get("status"),
                "organization_id": p.get("organization_id"),
            }
            for p in projects
        ],
    }


def provision(
    token: str,
    *,
    project_name: str = "haktwo",
    region: str = "us-east-1",
    project_ref: str = "",
) -> dict:
    orgs = _api(token, "GET", "/organizations")
    if not orgs:
        raise RuntimeError("No Supabase organization found on this account.")
    org = orgs[0]

    projects = _api(token, "GET", "/projects")
    target = None
    if project_ref:
        target = next((p for p in projects if p.get("id") == project_ref), None)
        if not target:
            raise RuntimeError(f"Project ref '{project_ref}' not found in your account.")
    else:
        target = next(
            (p for p in projects if p.get("name", "").lower() == project_name.lower()),
            None,
        )

    created = False
    if target is None:
        print(f"Creating Supabase project '{project_name}' in org '{org['name']}' ({region})…", flush=True)
        target = _api(
            token,
            "POST",
            "/projects",
            {
                "name": project_name,
                "organization_id": org["id"],
                "region": region,
                "db_pass": _strong_db_password(),
            },
        )
        created = True
    else:
        print(f"Using existing Supabase project '{target['name']}' ({target['id']})…", flush=True)

    ref = target["id"]
    print(f"Waiting for project {ref} to become ACTIVE_HEALTHY…", flush=True)
    deadline = time.time() + 240
    status = target.get("status", "")
    while status != "ACTIVE_HEALTHY":
        if time.time() > deadline:
            raise RuntimeError(f"Timed out waiting for project {ref} (last status: {status})")
        time.sleep(5)
        info = _api(token, "GET", f"/projects/{ref}")
        status = info.get("status", "")
        print(f"  status: {status}", flush=True)

    # Fetch public anon / publishable API key (prefer anon JWT for full GoTrue/PostgREST compatibility)
    keys = _api_retry(token, "GET", f"/projects/{ref}/api-keys")
    anon = (
        next((k.get("api_key") for k in keys if k.get("name") == "anon"), "")
        or next((k.get("api_key") for k in keys if k.get("name") == "publishable"), "")
    )
    if not anon:
        raise RuntimeError("Could not locate public anon/publishable key for project.")

    supabase_url = f"https://{ref}.supabase.co"

    # Apply SQL schema + RLS migration
    sql = migration_sql()
    print("Applying Haktwo SQL schema and RLS policies…", flush=True)
    _api_retry(token, "POST", f"/projects/{ref}/database/query", {"query": sql})

    # Configure Auth redirect URLs and email signup
    print("Configuring Supabase Auth redirect URLs…", flush=True)
    _api_retry(
        token,
        "PATCH",
        f"/projects/{ref}/config/auth",
        {
            "site_url": "http://localhost:8790",
            "uri_allow_list": ",".join(
                [
                    "http://localhost:8790",
                    "http://localhost:8790/*",
                    "http://127.0.0.1:8790",
                    "http://127.0.0.1:8790/*",
                    "https://haktwo.vercel.app",
                    "https://haktwo.vercel.app/*",
                ]
            ),
            "external_email_enabled": True,
            "mailer_autoconfirm": False,
        },
    )

    # Write gitignored .env.local (never write service role keys)
    ENV_LOCAL.write_text(
        f"SUPABASE_URL={supabase_url}\nSUPABASE_ANON_KEY={anon}\n",
        encoding="utf-8",
    )
    print(f"Wrote {ENV_LOCAL.name} (gitignored) for {supabase_url}.", flush=True)
    return {
        "created": created,
        "organization": org["name"],
        "projectRef": ref,
        "projectName": target.get("name", project_name),
        "region": target.get("region", region),
        "supabaseUrl": supabase_url,
    }


def run_live_rls_tests(token: str, project_ref: str) -> int:
    """Run tests/test_supabase_rls.py against a live Supabase project without writing secrets to disk."""
    keys = _api_retry(token, "GET", f"/projects/{project_ref}/api-keys")
    anon = (
        next((k.get("api_key") for k in keys if k.get("name") == "anon"), "")
        or next((k.get("api_key") for k in keys if k.get("name") == "publishable"), "")
    )
    service_role = next(
        (k.get("api_key") for k in keys if k.get("name") == "service_role"),
        "",
    )
    if not (anon and service_role):
        raise RuntimeError("Could not locate anon and service_role keys for RLS test run.")

    env = dict(os.environ)
    env["SUPABASE_URL"] = f"https://{project_ref}.supabase.co"
    env["SUPABASE_ANON_KEY"] = anon
    env["SUPABASE_SERVICE_ROLE_KEY"] = service_role
    proc = subprocess.run(
        [sys.executable, "-m", "unittest", "tests.test_supabase_rls", "-v"],
        cwd=str(ROOT),
        env=env,
    )
    return proc.returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--token-file", required=True, help="Path to file containing Supabase personal access token")
    parser.add_argument("--name", default="haktwo", help="Supabase project name (default: haktwo)")
    parser.add_argument("--region", default="us-east-1", help="Supabase region (default: us-east-1)")
    parser.add_argument("--ref", default="", help="Optional existing project ref to configure instead of creating")
    parser.add_argument("--list", action="store_true", help="List organizations and existing projects only")
    parser.add_argument(
        "--run-rls-tests",
        action="store_true",
        help="Run live Postgres RLS security tests against the configured project after applying schema",
    )
    args = parser.parse_args()

    token = Path(args.token_file).read_text(encoding="utf-8").strip()
    if not token:
        print("Error: token file is empty.", file=sys.stderr)
        sys.exit(1)

    if args.list:
        print(json.dumps(list_account(token), indent=2))
        return

    result = provision(token, project_name=args.name, region=args.region, project_ref=args.ref)
    print(json.dumps(result, indent=2))
    if args.run_rls_tests:
        rc = run_live_rls_tests(token, result["projectRef"])
        if rc != 0:
            sys.exit(rc)


if __name__ == "__main__":
    main()

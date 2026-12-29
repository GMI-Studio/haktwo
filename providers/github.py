"""Public GitHub profile, top repositories, and language auto-sync adapter.

Uses GitHub's official unauthenticated REST API
(https://api.github.com/users/<handle> and /repos) to extract verified
languages, top repositories, star counts, and inferred hackathon roles.
"""

from __future__ import annotations

import json
import re
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

API_BASE = "https://api.github.com"
USER_AGENT = "Haktwo/2.0 (+https://github.com/GMI-Studio/haktwo)"
TIMEOUT_SECONDS = 12.0
MAX_BYTES = 2_000_000

_HANDLE_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$")

LANGUAGE_TO_ROLE = {
    "typescript": "frontend",
    "javascript": "frontend",
    "html": "frontend",
    "css": "frontend",
    "vue": "frontend",
    "svelte": "frontend",
    "swift": "frontend",
    "dart": "frontend",
    "kotlin": "frontend",
    "python": "ai",
    "jupyter notebook": "ai",
    "cuda": "ai",
    "r": "ai",
    "go": "backend",
    "rust": "backend",
    "java": "backend",
    "c#": "backend",
    "ruby": "backend",
    "php": "backend",
    "sql": "backend",
    "shell": "backend",
    "c": "hardware",
    "c++": "hardware",
    "verilog": "hardware",
    "systemverilog": "hardware",
    "arduino": "hardware",
}

TOPIC_TO_ROLE = {
    "machine-learning": "ai",
    "deep-learning": "ai",
    "llm": "ai",
    "ai": "ai",
    "pytorch": "ai",
    "tensorflow": "ai",
    "computer-vision": "ai",
    "react": "frontend",
    "nextjs": "frontend",
    "frontend": "frontend",
    "tailwindcss": "frontend",
    "ui": "design",
    "ux": "design",
    "figma": "design",
    "design": "design",
    "backend": "backend",
    "api": "backend",
    "fastapi": "backend",
    "postgresql": "backend",
    "robotics": "hardware",
    "embedded": "hardware",
    "esp32": "hardware",
    "arduino": "hardware",
    "iot": "hardware",
    "hardware": "hardware",
}


def normalize_github_handle(raw: str) -> str:
    """Validate and extract a clean GitHub username from a handle or profile URL."""
    if not isinstance(raw, str):
        return ""
    text = raw.strip()[:200]
    if not text:
        return ""
    is_url = bool(re.match(r"^https?://(www\.)?github\.com/", text, flags=re.IGNORECASE))
    if is_url:
        text = re.sub(r"^https?://(www\.)?github\.com/", "", text, flags=re.IGNORECASE)
        text = text.split("/")[0].split("?")[0].split("#")[0].strip()
    else:
        text = text.lstrip("@").strip()
    if not _HANDLE_RE.match(text):
        return ""
    return text


def _get_json(url: str, *, timeout: float = TIMEOUT_SECONDS, opener: Any = None) -> Any:
    req = Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/vnd.github+json",
        },
    )
    open_fn = opener if opener is not None else urlopen
    with open_fn(req, timeout=timeout) as response:
        status = getattr(response, "status", 200)
        if status != 200:
            raise ValueError(f"Unexpected HTTP status {status} from GitHub")
        raw = response.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("GitHub response exceeds size limit")
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as err:
        raise ValueError("Invalid JSON from GitHub") from err


def summarize_profile(user_data: dict[str, Any], repos_data: list[dict[str, Any]]) -> dict[str, Any]:
    """Summarize a GitHub user object and repository list into Haktwo profile fields."""
    if not isinstance(user_data, dict) or not user_data.get("login"):
        raise ValueError("Invalid GitHub user payload")
    handle = str(user_data["login"]).strip()
    repos = repos_data if isinstance(repos_data, list) else []

    own_repos = [
        r
        for r in repos
        if isinstance(r, dict) and not r.get("fork") and not r.get("private")
    ]
    if not own_repos:
        own_repos = [r for r in repos if isinstance(r, dict) and not r.get("private")]

    lang_counts: dict[str, int] = {}
    role_votes: dict[str, int] = {}
    total_stars = 0
    cleaned_repos: list[dict[str, Any]] = []

    for r in own_repos:
        stars = int(r.get("stargazers_count") or 0)
        forks = int(r.get("forks_count") or 0)
        total_stars += stars
        lang = str(r.get("language") or "").strip()
        if lang:
            lang_counts[lang] = lang_counts.get(lang, 0) + 1
            inferred = LANGUAGE_TO_ROLE.get(lang.lower())
            if inferred:
                role_votes[inferred] = role_votes.get(inferred, 0) + 2

        topics = [
            str(t).strip()[:30]
            for t in (r.get("topics") if isinstance(r.get("topics"), list) else [])
            if isinstance(t, str) and t.strip()
        ]
        for t in topics:
            inferred = TOPIC_TO_ROLE.get(t.lower())
            if inferred:
                role_votes[inferred] = role_votes.get(inferred, 0) + 3

        url = str(r.get("html_url") or "").strip()
        if not url.startswith(("https://", "http://")):
            url = f"https://github.com/{handle}/{r.get('name', '')}"

        cleaned_repos.append(
            {
                "name": str(r.get("name") or "")[:80],
                "description": str(r.get("description") or "").strip()[:180],
                "language": lang[:40],
                "stars": stars,
                "forks": forks,
                "topics": topics[:4],
                "url": url[:300],
                "updatedAt": str(r.get("pushed_at") or r.get("updated_at") or "")[:10],
            }
        )

    cleaned_repos.sort(key=lambda r: (r["stars"], r["forks"], r["updatedAt"]), reverse=True)
    top_repos = [r for r in cleaned_repos if r["name"]][:6]

    total_lang_hits = sum(lang_counts.values()) or 1
    ranked_langs = sorted(lang_counts.items(), key=lambda kv: (-kv[1], kv[0].lower()))[:8]
    languages = [
        {
            "name": name,
            "count": count,
            "pct": max(1, round((count / total_lang_hits) * 100)),
        }
        for name, count in ranked_langs
    ]

    suggested_roles = [
        role for role, _ in sorted(role_votes.items(), key=lambda kv: (-kv[1], kv[0]))[:3]
    ]

    # Combine top languages + popular repo topics as suggested tech skills (up to 8)
    skill_seen: set[str] = set()
    suggested_skills: list[str] = []
    for entry in languages:
        k = entry["name"].lower()
        if k not in skill_seen:
            skill_seen.add(k)
            suggested_skills.append(entry["name"])
    for r in top_repos:
        for t in r["topics"]:
            if len(suggested_skills) >= 8:
                break
            k = t.lower()
            if k not in skill_seen:
                skill_seen.add(k)
                suggested_skills.append(t)

    return {
        "ok": True,
        "handle": handle,
        "name": str(user_data.get("name") or "").strip()[:100],
        "bio": str(user_data.get("bio") or "").strip()[:240],
        "location": str(user_data.get("location") or "").strip()[:100],
        "company": str(user_data.get("company") or "").strip()[:100],
        "avatarUrl": str(user_data.get("avatar_url") or "").strip()[:300],
        "profileUrl": f"https://github.com/{handle}",
        "stats": {
            "publicRepos": int(user_data.get("public_repos") or len(own_repos)),
            "followers": int(user_data.get("followers") or 0),
            "totalStars": total_stars,
        },
        "languages": languages,
        "skills": suggested_skills[:8],
        "suggestedRoles": suggested_roles,
        "repos": top_repos,
    }


def fetch_profile(
    raw_handle: str,
    *,
    timeout: float = TIMEOUT_SECONDS,
    opener: Any = None,
) -> dict[str, Any]:
    """Fetch live public GitHub user profile, languages, and top repositories."""
    handle = normalize_github_handle(raw_handle)
    if not handle:
        raise ValueError("Enter a valid GitHub username.")

    try:
        user_data = _get_json(f"{API_BASE}/users/{handle}", timeout=timeout, opener=opener)
        repos_data = _get_json(
            f"{API_BASE}/users/{handle}/repos?per_page=30&sort=updated",
            timeout=timeout,
            opener=opener,
        )
        return summarize_profile(user_data, repos_data)
    except HTTPError as err:
        if err.code == 404:
            return {
                "ok": False,
                "notFound": True,
                "handle": handle,
                "profileUrl": f"https://github.com/{handle}",
                "message": f"No public GitHub account found for @{handle}.",
            }
        if err.code == 403:
            return {
                "ok": False,
                "rateLimited": True,
                "handle": handle,
                "profileUrl": f"https://github.com/{handle}",
                "message": "GitHub public API rate limit reached for this IP. Try again shortly.",
            }
        return {
            "ok": False,
            "handle": handle,
            "profileUrl": f"https://github.com/{handle}",
            "message": f"GitHub returned HTTP {err.code}. Please try again.",
        }
    except (URLError, TimeoutError, OSError, ValueError):
        return {
            "ok": False,
            "handle": handle,
            "profileUrl": f"https://github.com/{handle}",
            "message": "Could not reach GitHub right now. Check your handle or try again.",
        }

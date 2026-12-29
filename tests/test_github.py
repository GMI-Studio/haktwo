"""Unit and contract tests for providers/github.py."""

import io
import json
import unittest
from urllib.error import HTTPError

from providers import github


class _FakeResp:
    def __init__(self, payload, status=200):
        self._raw = json.dumps(payload).encode("utf-8")
        self.status = status

    def read(self, n=-1):
        return self._raw[:n] if n >= 0 else self._raw

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class GitHubProviderTests(unittest.TestCase):
    def test_normalize_handle(self):
        self.assertEqual(
            github.normalize_github_handle("https://github.com/octocat?tab=repositories"),
            "octocat",
        )
        self.assertEqual(github.normalize_github_handle("@rayan-ali"), "rayan-ali")
        self.assertEqual(github.normalize_github_handle("../etc/passwd"), "")
        self.assertEqual(github.normalize_github_handle("-badstart"), "")

    def test_summarize_profile_languages_roles_and_stars(self):
        user = {
            "login": "builder1",
            "name": "Alex Builder",
            "bio": "ML + systems",
            "location": "Waterloo, ON",
            "public_repos": 12,
            "followers": 25,
            "avatar_url": "https://avatars.githubusercontent.com/u/1",
        }
        repos = [
            {
                "name": "forked-ignored",
                "fork": True,
                "private": False,
                "language": "Ruby",
                "stargazers_count": 999,
                "forks_count": 0,
                "topics": [],
                "html_url": "https://github.com/builder1/forked-ignored",
                "pushed_at": "2026-12-01T00:00:00Z",
            },
            {
                "name": "agent-lab",
                "description": "Multi-agent runner",
                "fork": False,
                "private": False,
                "language": "Python",
                "stargazers_count": 40,
                "forks_count": 5,
                "topics": ["llm", "pytorch"],
                "html_url": "https://github.com/builder1/agent-lab",
                "pushed_at": "2026-12-20T00:00:00Z",
            },
            {
                "name": "haktwo-ui",
                "description": "Web app",
                "fork": False,
                "private": False,
                "language": "TypeScript",
                "stargazers_count": 12,
                "forks_count": 1,
                "topics": ["react", "frontend"],
                "html_url": "https://github.com/builder1/haktwo-ui",
                "pushed_at": "2026-12-10T00:00:00Z",
            },
            {
                "name": "vision-core",
                "description": "CV experiments",
                "fork": False,
                "private": False,
                "language": "Python",
                "stargazers_count": 8,
                "forks_count": 0,
                "topics": ["machine-learning"],
                "html_url": "https://github.com/builder1/vision-core",
                "pushed_at": "2026-11-05T00:00:00Z",
            },
        ]

        summary = github.summarize_profile(user, repos)
        self.assertTrue(summary["ok"])
        self.assertEqual(summary["handle"], "builder1")
        self.assertEqual(summary["stats"]["totalStars"], 60)
        self.assertEqual(summary["repos"][0]["name"], "agent-lab")
        self.assertEqual(len(summary["repos"]), 3)
        self.assertEqual(summary["languages"][0]["name"], "Python")
        self.assertEqual(summary["languages"][0]["pct"], 67)
        self.assertIn("ai", summary["suggestedRoles"])
        self.assertIn("frontend", summary["suggestedRoles"])
        self.assertIn("Python", summary["skills"])
        self.assertIn("TypeScript", summary["skills"])

    def test_fetch_profile_handles_404_and_403_cleanly(self):
        def opener_404(req, timeout=10):
            raise HTTPError(req.full_url, 404, "Not Found", {}, io.BytesIO(b""))

        res404 = github.fetch_profile("nobody-here-999", opener=opener_404)
        self.assertFalse(res404["ok"])
        self.assertTrue(res404["notFound"])

        def opener_403(req, timeout=10):
            raise HTTPError(req.full_url, 403, "Forbidden", {}, io.BytesIO(b""))

        res403 = github.fetch_profile("octocat", opener=opener_403)
        self.assertFalse(res403["ok"])
        self.assertTrue(res403["rateLimited"])

        with self.assertRaises(ValueError):
            github.fetch_profile("invalid/handle")


if __name__ == "__main__":
    unittest.main()

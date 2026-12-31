"""Tests for Supabase backend configuration, CSP headers, inline styles, and schema rules."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import service
from events import ROOT
from ops import supabase_setup


class SupabaseBackendTests(unittest.TestCase):
    def test_auth_config_reads_env_local_and_updates_csp(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / ".env.local").write_text(
                "SUPABASE_URL=https://demo123.supabase.co\n"
                "SUPABASE_ANON_KEY=eyJ_public_anon_key\n"
                "SUPABASE_SERVICE_ROLE_KEY=should_never_be_exposed\n",
                encoding="utf-8",
            )
            with mock.patch.object(service, "ROOT", root), mock.patch.dict(
                os.environ, {"SUPABASE_URL": "", "SUPABASE_ANON_KEY": ""}, clear=False
            ):
                cfg = service.auth_config()
                csp = service.build_csp()

        self.assertEqual(cfg["mode"], "supabase")
        self.assertTrue(cfg["enabled"])
        self.assertEqual(cfg["supabaseUrl"], "https://demo123.supabase.co")
        self.assertEqual(cfg["supabaseAnonKey"], "eyJ_public_anon_key")
        self.assertNotIn("should_never_be_exposed", str(cfg))
        self.assertIn("connect-src 'self' https://demo123.supabase.co", csp)

    def test_auth_config_disables_signin_without_supabase_env(self):
        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch.object(service, "ROOT", Path(tmp)), mock.patch.dict(
                os.environ, {"SUPABASE_URL": "", "SUPABASE_ANON_KEY": ""}, clear=False
            ):
                cfg = service.auth_config()
                csp = service.build_csp()

        self.assertEqual(cfg["mode"], "disabled")
        self.assertFalse(cfg["enabled"])
        self.assertEqual(cfg["supabaseUrl"], "")
        self.assertEqual(cfg["supabaseAnonKey"], "")
        self.assertEqual(cfg["providers"], [])
        self.assertIn("connect-src 'self';", csp)

    def test_migration_sql_preserves_legacy_data_and_hardens_team_matching(self):
        sql = supabase_setup.migration_sql()
        self.assertTrue(sql.startswith("begin;"))
        self.assertTrue(sql.endswith("commit;\n"))
        self.assertNotIn("drop table", sql.casefold())
        for table in ("application_submissions", "hosted_applications", "friends"):
            self.assertIn(f"create table if not exists public.{table}", sql)
        for needle in (
            "function haktwo_private.stages_compatible(",
            "function haktwo_private.share_active_team(",
            "function haktwo_private.handle_going_status_change()",
            "function public.accept_team_request(",
            "function public.create_team(",
            "function public.leave_team(",
            "function public.team_candidates(",
            "drop policy if exists \"requests_update_participants\"",
            "grant update (status) on table public.requests to authenticated",
        ):
            self.assertIn(needle, sql)
        self.assertLess(
            sql.index("create table if not exists public.requests"),
            sql.index("function public.accept_team_request("),
        )

    def test_supabase_setup_requires_email_confirmation(self):
        src = (ROOT / "ops" / "supabase_setup.py").read_text(encoding="utf-8")
        self.assertIn('"mailer_autoconfirm": False', src)
        self.assertNotIn('"mailer_autoconfirm": True', src)

    def test_index_html_has_no_csp_blocked_inline_styles_or_apply_tab(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        self.assertNotIn("style=", html)
        self.assertNotIn('id="applyTab"', html)
        self.assertNotIn('id="applyPage"', html)
        self.assertNotIn('id="devpostDemoBtn"', html)


if __name__ == "__main__":
    unittest.main()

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

    def test_migration_sql_enforces_hardened_rls_and_drops_non_spec_tables(self):
        sql = supabase_setup.MIGRATION_FILE.read_text(encoding="utf-8")
        for needle in (
            "drop table if exists public.application_submissions cascade",
            "drop table if exists public.hosted_applications cascade",
            "create table if not exists public.profiles",
            "create table if not exists public.contacts",
            "create table if not exists public.teams",
            "create or replace function public.stages_compatible(",
            "create or replace function public.share_active_team(",
            "create or replace function public.prevent_stage_change()",
            "create or replace function public.protect_going_verified()",
            "create or replace function public.handle_going_status_change()",
            "create or replace function public.accept_team_request(",
            "create or replace function public.delete_my_account()",
            "create policy \"requests_cancel_sender\"",
            "create policy \"requests_decline_recipient\"",
            "create trigger on_auth_user_created",
        ):
            self.assertIn(needle, sql)
        self.assertNotIn("create table if not exists public.hosted_applications", sql)
        self.assertNotIn("create table if not exists public.application_submissions", sql)
        self.assertNotIn("create policy \"requests_update_participants\"", sql)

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

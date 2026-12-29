"""Tests for Supabase backend configuration, CSP headers, and schema file."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import service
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
        self.assertEqual(cfg["supabaseUrl"], "https://demo123.supabase.co")
        self.assertEqual(cfg["supabaseAnonKey"], "eyJ_public_anon_key")
        self.assertNotIn("should_never_be_exposed", str(cfg))
        self.assertIn("connect-src 'self' https://demo123.supabase.co", csp)

    def test_auth_config_defaults_to_local_without_env(self):
        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch.object(service, "ROOT", Path(tmp)), mock.patch.dict(
                os.environ, {"SUPABASE_URL": "", "SUPABASE_ANON_KEY": ""}, clear=False
            ):
                cfg = service.auth_config()
                csp = service.build_csp()

        self.assertEqual(cfg["mode"], "local")
        self.assertEqual(cfg["supabaseUrl"], "")
        self.assertEqual(cfg["supabaseAnonKey"], "")
        self.assertIn("connect-src 'self';", csp)

    def test_migration_sql_has_rls_and_delete_rpc(self):
        sql = supabase_setup.MIGRATION_FILE.read_text(encoding="utf-8")
        for needle in (
            "create table if not exists public.profiles",
            "create table if not exists public.contacts",
            "create table if not exists public.teams",
            "create table if not exists public.hosted_applications",
            "create table if not exists public.application_submissions",
            "alter table public.contacts enable row level security",
            "create or replace function public.delete_my_account()",
            "create trigger on_auth_user_created",
        ):
            self.assertIn(needle, sql)


if __name__ == "__main__":
    unittest.main()

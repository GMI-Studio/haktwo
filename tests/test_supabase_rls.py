"""Live Postgres/Supabase Row-Level Security (RLS) regression tests.

Verifies the exact attack vectors and invariants from haktwo-fixes-for-ahaan.md
directly against a live Supabase database with five independent test accounts:
  - A (university), B (university), C (university stranger),
    HS (high school), U (unstaged).

Run manually against a live Supabase project:
  SUPABASE_URL=https://<ref>.supabase.co \
  SUPABASE_ANON_KEY=<anon_key> \
  SUPABASE_SERVICE_ROLE_KEY=<service_role_key> \
  python -m unittest tests.test_supabase_rls -v

Skips cleanly during offline test discovery when SUPABASE_SERVICE_ROLE_KEY is unset.
"""

from __future__ import annotations

import json
import os
import unittest
import uuid
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import service


def _req(
    base_url: str,
    api_key: str,
    method: str,
    path: str,
    body: dict | None = None,
    *,
    token: str = "",
    prefer: str = "",
) -> tuple[int, object]:
    headers = {
        "apikey": api_key,
        "Content-Type": "application/json",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if prefer:
        headers["Prefer"] = prefer
    data = json.dumps(body).encode("utf-8") if body is not None else None
    request = Request(f"{base_url.rstrip('/')}{path}", data=data, method=method, headers=headers)
    try:
        with urlopen(request, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, (json.loads(raw) if raw.strip() else None)
    except HTTPError as err:
        raw = err.read().decode("utf-8", errors="ignore")
        try:
            parsed = json.loads(raw) if raw.strip() else raw
        except json.JSONDecodeError:
            parsed = raw
        return err.code, parsed


class SupabaseLiveRlsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.url = os.environ.get("SUPABASE_URL", "").strip() or service._env_value("SUPABASE_URL")
        cls.anon = os.environ.get("SUPABASE_ANON_KEY", "").strip() or service._env_value("SUPABASE_ANON_KEY")
        cls.service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
        if not (cls.url and cls.anon and cls.service_key):
            raise unittest.SkipTest(
                "Set SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY to run live DB RLS tests."
            )
        cls.created_users: list[dict[str, str]] = []

    @classmethod
    def tearDownClass(cls):
        for u in getattr(cls, "created_users", []):
            _req(
                cls.url,
                cls.service_key,
                "DELETE",
                f"/auth/v1/admin/users/{u['id']}",
                token=cls.service_key,
            )

    def _make_user(self, label: str) -> dict[str, str]:
        email = f"rls-{label}-{uuid.uuid4().hex[:8]}@example.com"
        password = f"RlsPass!{uuid.uuid4().hex[:10]}"
        status, data = _req(
            self.url,
            self.service_key,
            "POST",
            "/auth/v1/admin/users",
            {
                "email": email,
                "password": password,
                "email_confirm": True,
                "user_metadata": {"full_name": f"Test {label.upper()}"},
            },
            token=self.service_key,
        )
        self.assertIn(status, (200, 201), f"Admin create user failed: {status} {data}")
        uid = data["id"]
        self.created_users.append({"id": uid, "email": email})

        st, login = _req(
            self.url,
            self.anon,
            "POST",
            "/auth/v1/token?grant_type=password",
            {"email": email, "password": password},
        )
        self.assertEqual(st, 200, f"Login failed: {st} {login}")
        return {"id": uid, "email": email, "token": login["access_token"]}

    def _as(self, user: dict[str, str], method: str, path: str, body=None, prefer: str = ""):
        return _req(self.url, self.anon, method, path, body, token=user["token"], prefer=prefer)

    def test_contacts_high_school_isolation_team_flow_and_not_going(self):
        a = self._make_user("uni_a")
        b = self._make_user("uni_b")
        c = self._make_user("stranger_c")
        hs = self._make_user("school_hs")
        unstaged = self._make_user("unstaged_u")
        event_id = f"fixture-{uuid.uuid4()}"

        # 1. Publish profiles + private contacts for A, B, C (university) and HS (school)
        for u, stage, contact in (
            (a, "university", "alice_discord"),
            (b, "university", "bob_discord"),
            (c, "university", "charlie_discord"),
            (hs, "school", "hs_student_discord"),
        ):
            st, err = self._as(
                u,
                "POST",
                "/rest/v1/profiles?on_conflict=id",
                {
                    "id": u["id"],
                    "name": f"User {stage}",
                    "stage": stage,
                    "roles": ["backend"],
                    "confirmed": True,
                },
                prefer="resolution=merge-duplicates,return=minimal",
            )
            self.assertIn(st, (200, 201, 204), f"Profile save failed: {st} {err}")

            st, err = self._as(
                u,
                "POST",
                "/rest/v1/contacts?on_conflict=user_id",
                {"user_id": u["id"], "contact_type": "discord", "contact_value": contact},
                prefer="resolution=merge-duplicates,return=minimal",
            )
            self.assertIn(st, (200, 201, 204), f"Contact save failed: {st} {err}")

            st, err = self._as(
                u,
                "POST",
                "/rest/v1/going?on_conflict=user_id,event_id",
                {"user_id": u["id"], "event_id": event_id, "status": "applied", "looking": True},
                prefer="resolution=merge-duplicates,return=minimal",
            )
            self.assertIn(st, (200, 201, 204), f"Going save failed: {st} {err}")

        # HS adds a past hackathon and creates a high school team
        st, err = self._as(
            hs,
            "POST",
            "/rest/v1/past_hackathons",
            {"user_id": hs["id"], "event_name": "JamHacks", "project_title": "HS Bot"},
            prefer="return=minimal",
        )
        self.assertIn(st, (200, 201, 204), f"HS past_hackathons failed: {st} {err}")
        st, hs_team_id = self._as(hs, "POST", "/rest/v1/rpc/create_team", {
            "p_name": "HS Team", "p_event_id": event_id, "p_max_size": 4, "p_goal": "",
            "p_pitch": "", "p_needed_roles": [],
        })
        self.assertEqual(st, 200, f"HS team create failed: {st} {hs_team_id}")

        # 2. Unstaged user CANNOT see anyone else's profile, going, teams, or contacts
        _, u_profs = self._as(unstaged, "GET", "/rest/v1/profiles?select=id")
        self.assertEqual([r["id"] for r in u_profs], [unstaged["id"]])
        _, u_going = self._as(unstaged, "GET", "/rest/v1/going?select=user_id")
        self.assertEqual(u_going, [])
        _, u_teams = self._as(unstaged, "GET", "/rest/v1/teams?select=id")
        self.assertEqual(u_teams, [])
        st_u_team, _ = self._as(
            unstaged,
            "POST",
            "/rest/v1/teams",
            {"name": "No Stage", "event_id": event_id, "created_by": unstaged["id"]},
        )
        self.assertEqual(st_u_team, 403)

        # 3. High school isolation across profiles, going, past_hackathons, teams, team_members, requests, contacts
        _, a_profs = self._as(a, "GET", "/rest/v1/profiles?select=id")
        self.assertNotIn(hs["id"], {r["id"] for r in a_profs})
        _, a_going = self._as(a, "GET", "/rest/v1/going?select=user_id")
        self.assertNotIn(hs["id"], {r["user_id"] for r in a_going})
        _, a_past = self._as(a, "GET", "/rest/v1/past_hackathons?select=user_id")
        self.assertNotIn(hs["id"], {r["user_id"] for r in a_past})
        _, a_teams = self._as(a, "GET", "/rest/v1/teams?select=id")
        self.assertNotIn(hs_team_id, {r["id"] for r in a_teams})
        _, a_members = self._as(a, "GET", "/rest/v1/team_members?select=user_id")
        self.assertNotIn(hs["id"], {r["user_id"] for r in a_members})
        _, hs_profs = self._as(hs, "GET", "/rest/v1/profiles?select=id")
        self.assertEqual([r["id"] for r in hs_profs], [hs["id"]])

        # University user CANNOT switch stage to 'school'
        st_switch, _ = self._as(
            a,
            "PATCH",
            f"/rest/v1/profiles?id=eq.{a['id']}",
            {"stage": "school"},
            prefer="return=minimal",
        )
        self.assertIn(st_switch, (400, 403), "University user must not be allowed to change stage to school")

        # University user CANNOT send a team request to a high school student
        st_hs_req, _ = self._as(
            a,
            "POST",
            "/rest/v1/requests",
            {"from_id": a["id"], "to_id": hs["id"], "event_id": event_id, "status": "pending"},
        )
        self.assertEqual(st_hs_req, 403)

        # User CANNOT self-verify verified_by_organizer = true
        st_ver, _ = self._as(
            a,
            "PATCH",
            f"/rest/v1/going?user_id=eq.{a['id']}&event_id=eq.{event_id}",
            {"verified_by_organizer": True},
        )
        self.assertIn(st_ver, (400, 403))

        # 4. Real A -> B team-up flow via accept_team_request RPC
        st, req_rows = self._as(
            a,
            "POST",
            "/rest/v1/requests",
            {"from_id": a["id"], "to_id": b["id"], "event_id": event_id, "note": "Team up!", "status": "pending"},
            prefer="return=representation",
        )
        self.assertIn(st, (200, 201), f"A->B request failed: {st} {req_rows}")
        req_id = req_rows[0]["id"]

        # Before acceptance, neither A nor B can see the other's contact
        _, a_contacts_pre = self._as(a, "GET", "/rest/v1/contacts?select=user_id,contact_value")
        self.assertEqual([r["user_id"] for r in a_contacts_pre], [a["id"]])

        # A (sender) CANNOT accept their own request via PATCH or RPC
        st_self_patch, _ = self._as(a, "PATCH", f"/rest/v1/requests?id=eq.{req_id}", {"status": "accepted"})
        self.assertIn(st_self_patch, (400, 403))
        st_self_rpc, _ = self._as(a, "POST", "/rest/v1/rpc/accept_team_request", {"p_request_id": req_id})
        self.assertIn(st_self_rpc, (400, 403))

        # B (recipient) accepts via accept_team_request RPC -> creates shared team atomically
        st_acc, ab_team_id = self._as(b, "POST", "/rest/v1/rpc/accept_team_request", {"p_request_id": req_id})
        self.assertEqual(st_acc, 200, f"B accept_team_request failed: {st_acc} {ab_team_id}")
        self.assertIsInstance(ab_team_id, str)

        # Both A and B see the same team and each other's contact!
        _, a_contacts = self._as(a, "GET", "/rest/v1/contacts?select=user_id,contact_value")
        _, b_contacts = self._as(b, "GET", "/rest/v1/contacts?select=user_id,contact_value")
        self.assertEqual({r["user_id"] for r in a_contacts}, {a["id"], b["id"]})
        self.assertEqual({r["user_id"] for r in b_contacts}, {a["id"], b["id"]})

        # C can see the team, but the private invitation never becomes a pitch.
        st_pitch, team_rows = self._as(c, "GET", f"/rest/v1/teams?id=eq.{ab_team_id}&select=pitch")
        self.assertEqual((st_pitch, team_rows), (200, [{"pitch": ""}]))
        _, private_requests = self._as(c, "GET", f"/rest/v1/requests?id=eq.{req_id}&select=id")
        self.assertEqual(private_requests, [])

        # An outstanding direct invite cannot reattach B after B withdraws.
        st_pending, pending_rows = self._as(
            b, "POST", "/rest/v1/requests",
            {"from_id": b["id"], "to_id": c["id"], "event_id": event_id, "status": "pending"},
            prefer="return=representation",
        )
        self.assertIn(st_pending, (200, 201))
        pending_id = pending_rows[0]["id"]

        # Stranger C has no permission to read contacts or write membership.
        # Trick 5a: Direct read of contacts
        _, c_contacts = self._as(c, "GET", "/rest/v1/contacts?select=user_id")
        self.assertEqual([r["user_id"] for r in c_contacts], [c["id"]])

        # Trick 5b: Create a request that is already accepted
        st_pre_acc, _ = self._as(
            c,
            "POST",
            "/rest/v1/requests",
            {"from_id": c["id"], "to_id": a["id"], "event_id": event_id, "status": "accepted"},
        )
        self.assertEqual(st_pre_acc, 403)

        # Trick 5c: Send pending request then try to accept it yourself (PATCH & RPC)
        st_c_req, c_req_rows = self._as(
            c,
            "POST",
            "/rest/v1/requests",
            {"from_id": c["id"], "to_id": a["id"], "event_id": event_id, "status": "pending"},
            prefer="return=representation",
        )
        self.assertIn(st_c_req, (200, 201))
        c_req_id = c_req_rows[0]["id"]
        st_c_patch, _ = self._as(c, "PATCH", f"/rest/v1/requests?id=eq.{c_req_id}", {"status": "accepted"})
        self.assertIn(st_c_patch, (400, 403))
        st_c_rpc, _ = self._as(c, "POST", "/rest/v1/rpc/accept_team_request", {"p_request_id": c_req_id})
        self.assertIn(st_c_rpc, (400, 403))

        # Trick 5d: Insert self directly into A+B's team
        st_join_ab, _ = self._as(
            c,
            "POST",
            "/rest/v1/team_members",
            {"team_id": ab_team_id, "user_id": c["id"], "roles": ["frontend"], "status": "applied"},
        )
        self.assertEqual(st_join_ab, 403)

        # Trick 5e: Create own team and try to add A or HS without asking
        st_ct, c_team_id = self._as(c, "POST", "/rest/v1/rpc/create_team", {
            "p_name": "C Fixture Team", "p_event_id": event_id, "p_max_size": 4, "p_goal": "",
            "p_pitch": "", "p_needed_roles": [],
        })
        self.assertEqual(st_ct, 200)
        for victim in (a, hs):
            st_force, _ = self._as(
                c,
                "POST",
                "/rest/v1/team_members",
                {"team_id": c_team_id, "user_id": victim["id"], "roles": [], "status": "applied"},
            )
            self.assertEqual(st_force, 403, f"C must not be able to force-add {victim['id']} to a team")

        # Confirm C STILL sees only their own contact
        _, c_contacts_after = self._as(c, "GET", "/rest/v1/contacts?select=user_id")
        self.assertEqual([r["user_id"] for r in c_contacts_after], [c["id"]])

        # 6. B presses "Not going" -> B leaves A+B's team automatically, spot reopens for A, contacts revoke!
        st_ng, err_ng = self._as(
            b,
            "POST",
            "/rest/v1/going?on_conflict=user_id,event_id",
            {"user_id": b["id"], "event_id": event_id, "status": "not_going", "looking": False},
            prefer="resolution=merge-duplicates,return=minimal",
        )
        self.assertIn(st_ng, (200, 201, 204), f"Not going failed: {st_ng} {err_ng}")

        _, ab_members_after = self._as(a, "GET", f"/rest/v1/team_members?team_id=eq.{ab_team_id}&select=user_id")
        self.assertEqual([m["user_id"] for m in ab_members_after], [a["id"]])

        _, a_contacts_post = self._as(a, "GET", "/rest/v1/contacts?select=user_id")
        _, b_contacts_post = self._as(b, "GET", "/rest/v1/contacts?select=user_id")
        self.assertEqual([r["user_id"] for r in a_contacts_post], [a["id"]])
        self.assertEqual([r["user_id"] for r in b_contacts_post], [b["id"]])

        st_status, cancelled = self._as(c, "GET", f"/rest/v1/requests?id=eq.{pending_id}&select=status")
        self.assertEqual((st_status, cancelled), (200, [{"status": "cancelled"}]))
        st_accept, _ = self._as(
            c, "POST", "/rest/v1/rpc/accept_team_request", {"p_request_id": pending_id},
        )
        self.assertEqual(st_accept, 400)

        st_candidates, candidates = self._as(c, "POST", "/rest/v1/rpc/team_candidates", {
            "p_event_id": event_id, "p_offset": 0, "p_limit": 10,
        })
        self.assertEqual(st_candidates, 200)
        self.assertEqual([r["profile"]["id"] for r in candidates], [a["id"]])

        # The last member can leave even when an accepted invitation references the team.
        st_leave, _ = self._as(a, "POST", "/rest/v1/rpc/leave_team", {"p_team_id": ab_team_id})
        self.assertIn(st_leave, (200, 204))
        _, deleted_team = self._as(a, "GET", f"/rest/v1/teams?id=eq.{ab_team_id}&select=id")
        self.assertEqual(deleted_team, [])
        _, history = self._as(a, "GET", f"/rest/v1/requests?id=eq.{req_id}&select=team_id,status")
        self.assertEqual(history, [{"team_id": None, "status": "accepted"}])

        # Clearing A's contact deletes the row cleanly.
        st_del_c, _ = self._as(a, "DELETE", f"/rest/v1/contacts?user_id=eq.{a['id']}")
        self.assertIn(st_del_c, (200, 204))
        _, a_contacts_empty = self._as(a, "GET", "/rest/v1/contacts?select=user_id")
        self.assertEqual(a_contacts_empty, [])

        # Deleting a founder's account preserves the remaining members' team.
        st_joining, joining = self._as(
            a, "POST", "/rest/v1/requests",
            {"from_id": a["id"], "to_id": c["id"], "event_id": event_id, "team_id": c_team_id},
            prefer="return=representation",
        )
        self.assertIn(st_joining, (200, 201))
        st_join, joined_team = self._as(
            c, "POST", "/rest/v1/rpc/accept_team_request", {"p_request_id": joining[0]["id"]},
        )
        self.assertEqual((st_join, joined_team), (200, c_team_id))
        st_delete, _ = self._as(c, "POST", "/rest/v1/rpc/delete_my_account", {})
        self.assertIn(st_delete, (200, 204))
        _, remaining_team = self._as(a, "GET", f"/rest/v1/teams?id=eq.{c_team_id}&select=created_by")
        self.assertEqual(remaining_team, [{"created_by": None}])
        _, remaining_roster = self._as(a, "GET", f"/rest/v1/team_members?team_id=eq.{c_team_id}&select=user_id")
        self.assertEqual(remaining_roster, [{"user_id": a["id"]}])


if __name__ == "__main__":
    unittest.main()

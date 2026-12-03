"""Regression tests for active-account enforcement in database RLS helpers.

These tests use the isolated local PostgreSQL test cluster assembled by
``config.test_runner``. They exercise direct SQL access as ``authenticated`` to
simulate PostgREST/browser requests, plus trusted ``bdr_api`` workflow calls.
They never touch hosted Supabase.
"""
from uuid import uuid4

from django.db import DatabaseError, connection, transaction
from django.test import TestCase

from common.db_roles import trusted_backend_role
from common.test_helpers import HOSPITAL_ONE, HOSPITAL_TWO

INACTIVE_STATUSES = ("pending", "approved", "rejected", "suspended")
SNAPSHOT_FIELDS = (
    "active",
    "admin",
    "hospital",
    "hospital_id",
    "donors",
    "own_hospital",
    "other_hospital",
    "own_requests",
    "other_requests",
    "own_profile",
    "other_profiles",
)


class ActiveStatusRLSTests(TestCase):
    """Assert that account status, not only role, controls direct database access."""

    def setUp(self):
        suffix = uuid4().hex[:12]
        self.active_admin_id = self._create_profile(
            f"active-admin-{suffix}", "admin", "active"
        )
        self.active_hospital_id = self._create_profile(
            f"active-hospital-{suffix}", "hospital", "active", HOSPITAL_ONE
        )
        self.inactive_ids = {}
        for status in INACTIVE_STATUSES:
            for role in ("admin", "hospital"):
                hospital_id = HOSPITAL_ONE if role == "hospital" else None
                self.inactive_ids[(status, role)] = self._create_profile(
                    f"{status}-{role}-{suffix}", role, status, hospital_id
                )

    def _create_profile(self, label, role, status, hospital_id=None):
        """Create an Auth user and profile in the isolated trusted test session."""
        email = f"rls-{label}@example.invalid"
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT public.bdr_local_create_auth_user(%s, true)", [email]
            )
            auth_user_id = cursor.fetchone()[0]
            self.assertIsNotNone(auth_user_id, email)
            cursor.execute(
                """
                INSERT INTO public.profiles
                    (id, full_name, role, status, email, phone, hospital_id)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                """,
                [
                    auth_user_id,
                    f"[TEST] RLS {label}",
                    role,
                    status,
                    email,
                    "+15550000000",
                    hospital_id,
                ],
            )
        return auth_user_id

    @staticmethod
    def _set_authenticated_context(cursor, user_id):
        cursor.execute("SET LOCAL ROLE authenticated")
        cursor.execute(
            "SELECT set_config('request.jwt.claim.sub', %s, true)", [str(user_id)]
        )
        cursor.execute("SELECT set_config('request.jwt.claim.role', 'authenticated', true)")

    @staticmethod
    def _reset_db_context():
        with connection.cursor() as cursor:
            cursor.execute("RESET ROLE")
            cursor.execute("SELECT set_config('request.jwt.claim.sub', '', false)")
            cursor.execute("SELECT set_config('request.jwt.claim.role', '', false)")

    def _snapshot_as(self, user_id):
        """Read helper outputs and visible rows as one authenticated identity."""
        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    self._set_authenticated_context(cursor, user_id)
                    cursor.execute(
                        """
                        SELECT
                            public.bdr_is_active(),
                            public.bdr_is_admin(),
                            public.bdr_is_hospital(),
                            public.bdr_hospital_id(),
                            (SELECT count(*) FROM public.donors),
                            (SELECT count(*) FROM public.hospitals WHERE id = %s),
                            (SELECT count(*) FROM public.hospitals WHERE id = %s),
                            (SELECT count(*) FROM public.requests WHERE hospital_id = %s),
                            (SELECT count(*) FROM public.requests WHERE hospital_id = %s),
                            (SELECT count(*) FROM public.profiles WHERE id = %s),
                            (SELECT count(*) FROM public.profiles WHERE id <> %s)
                        """,
                        [
                            HOSPITAL_ONE,
                            HOSPITAL_TWO,
                            HOSPITAL_ONE,
                            HOSPITAL_TWO,
                            user_id,
                            user_id,
                        ],
                    )
                    return dict(zip(SNAPSHOT_FIELDS, cursor.fetchone()))
        finally:
            self._reset_db_context()

    def _update_count_as(self, user_id, sql, params=()):
        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    self._set_authenticated_context(cursor, user_id)
                    cursor.execute(sql, params)
                    return cursor.rowcount
        finally:
            self._reset_db_context()

    def test_active_admin_keeps_full_rls_access(self):
        snapshot = self._snapshot_as(self.active_admin_id)

        self.assertTrue(snapshot["active"])
        self.assertTrue(snapshot["admin"])
        self.assertFalse(snapshot["hospital"])
        self.assertIsNone(snapshot["hospital_id"])
        self.assertGreater(snapshot["donors"], 0)
        self.assertEqual(snapshot["own_hospital"], 1)
        self.assertEqual(snapshot["other_hospital"], 1)
        self.assertGreater(snapshot["own_requests"], 0)
        self.assertGreater(snapshot["other_requests"], 0)
        self.assertEqual(snapshot["own_profile"], 1)
        self.assertGreater(snapshot["other_profiles"], 0)

    def test_active_hospital_keeps_ownership_checks(self):
        snapshot = self._snapshot_as(self.active_hospital_id)

        self.assertTrue(snapshot["active"])
        self.assertFalse(snapshot["admin"])
        self.assertTrue(snapshot["hospital"])
        self.assertEqual(snapshot["hospital_id"], HOSPITAL_ONE)
        self.assertGreater(snapshot["donors"], 0)
        self.assertEqual(snapshot["own_hospital"], 1)
        self.assertEqual(snapshot["other_hospital"], 0)
        self.assertGreater(snapshot["own_requests"], 0)
        self.assertEqual(snapshot["other_requests"], 0)
        self.assertEqual(snapshot["own_profile"], 1)
        self.assertEqual(snapshot["other_profiles"], 0)

    def test_inactive_admin_and_hospital_are_denied_by_direct_rls(self):
        for status in INACTIVE_STATUSES:
            for role in ("admin", "hospital"):
                with self.subTest(status=status, role=role):
                    snapshot = self._snapshot_as(self.inactive_ids[(status, role)])

                    self.assertFalse(snapshot["active"])
                    self.assertFalse(snapshot["admin"])
                    self.assertFalse(snapshot["hospital"])
                    self.assertIsNone(snapshot["hospital_id"])
                    self.assertEqual(snapshot["donors"], 0)
                    self.assertEqual(snapshot["own_hospital"], 0)
                    self.assertEqual(snapshot["other_hospital"], 0)
                    self.assertEqual(snapshot["own_requests"], 0)
                    self.assertEqual(snapshot["other_requests"], 0)

                    # Self-profile read is deliberately preserved so the backend
                    # can return a specific account-status error to the browser.
                    self.assertEqual(snapshot["own_profile"], 1)
                    self.assertEqual(snapshot["other_profiles"], 0)

    def test_active_admin_can_update_donors_through_direct_rls(self):
        updated = self._update_count_as(
            self.active_admin_id, "UPDATE public.donors SET name = name"
        )
        self.assertGreater(updated, 0)

    def test_inactive_admin_cannot_update_donors_through_direct_rls(self):
        for status in INACTIVE_STATUSES:
            with self.subTest(status=status):
                updated = self._update_count_as(
                    self.inactive_ids[(status, "admin")],
                    "UPDATE public.donors SET name = name",
                )
                self.assertEqual(updated, 0)

    def test_active_hospital_can_update_own_requests_through_direct_rls(self):
        updated = self._update_count_as(
            self.active_hospital_id,
            "UPDATE public.requests SET units = units WHERE hospital_id = %s",
            [HOSPITAL_ONE],
        )
        self.assertGreater(updated, 0)

    def test_inactive_hospital_cannot_update_own_requests_through_direct_rls(self):
        for status in INACTIVE_STATUSES:
            with self.subTest(status=status):
                updated = self._update_count_as(
                    self.inactive_ids[(status, "hospital")],
                    "UPDATE public.requests SET units = units WHERE hospital_id = %s",
                    [HOSPITAL_ONE],
                )
                self.assertEqual(updated, 0)

    def test_active_admin_workflow_still_works_as_trusted_bdr_api(self):
        target_id = self._create_profile(
            f"workflow-target-{uuid4().hex[:8]}", "admin", "pending"
        )

        with transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute("SET LOCAL SESSION AUTHORIZATION bdr_api")
                cursor.execute(
                    "SELECT set_config('request.jwt.claim.sub', %s, true)",
                    [str(self.active_admin_id)],
                )
                cursor.execute(
                    "SELECT public.bdr_transition_account(%s, %s, %s, %s)",
                    [str(target_id), "approve", "hospital", str(HOSPITAL_ONE)],
                )
                # bdr_api is NOINHERIT and has no direct SELECT on profiles. Use
                # its authenticated membership for the post-workflow assertion.
                cursor.execute("SET LOCAL ROLE authenticated")
                cursor.execute(
                    "SELECT status, role, hospital_id FROM public.profiles WHERE id = %s",
                    [str(target_id)],
                )
                self.assertEqual(
                    cursor.fetchone(), ("approved", "hospital", HOSPITAL_ONE)
                )
            transaction.set_rollback(True)

    def test_inactive_admin_workflow_is_denied_as_trusted_bdr_api(self):
        target_id = self._create_profile(
            f"denied-target-{uuid4().hex[:8]}", "admin", "pending"
        )

        with transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute("SET LOCAL SESSION AUTHORIZATION bdr_api")
                cursor.execute(
                    "SELECT set_config('request.jwt.claim.sub', %s, true)",
                    [str(self.inactive_ids[("suspended", "admin")])],
                )
                with self.assertRaises(DatabaseError):
                    cursor.execute(
                        "SELECT public.bdr_transition_account(%s, %s, %s, %s)",
                        [str(target_id), "approve", "hospital", str(HOSPITAL_ONE)],
                    )
            transaction.set_rollback(True)

    def test_enqueue_still_works_after_trusted_role_restores_authenticated(self):
        dedupe_key = f"rls-active-{uuid4().hex}"
        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    self._set_authenticated_context(cursor, self.active_admin_id)

                with trusted_backend_role():
                    with connection.cursor() as cursor:
                        cursor.execute(
                            """
                            SELECT public.bdr_enqueue_notification(
                                %s, %s, %s, %s, %s, %s
                            )
                            """,
                            [
                                dedupe_key,
                                "rls-test@example.com",
                                "RLS regression",
                                "Active helpers must not block trusted enqueue.",
                                "account_activate",
                                self.active_admin_id,
                            ],
                        )
                        # bdr_enqueue_notification() returns void; verify the
                        # outbox row instead of expecting a boolean result.
                        cursor.execute(
                            "SELECT count(*) FROM public.notification_outbox "
                            "WHERE dedupe_key = %s",
                            [dedupe_key],
                        )
                        self.assertEqual(cursor.fetchone()[0], 1)

                with connection.cursor() as cursor:
                    cursor.execute("SELECT current_user")
                    self.assertEqual(cursor.fetchone()[0], "authenticated")
        finally:
            self._reset_db_context()


class RLSHelperGrantTests(TestCase):
    """The new helper must not broaden EXECUTE grants for browser roles."""

    def test_active_helper_uses_existing_policy_helper_grant_model(self):
        signatures = (
            "public.bdr_is_active()",
            "public.bdr_is_admin()",
            "public.bdr_is_hospital()",
            "public.bdr_hospital_id()",
        )
        with connection.cursor() as cursor:
            for signature in signatures:
                for role, expected in (
                    ("authenticated", True),
                    ("service_role", True),
                    ("anon", False),
                ):
                    with self.subTest(signature=signature, role=role):
                        cursor.execute(
                            "SELECT has_function_privilege(%s, %s::regprocedure, 'EXECUTE')",
                            [role, signature],
                        )
                        self.assertEqual(cursor.fetchone()[0], expected)

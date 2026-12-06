"""Static schema-contract tests for the SQL-owned profiles table.

These tests read repository files only. They do not connect to a database and
do not claim that any hosted database has the expected schema.
"""
from pathlib import Path

from django.test import SimpleTestCase

from authentication.models import Profile

REPO_ROOT = Path(__file__).resolve().parents[3]
MIGRATIONS = REPO_ROOT / "supabase" / "migrations"


class ProfileSchemaContractTests(SimpleTestCase):
    def test_profile_model_expects_the_sql_owned_status_column(self):
        opts = Profile._meta

        self.assertFalse(opts.managed)
        self.assertEqual(opts.db_table, "profiles")

        status = opts.get_field("status")
        self.assertEqual(status.column, "status")
        self.assertEqual(status.max_length, 20)
        self.assertFalse(status.null)
        self.assertEqual(status.default, "active")

        for field_name in (
            "id", "full_name", "role", "email", "phone", "avatar_path",
            "hospital", "created_at", "updated_at",
        ):
            self.assertIsNotNone(opts.get_field(field_name))

    def test_migration_sources_declare_status_and_active_helper(self):
        registration = (MIGRATIONS / "0011_registration_workflow.sql").read_text(encoding="utf-8")
        active_roles = (MIGRATIONS / "0012_active_rls_roles.sql").read_text(encoding="utf-8")

        self.assertRegex(
            registration,
            r"ADD COLUMN IF NOT EXISTS status varchar\(20\) NOT NULL DEFAULT 'active'",
        )
        self.assertIn("p.status = 'active'", active_roles)

    def test_profile_management_migration_has_scoped_update_and_reconciliation(self):
        profile_management = (MIGRATIONS / "0013_profile_management.sql").read_text(
            encoding="utf-8"
        )

        self.assertIn("bdr_update_own_profile", profile_management)
        self.assertIn("p_user_id IS DISTINCT FROM v_actor", profile_management)
        self.assertIn("bdr_reconcile_auth_user", profile_management)
        self.assertIn("VALUES (", profile_management)
        self.assertIn("'pending'", profile_management)

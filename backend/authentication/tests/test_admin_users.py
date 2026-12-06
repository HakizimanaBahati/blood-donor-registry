from unittest.mock import patch

from django.conf import settings
from django.db import connection
from django.test import override_settings
from django.urls import reverse
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.test import APITestCase

from authentication.models import Profile
from authentication.registration import register_user
from common.test_helpers import (
    ADMIN_ID,
    HOSPITAL_ONE,
    HOSPITAL_ONE_ID,
    HOSPITAL_TWO_ID,
    auth_headers,
)
from notifications.models import NotificationOutbox

VALID_PASSWORD = "RegistrationPass123!"

FAST_THROTTLES = {
    **settings.REST_FRAMEWORK,
    "DEFAULT_THROTTLE_RATES": {"registration": "10000/hour", "admin_action": "10000/minute"},
}


@override_settings(
    DEBUG=True,
    SUPABASE_ADMIN_LOCAL_EMULATION=True,
    REST_FRAMEWORK=FAST_THROTTLES,
    ADMIN_NOTIFICATION_EMAILS=["admin@example.com"],
)
class AdminUserManagementTests(APITestCase):
    def _register_pending(self, email="workflow@example.com"):
        register_user(
            full_name="Workflow User",
            email=email,
            phone="+15557776666",
            password=VALID_PASSWORD,
        )
        return Profile.objects.get(email=email)

    def test_admin_can_review_approve_assign_and_activate(self):
        profile = self._register_pending()
        headers = auth_headers(ADMIN_ID)

        pending = self.client.get(reverse("admin-users-pending"), **headers)
        self.assertEqual(pending.status_code, status.HTTP_200_OK)
        self.assertIn(str(profile.id), [row["id"] for row in pending.data["results"]])

        search = self.client.get(reverse("admin-users-list") + "?search=Workflow", **headers)
        self.assertEqual(search.status_code, status.HTTP_200_OK)
        self.assertTrue(search.data["results"])

        approved = self.client.post(
            reverse("admin-users-action", args=[profile.id, "approve"]),
            {"role": "hospital", "hospital_id": str(HOSPITAL_ONE)},
            format="json",
            **headers,
        )
        self.assertEqual(approved.status_code, status.HTTP_200_OK)
        self.assertEqual(approved.data["status"], "approved")
        self.assertEqual(approved.data["role"], "hospital")

        activated = self.client.post(
            reverse("admin-users-action", args=[profile.id, "activate"]),
            {},
            format="json",
            **headers,
        )
        self.assertEqual(activated.status_code, status.HTTP_200_OK)
        self.assertEqual(activated.data["status"], "active")

        me = self.client.get(reverse("auth-me"), **auth_headers(profile.id))
        self.assertEqual(me.status_code, status.HTTP_200_OK)
        self.assertEqual(me.data["role"], "hospital")
        self.assertEqual(me.data["hospital_id"], str(HOSPITAL_ONE))

    def test_non_admin_cannot_list_or_change_users(self):
        profile = self._register_pending()
        headers = auth_headers(HOSPITAL_TWO_ID)
        self.assertEqual(
            self.client.get(reverse("admin-users-list"), **headers).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        response = self.client.post(
            reverse("admin-users-action", args=[profile.id, "approve"]),
            {"role": "hospital", "hospital_id": str(HOSPITAL_ONE)},
            format="json",
            **headers,
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        profile.refresh_from_db()
        self.assertEqual(profile.status, "pending")

    def test_admin_can_reconcile_unlinked_auth_user_as_pending(self):
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT public.bdr_local_create_auth_user(%s, false)",
                ["unlinked@example.com"],
            )
            auth_user_id = cursor.fetchone()[0]

        response = self.client.post(
            reverse("admin-users-reconcile"),
            {},
            format="json",
            **auth_headers(ADMIN_ID),
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["reconciled"], 1)
        profile = Profile.objects.get(pk=auth_user_id)
        self.assertEqual(profile.email, "unlinked@example.com")
        self.assertEqual(profile.status, "pending")
        self.assertIsNone(profile.role)

    def test_admin_cannot_change_own_role_or_status(self):
        response = self.client.post(
            reverse("admin-users-action", args=[ADMIN_ID, "suspend"]),
            {},
            format="json",
            **auth_headers(ADMIN_ID),
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_admin_created_account_gets_role_and_active_status(self):
        response = self.client.post(
            reverse("admin-users-create"),
            {
                "full_name": "Created By Admin",
                "email": "created@example.com",
                "phone": "+15554443333",
                "role": "hospital",
                "hospital_id": str(HOSPITAL_ONE),
                "status": "active",
            },
            format="json",
            **auth_headers(ADMIN_ID),
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["role"], "hospital")
        self.assertEqual(response.data["status"], "active")
        user_id = response.data["id"]

        me = self.client.get(reverse("auth-me"), **auth_headers(user_id))
        self.assertEqual(me.status_code, status.HTTP_200_OK)
        self.assertEqual(me.data["role"], "hospital")

    def test_non_admin_cannot_create_accounts(self):
        response = self.client.post(
            reverse("admin-users-create"),
            {
                "full_name": "Created By Hospital",
                "email": "nope@example.com",
                "phone": "+15554442222",
                "role": "admin",
                "status": "active",
            },
            format="json",
            **auth_headers(HOSPITAL_ONE_ID),
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertFalse(Profile.objects.filter(email="nope@example.com").exists())

    def test_reject_and_suspend_paths(self):
        profile = self._register_pending("rejectflow@example.com")
        headers = auth_headers(ADMIN_ID)
        rejected = self.client.post(
            reverse("admin-users-action", args=[profile.id, "reject"]),
            {},
            format="json",
            **headers,
        )
        self.assertEqual(rejected.status_code, status.HTTP_200_OK)
        self.assertEqual(rejected.data["status"], "rejected")

        profile2 = self._register_pending("suspendflow@example.com")
        self.client.post(
            reverse("admin-users-action", args=[profile2.id, "approve"]),
            {"role": "hospital", "hospital_id": str(HOSPITAL_ONE)},
            format="json",
            **headers,
        )
        self.client.post(
            reverse("admin-users-action", args=[profile2.id, "activate"]),
            {},
            format="json",
            **headers,
        )
        suspended = self.client.post(
            reverse("admin-users-action", args=[profile2.id, "suspend"]),
            {},
            format="json",
            **headers,
        )
        self.assertEqual(suspended.status_code, status.HTTP_200_OK)
        self.assertEqual(suspended.data["status"], "suspended")

        me = self.client.get(reverse("auth-me"), **auth_headers(profile2.id))
        self.assertEqual(me.data["error"]["code"], "account_suspended")

    def test_approval_activation_rejection_and_suspension_notifications(self):
        headers = auth_headers(ADMIN_ID)
        approved_profile = self._register_pending("notify-approve@example.com")
        response = self.client.post(
            reverse("admin-users-action", args=[approved_profile.id, "approve"]),
            {"role": "hospital", "hospital_id": str(HOSPITAL_ONE)},
            format="json",
            **headers,
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)

        approval = NotificationOutbox.objects.get(
            recipient="notify-approve@example.com", event_type="account_approve"
        )
        self.assertIn("Approved", approval.subject)
        self.assertIn("not active yet", approval.body)
        self.assertFalse(
            NotificationOutbox.objects.filter(
                recipient="notify-approve@example.com", event_type="account_activate"
            ).exists()
        )

        activated = self.client.post(
            reverse("admin-users-action", args=[approved_profile.id, "activate"]),
            {},
            format="json",
            **headers,
        )
        self.assertEqual(activated.status_code, status.HTTP_200_OK)
        self.assertTrue(
            NotificationOutbox.objects.filter(
                recipient="notify-approve@example.com", event_type="account_activate"
            ).exists()
        )

        rejected = self._register_pending("notify-reject@example.com")
        self.assertEqual(
            self.client.post(
                reverse("admin-users-action", args=[rejected.id, "reject"]),
                {},
                format="json",
                **headers,
            ).status_code,
            status.HTTP_200_OK,
        )
        self.assertTrue(
            NotificationOutbox.objects.filter(
                recipient="notify-reject@example.com", event_type="account_reject"
            ).exists()
        )

        suspended = self._register_pending("notify-suspend@example.com")
        self.client.post(
            reverse("admin-users-action", args=[suspended.id, "approve"]),
            {"role": "hospital", "hospital_id": str(HOSPITAL_ONE)},
            format="json",
            **headers,
        )
        self.client.post(
            reverse("admin-users-action", args=[suspended.id, "activate"]),
            {},
            format="json",
            **headers,
        )
        self.client.post(
            reverse("admin-users-action", args=[suspended.id, "suspend"]),
            {},
            format="json",
            **headers,
        )
        self.assertTrue(
            NotificationOutbox.objects.filter(
                recipient="notify-suspend@example.com", event_type="account_suspend"
            ).exists()
        )

    def test_duplicate_approval_does_not_queue_another_notification(self):
        profile = self._register_pending("approve-once@example.com")
        headers = auth_headers(ADMIN_ID)
        payload = {"role": "hospital", "hospital_id": str(HOSPITAL_ONE)}

        first = self.client.post(
            reverse("admin-users-action", args=[profile.id, "approve"]),
            payload,
            format="json",
            **headers,
        )
        second = self.client.post(
            reverse("admin-users-action", args=[profile.id, "approve"]),
            payload,
            format="json",
            **headers,
        )

        self.assertEqual(first.status_code, status.HTTP_200_OK)
        self.assertEqual(second.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(
            NotificationOutbox.objects.filter(
                recipient="approve-once@example.com", event_type="account_approve"
            ).count(),
            1,
        )

    def test_activate_and_reactivate_have_distinct_transition_rules(self):
        profile = self._register_pending("transitions@example.com")
        headers = auth_headers(ADMIN_ID)
        self.client.post(
            reverse("admin-users-action", args=[profile.id, "approve"]),
            {"role": "hospital", "hospital_id": str(HOSPITAL_ONE)},
            format="json",
            **headers,
        )
        self.client.post(
            reverse("admin-users-action", args=[profile.id, "activate"]),
            {},
            format="json",
            **headers,
        )
        self.client.post(
            reverse("admin-users-action", args=[profile.id, "suspend"]),
            {},
            format="json",
            **headers,
        )

        wrong_action = self.client.post(
            reverse("admin-users-action", args=[profile.id, "activate"]),
            {},
            format="json",
            **headers,
        )
        self.assertEqual(wrong_action.status_code, status.HTTP_400_BAD_REQUEST)

        reactivated = self.client.post(
            reverse("admin-users-action", args=[profile.id, "reactivate"]),
            {},
            format="json",
            **headers,
        )
        self.assertEqual(reactivated.status_code, status.HTTP_200_OK)
        self.assertEqual(reactivated.data["status"], "active")
        self.assertTrue(
            NotificationOutbox.objects.filter(
                recipient="transitions@example.com", event_type="account_reactivate"
            ).exists()
        )

    def test_hospital_role_without_hospital_is_denied(self):
        profile = self._register_pending("no-hospital@example.com")
        response = self.client.post(
            reverse("admin-users-action", args=[profile.id, "approve"]),
            {"role": "hospital"},
            format="json",
            **auth_headers(ADMIN_ID),
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("hospital_id", response.data["error"]["details"])
        profile.refresh_from_db()
        self.assertEqual(profile.status, "pending")

    def test_lifecycle_events_record_the_verified_admin_actor(self):
        profile = self._register_pending("actor-events@example.com")
        headers = auth_headers(ADMIN_ID)
        self.client.post(
            reverse("admin-users-action", args=[profile.id, "approve"]),
            {"role": "hospital", "hospital_id": str(HOSPITAL_ONE)},
            format="json",
            **headers,
        )
        self.client.post(
            reverse("admin-users-action", args=[profile.id, "activate"]),
            {},
            format="json",
            **headers,
        )

        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT action, actor_id FROM public.account_events "
                "WHERE profile_id = %s ORDER BY created_at",
                [str(profile.id)],
            )
            events = cursor.fetchall()

        actors = {action: str(actor_id) if actor_id else None for action, actor_id in events}
        self.assertEqual(actors["registration_submitted"], str(profile.id))
        self.assertEqual(actors["registration_approved"], str(ADMIN_ID))
        self.assertEqual(actors["account_activated"], str(ADMIN_ID))

    def test_admin_profile_failure_compensates_the_invitation(self):
        with patch(
            "authentication.user_admin._call_function",
            side_effect=ValidationError("The account change could not be completed."),
        ), patch("authentication.compensation.supabase_admin.delete_user") as delete_user:
            response = self.client.post(
                reverse("admin-users-create"),
                {
                    "full_name": "Failed Invite",
                    "email": "failed-invite@example.com",
                    "phone": "+15557779999",
                    "role": "hospital",
                    "hospital_id": str(HOSPITAL_ONE),
                    "status": "active",
                },
                format="json",
                **auth_headers(ADMIN_ID),
            )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        delete_user.assert_called_once()
        self.assertFalse(Profile.objects.filter(email="failed-invite@example.com").exists())
        self.assertFalse(
            NotificationOutbox.objects.filter(recipient="failed-invite@example.com").exists()
        )
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT reason FROM public.auth_reconciliation "
                "WHERE lower(email) = %s AND reason = %s",
                ["failed-invite@example.com", "admin_profile_creation_failed"],
            )
            self.assertEqual(cursor.fetchall(), [])

    def test_existing_active_account_retains_authorized_access(self):
        me = self.client.get(reverse("auth-me"), **auth_headers(HOSPITAL_ONE_ID))
        self.assertEqual(me.status_code, status.HTTP_200_OK)
        self.assertEqual(me.data["role"], "hospital")
        self.assertEqual(me.data["hospital_id"], str(HOSPITAL_ONE))

        profile = Profile.objects.get(pk=HOSPITAL_ONE_ID)
        self.assertEqual(profile.status, "active")

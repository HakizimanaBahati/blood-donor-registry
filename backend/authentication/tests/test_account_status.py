from django.test import override_settings

from common.test_helpers import HOSPITAL_ONE, HOSPITAL_ONE_ID, auth_headers
from authentication.models import Profile
from authentication.registration import register_user
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

VALID_PASSWORD = "RegistrationPass123!"


@override_settings(DEBUG=True, SUPABASE_ADMIN_LOCAL_EMULATION=True)
class AccountStatusAuthorizationTests(APITestCase):
    def _register(self, email: str):
        register_user(
            full_name="Status Test User",
            email=email,
            phone="+15559998888",
            password=VALID_PASSWORD,
        )
        return Profile.objects.get(email=email)

    def _assert_denied(self, profile, code: str):
        response = self.client.get(reverse("auth-me"), **auth_headers(profile.id))
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(response.data["error"]["code"], code)
        self.assertNotIn(VALID_PASSWORD, str(response.data))

    def test_pending_account_is_denied(self):
        profile = self._register("pending@example.com")
        self._assert_denied(profile, "account_pending_approval")

    def test_approved_but_inactive_account_is_denied(self):
        profile = self._register("approved@example.com")
        Profile.objects.filter(pk=profile.pk).update(status="approved")
        self._assert_denied(profile, "account_not_activated")

    def test_rejected_account_is_denied(self):
        profile = self._register("rejected@example.com")
        Profile.objects.filter(pk=profile.pk).update(status="rejected")
        self._assert_denied(profile, "account_rejected")

    def test_suspended_account_is_denied(self):
        profile = self._register("suspended@example.com")
        Profile.objects.filter(pk=profile.pk).update(
            status="suspended", role="hospital", hospital_id=HOSPITAL_ONE
        )
        self._assert_denied(profile, "account_suspended")

    def test_active_account_without_role_is_denied(self):
        profile = self._register("norole@example.com")
        Profile.objects.filter(pk=profile.pk).update(status="active")
        self._assert_denied(profile, "role_not_assigned")

    def test_active_account_with_role_is_allowed(self):
        response = self.client.get(reverse("auth-me"), **auth_headers(HOSPITAL_ONE_ID))
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["role"], "hospital")
        self.assertEqual(response.data["status"], "active")

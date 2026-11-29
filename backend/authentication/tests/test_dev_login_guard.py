"""Regression test for the development-only login guard."""
from django.test import SimpleTestCase, override_settings
from rest_framework.test import APIRequestFactory

from authentication.dev_login import DevLoginView


class DevLoginGuardTests(SimpleTestCase):
    def setUp(self):
        self.factory = APIRequestFactory()

    @override_settings(DEBUG=False)
    def test_dev_login_is_rejected_when_debug_is_disabled(self):
        request = self.factory.post("/api/auth/dev-login/", {"user": "admin"}, format="json")

        response = DevLoginView.as_view()(request)
        response.render()

        self.assertEqual(response.status_code, 403)

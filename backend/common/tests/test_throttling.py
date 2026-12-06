from types import SimpleNamespace

from django.test import SimpleTestCase, override_settings
from rest_framework.settings import api_settings

from common.throttling import RegistryScopedRateThrottle


class RegistryScopedRateThrottleTests(SimpleTestCase):
    def setUp(self):
        self.throttle = RegistryScopedRateThrottle()
        self.throttle.scope = "test_scope"

    def test_authenticated_custom_user_is_scoped_by_profile_id(self):
        request = SimpleNamespace(
            user=SimpleNamespace(is_authenticated=True, id="profile-id"),
            META={"REMOTE_ADDR": "192.0.2.1"},
        )

        self.assertEqual(
            self.throttle.get_cache_key(request, None),
            "throttle_test_scope_profile-id",
        )

    def test_anonymous_user_is_scoped_by_client_ip(self):
        request = SimpleNamespace(
            user=None,
            META={"REMOTE_ADDR": "192.0.2.2"},
            headers={},
        )

        self.assertEqual(
            self.throttle.get_cache_key(request, None),
            "throttle_test_scope_192.0.2.2",
        )

    @override_settings(
        REST_FRAMEWORK={
            **api_settings.user_settings,
            "DEFAULT_THROTTLE_RATES": {"test_scope": "7/minute"},
        }
    )
    def test_rate_uses_current_rest_framework_settings(self):
        self.assertEqual(self.throttle.get_rate(), "7/minute")

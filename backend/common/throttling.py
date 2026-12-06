from django.core.exceptions import ImproperlyConfigured
from rest_framework.settings import api_settings
from rest_framework.throttling import ScopedRateThrottle


class RegistryScopedRateThrottle(ScopedRateThrottle):
    """Scope authenticated requests by profile ID and anonymous requests by IP."""

    def get_rate(self):
        if not self.scope:
            return None
        try:
            return api_settings.DEFAULT_THROTTLE_RATES[self.scope]
        except KeyError:
            raise ImproperlyConfigured(
                f"No default throttle rate set for scope '{self.scope}'"
            ) from None

    def get_cache_key(self, request, view):
        if not self.scope:
            return None

        user = getattr(request, "user", None)
        user_id = getattr(user, "pk", None) or getattr(user, "id", None)
        if not getattr(user, "is_authenticated", False) or user_id is None:
            user_id = self.get_ident(request)
        return self.cache_format % {"scope": self.scope, "ident": user_id}

from django.utils.translation import gettext_lazy as _
from rest_framework.permissions import BasePermission


class IsAuthenticatedUser(BasePermission):
    """Request carries a verified Supabase token with a registry profile."""

    message = _("Authentication is required.")

    def has_permission(self, request, view):
        user = getattr(request, "user", None)
        return bool(user and getattr(user, "is_authenticated", False))


class IsAdminUser(BasePermission):
    message = _("This action is restricted to administrators.")

    def has_permission(self, request, view):
        user = getattr(request, "user", None)
        return bool(user and getattr(user, "is_authenticated", False) and user.is_admin)


class IsHospitalUser(BasePermission):
    message = _("This action is restricted to hospital accounts.")

    def has_permission(self, request, view):
        user = getattr(request, "user", None)
        return bool(
            user
            and getattr(user, "is_authenticated", False)
            and user.is_hospital
        )

from dataclasses import dataclass
from uuid import UUID

from django.core.exceptions import ValidationError

from authentication.models import Profile
from common.exceptions import AccountStatusError

VALID_ROLES = {"admin", "hospital"}
ACTIVE_STATUSES = {"active"}
ASSIGNABLE_STATUSES = {"approved", "active"}


@dataclass(frozen=True)
class AppUser:
    id: UUID
    full_name: str
    role: str
    hospital_id: UUID | None
    status: str = "active"
    is_authenticated: bool = True

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"

    @property
    def is_hospital(self) -> bool:
        return self.role == "hospital"


def app_user_from_profile(profile: Profile) -> AppUser:
    return AppUser(
        id=profile.id,
        full_name=profile.full_name,
        role=profile.role,
        hospital_id=profile.hospital_id,
        status=profile.status,
    )


def get_app_user(subject: str) -> AppUser | None:
    """Resolve an application identity only for an approved, activated profile.

    JWT verification has already happened; this function is the separate
    application-authorization boundary. It never promotes a Supabase user based
    on token claims.
    """
    try:
        profile = (
            Profile.objects.select_related("hospital")
            .filter(pk=subject)
            .first()
        )
    except (ValidationError, ValueError):
        return None

    if profile is None:
        return None

    status = (profile.status or "").lower()
    if status == "pending":
        raise AccountStatusError("account_pending_approval")
    if status == "approved":
        raise AccountStatusError("account_not_activated")
    if status == "rejected":
        raise AccountStatusError("account_rejected")
    if status == "suspended":
        raise AccountStatusError("account_suspended")
    if status != "active":
        raise AccountStatusError("role_not_assigned")
    if profile.role not in VALID_ROLES:
        raise AccountStatusError("role_not_assigned")
    if profile.role == "hospital" and profile.hospital_id is None:
        raise AccountStatusError("role_not_assigned")

    return app_user_from_profile(profile)

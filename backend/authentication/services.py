import logging
import re
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from django.core.exceptions import ValidationError
from django.db import DatabaseError

from authentication.models import Profile
from common.exceptions import AccountStatusError

logger = logging.getLogger(__name__)

VALID_ROLES = {"admin", "hospital"}
ACTIVE_STATUSES = {"active"}
ASSIGNABLE_STATUSES = {"approved", "active"}

_SQLSTATE_RE = re.compile(r"^[0-9A-Z]{5}$")
_ALLOWED_PROFILE_COLUMNS = (
    "id",
    "full_name",
    "role",
    "status",
    "email",
    "phone",
    "avatar_path",
    "hospital_id",
    "created_at",
    "updated_at",
)


def _safe_sqlstate(exc: DatabaseError) -> str:
    """Return a validated SQLSTATE without reading free-form database text."""
    diag = getattr(getattr(exc, "__cause__", None), "diag", None)
    sqlstate = getattr(diag, "sqlstate", None)
    if isinstance(sqlstate, str) and _SQLSTATE_RE.fullmatch(sqlstate):
        return sqlstate
    return "UNKNOWN"


def _allowlisted_schema_diagnostics(exc: DatabaseError, sqlstate: str) -> str:
    """Map known DB errors to allowlisted object names; never return raw SQL text."""
    message = str(exc)
    diagnostics: list[str] = []

    if sqlstate == "42703":  # undefined_column
        for column in _ALLOWED_PROFILE_COLUMNS:
            pattern = rf"(?<!\w){re.escape(column)}(?!\w)"
            if re.search(pattern, message):
                diagnostics.append(f"public.profiles.{column}")

    if sqlstate in {"42P01", "42501"}:  # undefined_table / insufficient_privilege
        if re.search(r"(?<!\w)profiles(?!\w)", message):
            diagnostics.append("public.profiles")

    return ", ".join(dict.fromkeys(diagnostics)) or "NONE"


def _log_profile_lookup_error(exc: DatabaseError, *, request_id: str | None = None) -> None:
    """Log metadata only. The original exception is logged by no handler here."""
    sqlstate = _safe_sqlstate(exc)
    logger.error(
        "Authentication profile lookup failed",
        extra={
            "auth_request_id": request_id,
            "auth_db_error_class": type(exc).__name__,
            "auth_db_sqlstate": sqlstate,
            "auth_db_schema_diagnostics": _allowlisted_schema_diagnostics(exc, sqlstate),
        },
    )


@dataclass(frozen=True)
class AppUser:
    id: UUID
    full_name: str
    role: str
    hospital_id: UUID | None
    status: str = "active"
    email: str | None = None
    phone: str | None = None
    avatar_path: str | None = None
    updated_at: datetime | None = None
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
        email=profile.email,
        phone=profile.phone,
        avatar_path=profile.avatar_path,
        updated_at=profile.updated_at,
    )


def get_app_user(subject: str, *, request_id: str | None = None) -> AppUser | None:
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
    except DatabaseError as exc:
        _log_profile_lookup_error(exc, request_id=request_id)
        raise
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

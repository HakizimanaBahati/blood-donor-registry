"""Public registration orchestration across Supabase Auth and the SQL schema."""
import logging
import re

from django.conf import settings
from django.db import connection, transaction
from django.utils import timezone

from authentication import supabase_admin
from authentication.compensation import compensate_auth_user
from common.db_roles import trusted_backend_role
from notifications import templates
from notifications.services import enqueue

logger = logging.getLogger(__name__)

REGISTRATION_CREATED = "created"
REGISTRATION_DUPLICATE = "duplicate"
REGISTRATION_UNAVAILABLE = "unavailable"
REGISTRATION_INVALID_INPUT = "invalid_input"

_SQLSTATE_RE = re.compile(r"^[0-9A-Z]{5}$")


class _DuplicateProfile(Exception):
    """Internal signal: a profile already exists for this registration."""


def _safe_sqlstate(exc: BaseException) -> str:
    """Return a validated SQLSTATE from an exception chain, or an empty string.

    The value is a five-character code (for example ``42883`` when
    ``bdr_create_registration`` is missing or ``42703`` when a column is
    missing). Exception text is never read so submitted data cannot leak.
    """
    seen: set[int] = set()
    current: BaseException | None = exc
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        for attribute in ("pgcode", "sqlstate"):
            value = getattr(current, attribute, None)
            if isinstance(value, str) and _SQLSTATE_RE.match(value):
                return value
        current = current.__cause__ or current.__context__
    return ""



def _create_pending_profile(user_id, full_name: str, email: str, phone: str) -> bool:
    with trusted_backend_role():
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT public.bdr_create_registration(%s, %s, %s, %s)",
                [str(user_id), full_name, email, phone],
            )
            row = cursor.fetchone()
    return bool(row and row[0])


def _queue_registration_notifications(user_id, full_name: str, email: str) -> None:
    submitted_at = timezone.now().isoformat(timespec="seconds")
    subject, body = templates.registration_notification(
        email, full_name=full_name, email=email, created_at=submitted_at
    )
    enqueue(
        event_type="registration_received",
        recipient=email,
        subject=subject,
        body=body,
        profile_id=user_id,
        dedupe_key=f"registration:{user_id}:user",
    )

    if not settings.ADMIN_NOTIFICATION_EMAILS:
        logger.warning("No ADMIN_NOTIFICATION_EMAILS configured; admin registration notice skipped")
        return

    admin_subject, admin_body = templates.admin_registration_notification(
        full_name=full_name, email=email, created_at=submitted_at
    )
    for index, recipient in enumerate(settings.ADMIN_NOTIFICATION_EMAILS):
        enqueue(
            event_type="admin_registration_required",
            recipient=recipient,
            subject=admin_subject,
            body=admin_body,
            profile_id=user_id,
            dedupe_key=f"registration:{user_id}:admin:{index}",
        )


def register_user(*, full_name: str, email: str, phone: str, password: str) -> str:
    """Return one of REGISTRATION_CREATED/DUPLICATE/UNAVAILABLE.

    Supabase Auth and PostgreSQL cannot share one ordinary transaction. The Auth
    user is created first and is compensated if profile creation fails or loses a
    race. A duplicate never returns a distinct public result.
    """
    email = email.strip().lower()

    # Call the provider first so a duplicate and a new registration take the same
    # network path. This avoids a fast local-only branch that would reveal email
    # existence through response timing.
    try:
        user_id = supabase_admin.create_user(
            email=email, password=password, full_name=full_name, phone=phone
        )
    except supabase_admin.DuplicateAuthUser:
        return REGISTRATION_DUPLICATE
    except supabase_admin.SupabaseAdminValidationRejected:
        return REGISTRATION_INVALID_INPUT
    except (supabase_admin.SupabaseAdminUnavailable, supabase_admin.SupabaseAdminRejected):
        return REGISTRATION_UNAVAILABLE

    try:
        with transaction.atomic():
            created = _create_pending_profile(user_id, full_name, email, phone)
            if not created:
                raise _DuplicateProfile()
            _queue_registration_notifications(user_id, full_name, email)
    except _DuplicateProfile:
        compensate_auth_user(user_id, email, "duplicate_profile")
        return REGISTRATION_DUPLICATE
    except Exception:
        compensate_auth_user(user_id, email, "profile_creation_failed")
        return REGISTRATION_UNAVAILABLE

    return REGISTRATION_CREATED

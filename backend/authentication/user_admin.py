"""Trusted backend operations for administrator-managed accounts."""
import logging
from uuid import uuid4

from django.db import connection, transaction
from rest_framework.exceptions import PermissionDenied, ValidationError

from authentication import supabase_admin
from authentication.compensation import compensate_auth_user
from authentication.models import Profile
from common.db_roles import trusted_backend_role
from notifications import templates
from notifications.services import enqueue

logger = logging.getLogger(__name__)

_SQL_ERROR_MESSAGES = {
    "privileged_operation_forbidden": "This operation is not available to browser clients.",
    "admin_required": "This action is restricted to administrators.",
    "self_change_forbidden": "Administrators cannot change their own account state or role.",
    "profile_not_found": "The requested account does not exist.",
    "invalid_transition": "That account state change is not allowed.",
    "role_required": "Assign a valid role before continuing.",
    "hospital_mismatch": "The role and hospital selection are inconsistent.",
    "duplicate_profile": "An account already exists for this email.",
    "auth_user_not_found": "The authentication account could not be found.",
    "invalid_status": "The requested account status is not allowed.",
    "invalid_action": "Unknown account action.",
}


def _call_function(name: str, params: list) -> None:
    placeholders = ", ".join(["%s"] * len(params))
    try:
        # Middleware switches protected requests to the authenticated role so RLS
        # can see the JWT subject. Privileged workflow functions are granted to the
        # Django login role only, so restore it just for this call.
        with trusted_backend_role():
            with connection.cursor() as cursor:
                cursor.execute(f"SELECT {name}({placeholders})", params)
    except Exception as exc:
        message = str(exc).lower()
        for token, safe_message in _SQL_ERROR_MESSAGES.items():
            if token in message:
                if token in {"admin_required", "privileged_operation_forbidden"}:
                    raise PermissionDenied(safe_message) from None
                raise ValidationError(safe_message) from None
        logger.exception("Account workflow function failed function=%s", name)
        raise ValidationError("The account change could not be completed.") from None


def _enqueue_for_profile(profile: Profile, action: str) -> None:
    full_name = profile.full_name
    role = profile.role or "unassigned"

    if action == "approve":
        template = templates.approval_notification(full_name=full_name)
        event_type = "account_approve"
        # Approval is a one-time transition. A stable key prevents duplicate mail
        # if a retry or repeated admin request overlaps.
        dedupe_key = f"account:{profile.id}:approve"
    elif action == "activate":
        template = templates.activation_notification(full_name=full_name, role=role)
        event_type = "account_activate"
        dedupe_key = f"account:{profile.id}:activate:{uuid4().hex}"
    elif action == "reactivate":
        template = templates.reactivation_notification(full_name=full_name)
        event_type = "account_reactivate"
        dedupe_key = f"account:{profile.id}:reactivate:{uuid4().hex}"
    elif action == "reject":
        template = templates.rejection_notification(full_name=full_name)
        event_type = "account_reject"
        dedupe_key = f"account:{profile.id}:reject:{uuid4().hex}"
    elif action == "suspend":
        template = templates.suspension_notification(full_name=full_name)
        event_type = "account_suspend"
        dedupe_key = f"account:{profile.id}:suspend:{uuid4().hex}"
    else:
        return

    subject, body = template
    enqueue(
        event_type=event_type,
        recipient=profile.email or "",
        subject=subject,
        body=body,
        profile_id=profile.id,
        dedupe_key=dedupe_key,
    )


def transition_account(profile_id, action: str, *, role=None, hospital_id=None) -> Profile:
    with transaction.atomic():
        _call_function(
            "public.bdr_transition_account",
            [str(profile_id), action, role, str(hospital_id) if hospital_id else None],
        )
        profile = Profile.objects.select_related("hospital").get(pk=profile_id)
        _enqueue_for_profile(profile, action)
    return profile


def create_admin_account(
    *, full_name: str, email: str, phone: str, role: str, hospital_id=None, status: str = "active"
) -> str:
    email = email.strip().lower()
    if Profile.objects.filter(email__iexact=email).exists():
        raise ValidationError("An account already exists for this email.")

    try:
        user_id = supabase_admin.invite_user_by_email(
            email=email, full_name=full_name, phone=phone
        )
    except supabase_admin.DuplicateAuthUser:
        raise ValidationError("An account already exists for this email.") from None
    except supabase_admin.SupabaseAdminUnavailable:
        raise ValidationError("Account invitations are temporarily unavailable.") from None
    except supabase_admin.SupabaseAdminRejected:
        raise ValidationError("The account invitation could not be sent.") from None

    try:
        with transaction.atomic():
            _call_function(
                "public.bdr_create_admin_user",
                [str(user_id), full_name, email, phone, role, str(hospital_id) if hospital_id else None, status],
            )
            subject, body = templates.admin_account_created_notification(
                full_name=full_name, role=role, status=status
            )
            enqueue(
                event_type="admin_account_created",
                recipient=email,
                subject=subject,
                body=body,
                profile_id=user_id,
                dedupe_key=f"admin-created:{user_id}",
            )
    except Exception:
        # An invitation without an application profile must not be treated as a
        # successful account creation.
        compensate_auth_user(user_id, email, "admin_profile_creation_failed")
        raise
    return str(user_id)


def resend_notification(profile_id) -> Profile:
    profile = Profile.objects.select_related("hospital").get(pk=profile_id)
    status = profile.status
    if status == "pending":
        subject, body = templates.registration_notification(
            profile.email or "",
            full_name=profile.full_name,
            email=profile.email or "",
            created_at=profile.created_at.isoformat() if profile.created_at else "",
        )
        event_type = "registration_received"
    elif status == "approved":
        subject, body = templates.approval_notification(full_name=profile.full_name)
        event_type = "account_approve"
    elif status == "active" and profile.role:
        subject, body = templates.activation_notification(full_name=profile.full_name, role=profile.role)
        event_type = "account_activate"
    elif status == "rejected":
        subject, body = templates.rejection_notification(full_name=profile.full_name)
        event_type = "account_reject"
    elif status == "suspended":
        subject, body = templates.suspension_notification(full_name=profile.full_name)
        event_type = "account_suspend"
    else:
        raise ValidationError("There is no notification to resend for this account.")

    enqueue(
        event_type=event_type,
        recipient=profile.email or "",
        subject=subject,
        body=body,
        profile_id=profile.id,
        dedupe_key=f"resend:{profile.id}:{uuid4().hex}",
    )
    return profile

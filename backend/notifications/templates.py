"""Plain-text account notification templates.

Templates never contain JWTs, passwords, Supabase keys or database URLs.
"""
from django.conf import settings

APP_NAME = "Blood Donor Registry"


def _admin_url() -> str:
    return f"{settings.FRONTEND_BASE_URL.rstrip('/')}/admin/users"


def _login_url() -> str:
    return f"{settings.FRONTEND_BASE_URL.rstrip('/')}/login"


def registration_notification(recipient: str, *, full_name: str, email: str, created_at: str) -> tuple[str, str]:
    subject = f"{APP_NAME} – Registration Received"
    body = (
        f"Hello {full_name},\n\n"
        "We received your registration request. Your account is awaiting administrator "
        "approval. You will receive another email when your account has been reviewed "
        "and activated.\n\n"
        f"Registered email: {email}\n"
        f"Submitted at: {created_at}\n\n"
        "Do not share this email or any account credentials.\n"
    )
    return subject, body


def admin_registration_notification(*, full_name: str, email: str, created_at: str) -> tuple[str, str]:
    subject = f"New User Registration – Approval Required"
    body = (
        "A new user has registered for the Blood Donor Registry. Please review the "
        "registration and assign the appropriate role before activating the account.\n\n"
        f"Name: {full_name}\n"
        f"Email: {email}\n"
        f"Registration date: {created_at}\n\n"
        f"Review the request: {_admin_url()}\n\n"
        "This message contains no passwords, tokens or secret keys.\n"
    )
    return subject, body


def approval_notification(*, full_name: str) -> tuple[str, str]:
    subject = f"{APP_NAME} – Registration Approved"
    body = (
        f"Hello {full_name},\n\n"
        "Your Blood Donor Registry registration has been approved. Your account is "
        "not active yet; an administrator still needs to activate it. You will receive "
        "a separate email when the account becomes active.\n\n"
        f"You can visit the sign-in page here: {_login_url()}\n"
        "Do not share this email or any account credentials.\n"
    )
    return subject, body


def activation_notification(*, full_name: str, role: str) -> tuple[str, str]:
    subject = f"{APP_NAME} – Your Account Has Been Activated"
    body = (
        f"Hello {full_name},\n\n"
        "Your account has been approved and is now active.\n"
        f"Assigned role: {role}\n\n"
        f"You can sign in here: {_login_url()}\n"
        "Use the password or password-setup link associated with your account. If you "
        "do not have one, use the password reset option on the sign-in page.\n\n"
        "Never share your password or access tokens.\n"
    )
    return subject, body


def rejection_notification(*, full_name: str) -> tuple[str, str]:
    subject = f"{APP_NAME} – Registration Update"
    body = (
        f"Hello {full_name},\n\n"
        "Your Blood Donor Registry registration was not approved. No application access "
        "was granted. Please contact an administrator if you believe this is a mistake.\n"
    )
    return subject, body


def suspension_notification(*, full_name: str) -> tuple[str, str]:
    subject = f"{APP_NAME} – Account Suspended"
    body = (
        f"Hello {full_name},\n\n"
        "Your Blood Donor Registry account has been suspended and access to protected "
        "features is temporarily unavailable. Please contact an administrator.\n"
    )
    return subject, body


def reactivation_notification(*, full_name: str) -> tuple[str, str]:
    subject = f"{APP_NAME} – Account Reactivated"
    body = (
        f"Hello {full_name},\n\n"
        "Your Blood Donor Registry account has been reactivated. You can sign in here: "
        f"{_login_url()}\n"
    )
    return subject, body


def admin_account_created_notification(*, full_name: str, role: str, status: str) -> tuple[str, str]:
    subject = f"{APP_NAME} – Your Account Is Ready"
    body = (
        f"Hello {full_name},\n\n"
        "An administrator created your Blood Donor Registry account.\n"
        f"Assigned role: {role}\n"
        f"Account status: {status}\n\n"
        "Supabase has sent (or will send) a secure password-setup/invitation email to "
        f"the address on the account. You can sign in here once setup is complete: {_login_url()}\n\n"
        "The administrator cannot see your password.\n"
    )
    return subject, body

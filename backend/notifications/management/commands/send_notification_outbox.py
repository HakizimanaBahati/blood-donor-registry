"""Deliver due account notifications with durable claims and safe retries."""
import logging
from datetime import timedelta
from uuid import uuid4

from django.conf import settings
from django.core.mail import send_mail
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from notifications.models import NotificationOutbox

logger = logging.getLogger(__name__)


def _safe_error_category(exc: Exception) -> str:
    """Return a bounded, non-sensitive category; never include provider text.

    SMTP exceptions can contain server greetings, authentication headers or
    echoed message content. Only the exception class and a numeric SMTP code
    are retained.
    """
    name = type(exc).__name__[:40]
    code = getattr(exc, "smtp_code", None)
    if isinstance(code, int):
        return f"{name}:smtp_{code}"
    return name


class Command(BaseCommand):
    help = "Send due account notifications from the durable outbox."

    def add_arguments(self, parser):
        parser.add_argument("--limit", type=int, default=100)
        parser.add_argument(
            "--force",
            action="store_true",
            help=(
                "Ignore retry timing only. It never retries terminally failed rows "
                "or bypasses NOTIFICATION_MAX_ATTEMPTS."
            ),
        )

    def handle(self, *args, **options):
        now = timezone.now()
        recovered = self._recover_expired_claims(now)
        claimed = self._claim_due_rows(now, force=options["force"], limit=max(1, options["limit"]))

        sent = 0
        failed = 0
        for row in claimed:
            token = row.claim_token
            try:
                send_mail(
                    row.subject,
                    row.body,
                    settings.DEFAULT_FROM_EMAIL,
                    [row.recipient],
                    fail_silently=False,
                )
            except Exception as exc:
                category = _safe_error_category(exc)
                if self._finalize_failure(row.pk, token, category):
                    failed += 1
                logger.warning(
                    "Notification delivery attempt failed event_type=%s error=%s",
                    row.event_type,
                    category,
                )
            else:
                if self._finalize_success(row.pk, token):
                    sent += 1

        self.stdout.write(
            f"Notifications sent: {sent}; failed attempts: {failed}; recovered claims: {recovered}"
        )

    @staticmethod
    def _recover_expired_claims(now) -> int:
        """Make abandoned processing rows claimable again, or terminal if capped."""
        recovered = 0
        with transaction.atomic():
            expired = NotificationOutbox.objects.select_for_update(skip_locked=True).filter(
                status="processing", lease_expires_at__lt=now
            )
            for row in expired:
                updates = {
                    "claim_token": None,
                    "lease_expires_at": None,
                    "next_attempt_at": now,
                }
                if row.attempts >= settings.NOTIFICATION_MAX_ATTEMPTS:
                    updates["status"] = "failed"
                    updates["last_error"] = "lease_expired_terminal"
                else:
                    updates["status"] = "queued"
                for field, value in updates.items():
                    setattr(row, field, value)
                row.save(
                    update_fields=[
                        "status",
                        "claim_token",
                        "lease_expires_at",
                        "next_attempt_at",
                        "last_error",
                    ]
                )
                recovered += 1
        return recovered

    @staticmethod
    def _claim_due_rows(now, *, force: bool, limit: int) -> list[NotificationOutbox]:
        """Durably claim rows before sending; hold no lock during SMTP work."""
        with transaction.atomic():
            queryset = NotificationOutbox.objects.select_for_update(skip_locked=True).filter(
                status__in=["queued", "failed"],
                attempts__lt=settings.NOTIFICATION_MAX_ATTEMPTS,
            )
            if not force:
                queryset = queryset.filter(next_attempt_at__lte=now)

            rows = list(queryset.order_by("next_attempt_at", "created_at")[:limit])
            lease_until = now + timedelta(minutes=settings.NOTIFICATION_CLAIM_LEASE_MINUTES)
            for row in rows:
                row.status = "processing"
                row.attempts += 1
                row.claim_token = uuid4()
                row.lease_expires_at = lease_until
                row.next_attempt_at = lease_until
                row.save(
                    update_fields=[
                        "status",
                        "attempts",
                        "claim_token",
                        "lease_expires_at",
                        "next_attempt_at",
                    ]
                )
            return rows

    @staticmethod
    def _finalize_success(pk, token) -> bool:
        sent_at = timezone.now()
        return (
            NotificationOutbox.objects.filter(pk=pk, claim_token=token, status="processing").update(
                status="sent",
                sent_at=sent_at,
                last_error=None,
                claim_token=None,
                lease_expires_at=None,
                next_attempt_at=sent_at,
            )
            > 0
        )

    @staticmethod
    def _finalize_failure(pk, token, category: str) -> bool:
        now = timezone.now()
        with transaction.atomic():
            row = (
                NotificationOutbox.objects.select_for_update()
                .filter(pk=pk, claim_token=token, status="processing")
                .first()
            )
            if row is None:
                return False

            row.claim_token = None
            row.lease_expires_at = None
            row.last_error = category[:120]
            if row.attempts >= settings.NOTIFICATION_MAX_ATTEMPTS:
                row.status = "failed"
                row.next_attempt_at = now
            else:
                row.status = "queued"
                delay = settings.NOTIFICATION_RETRY_MINUTES * (2 ** min(row.attempts - 1, 5))
                row.next_attempt_at = now + timedelta(minutes=delay)
            row.save(
                update_fields=[
                    "status",
                    "claim_token",
                    "lease_expires_at",
                    "last_error",
                    "next_attempt_at",
                ]
            )
            return True

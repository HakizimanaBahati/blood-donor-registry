from django.db import models


class NotificationOutbox(models.Model):
    """Durable projection of public.notification_outbox (SQL-owned table)."""

    id = models.UUIDField(primary_key=True)
    dedupe_key = models.CharField(max_length=200, null=True, blank=True, unique=True)
    recipient = models.EmailField(max_length=320)
    subject = models.CharField(max_length=300)
    body = models.TextField()
    event_type = models.CharField(max_length=60)
    profile_id = models.UUIDField(null=True, blank=True)
    status = models.CharField(max_length=20, default="queued")
    attempts = models.PositiveIntegerField(default=0)
    claim_token = models.UUIDField(null=True, blank=True)
    lease_expires_at = models.DateTimeField(null=True, blank=True)
    next_attempt_at = models.DateTimeField()
    last_error = models.TextField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    sent_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        managed = False
        db_table = "notification_outbox"
        ordering = ["next_attempt_at", "created_at"]

    def __str__(self):
        return f"{self.event_type} -> {self.recipient} ({self.status})"

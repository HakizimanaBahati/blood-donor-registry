from django.db import models


class Profile(models.Model):
    """Read-only projection of public.profiles.

    The role and status are authoritative here — they are never taken from a JWT
    claim. Rows are created by admin-approved backend workflows, not by Django
    migrations.
    """

    id = models.UUIDField(primary_key=True)
    full_name = models.CharField(max_length=200)
    role = models.CharField(max_length=20, null=True, blank=True)
    status = models.CharField(max_length=20, default="active")
    email = models.EmailField(max_length=320, null=True, blank=True)
    phone = models.CharField(max_length=40, null=True, blank=True)
    avatar_path = models.CharField(max_length=100, null=True, blank=True)
    hospital = models.ForeignKey(
        "hospitals.Hospital",
        db_column="hospital_id",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="profiles",
    )
    created_at = models.DateTimeField(editable=False)
    updated_at = models.DateTimeField(null=True, blank=True, editable=False)

    class Meta:
        managed = False
        db_table = "profiles"

    def __str__(self):
        return f"{self.full_name} ({self.role or 'unassigned'})"

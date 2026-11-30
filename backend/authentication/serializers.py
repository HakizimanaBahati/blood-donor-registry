import re

from django.core.validators import validate_email
from rest_framework import serializers

from authentication.password_policy import password_errors

PHONE_RE = re.compile(r"^[+]?[0-9][0-9() .-]{6,35}$")
ROLE_CHOICES = ("admin", "hospital")


class RegistrationSerializer(serializers.Serializer):
    full_name = serializers.CharField(max_length=200, trim_whitespace=True)
    email = serializers.EmailField(max_length=320)
    phone = serializers.CharField(max_length=40, trim_whitespace=True)
    password = serializers.CharField(write_only=True, style={"input_type": "password"})
    password_confirm = serializers.CharField(write_only=True, style={"input_type": "password"})

    def validate_full_name(self, value):
        value = value.strip()
        if len(value) <= 1:
            raise serializers.ValidationError("Enter your full name.")
        return value

    def validate_email(self, value):
        value = value.strip().lower()
        try:
            validate_email(value)
        except Exception:
            raise serializers.ValidationError("Enter a valid email address.") from None
        return value

    def validate_phone(self, value):
        value = value.strip()
        if not PHONE_RE.fullmatch(value):
            raise serializers.ValidationError("Enter a valid phone number.")
        return value

    def validate_password(self, value):
        errors = password_errors(value)
        if errors:
            raise serializers.ValidationError("Password must contain " + ", ".join(errors) + ".")
        return value

    def validate(self, attrs):
        if attrs.get("password") != attrs.get("password_confirm"):
            raise serializers.ValidationError({"password_confirm": "Passwords do not match."})
        return attrs


class AdminAccountCreateSerializer(serializers.Serializer):
    full_name = serializers.CharField(max_length=200, trim_whitespace=True)
    email = serializers.EmailField(max_length=320)
    phone = serializers.CharField(max_length=40, trim_whitespace=True)
    role = serializers.ChoiceField(choices=ROLE_CHOICES)
    hospital_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    status = serializers.ChoiceField(choices=("approved", "active"), default="active")

    def validate_full_name(self, value):
        value = value.strip()
        if len(value) <= 1:
            raise serializers.ValidationError("Enter the user's full name.")
        return value

    def validate_email(self, value):
        value = value.strip().lower()
        try:
            validate_email(value)
        except Exception:
            raise serializers.ValidationError("Enter a valid email address.") from None
        return value

    def validate_phone(self, value):
        value = value.strip()
        if not PHONE_RE.fullmatch(value):
            raise serializers.ValidationError("Enter a valid phone number.")
        return value

    def validate(self, attrs):
        if attrs["role"] == "hospital" and not attrs.get("hospital_id"):
            raise serializers.ValidationError({"hospital_id": "Hospital accounts require a hospital."})
        if attrs["role"] == "admin" and attrs.get("hospital_id"):
            raise serializers.ValidationError({"hospital_id": "Admin accounts must not have a hospital."})
        return attrs


class AdminActionSerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=ROLE_CHOICES, required=False)
    hospital_id = serializers.UUIDField(required=False, allow_null=True, default=None)

    def validate(self, attrs):
        role = attrs.get("role")
        hospital_id = attrs.get("hospital_id")
        if role == "hospital" and not hospital_id:
            raise serializers.ValidationError({"hospital_id": "Hospital accounts require a hospital."})
        if role == "admin" and hospital_id:
            raise serializers.ValidationError({"hospital_id": "Admin accounts must not have a hospital."})
        return attrs

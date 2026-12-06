import re

from django.utils.translation import gettext as _
from django.db import connection
from rest_framework import serializers
from rest_framework.exceptions import APIException
from rest_framework.response import Response
from rest_framework.views import APIView

from authentication.services import get_app_user
from common.db_roles import trusted_backend_role


class ProfileUpdateSerializer(serializers.Serializer):
    full_name = serializers.CharField(max_length=200, trim_whitespace=True)
    phone = serializers.CharField(max_length=40, allow_blank=True, allow_null=True, required=False)
    avatar_path = serializers.CharField(max_length=100, allow_blank=True, allow_null=True, required=False)

    def validate_full_name(self, value):
        if len(value.strip()) < 2:
            raise serializers.ValidationError("Enter your full name.")
        return value.strip()

    def validate_phone(self, value):
        if value in ("", None):
            return None
        if not re.fullmatch(r"^[+]?[0-9][0-9() .-]{6,35}$", value.strip()):
            raise serializers.ValidationError("Enter a valid phone number.")
        return value.strip()

    def validate_avatar_path(self, value):
        if value in ("", None):
            return None
        expected = f"{self.context['request'].user.id}/avatar"
        if value != expected:
            raise serializers.ValidationError("Profile photos must belong to your account.")
        return value


class MeView(APIView):
    """Returns the role the backend resolved from the verified token + profile table."""

    def get(self, request):
        user = request.user
        return Response(
            {
                "id": str(user.id),
                "full_name": user.full_name,
                "email": user.email,
                "phone": user.phone,
                "avatar_path": user.avatar_path,
                "updated_at": user.updated_at.isoformat() if user.updated_at else None,
                "role": user.role,
                "status": user.status,
                "hospital_id": str(user.hospital_id) if user.hospital_id else None,
            }
        )

    def patch(self, request):
        serializer = ProfileUpdateSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        avatar_path = data.get("avatar_path", request.user.avatar_path)
        with trusted_backend_role():
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT public.bdr_update_own_profile(%s, %s, %s, %s)",
                    [
                        str(request.user.id),
                        data["full_name"],
                        data.get("phone", request.user.phone),
                        avatar_path,
                    ],
                )
        updated_user = get_app_user(str(request.user.id))
        if updated_user is None:
            raise APIException("The updated profile could not be verified.")
        request.user = updated_user
        return self.get(request)


class LogoutView(APIView):
    """Django is stateless; Supabase handles token revocation on the client side."""

    def post(self, request):
        return Response(
            {
                "message": str(
                    _(
                        "Django has no server-side session to destroy. Call "
                        "supabase.auth.signOut() in the frontend and discard the access token."
                    )
                )
            }
        )

from django.db.models import Q
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.generics import GenericAPIView
from rest_framework.response import Response
from rest_framework.views import APIView

from authentication import supabase_admin
from authentication.models import Profile
from authentication.permissions import IsAdminUser
from authentication.serializers import AdminAccountCreateSerializer, AdminActionSerializer
from authentication.user_admin import (
    create_admin_account,
    resend_notification,
    transition_account,
)


def profile_data(profile: Profile) -> dict:
    return {
        "id": str(profile.id),
        "full_name": profile.full_name,
        "email": profile.email,
        "phone": profile.phone,
        "role": profile.role,
        "status": profile.status,
        "hospital_id": str(profile.hospital_id) if profile.hospital_id else None,
        "hospital_name": profile.hospital.name if profile.hospital_id and profile.hospital else None,
        "created_at": profile.created_at.isoformat() if profile.created_at else None,
        "updated_at": profile.updated_at.isoformat() if profile.updated_at else None,
    }


def _filtered_profiles(request):
    queryset = Profile.objects.select_related("hospital").order_by("-created_at")
    search = request.query_params.get("search", "").strip()
    if search:
        queryset = queryset.filter(
            Q(full_name__icontains=search) | Q(email__icontains=search)
        )
    status_filter = request.query_params.get("status", "").strip()
    if status_filter:
        queryset = queryset.filter(status=status_filter)
    role_filter = request.query_params.get("role", "").strip()
    if role_filter:
        queryset = queryset.filter(role=role_filter)
    return queryset


class AdminUserView(GenericAPIView):
    permission_classes = [IsAdminUser]
    throttle_scope = "admin_action"

    def get_queryset(self):
        return _filtered_profiles(self.request)

    def list_response(self, request):
        queryset = self.get_queryset()
        page = self.paginate_queryset(queryset)
        if page is not None:
            return self.get_paginated_response([profile_data(item) for item in page])
        return Response([profile_data(item) for item in queryset])


class UserListView(AdminUserView):
    def get(self, request):
        return self.list_response(request)


class PendingUserListView(AdminUserView):
    def get_queryset(self):
        return _filtered_profiles(self.request).filter(status="pending")

    def get(self, request):
        return self.list_response(request)


class UserDetailView(AdminUserView):
    def get(self, request, pk):
        try:
            profile = Profile.objects.select_related("hospital").get(pk=pk)
        except (Profile.DoesNotExist, ValueError):
            raise NotFound() from None
        return Response(profile_data(profile))


class AdminAccountCreateView(APIView):
    permission_classes = [IsAdminUser]
    throttle_scope = "admin_action"

    def post(self, request):
        serializer = AdminAccountCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            user_id = create_admin_account(
                full_name=data["full_name"],
                email=data["email"],
                phone=data["phone"],
                role=data["role"],
                hospital_id=data.get("hospital_id"),
                status=data["status"],
            )
        except supabase_admin.SupabaseAdminUnavailable:
            raise ValidationError("Account invitations are temporarily unavailable.") from None
        except supabase_admin.SupabaseAdminRejected:
            raise ValidationError("The account invitation could not be sent.") from None
        profile = Profile.objects.select_related("hospital").get(pk=user_id)
        return Response(profile_data(profile), status=201)


class UserActionView(APIView):
    permission_classes = [IsAdminUser]
    throttle_scope = "admin_action"

    ACTIONS = {
        "approve": "approve",
        "assign-role": "assign_role",
        "activate": "activate",
        "reject": "reject",
        "suspend": "suspend",
        "reactivate": "reactivate",
    }

    def post(self, request, pk, action):
        sql_action = self.ACTIONS.get(action)
        if not sql_action:
            raise NotFound()
        serializer = AdminActionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        if sql_action in {"approve", "assign_role"} and not data.get("role"):
            raise ValidationError({"role": "A role is required for this action."})
        profile = transition_account(
            pk,
            sql_action,
            role=data.get("role") if sql_action in {"approve", "assign_role"} else None,
            hospital_id=data.get("hospital_id") if sql_action in {"approve", "assign_role"} else None,
        )
        return Response(profile_data(profile))


class ResendNotificationView(APIView):
    permission_classes = [IsAdminUser]
    throttle_scope = "admin_action"

    def post(self, request, pk):
        try:
            profile = resend_notification(pk)
        except Profile.DoesNotExist:
            raise NotFound() from None
        return Response({"message": "Notification queued.", "status": profile.status})

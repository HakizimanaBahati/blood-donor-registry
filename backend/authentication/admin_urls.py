from django.urls import path

from authentication.admin_views import (
    AdminAccountCreateView,
    PendingUserListView,
    ResendNotificationView,
    UserReconciliationView,
    UserActionView,
    UserDetailView,
    UserListView,
)

urlpatterns = [
    path("users/", UserListView.as_view(), name="admin-users-list"),
    path("users/pending/", PendingUserListView.as_view(), name="admin-users-pending"),
    path("users/reconcile/", UserReconciliationView.as_view(), name="admin-users-reconcile"),
    path("users/create/", AdminAccountCreateView.as_view(), name="admin-users-create"),
    path("users/<uuid:pk>/", UserDetailView.as_view(), name="admin-users-detail"),
    path("users/<uuid:pk>/resend-notification/", ResendNotificationView.as_view(), name="admin-users-resend"),
    path("users/<uuid:pk>/<str:action>/", UserActionView.as_view(), name="admin-users-action"),
]

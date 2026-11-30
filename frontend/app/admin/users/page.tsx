"use client";

import { AdminUsersView } from "@/components/AdminUsersView";
import { ProtectedRoute } from "@/components/ProtectedRoute";

export default function AdminUsersPage() {
  return (
    <ProtectedRoute allowedRoles={["admin"]}>
      <AdminUsersView />
    </ProtectedRoute>
  );
}

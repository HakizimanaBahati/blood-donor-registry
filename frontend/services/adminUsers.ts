import { apiRequest } from "@/lib/api";
import type {
  AccountStatus,
  AdminAccountAction,
  AdminAccountActionPayload,
  AdminAccountCreatePayload,
  AdminUser,
  Paginated,
  Role,
} from "@/types";

export interface AdminUserFilters {
  search?: string;
  status?: AccountStatus | "";
  role?: Role | "";
  page?: number;
  signal?: AbortSignal;
}

function queryString(filters: AdminUserFilters): string {
  const params = new URLSearchParams();
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  if (filters.status) params.set("status", filters.status);
  if (filters.role) params.set("role", filters.role);
  if (filters.page && filters.page > 1) params.set("page", String(filters.page));
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function listAdminUsers(filters: AdminUserFilters = {}): Promise<Paginated<AdminUser>> {
  return apiRequest<Paginated<AdminUser>>(`/api/admin/users/${queryString(filters)}`, {
    signal: filters.signal,
  });
}

export function listPendingUsers(filters: AdminUserFilters = {}): Promise<Paginated<AdminUser>> {
  return apiRequest<Paginated<AdminUser>>(`/api/admin/users/pending/${queryString(filters)}`, {
    signal: filters.signal,
  });
}

export function reconcileMissingUsers(): Promise<{ reconciled: number; skipped: number }> {
  return apiRequest<{ reconciled: number; skipped: number }>("/api/admin/users/reconcile/", {
    method: "POST",
    body: {},
  });
}

export function createAdminUser(payload: AdminAccountCreatePayload): Promise<AdminUser> {
  return apiRequest<AdminUser>("/api/admin/users/create/", {
    method: "POST",
    body: payload,
  });
}

export function adminUserAction(
  userId: string,
  action: AdminAccountAction,
  payload: AdminAccountActionPayload = {},
): Promise<AdminUser> {
  return apiRequest<AdminUser>(`/api/admin/users/${encodeURIComponent(userId)}/${action}/`, {
    method: "POST",
    body: payload,
  });
}

export function resendUserNotification(userId: string): Promise<{ message: string; status: AccountStatus }> {
  return apiRequest<{ message: string; status: AccountStatus }>(
    `/api/admin/users/${encodeURIComponent(userId)}/resend-notification/`,
    { method: "POST", body: {} },
  );
}

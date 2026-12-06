"use client";

import { RefreshCw, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { AppShell } from "@/components/AppShell";
import { useI18n } from "@/components/I18nProvider";
import { EmptyState, LoadingState, SuccessBanner } from "@/components/StateViews";
import { isAbortError } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";
import {
  adminUserAction,
  createAdminUser,
  listAdminUsers,
  reconcileMissingUsers,
  resendUserNotification,
} from "@/services/adminUsers";
import { listHospitals } from "@/services/hospitals";
import type {
  AccountStatus,
  AdminAccountAction,
  AdminAccountActionPayload,
  AdminUser,
  Hospital,
  Paginated,
  Role,
} from "@/types";

interface Filters {
  search: string;
  status: "" | AccountStatus;
  role: "" | Role;
  page: number;
}

const EMPTY_FILTERS: Filters = { search: "", status: "", role: "", page: 1 };

const STATUS_KEYS: Record<AccountStatus, TranslationKey> = {
  pending: "accountStatus.pending",
  approved: "accountStatus.approved",
  active: "accountStatus.active",
  rejected: "accountStatus.rejected",
  suspended: "accountStatus.suspended",
};

function statusClasses(status: AccountStatus): string {
  if (status === "active") return "bg-emerald-50 text-emerald-700 border-emerald-200";
  if (status === "pending" || status === "approved") return "bg-amber-50 text-amber-700 border-amber-200";
  return "bg-rose-50 text-rose-700 border-rose-200";
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function AdminUserRow({
  user,
  hospitals,
  busy,
  onAction,
  onResend,
}: {
  user: AdminUser;
  hospitals: Hospital[];
  busy: boolean;
  onAction: (action: AdminAccountAction, payload?: AdminAccountActionPayload) => Promise<void>;
  onResend: () => Promise<void>;
}) {
  const { t, formatDate } = useI18n();
  const [role, setRole] = useState<Role | "">(user.role ?? "");
  const [hospitalId, setHospitalId] = useState(user.hospital_id ?? "");

  useEffect(() => {
    setRole(user.role ?? "");
    setHospitalId(user.hospital_id ?? "");
  }, [user.role, user.hospital_id]);

  const rolePayload: AdminAccountActionPayload = role
    ? { role, hospital_id: role === "hospital" ? hospitalId || null : null }
    : {};
  const roleNeeded = !role || (role === "hospital" && !hospitalId);

  return (
    <tr className="border-t border-slate-100 align-top">
      <td className="px-3 py-3">
        <p className="text-sm font-semibold text-slate-800">{user.full_name}</p>
        <p className="text-xs text-slate-500">{user.email ?? t("adminUsers.noEmail")}</p>
        <p className="text-xs text-slate-500">{user.phone ?? t("common.notRecorded")}</p>
      </td>
      <td className="px-3 py-3">
        <select
          aria-label={`${t("common.role")} — ${user.full_name}`}
          value={role}
          onChange={(event) => setRole(event.target.value as Role | "")}
          disabled={busy}
          className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
        >
          <option value="">{t("adminUsers.selectRole")}</option>
          <option value="admin">{t("adminUsers.adminRole")}</option>
          <option value="hospital">{t("adminUsers.hospitalRole")}</option>
        </select>
        {role === "hospital" ? (
          <select
            aria-label={`${t("adminUsers.hospital")} — ${user.full_name}`}
            value={hospitalId}
            onChange={(event) => setHospitalId(event.target.value)}
            disabled={busy}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
          >
            <option value="">{t("adminUsers.chooseHospital")}</option>
            {hospitals.map((hospital) => (
              <option key={hospital.id} value={hospital.id}>
                {hospital.name}
              </option>
            ))}
          </select>
        ) : null}
      </td>
      <td className="px-3 py-3">
        <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${statusClasses(user.status)}`}>
          {t(STATUS_KEYS[user.status])}
        </span>
        <p className="mt-1 text-xs text-slate-500">{user.hospital_name ?? t("adminUsers.noHospital")}</p>
      </td>
      <td className="px-3 py-3 text-xs text-slate-500">
        {user.created_at ? formatDate(user.created_at) : t("common.notRecorded")}
      </td>
      <td className="px-3 py-3">
        <div className="flex flex-wrap gap-1.5">
          {user.status === "pending" ? (
            <button
              type="button"
              disabled={busy || roleNeeded}
              onClick={() => void onAction("approve", rolePayload)}
              className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              {t("adminUsers.approve")}
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy || roleNeeded}
            onClick={() => void onAction("assign-role", rolePayload)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            {t("adminUsers.assignRole")}
          </button>
          {user.status === "approved" || user.status === "suspended" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onAction("activate")}
              className="rounded-lg border border-emerald-200 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-40"
            >
              {t("adminUsers.activate")}
            </button>
          ) : null}
          {user.status === "pending" || user.status === "approved" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onAction("reject")}
              className="rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40"
            >
              {t("adminUsers.reject")}
            </button>
          ) : null}
          {user.status === "active" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onAction("suspend")}
              className="rounded-lg border border-amber-200 px-2.5 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-40"
            >
              {t("adminUsers.suspend")}
            </button>
          ) : null}
          {user.status === "suspended" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onAction("reactivate")}
              className="rounded-lg border border-emerald-200 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-40"
            >
              {t("adminUsers.reactivate")}
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy || !user.email}
            onClick={() => void onResend()}
            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            {t("adminUsers.resend")}
          </button>
        </div>
      </td>
    </tr>
  );
}

export function AdminUsersView() {
  const { t } = useI18n();
  const [searchInput, setSearchInput] = useState("");
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [count, setCount] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [reconcileBusy, setReconcileBusy] = useState(false);
  const [createForm, setCreateForm] = useState({
    full_name: "",
    email: "",
    phone: "",
    role: "" as Role | "",
    hospital_id: "",
    status: "active" as "approved" | "active",
  });

  const load = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      setLoading(true);
      setLoadError(null);
      try {
        const response: Paginated<AdminUser> = await listAdminUsers({
          search: filters.search,
          status: filters.status,
          role: filters.role,
          page: filters.page,
          signal,
        });
        setUsers(response.results);
        setCount(response.count);
        setHasNext(Boolean(response.next));
      } catch (reason) {
        if (!isAbortError(reason)) setLoadError(messageOf(reason, t("adminUsers.loadFailed")));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [filters, t],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    let active = true;
    listHospitals()
      .then((response) => {
        if (active) setHospitals(response.results);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function handleAction(
    user: AdminUser,
    action: AdminAccountAction,
    payload: AdminAccountActionPayload = {},
  ): Promise<void> {
    if (action === "reject" && !window.confirm(t("adminUsers.confirmReject"))) return;
    if (action === "suspend" && !window.confirm(t("adminUsers.confirmSuspend"))) return;
    setBusyId(user.id);
    setNotice(null);
    setActionError(null);
    try {
      await adminUserAction(user.id, action, payload);
      setNotice(t("adminUsers.actionDone"));
      await load();
    } catch (reason) {
      setActionError(messageOf(reason, t("adminUsers.actionFailed")));
    } finally {
      setBusyId(null);
    }
  }

  async function handleResend(user: AdminUser): Promise<void> {
    setBusyId(user.id);
    setNotice(null);
    setActionError(null);
    try {
      await resendUserNotification(user.id);
      setNotice(t("adminUsers.resendDone"));
    } catch (reason) {
      setActionError(messageOf(reason, t("adminUsers.actionFailed")));
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!createForm.role || (createForm.role === "hospital" && !createForm.hospital_id)) return;
    setCreateBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      await createAdminUser({
        full_name: createForm.full_name.trim(),
        email: createForm.email.trim().toLowerCase(),
        phone: createForm.phone.trim(),
        role: createForm.role,
        hospital_id: createForm.role === "hospital" ? createForm.hospital_id : null,
        status: createForm.status,
      });
      setShowCreate(false);
      setCreateForm({
        full_name: "",
        email: "",
        phone: "",
        role: "",
        hospital_id: "",
        status: "active",
      });
      setNotice(t("adminUsers.created"));
      await load();
    } catch (reason) {
      setActionError(messageOf(reason, t("adminUsers.actionFailed")));
    } finally {
      setCreateBusy(false);
    }
  }

  async function handleReconcile(): Promise<void> {
    setReconcileBusy(true);
    setNotice(null);
    setActionError(null);
    try {
      const result = await reconcileMissingUsers();
      setNotice(t("adminUsers.reconciled", result));
      setSearchInput("");
      setFilters({ search: "", status: "pending", role: "", page: 1 });
    } catch (reason) {
      setActionError(messageOf(reason, t("adminUsers.actionFailed")));
    } finally {
      setReconcileBusy(false);
    }
  }

  function applyFilters(next: Partial<Filters>): void {
    setFilters((current) => {
      const status = next.status ?? current.status;
      return {
        ...current,
        ...next,
        role: status === "pending" ? "" : (next.role ?? current.role),
        page: next.page ?? 1,
      };
    });
  }

  return (
    <AppShell
      title={t("adminUsers.title")}
      description={t("adminUsers.description")}
      actions={
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleReconcile()}
            disabled={reconcileBusy}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${reconcileBusy ? "animate-spin" : ""}`} aria-hidden="true" />
            {reconcileBusy ? t("adminUsers.reconciling") : t("adminUsers.reconcile")}
          </button>
          <button
            type="button"
            onClick={() => {
              setShowCreate((value) => !value);
              setActionError(null);
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            {t("adminUsers.create")}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-slate-500">{t("adminUsers.reconcileHint")}</p>
        {notice ? <SuccessBanner>{notice}</SuccessBanner> : null}
        {actionError ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700" role="alert">
            {actionError}
          </div>
        ) : null}

        {showCreate ? (
          <form onSubmit={(event) => void handleCreate(event)} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold">{t("adminUsers.createTitle")}</h2>
            <p className="mt-1 text-sm text-slate-500">{t("adminUsers.createDescription")}</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="font-medium text-slate-700">{t("common.fullName")}</span>
                <input
                  required
                  value={createForm.full_name}
                  onChange={(event) => setCreateForm({ ...createForm, full_name: event.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </label>
              <label className="block text-sm">
                <span className="font-medium text-slate-700">{t("common.email")}</span>
                <input
                  type="email"
                  required
                  value={createForm.email}
                  onChange={(event) => setCreateForm({ ...createForm, email: event.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </label>
              <label className="block text-sm">
                <span className="font-medium text-slate-700">{t("common.phone")}</span>
                <input
                  required
                  value={createForm.phone}
                  onChange={(event) => setCreateForm({ ...createForm, phone: event.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </label>
              <label className="block text-sm">
                <span className="font-medium text-slate-700">{t("common.role")}</span>
                <select
                  required
                  value={createForm.role}
                  onChange={(event) => setCreateForm({ ...createForm, role: event.target.value as Role | "" })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">{t("adminUsers.selectRole")}</option>
                  <option value="admin">{t("adminUsers.adminRole")}</option>
                  <option value="hospital">{t("adminUsers.hospitalRole")}</option>
                </select>
              </label>
              {createForm.role === "hospital" ? (
                <label className="block text-sm">
                  <span className="font-medium text-slate-700">{t("common.hospital")}</span>
                  <select
                    required
                    value={createForm.hospital_id}
                    onChange={(event) => setCreateForm({ ...createForm, hospital_id: event.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="">{t("adminUsers.chooseHospital")}</option>
                    {hospitals.map((hospital) => (
                      <option key={hospital.id} value={hospital.id}>
                        {hospital.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="block text-sm">
                <span className="font-medium text-slate-700">{t("common.status")}</span>
                <select
                  value={createForm.status}
                  onChange={(event) =>
                    setCreateForm({ ...createForm, status: event.target.value as "approved" | "active" })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="active">{t("accountStatus.active")}</option>
                  <option value="approved">{t("accountStatus.approved")}</option>
                </select>
              </label>
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="submit"
                disabled={createBusy}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {createBusy ? t("adminUsers.creating") : t("adminUsers.createSubmit")}
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                {t("adminUsers.cancelCreate")}
              </button>
            </div>
          </form>
        ) : null}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters({ search: searchInput });
          }}
          className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          <label className="min-w-[220px] flex-1 text-sm">
            <span className="font-medium text-slate-700">{t("common.search")}</span>
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder={t("adminUsers.searchPlaceholder")}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="text-sm">
            <span className="font-medium text-slate-700">{t("adminUsers.statusFilter")}</span>
            <select
              value={filters.status}
              onChange={(event) => applyFilters({ status: event.target.value as Filters["status"] })}
              className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">{t("adminUsers.allStatuses")}</option>
              {(Object.keys(STATUS_KEYS) as AccountStatus[]).map((status) => (
                <option key={status} value={status}>
                  {t(STATUS_KEYS[status])}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="font-medium text-slate-700">{t("adminUsers.roleFilter")}</span>
            <select
              value={filters.role}
              onChange={(event) => applyFilters({ role: event.target.value as Filters["role"] })}
              disabled={filters.status === "pending"}
              className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">{t("adminUsers.allRoles")}</option>
              <option value="admin">{t("adminUsers.adminRole")}</option>
              <option value="hospital">{t("adminUsers.hospitalRole")}</option>
            </select>
          </label>
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
          >
            {t("adminUsers.search")}
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchInput("");
              setFilters(EMPTY_FILTERS);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {t("adminUsers.clearFilters")}
          </button>
        </form>

        {loadError ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700" role="alert">
            {loadError}
          </div>
        ) : null}

        {loading ? <LoadingState label={t("adminUsers.loading")} /> : null}

        {!loading && !loadError ? (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 text-sm text-slate-600">
              <span>{t("adminUsers.count", { count })}</span>
              <button
                type="button"
                onClick={() => applyFilters({ status: filters.status === "pending" ? "" : "pending" })}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {filters.status === "pending" ? t("adminUsers.showAll") : t("adminUsers.showPending")}
              </button>
            </div>
            {users.length === 0 ? (
              <EmptyState title={t("adminUsers.emptyTitle")} description={t("adminUsers.emptyDescription")} />
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm" aria-label={t("adminUsers.tableAria")}>
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-3 py-2">{t("common.name")}</th>
                      <th className="px-3 py-2">{t("common.role")}</th>
                      <th className="px-3 py-2">{t("common.status")}</th>
                      <th className="px-3 py-2">{t("common.created")}</th>
                      <th className="px-3 py-2">{t("adminUsers.actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((user) => (
                      <AdminUserRow
                        key={user.id}
                        user={user}
                        hospitals={hospitals}
                        busy={busyId === user.id}
                        onAction={(action, payload) => handleAction(user, action, payload)}
                        onResend={() => handleResend(user)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm">
              <button
                type="button"
                disabled={filters.page <= 1 || loading}
                onClick={() => setFilters({ ...filters, page: filters.page - 1 })}
                className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 disabled:opacity-40"
              >
                {t("adminUsers.previousPage")}
              </button>
              <span className="text-slate-500">{filters.page}</span>
              <button
                type="button"
                disabled={!hasNext || loading}
                onClick={() => setFilters({ ...filters, page: filters.page + 1 })}
                className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 disabled:opacity-40"
              >
                {t("adminUsers.nextPage")}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}

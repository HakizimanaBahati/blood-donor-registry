import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listAdminUsers: vi.fn(),
  listPendingUsers: vi.fn(),
  createAdminUser: vi.fn(),
  adminUserAction: vi.fn(),
  reconcileMissingUsers: vi.fn(),
  resendUserNotification: vi.fn(),
  listHospitals: vi.fn(),
}));

vi.mock("@/services/adminUsers", () => ({
  listAdminUsers: mocks.listAdminUsers,
  listPendingUsers: mocks.listPendingUsers,
  createAdminUser: mocks.createAdminUser,
  adminUserAction: mocks.adminUserAction,
  reconcileMissingUsers: mocks.reconcileMissingUsers,
  resendUserNotification: mocks.resendUserNotification,
}));

vi.mock("@/services/hospitals", () => ({
  listHospitals: mocks.listHospitals,
}));

vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) => (
    <div>
      {actions}
      {children}
    </div>
  ),
}));

import { AdminUsersView } from "@/components/AdminUsersView";
import { I18nProvider } from "@/components/I18nProvider";
import { setLocale } from "@/lib/i18n/locales";
import type { AdminUser } from "@/types";

const PENDING_USER: AdminUser = {
  id: "user-1",
  full_name: "Pending User",
  email: "pending@example.com",
  phone: "+1 555 010 9999",
  role: null,
  status: "pending",
  hospital_id: null,
  hospital_name: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const PAGE = {
  count: 1,
  next: null,
  previous: null,
  results: [PENDING_USER],
};

function renderView(): void {
  render(
    <I18nProvider>
      <AdminUsersView />
    </I18nProvider>,
  );
}

describe("admin user management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale("en");
    mocks.listAdminUsers.mockResolvedValue(PAGE);
    mocks.listHospitals.mockResolvedValue({ count: 0, next: null, previous: null, results: [] });
    mocks.adminUserAction.mockResolvedValue({ ...PENDING_USER, status: "approved" });
    mocks.reconcileMissingUsers.mockResolvedValue({ reconciled: 2, skipped: 5 });
    mocks.resendUserNotification.mockResolvedValue({ message: "ok", status: "pending" });
  });

  it("lists pending registrations and lets an admin assign a role and approve", async () => {
    renderView();

    expect(await screen.findByText("Pending User")).toBeInTheDocument();
    expect(screen.getAllByText("Pending approval").length).toBeGreaterThan(0);

    const roleSelect = screen.getByLabelText("Role — Pending User");
    fireEvent.change(roleSelect, { target: { value: "admin" } });
    expect(roleSelect).toHaveValue("admin");
    const approve = screen.getByRole("button", { name: "Approve" });
    expect(approve).toBeEnabled();
    fireEvent.click(approve);

    await waitFor(() =>
      expect(mocks.adminUserAction).toHaveBeenCalledWith("user-1", "approve", {
        role: "admin",
        hospital_id: null,
      }),
    );
    expect(await screen.findByText("Account updated.")).toBeInTheDocument();
  });

  it("requires a role before enabling approval", async () => {
    renderView();

    const approve = await screen.findByRole("button", { name: "Approve" });
    expect(approve).toBeDisabled();
    expect(mocks.adminUserAction).not.toHaveBeenCalled();
  });

  it("clears the role filter when showing pending registrations", async () => {
    renderView();

    const roleFilter = screen.getByLabelText("Role", { exact: true });
    fireEvent.change(roleFilter, { target: { value: "hospital" } });
    await waitFor(() =>
      expect(mocks.listAdminUsers).toHaveBeenLastCalledWith(
        expect.objectContaining({ role: "hospital" }),
      ),
    );

    fireEvent.change(screen.getByLabelText("Status", { exact: true }), {
      target: { value: "pending" },
    });

    await waitFor(() =>
      expect(mocks.listAdminUsers).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "pending", role: "" }),
      ),
    );
    expect(roleFilter).toBeDisabled();
  });

  it("queues a notification when resend is clicked", async () => {
    renderView();

    const resend = await screen.findByRole("button", { name: "Resend email" });
    fireEvent.click(resend);

    await waitFor(() =>
      expect(mocks.resendUserNotification).toHaveBeenCalledWith("user-1"),
    );
    expect(await screen.findByText("Notification queued.")).toBeInTheDocument();
  });

  it("reconciles missing Auth accounts and then displays pending registrations", async () => {
    renderView();

    fireEvent.click(await screen.findByRole("button", { name: "Find missing registrations" }));

    await waitFor(() => expect(mocks.reconcileMissingUsers).toHaveBeenCalledOnce());
    expect(await screen.findByText("Registration check complete: 2 added; 5 already linked or skipped."))
      .toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.listAdminUsers).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "pending", role: "" }),
      ),
    );
  });
});

import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  auth: { profile: null as null | { role: "admin" | "hospital" }, status: "loading" as string },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace, push: vi.fn() }),
  usePathname: () => "/admin/users",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/components/AuthProvider", () => ({
  useAuth: () => mocks.auth,
}));

vi.mock("@/components/AdminUsersView", () => ({
  AdminUsersView: () => <div data-testid="admin-users-view" />,
}));

import AdminUsersPage from "@/app/admin/users/page";
import { I18nProvider } from "@/components/I18nProvider";
import { setLocale } from "@/lib/i18n/locales";

function renderPage(): void {
  render(
    <I18nProvider>
      <AdminUsersPage />
    </I18nProvider>,
  );
}

describe("admin users route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale("en");
    mocks.auth.profile = null;
    mocks.auth.status = "loading";
  });

  it("shows the management view for admins", () => {
    mocks.auth.profile = { role: "admin" };
    mocks.auth.status = "authenticated";
    renderPage();
    expect(screen.getByTestId("admin-users-view")).toBeInTheDocument();
  });

  it("denies access to non-admin roles", () => {
    mocks.auth.profile = { role: "hospital" };
    mocks.auth.status = "authenticated";
    renderPage();
    expect(screen.queryByTestId("admin-users-view")).not.toBeInTheDocument();
    expect(screen.getByText("Access denied")).toBeInTheDocument();
  });

  it("redirects unauthenticated visitors to login", async () => {
    mocks.auth.status = "unauthenticated";
    renderPage();
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith("/login?next=%2Fadmin%2Fusers"),
    );
    expect(screen.queryByTestId("admin-users-view")).not.toBeInTheDocument();
  });
});

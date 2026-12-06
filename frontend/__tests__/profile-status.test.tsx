import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  profile: null as {
    id: string;
    full_name: string;
    role: "admin" | "hospital";
    hospital_id: string | null;
    status?: "pending" | "approved" | "active" | "rejected" | "suspended";
  } | null,
  signOut: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("@/components/AuthProvider", () => ({
  useAuth: () => ({ profile: mocks.profile, signOut: mocks.signOut }),
}));

vi.mock("@/components/ProtectedRoute", () => ({
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
}));

import ProfilePage from "@/app/profile/page";
import { I18nProvider } from "@/components/I18nProvider";
import { setLocale } from "@/lib/i18n/locales";

describe("profile status", () => {
  beforeEach(() => {
    setLocale("en");
    mocks.profile = {
      id: "profile-1",
      full_name: "Registry Admin",
      role: "admin",
      hospital_id: null,
      status: "active",
    };
  });

  it("shows the current status without allowing a user to edit it", () => {
    render(
      <I18nProvider>
        <ProfilePage />
      </I18nProvider>,
    );

    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });
});

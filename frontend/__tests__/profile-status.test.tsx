import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  profile: null as {
    id: string;
    full_name: string;
    role: "admin" | "hospital";
    hospital_id: string | null;
    status?: "pending" | "approved" | "active" | "rejected" | "suspended";
    phone?: string | null;
    avatar_path?: string | null;
    updated_at?: string | null;
  } | null,
  signOut: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
  upload: vi.fn(),
  updateProfile: vi.fn(),
}));

vi.mock("@/components/AuthProvider", () => ({
  useAuth: () => ({ profile: mocks.profile, signOut: mocks.signOut, refresh: mocks.refresh }),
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

vi.mock("next/image", () => ({
  default: (props: { alt?: string; src: string }) => (
    <span role="img" aria-label={props.alt} data-src={props.src} />
  ),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    storage: {
      from: () => ({ upload: mocks.upload }),
    },
  },
}));

vi.mock("@/services/auth", () => ({
  updateProfile: mocks.updateProfile,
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
    mocks.refresh.mockResolvedValue(undefined);
    mocks.upload.mockResolvedValue({ error: null });
    mocks.updateProfile.mockResolvedValue({});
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

  it("saves editable profile fields without exposing role or status controls", async () => {
    render(
      <I18nProvider>
        <ProfilePage />
      </I18nProvider>,
    );

    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Updated Admin" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+1 555 010 2222" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() =>
      expect(mocks.updateProfile).toHaveBeenCalledWith({
        full_name: "Updated Admin",
        phone: "+1 555 010 2222",
        avatar_path: null,
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Profile updated.");
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("uploads a supported profile photo before saving its own profile path", async () => {
    const NativeURL = URL;
    vi.stubGlobal(
      "URL",
      class TestURL extends NativeURL {
        static createObjectURL(): string {
          return "blob:profile-photo";
        }

        static revokeObjectURL(): void {}
      },
    );
    const photo = new File(["photo"], "profile.png", { type: "image/png" });
    render(
      <I18nProvider>
        <ProfilePage />
      </I18nProvider>,
    );

    fireEvent.change(screen.getByLabelText("Choose photo"), { target: { files: [photo] } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() =>
      expect(mocks.upload).toHaveBeenCalledWith(
        "profile-1/avatar",
        photo,
        expect.objectContaining({ contentType: "image/png", upsert: true }),
      ),
    );
    expect(mocks.updateProfile).toHaveBeenCalledWith({
      full_name: "Registry Admin",
      phone: null,
      avatar_path: "profile-1/avatar",
    });
    vi.unstubAllGlobals();
  });
});

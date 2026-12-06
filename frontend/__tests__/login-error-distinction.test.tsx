import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ACCESS_TOKEN = "access-token-do-not-display";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  getAccessToken: vi.fn(),
  setDevToken: vi.fn(),
  clearDevToken: vi.fn(),
  fetchProfile: vi.fn(),
  requestLogout: vi.fn(),
  devLogin: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChange: vi.fn(),
  unsubscribe: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/supabase", () => ({
  getAccessToken: mocks.getAccessToken,
  setDevToken: mocks.setDevToken,
  clearDevToken: mocks.clearDevToken,
  isDevLoginEnabled: () => false,
  supabase: {
    auth: {
      signInWithPassword: mocks.signInWithPassword,
      signOut: mocks.signOut,
      onAuthStateChange: mocks.onAuthStateChange,
    },
  },
}));

vi.mock("@/services/auth", () => ({
  fetchProfile: mocks.fetchProfile,
  requestLogout: mocks.requestLogout,
  devLogin: mocks.devLogin,
}));

import LoginPage from "@/app/login/page";
import { AuthProvider } from "@/components/AuthProvider";
import { ApiError } from "@/lib/api";

describe("login error distinction", () => {
  let consoleSpies: ReturnType<typeof vi.spyOn>[];

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAccessToken.mockResolvedValue(null);
    mocks.requestLogout.mockResolvedValue({ message: "ok" });
    mocks.signOut.mockResolvedValue({ error: null });
    mocks.onAuthStateChange.mockImplementation(() => ({
      data: { subscription: { unsubscribe: mocks.unsubscribe } },
    }));
    consoleSpies = [
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
      vi.spyOn(console, "log").mockImplementation(() => undefined),
      vi.spyOn(console, "info").mockImplementation(() => undefined),
    ];
  });

  afterEach(() => {
    consoleSpies.forEach((spy) => spy.mockRestore());
  });

  function renderedLogs(): string {
    return consoleSpies
      .flatMap((spy) => spy.mock.calls.flat().map(String))
      .join("\n");
  }

  async function submitPasswordForm() {
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "donor@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct horse battery staple" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    });
  }

  it("shows a CORS/network API failure without calling it invalid credentials", async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: { access_token: ACCESS_TOKEN } },
      error: null,
    });
    mocks.fetchProfile.mockRejectedValue(
      new ApiError("Cannot reach the API. Check that the Django server is running.", 0),
    );

    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );

    await submitPasswordForm();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Cannot reach the API. Check that the Django server is running.");
    expect(alert).not.toHaveTextContent("Check your email and password");
    expect(alert).not.toHaveTextContent(ACCESS_TOKEN);
    expect(mocks.fetchProfile).toHaveBeenCalledWith(ACCESS_TOKEN);
    expect(renderedLogs()).not.toContain(ACCESS_TOKEN);
  });

  it("shows the Supabase credential error separately from backend connectivity", async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null },
      error: { message: "Invalid login credentials" },
    });

    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );

    await submitPasswordForm();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Invalid login credentials");
    expect(alert).not.toHaveTextContent("Cannot reach the API");
    expect(mocks.fetchProfile).not.toHaveBeenCalled();
    expect(renderedLogs()).not.toContain("correct horse battery staple");
  });

  it("routes hospital accounts using the role returned by the API", async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: { access_token: ACCESS_TOKEN } },
      error: null,
    });
    mocks.fetchProfile.mockResolvedValue({
      id: "hospital-user",
      full_name: "Hospital User",
      role: "hospital",
      hospital_id: "hospital-1",
    });

    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );

    await submitPasswordForm();

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/hospital/dashboard"));
    expect(renderedLogs()).not.toContain(ACCESS_TOKEN);
  });

  it("routes admin accounts using the role returned by the API", async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: { access_token: ACCESS_TOKEN } },
      error: null,
    });
    mocks.fetchProfile.mockResolvedValue({
      id: "admin-user",
      full_name: "Admin User",
      role: "admin",
      hospital_id: null,
    });

    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );

    await submitPasswordForm();

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/admin/dashboard"));
  });

  it("lets users show and hide their password", () => {
    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );

    const password = screen.getByLabelText("Password");
    expect(password).toHaveAttribute("type", "password");

    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(password).toHaveAttribute("type", "text");

    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(password).toHaveAttribute("type", "password");
  });
});

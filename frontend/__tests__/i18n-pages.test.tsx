import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  resetPasswordForEmail: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/components/AuthProvider", () => ({
  useAuth: () => ({
    profile: null,
    status: "unauthenticated",
    error: null,
    signInWithPassword: mocks.signInWithPassword,
    signOut: mocks.signOut,
    signInWithDemo: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase", () => ({
  isDevLoginEnabled: () => false,
  supabase: { auth: { resetPasswordForEmail: mocks.resetPasswordForEmail } },
}));

import LoginPage from "@/app/login/page";
import { I18nProvider } from "@/components/I18nProvider";
import { setLocale } from "@/lib/i18n/locales";

describe("translated login page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.signInWithPassword.mockResolvedValue(null);
    setLocale("en");
    window.localStorage.clear();
  });

  it("renders English login fields and password recovery without role selection", () => {
    render(
      <I18nProvider>
        <LoginPage />
      </I18nProvider>,
    );

    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Forgot password?" })).toBeInTheDocument();
    expect(screen.queryByText("Sign in as")).not.toBeInTheDocument();
    expect(screen.queryByText("Choose the role assigned to your account.")).not.toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  it("translates headings, form labels and runtime messages after a language switch", async () => {
    render(
      <I18nProvider>
        <LoginPage />
      </I18nProvider>,
    );

    fireEvent.change(screen.getByLabelText("Select language"), { target: { value: "fr" } });

    expect(screen.getByRole("heading", { name: "Connexion" })).toBeInTheDocument();
    expect(screen.getAllByText("Portail de coordination sécurisé")).toHaveLength(2);
    expect(screen.getByLabelText("E-mail")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mot de passe oublié ?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Se connecter" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "donor@example.com" } });
    fireEvent.change(screen.getByLabelText("Mot de passe"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Échec de la connexion. Vérifiez votre e-mail et votre mot de passe.",
      ),
    );
  });

  it("translates the password recovery action in Kinyarwanda", () => {
    window.localStorage.setItem("bdr_locale", "rw");
    render(
      <I18nProvider>
        <LoginPage />
      </I18nProvider>,
    );

    expect(screen.getByRole("button", { name: "Wibagiwe ijambobanga?" })).toBeInTheDocument();
  });
});

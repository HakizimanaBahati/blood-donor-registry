import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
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

  it("renders English headings and fields without a forgot-password action", () => {
    render(
      <I18nProvider>
        <LoginPage />
      </I18nProvider>,
    );

    expect(screen.getByText("Sign in")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.queryByText("Forgot password?")).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Administrator" })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: "Hospital" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Administrator" }));
    expect(screen.getByRole("radio", { name: "Administrator" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Hospital" })).not.toBeChecked();
  });

  it("translates headings, form labels and runtime messages after a language switch", async () => {
    render(
      <I18nProvider>
        <LoginPage />
      </I18nProvider>,
    );

    fireEvent.change(screen.getByLabelText("Select language"), { target: { value: "fr" } });

    expect(screen.getByText("Connexion")).toBeInTheDocument();
    expect(screen.getByText("Portail de coordination sécurisé")).toBeInTheDocument();
    expect(screen.getByLabelText("E-mail")).toBeInTheDocument();
    expect(screen.queryByText("Mot de passe oublié ?")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Administrateur" }));
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "donor@example.com" } });
    fireEvent.change(screen.getByLabelText("Mot de passe"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Se connecter avec Supabase" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Échec de la connexion. Vérifiez votre e-mail et votre mot de passe.",
      ),
    );
  });

  it("does not render a forgot-password action in Kinyarwanda", () => {
    window.localStorage.setItem("bdr_locale", "rw");
    render(
      <I18nProvider>
        <LoginPage />
      </I18nProvider>,
    );

    expect(screen.queryByText("Wibagiwe ijambobanga?")).not.toBeInTheDocument();
  });
});

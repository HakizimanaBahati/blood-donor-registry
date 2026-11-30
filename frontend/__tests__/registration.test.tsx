import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  registerUser: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
}));

vi.mock("@/services/auth", () => ({
  registerUser: mocks.registerUser,
}));

import RegisterPage from "@/app/register/page";
import { I18nProvider } from "@/components/I18nProvider";
import { ApiError } from "@/lib/api";
import { setLocale } from "@/lib/i18n/locales";

const PASSWORD = "StrongPass1!";

function fillForm(confirmation = PASSWORD): void {
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Jordan Lee" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "Jordan@Example.com" } });
  fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+1 555 010 1234" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: PASSWORD } });
  fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: confirmation } });
}

describe("registration page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale("en");
  });

  it("submits a normalized payload and redirects to the submitted page", async () => {
    mocks.registerUser.mockResolvedValue({ message: "ok", status: "pending" });
    render(
      <I18nProvider>
        <RegisterPage />
      </I18nProvider>,
    );

    fillForm();
    fireEvent.click(screen.getByRole("button", { name: "Submit registration" }));

    await waitFor(() => expect(mocks.registerUser).toHaveBeenCalledTimes(1));
    expect(mocks.registerUser).toHaveBeenCalledWith({
      full_name: "Jordan Lee",
      email: "jordan@example.com",
      phone: "+1 555 010 1234",
      password: PASSWORD,
      password_confirm: PASSWORD,
    });
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/register/submitted"));
  });

  it("blocks mismatched passwords before calling the API", async () => {
    render(
      <I18nProvider>
        <RegisterPage />
      </I18nProvider>,
    );

    fillForm("DifferentPass1!");
    fireEvent.click(screen.getByRole("button", { name: "Submit registration" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Passwords do not match.");
    expect(mocks.registerUser).not.toHaveBeenCalled();
  });

  it("shows the server error when registration is rejected", async () => {
    mocks.registerUser.mockRejectedValue(
      new ApiError("An account already exists for this email.", 409, {
        error: { code: "duplicate_email", message: "An account already exists for this email." },
      }),
    );
    render(
      <I18nProvider>
        <RegisterPage />
      </I18nProvider>,
    );

    fillForm();
    fireEvent.click(screen.getByRole("button", { name: "Submit registration" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "An account already exists for this email.",
    );
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});

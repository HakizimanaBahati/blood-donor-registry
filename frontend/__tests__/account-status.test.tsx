import { describe, expect, it } from "vitest";

import { accountStatusMessage, accountStatusMessageForError } from "@/lib/account-status";
import { ApiError } from "@/lib/api";
import { setLocale } from "@/lib/i18n/locales";

function statusError(code: string): ApiError {
  return new ApiError("Backend message", 403, {
    error: { code, message: "Backend message" },
  });
}

describe("account status error mapping", () => {
  it("maps each backend code to a localized user-facing message", () => {
    setLocale("en");
    expect(accountStatusMessage("account_pending_approval")).toBe(
      "Your registration is awaiting administrator approval.",
    );
    expect(accountStatusMessage("account_not_activated")).toBe(
      "Your account has been approved but is not active yet.",
    );
    expect(accountStatusMessage("account_rejected")).toBe(
      "This registration was not approved. Contact an administrator.",
    );
    expect(accountStatusMessage("account_suspended")).toBe(
      "This account has been suspended. Contact an administrator.",
    );
    expect(accountStatusMessage("role_not_assigned")).toBe(
      "An administrator must assign your account role before you can continue.",
    );
  });

  it("extracts the code from an ApiError envelope", () => {
    setLocale("en");
    expect(accountStatusMessageForError(statusError("account_suspended"))).toBe(
      "This account has been suspended. Contact an administrator.",
    );
    expect(accountStatusMessageForError(new Error("account_suspended"))).toBeNull();
    expect(accountStatusMessageForError(statusError("unknown_code"))).toBeNull();
  });

  it("uses the active locale", () => {
    setLocale("fr");
    expect(accountStatusMessageForError(statusError("account_rejected"))).toBe(
      "Cette inscription n'a pas été approuvée. Contactez un administrateur.",
    );
  });
});

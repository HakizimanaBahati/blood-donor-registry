import { ApiError } from "@/lib/api";
import { translateForLocale, type TranslationKey } from "@/lib/i18n";
import { getLocale, type Locale } from "@/lib/i18n/locales";

const ACCOUNT_STATUS_ERROR_KEYS: Record<string, TranslationKey> = {
  account_pending_approval: "errors.accountPendingApproval",
  account_not_activated: "errors.accountNotActivated",
  account_rejected: "errors.accountRejected",
  account_suspended: "errors.accountSuspended",
  role_not_assigned: "errors.roleNotAssigned",
};

/** Localized, user-facing text for the backend's meaningful account-status codes. */
export function accountStatusMessage(
  code: string | undefined,
  locale: Locale = getLocale(),
): string | null {
  const key = code ? ACCOUNT_STATUS_ERROR_KEYS[code] : undefined;
  return key ? translateForLocale(locale, key) : null;
}

export function accountStatusMessageForError(error: unknown): string | null {
  if (!(error instanceof ApiError) || !error.code) return null;
  return accountStatusMessage(error.code);
}

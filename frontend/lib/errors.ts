import { ApiError } from "@/lib/api";
import { translateForLocale } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/locales";

export function errorMessage(error: unknown, fallback?: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback ?? translateForLocale(getLocale(), "errors.generic");
}

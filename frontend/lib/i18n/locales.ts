/** Locale state shared by the UI, the API client and formatting helpers. */

export const LOCALES = ["en", "rw", "fr"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_STORAGE_KEY = "bdr_locale";
export const LOCALE_COOKIE_NAME = "bdr_locale";

export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  rw: "Ikinyarwanda",
  fr: "Français",
};

/** BCP 47 tags used by Intl for dates, times and numbers. */
export const LOCALE_TAGS: Record<Locale, string> = {
  en: "en-US",
  rw: "rw-RW",
  fr: "fr-FR",
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/**
 * Module-level store so non-React code (the API client, error helpers) can send
 * the active language to Django without prop drilling.
 */
let activeLocale: Locale = DEFAULT_LOCALE;
let storageChecked = false;
const listeners = new Set<() => void>();

function readStoredLocale(): Locale | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocale(stored) ? stored : null;
  } catch {
    return null;
  }
}

/**
 * API calls can start before React's restoreLocale() effect runs (for example
 * AuthProvider's initial profile fetch). Read the stored preference once on
 * demand so those cross-origin requests already carry the right language.
 * getServerLocale() stays English, keeping SSR/hydration deterministic.
 */
function ensureStoredLocaleLoaded(): void {
  if (storageChecked || typeof window === "undefined") return;
  storageChecked = true;
  activeLocale = readStoredLocale() ?? activeLocale;
}

export function getLocale(): Locale {
  ensureStoredLocaleLoaded();
  return activeLocale;
}

export function getServerLocale(): Locale {
  return DEFAULT_LOCALE;
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function persist(locale: Locale): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    // Best-effort for same-origin API requests only. A cookie written on the
    // Vercel domain is not visible to the Render API; Accept-Language is the
    // authoritative cross-origin channel and is sent on every api.ts request.
    document.cookie = `${LOCALE_COOKIE_NAME}=${locale}; path=/; max-age=31536000; samesite=lax`;
    document.documentElement.lang = locale;
  } catch {
    // Private browsing / disabled storage: the in-memory preference still works.
  }
}

export function setLocale(locale: Locale): void {
  storageChecked = true;
  if (!isLocale(locale)) return;
  if (locale === activeLocale) {
    persist(locale);
    return;
  }
  activeLocale = locale;
  persist(locale);
  listeners.forEach((listener) => listener());
}

/** Restore the stored preference on the client after hydration. */
export function restoreLocale(): void {
  if (typeof window === "undefined") return;
  storageChecked = true;
  const stored = readStoredLocale();
  const changed = stored !== null && stored !== activeLocale;
  if (stored) activeLocale = stored;
  persist(activeLocale);
  // A lazy getLocale() call may already have applied the stored value before
  // this effect ran; notify anyway so React can converge on the same locale.
  if (changed) listeners.forEach((listener) => listener());
}

export function acceptLanguage(locale: Locale): string {
  return locale === DEFAULT_LOCALE ? "en" : `${locale},en;q=0.8`;
}

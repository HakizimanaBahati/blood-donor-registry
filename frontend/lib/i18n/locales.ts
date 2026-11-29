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
const listeners = new Set<() => void>();

export function getLocale(): Locale {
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
    // Sent to Django as a fallback when the JS-driven Accept-Language header
    // is not available (e.g. a direct browser request to the API host).
    document.cookie = `${LOCALE_COOKIE_NAME}=${locale}; path=/; max-age=31536000; samesite=lax`;
    document.documentElement.lang = locale;
  } catch {
    // Private browsing / disabled storage: the in-memory preference still works.
  }
}

export function setLocale(locale: Locale): void {
  if (!isLocale(locale) || locale === activeLocale) {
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
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    // Ignore storage access failures.
  }
  if (isLocale(stored)) {
    setLocale(stored);
    return;
  }
  persist(activeLocale);
}

export function acceptLanguage(locale: Locale): string {
  return locale === DEFAULT_LOCALE ? "en" : `${locale},en;q=0.8`;
}

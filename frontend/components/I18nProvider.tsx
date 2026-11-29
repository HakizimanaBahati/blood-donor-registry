"use client";

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";

import {
  getLocale,
  getServerLocale,
  LOCALE_TAGS,
  restoreLocale,
  setLocale as storeSetLocale,
  subscribeLocale,
  type Locale,
} from "@/lib/i18n/locales";
import {
  translateForLocale,
  translatePluralForLocale,
  type PluralTranslationKey,
  type TranslationKey,
  type TranslationVars,
} from "@/lib/i18n";
import { formatDate as formatDateImpl } from "@/lib/format";
import type { EligibilityBadgeValue } from "@/lib/constants";

export interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: TranslationKey, vars?: TranslationVars) => string;
  tp: (key: TranslationKey | PluralTranslationKey, count: number, vars?: TranslationVars) => string;
  formatDate: (value: string | null | undefined, withTime?: boolean) => string;
  formatNumber: (value: number) => string;
  badgeLabel: (badge: EligibilityBadgeValue) => string;
  statusLabel: (status: string) => string;
}

const englishContext: I18nContextValue = {
  locale: "en",
  setLocale: () => undefined,
  t: (key, vars) => translateForLocale("en", key, vars),
  tp: (key, count, vars) => translatePluralForLocale("en", key, count, vars),
  formatDate: (value, withTime) => formatDateImpl(value, withTime, "en"),
  formatNumber: (value) => new Intl.NumberFormat("en-US").format(value),
  badgeLabel: (badge) => translateForLocale("en", badgeKey(badge)),
  statusLabel: (status) =>
    ["pending", "fulfilled", "cancelled"].includes(status.toLowerCase())
      ? translateForLocale("en", `statuses.${status.toLowerCase()}` as TranslationKey)
      : status,
};

const badgeKey = (badge: EligibilityBadgeValue): TranslationKey =>
  badge === "no_history" ? "badges.noHistory" : (`badges.${badge}` as TranslationKey);

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  // During hydration React uses getServerLocale ("en"), then switches to the
  // stored preference without a hydration mismatch or full page reload.
  const locale = useSyncExternalStore(subscribeLocale, getLocale, getServerLocale);

  useEffect(() => {
    restoreLocale();
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = translateForLocale(locale, "common.appName");
    const description = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (description) {
      description.content = translateForLocale(locale, "common.metadataDescription");
    }
  }, [locale]);

  const value = useMemo<I18nContextValue>(() => {
    const t = (key: TranslationKey, vars?: TranslationVars) => translateForLocale(locale, key, vars);
    const tp = (key: TranslationKey | PluralTranslationKey, count: number, vars?: TranslationVars) =>
      translatePluralForLocale(locale, key, count, vars);
    return {
      locale,
      setLocale: storeSetLocale,
      t,
      tp,
      formatDate: (dateValue, withTime = false) => formatDateImpl(dateValue, withTime, locale),
      formatNumber: (numberValue) => new Intl.NumberFormat(LOCALE_TAGS[locale]).format(numberValue),
      badgeLabel: (badge) => t(badgeKey(badge)),
      statusLabel: (status) => {
        const normalized = status.toLowerCase();
        return ["pending", "fulfilled", "cancelled"].includes(normalized)
          ? t(`statuses.${normalized}` as TranslationKey)
          : status;
      },
    };
  }, [locale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/**
 * Falls back to English when used outside the provider so isolated components
 * and unit tests keep working without extra setup.
 */
export function useI18n(): I18nContextValue {
  return useContext(I18nContext) ?? englishContext;
}

"use client";

import { Globe } from "lucide-react";

import { useI18n } from "@/components/I18nProvider";
import { LOCALES, type Locale } from "@/lib/i18n/locales";
import type { TranslationKey } from "@/lib/i18n";

const LABEL_KEYS: Record<Locale, TranslationKey> = {
  en: "language.english",
  rw: "language.kinyarwanda",
  fr: "language.french",
};

/** Native select keeps the switcher keyboard accessible on every device. */
export function LanguageSelector({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale, t } = useI18n();

  return (
    <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-700">
      <Globe className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
      <label htmlFor="language-selector" className="sr-only">
        {t("language.selectLabel")}
      </label>
      <select
        id="language-selector"
        aria-label={t("language.selectLabel")}
        value={locale}
        onChange={(event) => setLocale(event.target.value as Locale)}
        className="cursor-pointer bg-transparent pr-1 text-sm font-medium text-slate-700 outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
      >
        {LOCALES.map((option) => (
          <option key={option} value={option}>
            {t(LABEL_KEYS[option])}
          </option>
        ))}
      </select>
      {compact ? null : <span className="sr-only">{t("language.label")}</span>}
    </div>
  );
}

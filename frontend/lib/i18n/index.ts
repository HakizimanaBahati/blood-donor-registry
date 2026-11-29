import type { Locale } from "@/lib/i18n/locales";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";
import en from "@/lib/i18n/en";
import fr from "@/lib/i18n/fr";
import rw from "@/lib/i18n/rw";

export type Dictionary = typeof en;

export type TranslationVars = Record<string, string | number>;

type Join<K extends string, P extends string> = P extends "" ? K : `${K}.${P}`;

type Leaves<T> = T extends string
  ? ""
  : {
      [K in keyof T & string]: Join<K, Leaves<T[K]>>;
    }[keyof T & string];

export type TranslationKey = Leaves<Dictionary>;

/** Parent keys whose values contain `one` and `other` variants. */
export type PluralTranslationKey =
  | "format.day"
  | "donors.found"
  | "donors.foundFiltered"
  | "requests.found"
  | "chart.tooltipDonors";

export const dictionaries: Record<Locale, Dictionary> = { en, rw, fr };

export function getDictionary(locale: Locale): Dictionary {
  return dictionaries[locale] ?? dictionaries[DEFAULT_LOCALE];
}

function lookup(dictionary: Dictionary, key: TranslationKey): string | null {
  const value = key
    .split(".")
    .reduce<unknown>(
      (current, part) =>
        current !== null && typeof current === "object"
          ? (current as Record<string, unknown>)[part]
          : undefined,
      dictionary,
    );
  return typeof value === "string" ? value : null;
}

function interpolate(message: string, vars?: TranslationVars): string {
  if (!vars) return message;
  return message.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}

/** Missing keys always fall back to the English source string. */
export function translate(
  dictionary: Dictionary,
  key: TranslationKey,
  vars?: TranslationVars,
): string {
  const value = lookup(dictionary, key) ?? lookup(dictionaries[DEFAULT_LOCALE], key) ?? key;
  return interpolate(value, vars);
}

/** French treats 0 and 1 as singular; English and Kinyarwanda use 1 only. */
export function pluralForm(locale: Locale, count: number): "one" | "other" {
  if (locale === "fr") return count <= 1 ? "one" : "other";
  return count === 1 ? "one" : "other";
}

export function translatePlural(
  dictionary: Dictionary,
  locale: Locale,
  key: TranslationKey | PluralTranslationKey,
  count: number,
  vars?: TranslationVars,
): string {
  const form = pluralForm(locale, count);
  const value =
    lookup(dictionary, `${key}.${form}` as TranslationKey) ??
    lookup(dictionaries[DEFAULT_LOCALE], `${key}.${form}` as TranslationKey) ??
    lookup(dictionaries[DEFAULT_LOCALE], key as TranslationKey);
  return interpolate(value ?? key, { count, ...vars });
}

export function translateForLocale(
  locale: Locale,
  key: TranslationKey,
  vars?: TranslationVars,
): string {
  return translate(getDictionary(locale), key, vars);
}

export function translatePluralForLocale(
  locale: Locale,
  key: TranslationKey | PluralTranslationKey,
  count: number,
  vars?: TranslationVars,
): string {
  return translatePlural(getDictionary(locale), locale, key, count, vars);
}

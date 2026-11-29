import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider, useI18n } from "@/components/I18nProvider";
import { LanguageSelector } from "@/components/LanguageSelector";
import {
  translate,
  translateForLocale,
  translatePluralForLocale,
  type Dictionary,
} from "@/lib/i18n";
import { LOCALE_STORAGE_KEY, setLocale, subscribeLocale } from "@/lib/i18n/locales";

function I18nProbe() {
  const { t, tp, formatDate, formatNumber, badgeLabel, statusLabel } = useI18n();
  return (
    <div data-testid="probe">
      <span data-testid="subtitle">{t("login.portalSubtitle")}</span>
      <span data-testid="error">{t("errors.generic")}</span>
      <span data-testid="many">{tp("format.day", 2)}</span>
      <span data-testid="one">{tp("format.day", 1)}</span>
      <span data-testid="badge">{badgeLabel("no_history")}</span>
      <span data-testid="status">{statusLabel("pending")}</span>
      <span data-testid="date">{formatDate("2024-01-02T12:00:00Z")}</span>
      <span data-testid="number">{formatNumber(1234.5)}</span>
    </div>
  );
}

function renderWithProvider() {
  return render(
    <I18nProvider>
      <LanguageSelector />
      <I18nProbe />
    </I18nProvider>,
  );
}

describe("internationalization state", () => {
  beforeEach(() => {
    setLocale("en");
    window.localStorage.clear();
    document.cookie = "bdr_locale=; path=/; max-age=0";
    document.title = "";
  });

  it("starts in English with an accessible selector when no preference is stored", () => {
    renderWithProvider();

    const selector = screen.getByLabelText("Select language");
    expect(selector).toHaveValue("en");
    expect(screen.getByTestId("subtitle")).toHaveTextContent("Secure coordination portal");
    expect(selector.querySelectorAll("option")).toHaveLength(3);
  });

  it("switches language without reloading, and persists it in storage, cookie, document and title", () => {
    const initialUrl = window.location.href;
    renderWithProvider();

    fireEvent.change(screen.getByLabelText("Select language"), { target: { value: "fr" } });

    expect(window.location.href).toBe(initialUrl);
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("fr");
    expect(document.cookie).toContain("bdr_locale=fr");
    expect(document.documentElement.lang).toBe("fr");
    expect(document.title).toBe("Registre des donneurs de sang");
    expect(screen.getByLabelText("Choisir une langue")).toHaveValue("fr");
    expect(screen.getByTestId("subtitle")).toHaveTextContent("Portail de coordination sécurisé");
    expect(screen.getByTestId("error")).toHaveTextContent(
      "Une erreur est survenue. Veuillez réessayer.",
    );
    expect(screen.getByTestId("badge")).toHaveTextContent("Nouveau donneur");
    expect(screen.getByTestId("status")).toHaveTextContent("En attente");
    expect(screen.getByTestId("many")).toHaveTextContent("2 jours");
    expect(screen.getByTestId("one")).toHaveTextContent("1 jour");
    expect(screen.getByTestId("number").textContent).toMatch(/234,5/);
  });

  it("restores the stored Kinyarwanda preference on a later render", () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "rw");
    const { unmount } = renderWithProvider();
    expect(screen.getByLabelText("Hitamo ururimi")).toHaveValue("rw");

    unmount();
    renderWithProvider();

    expect(screen.getByLabelText("Hitamo ururimi")).toHaveValue("rw");
    expect(document.documentElement.lang).toBe("rw");
    expect(screen.getByTestId("subtitle")).toHaveTextContent("Inzira y'ubufatanye itekanye");
    expect(screen.getByTestId("many")).toHaveTextContent("2 iminsi");
    expect(screen.getByTestId("one")).toHaveTextContent("1 umunsi");
    expect(screen.getByTestId("date").textContent).not.toMatch(/Jan/);
  });

  it("ignores invalid stored values and notifies subscribers of language changes", () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "es");
    const listener = vi.fn();
    const unsubscribe = subscribeLocale(listener);

    renderWithProvider();
    expect(screen.getByLabelText("Select language")).toHaveValue("en");

    act(() => setLocale("rw"));
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});

describe("dictionary fallback and plural selection", () => {
  it("falls back to English when a translated key is missing", () => {
    expect(translate({} as Dictionary, "common.appName")).toBe("Blood Donor Registry");
  });

  it("selects Kinyarwanda and French dictionaries explicitly", () => {
    expect(translateForLocale("rw", "common.donor")).toBe("Umuteranku");
    expect(translateForLocale("fr", "common.donor")).toBe("Donneur");
  });

  it("uses the French singular form for zero as well as one", () => {
    expect(translatePluralForLocale("fr", "donors.found", 0)).toBe("0 donneur trouvé.");
    expect(translatePluralForLocale("fr", "donors.found", 1)).toBe("1 donneur trouvé.");
    expect(translatePluralForLocale("fr", "donors.found", 2)).toBe("2 donneurs trouvés.");
  });

  it("uses the Kinyarwanda plural form for zero and keeps placeholders", () => {
    expect(translatePluralForLocale("rw", "donors.found", 0)).toBe("0 abateranku babonetse.");
    expect(translatePluralForLocale("rw", "donors.found", 1)).toBe("1 umuteranku wabonetse.");
    expect(translatePluralForLocale("rw", "chart.tooltipDonors", 3)).toBe("3 abateranku");
  });
});

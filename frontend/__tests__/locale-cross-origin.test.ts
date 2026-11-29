import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEV_TOKEN_KEY } from "@/lib/constants";

function fetchReturning(status: number, body: unknown) {
  return vi.fn(async (...args: [string, RequestInit]) => {
    void args;
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(body),
    };
  });
}

describe("cross-origin locale communication", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    document.cookie = "bdr_locale=; path=/; max-age=0";
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("uses the stored preference before React hydration, without any API-host cookie", async () => {
    window.localStorage.setItem("bdr_locale", "rw");
    // A cookie written by Vercel is not visible to the Render API origin.
    expect(document.cookie).not.toContain("bdr_locale=rw");

    const locales = await import("@/lib/i18n/locales");
    expect(locales.getLocale()).toBe("rw");

    const { apiRequest } = await import("@/lib/api");
    const fetchMock = fetchReturning(200, { ok: true });
    vi.stubGlobal("fetch", fetchMock);
    await apiRequest("/api/auth/me/", { token: null });

    const [, options] = fetchMock.mock.calls[0]!;
    expect((options.headers as Record<string, string>)["Accept-Language"]).toBe("rw,en;q=0.8");
    expect(document.cookie).not.toContain("bdr_locale=rw");
  });

  it("sends the switched language on authenticated requests even when cookies are blocked", async () => {
    const { setLocale } = await import("@/lib/i18n/locales");
    setLocale("fr");
    document.cookie = "bdr_locale=; path=/; max-age=0";
    expect(document.cookie).not.toContain("bdr_locale=fr");

    const { apiRequest } = await import("@/lib/api");
    const fetchMock = fetchReturning(200, { ok: true });
    vi.stubGlobal("fetch", fetchMock);
    await apiRequest("/api/donors/", { token: "test-access-token" });

    const [, options] = fetchMock.mock.calls[0]!;
    expect((options.headers as Record<string, string>)["Accept-Language"]).toBe("fr,en;q=0.8");
    expect((options.headers as Record<string, string>).Authorization).toBe(
      "Bearer test-access-token",
    );
  });

  it("keeps auth tokens untouched by language changes and logout", async () => {
    const { setLocale, getLocale } = await import("@/lib/i18n/locales");
    window.sessionStorage.setItem(DEV_TOKEN_KEY, "dev-token-value");

    setLocale("fr");
    expect(window.sessionStorage.getItem(DEV_TOKEN_KEY)).toBe("dev-token-value");
    expect(getLocale()).toBe("fr");

    // Simulate logout: discarding the token must not discard the UI preference.
    window.sessionStorage.removeItem(DEV_TOKEN_KEY);
    expect(window.localStorage.getItem("bdr_locale")).toBe("fr");
    expect(getLocale()).toBe("fr");
  });

  it("stores only the locale code in browser storage and language cookies", async () => {
    const { setLocale } = await import("@/lib/i18n/locales");
    setLocale("rw");

    expect(window.localStorage.getItem("bdr_locale")).toBe("rw");
    expect(document.cookie).toContain("bdr_locale=rw");
    expect(document.cookie).not.toMatch(/token|bearer|secret|password/i);
    expect(window.localStorage.getItem(DEV_TOKEN_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(DEV_TOKEN_KEY)).toBeNull();
  });
});

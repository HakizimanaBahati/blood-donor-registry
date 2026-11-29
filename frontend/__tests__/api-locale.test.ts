import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiRequest, ApiError } from "@/lib/api";
import { setLocale } from "@/lib/i18n/locales";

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

describe("API locale propagation", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    setLocale("en");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends English as the default Accept-Language", async () => {
    const fetchMock = fetchReturning(200, { ok: true });
    vi.stubGlobal("fetch", fetchMock);

    await apiRequest("/api/health/", { token: null });

    const [, options] = fetchMock.mock.calls[0]!;
    expect((options.headers as Record<string, string>)["Accept-Language"]).toBe("en");
  });

  it("sends the selected locale with English fallback", async () => {
    setLocale("fr");
    const fetchMock = fetchReturning(200, { ok: true });
    vi.stubGlobal("fetch", fetchMock);

    await apiRequest("/api/health/", { token: null });

    const [, options] = fetchMock.mock.calls[0]!;
    expect((options.headers as Record<string, string>)["Accept-Language"]).toBe("fr,en;q=0.8");
  });

  it("localizes client-side error fallbacks after a language switch", async () => {
    setLocale("rw");
    vi.stubGlobal("fetch", fetchReturning(401, {}));

    try {
      await apiRequest("/api/profile/", { token: null });
      throw new Error("Expected apiRequest to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).message).toBe(
        "Sesiya yawe yagiye igihe. Ongera winjira.",
      );
    }
  });
});

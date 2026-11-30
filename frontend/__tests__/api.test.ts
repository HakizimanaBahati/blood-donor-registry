import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  apiRequest,
  apiUrl,
  ApiError,
  isIneligibleDonorError,
  resolveApiBaseUrl,
} from "@/lib/api";

describe("API client", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("builds a base URL without duplicate slashes", () => {
    expect(apiUrl("/api/donors/")).toBe("http://127.0.0.1:8000/api/donors/");
    expect(apiUrl("api/health")).toBe("http://127.0.0.1:8000/api/health");
  });

  describe("production API base URL validation", () => {
    const renderUrl = "https://blood-donor-registry-pkel.onrender.com";

    it("requires an explicit HTTPS URL in production", () => {
      expect(() => resolveApiBaseUrl({ nodeEnv: "production" })).toThrow(
        /NEXT_PUBLIC_API_BASE_URL/,
      );
      expect(() => resolveApiBaseUrl({ apiBaseUrl: " ", nodeEnv: "production" })).toThrow(
        /NEXT_PUBLIC_API_BASE_URL/,
      );
    });

    it("rejects insecure, loopback and placeholder production URLs", () => {
      for (const apiBaseUrl of [
        "http://127.0.0.1:8000",
        "http://blood-donor-registry-pkel.onrender.com",
        "https://localhost:8000",
        "https://REPLACE_ME.onrender.com",
        "https://<render-host>",
      ]) {
        expect(() => resolveApiBaseUrl({ apiBaseUrl, nodeEnv: "production" })).toThrow(
          /NEXT_PUBLIC_API_BASE_URL/,
        );
      }
    });

    it("accepts a valid HTTPS Render URL and normalizes trailing slashes", () => {
      expect(resolveApiBaseUrl({ apiBaseUrl: `${renderUrl}///`, nodeEnv: "production" })).toBe(
        renderUrl,
      );
    });

    it("keeps the local fallback for non-production builds", () => {
      expect(resolveApiBaseUrl({ nodeEnv: "test" })).toBe("http://127.0.0.1:8000");
      expect(resolveApiBaseUrl({ apiBaseUrl: "http://localhost:3001", nodeEnv: "development" })).toBe(
        "http://localhost:3001",
      );
    });
  });

  it("sends the bearer token and JSON body", async () => {
    const fetchMock = vi.fn(async (url: string, options: RequestInit) => {
      void url;
      void options;
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: "created" }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await apiRequest<{ id: string }>("/api/requests/", {
      method: "POST",
      token: "signed-jwt",
      body: { units: 2 },
    });

    expect(result).toEqual({ id: "created" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0]!;
    expect(url).toBe(apiUrl("/api/requests/"));
    expect((options.headers as Record<string, string>).Authorization).toBe("Bearer signed-jwt");
    expect(options.body).toBe('{"units":2}');
  });

  it("reports a CORS/network fetch failure as a connectivity error, not a credential error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    try {
      await apiRequest("/api/auth/me/", { token: "signed-jwt" });
      throw new Error("Expected apiRequest to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(0);
      expect((error as ApiError).message).toBe(
        "Cannot reach the API. Check that the Django server is running.",
      );
      expect((error as ApiError).message).not.toMatch(/email|password/i);
    }
  });

  it("surfaces the server's ineligible-donor message and code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 400,
        text: async () =>
          JSON.stringify({
            error: {
              code: "ineligible_donor",
              message: "This donor is not eligible to donate yet.",
              details: { message: "Please wait 80 more days.", days_until_eligible: 80 },
            },
          }),
      })),
    );

    try {
      await apiRequest("/api/requests/", { method: "POST" });
      throw new Error("Expected apiRequest to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect(isIneligibleDonorError(error)).toBe(true);
      expect((error as ApiError).status).toBe(400);
      expect((error as ApiError).message).toBe("Please wait 80 more days.");
      expect((error as ApiError).code).toBe("ineligible_donor");
    }
  });
});

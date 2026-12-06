import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveSupabaseConfiguration } from "@/lib/supabase-config";
import { isDevLoginEnabled } from "@/lib/supabase";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolveSupabaseConfiguration", () => {
  it("fails clearly in production when required public settings are missing", () => {
    expect(() => resolveSupabaseConfiguration({}, true)).toThrow(
      /NEXT_PUBLIC_SUPABASE_URL.*NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.*NEXT_PUBLIC_SUPABASE_ANON_KEY/,
    );
  });

  it("uses the publishable key when both supported public keys are supplied", () => {
    expect(
      resolveSupabaseConfiguration(
        {
          url: "https://registry.supabase.co",
          publishableKey: "sb_publishable_public-key",
          anonKey: "legacy-public-anon-key",
        },
        true,
      ),
    ).toEqual({ url: "https://registry.supabase.co", key: "sb_publishable_public-key" });
  });

  it.each([
    ["a local URL", "http://localhost:54321", "sb_publishable_public-key"],
    ["the local placeholder key", "https://registry.supabase.co", "local-anon-key-placeholder"],
    ["a service-role key", "https://registry.supabase.co", "sb_secret_do-not-use"],
    ["an example key", "https://registry.supabase.co", "REPLACE_WITH_PUBLIC_KEY"],
  ])("rejects %s in production", (_description, url, key) => {
    expect(() => resolveSupabaseConfiguration({ url, publishableKey: key }, true)).toThrow(
      /Supabase authentication is not configured for this production build/,
    );
  });

  it("keeps the caller's local development fallbacks available", () => {
    expect(resolveSupabaseConfiguration({}, false)).toBeNull();
  });

  it("never enables demo login in production even when its flag is true", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_ALLOW_DEV_LOGIN", "true");

    expect(isDevLoginEnabled()).toBe(false);
  });
});

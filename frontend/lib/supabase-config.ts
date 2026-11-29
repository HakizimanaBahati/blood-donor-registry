export interface SupabaseEnvironment {
  url?: string;
  publishableKey?: string;
  anonKey?: string;
}

export interface SupabaseConfiguration {
  url: string;
  key: string;
}

const PRODUCTION_CONFIG_ERROR =
  "Supabase authentication is not configured for this production build. Set NEXT_PUBLIC_SUPABASE_URL and either NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY or NEXT_PUBLIC_SUPABASE_ANON_KEY in the Vercel Production environment, then rebuild.";

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "localhost" || normalized === "::1" || normalized === "127.0.0.1";
}

function isServiceRoleKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;

  const payloadPart = key.split(".")[1];
  if (!payloadPart) return false;

  try {
    const base64 = payloadPart.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload = JSON.parse(atob(padded)) as { role?: unknown };
    return payload.role === "service_role";
  } catch {
    return false;
  }
}

export function resolveSupabaseConfiguration(
  environment: SupabaseEnvironment,
  isProduction: boolean,
): SupabaseConfiguration | null {
  const url = environment.url?.trim();
  const key = environment.publishableKey?.trim() || environment.anonKey?.trim();

  if (!isProduction && (!url || !key)) return null;
  if (!url || !key) throw new Error(PRODUCTION_CONFIG_ERROR);

  if (isProduction) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new Error(PRODUCTION_CONFIG_ERROR);
    }

    if (
      parsedUrl.protocol !== "https:" ||
      isLoopbackHost(parsedUrl.hostname) ||
      parsedUrl.hostname === "example.supabase.co" ||
      (key.startsWith("local-") && key.endsWith("-placeholder")) ||
      /^replace/i.test(key) ||
      isServiceRoleKey(key)
    ) {
      throw new Error(PRODUCTION_CONFIG_ERROR);
    }
  }

  return { url, key };
}

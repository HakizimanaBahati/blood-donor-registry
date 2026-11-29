import type { Role } from "@/types";

export function dashboardPath(role: Role | null | undefined): string {
  return role === "admin" ? "/admin/dashboard" : "/hospital/dashboard";
}

export function postLoginPath(next: string | null, role: Role): string {
  const fallback = dashboardPath(role);
  if (!next || !next.startsWith("/") || next.startsWith("//")) return fallback;

  const pathname = next.split(/[?#]/, 1)[0];
  const adminOnlyPath =
    pathname === "/admin" || pathname.startsWith("/admin/") || pathname === "/donors/new";
  const hospitalOnlyPath = pathname === "/hospital" || pathname.startsWith("/hospital/");

  if (adminOnlyPath && role !== "admin") return fallback;
  if (hospitalOnlyPath && role !== "hospital") return fallback;
  return next;
}

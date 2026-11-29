"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";

import { useAuth } from "@/components/AuthProvider";
import { useI18n } from "@/components/I18nProvider";
import { AccessDeniedState, LoadingState } from "@/components/StateViews";
import type { Role } from "@/types";

export function ProtectedRoute({
  children,
  allowedRoles,
}: {
  children: ReactNode;
  allowedRoles?: Role[];
}) {
  const { profile, status } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === "unauthenticated") {
      const next = encodeURIComponent(pathname || "/");
      router.replace(`/login?next=${next}`);
    }
    if (status === "recovery") {
      router.replace("/auth/reset-password");
    }
  }, [status, pathname, router]);

  if (status === "loading") return <LoadingState label={t("login.checkingSession")} />;
  if (status === "unauthenticated") return <LoadingState label={t("auth.redirectingSignIn")} />;
  if (status === "recovery") return <LoadingState label={t("auth.redirectingReset")} />;
  if (!profile) return <AccessDeniedState />;
  if (allowedRoles && !allowedRoles.includes(profile.role)) return <AccessDeniedState />;

  return <>{children}</>;
}

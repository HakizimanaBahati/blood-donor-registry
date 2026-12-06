"use client";

import Image from "next/image";
import { LogOut } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { AssistantChat } from "@/components/AssistantChat";
import { BrandMark } from "@/components/BrandMark";
import { useAuth } from "@/components/AuthProvider";
import { LanguageSelector } from "@/components/LanguageSelector";
import { useI18n } from "@/components/I18nProvider";
import { initials } from "@/lib/format";
import { signedAvatarUrl } from "@/lib/profile-image";
import type { TranslationKey } from "@/lib/i18n";
import type { Role } from "@/types";

interface NavItem {
  href: string;
  labelKey: TranslationKey;
}

const SHARED: NavItem[] = [
  { href: "/donors", labelKey: "nav.donors" },
  { href: "/requests", labelKey: "nav.requests" },
  { href: "/analytics", labelKey: "nav.analytics" },
  { href: "/profile", labelKey: "nav.profile" },
];

const NAV: Record<Role, NavItem[]> = {
  admin: [
    { href: "/admin/dashboard", labelKey: "nav.overview" },
    ...SHARED,
    { href: "/hospitals", labelKey: "nav.hospitals" },
    { href: "/admin/users", labelKey: "nav.users" },
  ],
  hospital: [
    { href: "/hospital/dashboard", labelKey: "nav.overview" },
    { href: "/requests/new", labelKey: "nav.newRequest" },
    ...SHARED,
  ],
};

export function AppShell({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { profile, signOut } = useAuth();
  const { t } = useI18n();
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const pathname = usePathname();
  const router = useRouter();
  const items = profile ? NAV[profile.role] : [];
  const roleLabel =
    profile?.role === "admin"
      ? t("common.admin")
      : profile?.role === "hospital"
        ? t("common.hospital")
        : "—";

  useEffect(() => {
    let active = true;
    if (!profile?.avatar_path) {
      setAvatarUrl(null);
      return () => {
        active = false;
      };
    }
    signedAvatarUrl(profile.avatar_path, profile.updated_at)
      .then((url) => {
        if (active) setAvatarUrl(url);
      })
      .catch(() => {
        if (active) setAvatarUrl(null);
      });
    return () => {
      active = false;
    };
  }, [profile?.avatar_path, profile?.updated_at]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link href={profile?.role === "admin" ? "/admin/dashboard" : "/hospital/dashboard"} className="flex items-center gap-2">
            <BrandMark size={40} className="rounded-xl" />
            <span>
              <span className="block text-sm font-bold leading-tight">{t("common.appName")}</span>
              <span className="block text-xs text-slate-500">{t("common.tagline")}</span>
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <LanguageSelector compact />
            <div className="hidden text-right sm:block">
              <p className="text-sm font-semibold">{profile?.full_name ?? t("common.signedIn")}</p>
              <p className="text-xs text-slate-500">{roleLabel}</p>
            </div>
            {avatarUrl ? (
              <Image
                src={avatarUrl}
                alt={`${profile?.full_name ?? t("common.user")} profile`}
                width={36}
                height={36}
                unoptimized
                className="h-9 w-9 rounded-full object-cover"
              />
            ) : (
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">
                {initials(profile?.full_name ?? t("common.user"))}
              </span>
            )}
            <button
              type="button"
              onClick={async () => {
                await signOut();
                router.replace("/login");
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t("common.signOut")}</span>
            </button>
          </div>
        </div>
      </header>

      <nav className="border-b border-slate-200 bg-white" aria-label={t("nav.mainNavigation")}>
        <div className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 sm:px-6">
          {items.map((item) => {
            const active = pathname === item.href || (item.href !== "/donors" && pathname.startsWith(`${item.href}/`));
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium transition ${
                  active
                    ? "border-rose-600 text-rose-700"
                    : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900"
                }`}
              >
                {t(item.labelKey)}
              </Link>
            );
          })}
        </div>
      </nav>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
            {description ? <p className="mt-1 max-w-2xl text-sm text-slate-600">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
        </div>
        {children}
      </main>

      <footer className="border-t border-slate-200 py-6 text-center text-xs text-slate-400">
        {t("appShell.footer")}
      </footer>
      <AssistantChat />
    </div>
  );
}

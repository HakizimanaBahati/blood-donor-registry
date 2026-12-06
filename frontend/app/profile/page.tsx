"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { useI18n } from "@/components/I18nProvider";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { initials } from "@/lib/format";
import { dashboardPath } from "@/lib/navigation";
import type { TranslationKey } from "@/lib/i18n";
import type { AccountStatus } from "@/types";

const STATUS_LABELS: Record<AccountStatus, TranslationKey> = {
  pending: "accountStatus.pending",
  approved: "accountStatus.approved",
  active: "accountStatus.active",
  rejected: "accountStatus.rejected",
  suspended: "accountStatus.suspended",
};

function ProfileContent() {
  const { profile, signOut } = useAuth();
  const { t } = useI18n();
  const router = useRouter();

  if (!profile) return null;

  const roleLabel =
    profile.role === "admin" ? t("common.admin") : profile.role === "hospital" ? t("common.hospital") : profile.role;

  return (
    <AppShell title={t("profile.title")} description={t("profile.description")}>
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-2">
          <div className="flex items-center gap-4">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-100 text-lg font-bold text-rose-700">
              {initials(profile.full_name)}
            </span>
            <div>
              <h2 className="text-xl font-bold">{profile.full_name}</h2>
              <p className="text-sm text-slate-500">
                {roleLabel} {t("profile.account")}
              </p>
            </div>
          </div>

          <dl className="mt-6 divide-y divide-slate-100 border-t border-slate-100">
            <div className="flex flex-wrap justify-between gap-2 py-3 text-sm">
              <dt className="text-slate-500">{t("profile.profileId")}</dt>
              <dd className="font-mono text-xs text-slate-700">{profile.id}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2 py-3 text-sm">
              <dt className="text-slate-500">{t("profile.role")}</dt>
              <dd className="font-semibold">{roleLabel}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2 py-3 text-sm">
              <dt className="text-slate-500">{t("common.status")}</dt>
              <dd>
                <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                  {profile.status ? t(STATUS_LABELS[profile.status]) : t("common.notRecorded")}
                </span>
              </dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2 py-3 text-sm">
              <dt className="text-slate-500">{t("profile.hospitalId")}</dt>
              <dd className="font-mono text-xs text-slate-700">
                {profile.hospital_id ?? t("common.notApplicable")}
              </dd>
            </div>
          </dl>

          <div className="mt-6 flex flex-wrap gap-2">
            <Link
              href={dashboardPath(profile.role)}
              className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700"
            >
              {t("common.goToDashboard")}
            </Link>
            <button
              type="button"
              onClick={async () => {
                await signOut();
                router.replace("/login");
              }}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              {t("common.signOut")}
            </button>
          </div>
        </section>

        <aside className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            {t("profile.permissionsTitle")}
          </h2>
          <ul className="mt-4 space-y-3 text-sm leading-relaxed text-slate-600">
            <li>{t("profile.permission1")}</li>
            <li>{t("profile.permission2")}</li>
            <li>{t("profile.permission3")}</li>
            <li>{t("profile.permission4")}</li>
          </ul>
        </aside>
      </div>
    </AppShell>
  );
}

export default function ProfilePage() {
  return (
    <ProtectedRoute>
      <ProfileContent />
    </ProtectedRoute>
  );
}

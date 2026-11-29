"use client";

import Link from "next/link";

import { AppShell } from "@/components/AppShell";
import { BloodTypeChart } from "@/components/BloodTypeChart";
import { useI18n } from "@/components/I18nProvider";
import { ErrorState, LoadingState } from "@/components/StateViews";
import { RequestTable } from "@/components/RequestTable";
import { useAsync } from "@/hooks/useAsync";
import { getDashboardSummary, getDonorsPerBloodType } from "@/services/analytics";
import type { Role } from "@/types";

function StatCard({ label, value, hint }: { label: string; value: number; hint?: string }) {
  const { formatNumber } = useI18n();
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-3xl font-bold text-slate-900">{formatNumber(value)}</p>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

export function DashboardView({ role }: { role: Role }) {
  const { t } = useI18n();
  const data = useAsync(
    async (signal) => {
      const [summary, counts] = await Promise.all([
        getDashboardSummary(signal),
        getDonorsPerBloodType(signal),
      ]);
      return { summary, counts };
    },
    [],
  );

  const isAdmin = role === "admin";

  return (
    <AppShell
      title={isAdmin ? t("dashboard.adminTitle") : t("dashboard.hospitalTitle")}
      description={isAdmin ? t("dashboard.adminDescription") : t("dashboard.hospitalDescription")}
      actions={
        <>
          <Link
            href="/requests/new"
            className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700"
          >
            {t("dashboard.newRequest")}
          </Link>
          <Link
            href="/donors"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
          >
            {t("dashboard.browseDonors")}
          </Link>
          {isAdmin ? (
            <Link
              href="/donors/new"
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              {t("dashboard.addDonor")}
            </Link>
          ) : null}
        </>
      }
    >
      {data.loading ? <LoadingState label={t("dashboard.loading")} /> : null}
      {data.error ? <ErrorState message={data.error} onRetry={data.reload} /> : null}

      {data.data ? (
        <div className="space-y-6">
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label={t("dashboard.totalDonors")} value={data.data.summary.total_donors} />
            <StatCard
              label={t("dashboard.eligibleDonors")}
              value={data.data.summary.eligible_donors}
              hint={t("common.serverRuleHint")}
            />
            <StatCard label={t("dashboard.ineligibleDonors")} value={data.data.summary.ineligible_donors} />
            <StatCard
              label={isAdmin ? t("dashboard.requests") : t("dashboard.yourRequests")}
              value={data.data.summary.total_requests}
            />
          </section>

          {isAdmin ? (
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label={t("dashboard.hospitals")} value={data.data.summary.total_hospitals} />
            </section>
          ) : null}

          <section className="grid gap-6 lg:grid-cols-5">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-3">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold">{t("dashboard.donorsByType")}</h2>
                  <p className="text-xs text-slate-500">{t("dashboard.countsFromDb")}</p>
                </div>
                <Link href="/analytics" className="text-sm font-semibold text-rose-600 hover:underline">
                  {t("dashboard.detailsArrow")}
                </Link>
              </div>
              <BloodTypeChart data={data.data.counts} />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
              <h2 className="text-base font-semibold">{t("dashboard.quickActions")}</h2>
              <ul className="mt-3 space-y-2 text-sm">
                <li>
                  <Link href="/requests/new" className="text-rose-700 hover:underline">
                    {t("dashboard.createRequestLink")}
                  </Link>
                </li>
                <li>
                  <Link href="/donors?eligible=true" className="text-rose-700 hover:underline">
                    {t("dashboard.findEligible")}
                  </Link>
                </li>
                <li>
                  <Link href="/requests" className="text-rose-700 hover:underline">
                    {t("dashboard.reviewHistory")}
                  </Link>
                </li>
                {isAdmin ? (
                  <li>
                    <Link href="/hospitals" className="text-rose-700 hover:underline">
                      {t("dashboard.manageHospitals")}
                    </Link>
                  </li>
                ) : null}
              </ul>
              <p className="mt-5 rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-500">
                {t("dashboard.apiReCheck")}
              </p>
            </div>
          </section>

          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold">{t("dashboard.recentRequests")}</h2>
              <Link href="/requests" className="text-sm font-semibold text-rose-600 hover:underline">
                {t("dashboard.viewAllArrow")}
              </Link>
            </div>
            {data.data.summary.recent_requests.length ? (
              <RequestTable requests={data.data.summary.recent_requests} />
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                {t("dashboard.noRequestsYet")}
              </div>
            )}
          </section>
        </div>
      ) : null}
    </AppShell>
  );
}

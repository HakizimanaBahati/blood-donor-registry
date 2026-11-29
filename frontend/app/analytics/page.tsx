"use client";

import { AppShell } from "@/components/AppShell";
import { BloodTypeChart } from "@/components/BloodTypeChart";
import { useI18n } from "@/components/I18nProvider";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { ErrorState, LoadingState } from "@/components/StateViews";
import { useAsync } from "@/hooks/useAsync";
import { BLOOD_TYPES } from "@/lib/constants";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { getDashboardSummary, getDonorsPerBloodType } from "@/services/analytics";

function AnalyticsContent() {
  const { t, locale, formatNumber } = useI18n();
  const percentFormatter = new Intl.NumberFormat(LOCALE_TAGS[locale], {
    style: "percent",
    maximumFractionDigits: 0,
  });
  const result = useAsync(
    async (signal) => {
      const [counts, summary] = await Promise.all([
        getDonorsPerBloodType(signal),
        getDashboardSummary(signal),
      ]);
      return { counts, summary };
    },
    [],
  );

  const data = result.data;
  const total = data
    ? BLOOD_TYPES.reduce((sum, type) => sum + (data.counts[type] ?? 0), 0)
    : 0;

  return (
    <AppShell title={t("analytics.title")} description={t("analytics.description")}>
      {result.loading ? <LoadingState label={t("analytics.loading")} /> : null}
      {result.error ? <ErrorState message={result.error} onRetry={result.reload} /> : null}

      {data ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-3">
            <h2 className="text-base font-semibold">{t("analytics.donorsByType")}</h2>
            <p className="text-xs text-slate-500">{t("analytics.allTypesNote")}</p>
            <div className="mt-4">
              <BloodTypeChart data={data.counts} />
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
            <h2 className="text-base font-semibold">{t("analytics.breakdown")}</h2>
            <table className="mt-4 w-full text-sm">
              <thead className="text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="pb-2">{t("analytics.type")}</th>
                  <th className="pb-2 text-right">{t("analytics.donors")}</th>
                  <th className="pb-2 text-right">{t("analytics.share")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {BLOOD_TYPES.map((type) => {
                  const count = data.counts[type] ?? 0;
                  return (
                    <tr key={type}>
                      <td className="py-2 font-semibold text-rose-700">{type}</td>
                      <td className="py-2 text-right">{formatNumber(count)}</td>
                      <td className="py-2 text-right text-slate-500">
                        {total ? percentFormatter.format(count / total) : percentFormatter.format(0)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          <section className="grid gap-4 sm:grid-cols-3 lg:col-span-5">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs uppercase text-slate-500">{t("analytics.eligibleDonors")}</p>
              <p className="mt-2 text-2xl font-bold">{formatNumber(data.summary.eligible_donors)}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs uppercase text-slate-500">{t("analytics.ineligibleDonors")}</p>
              <p className="mt-2 text-2xl font-bold">{formatNumber(data.summary.ineligible_donors)}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs uppercase text-slate-500">{t("analytics.requestsInScope")}</p>
              <p className="mt-2 text-2xl font-bold">{formatNumber(data.summary.total_requests)}</p>
            </div>
          </section>
        </div>
      ) : null}
    </AppShell>
  );
}

export default function AnalyticsPage() {
  return (
    <ProtectedRoute>
      <AnalyticsContent />
    </ProtectedRoute>
  );
}

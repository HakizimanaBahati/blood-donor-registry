"use client";

import Link from "next/link";

import { EligibilityBadge } from "@/components/EligibilityBadge";
import { useI18n } from "@/components/I18nProvider";
import type { Donor } from "@/types";

export function DonorTable({ donors }: { donors: Donor[] }) {
  const { t, formatDate } = useI18n();

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="min-w-full divide-y divide-slate-200 text-sm" aria-label={t("table.donorTableAria")}>
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-4 py-3">{t("table.donor")}</th>
            <th className="px-4 py-3">{t("table.bloodType")}</th>
            <th className="px-4 py-3">{t("table.lastDonation")}</th>
            <th className="px-4 py-3">{t("table.eligibility")}</th>
            <th className="px-4 py-3">{t("table.phone")}</th>
            <th className="px-4 py-3 text-right">{t("table.details")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {donors.map((donor) => (
            <tr key={donor.id} className="transition hover:bg-slate-50/70">
              <td className="px-4 py-3 font-medium text-slate-900">{donor.name}</td>
              <td className="px-4 py-3">
                <span className="rounded-md bg-rose-50 px-2 py-1 font-semibold text-rose-700">
                  {donor.blood_type}
                </span>
              </td>
              <td className="px-4 py-3 text-slate-600">{formatDate(donor.last_donation)}</td>
              <td className="px-4 py-3">
                <div className="flex flex-col items-start gap-1">
                  <EligibilityBadge badge={donor.eligibility_badge} compact />
                  <span className="text-xs text-slate-500">{donor.eligibility_message}</span>
                </div>
              </td>
              <td className="px-4 py-3 text-slate-600">
                {donor.phone ?? (
                  <span className="text-xs italic text-slate-400">{t("table.eligibleOnly")}</span>
                )}
              </td>
              <td className="px-4 py-3 text-right">
                <Link
                  href={`/donors/${donor.id}`}
                  className="text-sm font-semibold text-rose-600 hover:text-rose-800 hover:underline"
                >
                  {t("table.viewArrow")}
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

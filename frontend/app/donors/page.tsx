"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";

import { AppShell } from "@/components/AppShell";
import { DonorTable } from "@/components/DonorTable";
import { Pagination } from "@/components/Pagination";
import { useAuth } from "@/components/AuthProvider";
import { useI18n } from "@/components/I18nProvider";
import { EmptyState, ErrorState, LoadingState } from "@/components/StateViews";
import { useAsync } from "@/hooks/useAsync";
import { BLOOD_TYPES } from "@/lib/constants";
import type { TranslationKey } from "@/lib/i18n";
import { listDonors } from "@/services/donors";

const PAGE_SIZE = 10;

const ORDERING_OPTIONS: { value: string; label: TranslationKey }[] = [
  { value: "name", label: "donors.sortNameAsc" },
  { value: "-name", label: "donors.sortNameDesc" },
  { value: "blood_type", label: "donors.sortBloodType" },
  { value: "-eligibility", label: "donors.sortEligibleFirst" },
  { value: "eligibility", label: "donors.sortIneligibleFirst" },
  { value: "-last_donation", label: "donors.sortRecentDonation" },
  { value: "-created_at", label: "donors.sortNewlyRegistered" },
];

function DonorsContent() {
  const searchParams = useSearchParams();
  const { profile } = useAuth();
  const { t, formatNumber } = useI18n();
  const isAdmin = profile?.role === "admin";

  const initialEligible = searchParams.get("eligible");
  const [searchInput, setSearchInput] = useState(searchParams.get("search") ?? "");
  const [search, setSearch] = useState(searchParams.get("search") ?? "");
  const [bloodType, setBloodType] = useState(searchParams.get("blood_type") ?? "");
  const [eligible, setEligible] = useState<boolean | null>(
    initialEligible === "true" ? true : initialEligible === "false" ? false : null,
  );
  const [ordering, setOrdering] = useState("name");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [search, bloodType, eligible, ordering]);

  const query = useMemo(
    () => ({ page, pageSize: PAGE_SIZE, search, bloodType, eligible, ordering }),
    [page, search, bloodType, eligible, ordering],
  );

  const result = useAsync((signal) => listDonors(query, signal), [query]);

  const pageCount = result.data ? Math.ceil(result.data.count / PAGE_SIZE) : 1;
  const hasFilters = Boolean(search || bloodType || eligible !== null);

  return (
    <AppShell
      title={t("donors.title")}
      description={t("donors.description")}
      actions={
        isAdmin ? (
          <Link
            href="/donors/new"
            className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700"
          >
            {t("donors.addDonor")}
          </Link>
        ) : null
      }
    >
      <section className="mb-6 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="grid gap-3 md:grid-cols-4">
          <div className="md:col-span-2">
            <label htmlFor="donor-search" className="block text-xs font-semibold text-slate-600">
              {isAdmin ? t("donors.searchNameOrPhone") : t("donors.searchName")}
            </label>
            <input
              id="donor-search"
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder={t("donors.searchPlaceholder")}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="blood-type" className="block text-xs font-semibold text-slate-600">
              {t("donors.bloodType")}
            </label>
            <select
              id="blood-type"
              value={bloodType}
              onChange={(event) => setBloodType(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">{t("common.allTypes")}</option>
              {BLOOD_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="eligible" className="block text-xs font-semibold text-slate-600">
              {t("donors.eligibility")}
            </label>
            <select
              id="eligible"
              value={eligible === null ? "" : eligible ? "true" : "false"}
              onChange={(event) =>
                setEligible(event.target.value === "" ? null : event.target.value === "true")
              }
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">{t("common.any")}</option>
              <option value="true">{t("donors.eligibleOnly")}</option>
              <option value="false">{t("donors.notEligible")}</option>
            </select>
          </div>
          <div className="md:col-span-1">
            <label htmlFor="ordering" className="block text-xs font-semibold text-slate-600">
              {t("donors.sortBy")}
            </label>
            <select
              id="ordering"
              value={ordering}
              onChange={(event) => setOrdering(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {ORDERING_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.label)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {result.loading ? <LoadingState label={t("donors.loading")} /> : null}
      {result.error ? <ErrorState message={result.error} onRetry={result.reload} /> : null}

      {!result.loading && !result.error && result.data ? (
        <div className="space-y-5">
          <p className="text-sm text-slate-500">
            {hasFilters
              ? t(result.data.count === 1 ? "donors.foundFilteredOne" : "donors.foundFilteredOther", {
                  count: formatNumber(result.data.count),
                })
              : t(result.data.count === 1 ? "donors.foundOne" : "donors.foundOther", {
                  count: formatNumber(result.data.count),
                })}
            .
          </p>
          {result.data.results.length ? (
            <DonorTable donors={result.data.results} />
          ) : (
            <EmptyState
              title={t("donors.emptyTitle")}
              description={t("donors.emptyDescription")}
            />
          )}
          <Pagination
            page={page}
            pageCount={pageCount}
            total={result.data.count}
            onChange={setPage}
          />
        </div>
      ) : null}
    </AppShell>
  );
}

export default function DonorsPage() {
  const { t } = useI18n();
  return (
    <Suspense fallback={<LoadingState label={t("donors.loadingPage")} />}>
      <DonorsContent />
    </Suspense>
  );
}

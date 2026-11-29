"use client";

import Link from "next/link";
import { useState } from "react";

import { AppShell } from "@/components/AppShell";
import { useI18n } from "@/components/I18nProvider";
import { Pagination } from "@/components/Pagination";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { EmptyState, ErrorState, LoadingState } from "@/components/StateViews";
import { RequestTable } from "@/components/RequestTable";
import { useAsync } from "@/hooks/useAsync";
import { listRequests } from "@/services/requests";

const PAGE_SIZE = 10;

function RequestsContent() {
  const { t, formatNumber } = useI18n();
  const [page, setPage] = useState(1);
  const result = useAsync((signal) => listRequests({ page, pageSize: PAGE_SIZE }, signal), [page]);
  const pageCount = result.data ? Math.ceil(result.data.count / PAGE_SIZE) : 1;

  return (
    <AppShell
      title={t("requests.title")}
      description={t("requests.description")}
      actions={
        <Link
          href="/requests/new"
          className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700"
        >
          {t("requests.newRequest")}
        </Link>
      }
    >
      {result.loading ? <LoadingState label={t("requests.loading")} /> : null}
      {result.error ? <ErrorState message={result.error} onRetry={result.reload} /> : null}

      {!result.loading && !result.error && result.data ? (
        <div className="space-y-5">
          <p className="text-sm text-slate-500">
            {t(result.data.count === 1 ? "requests.foundOne" : "requests.foundOther", {
              count: formatNumber(result.data.count),
            })}
          </p>
          {result.data.results.length ? (
            <RequestTable requests={result.data.results} />
          ) : (
            <EmptyState
              title={t("requests.emptyTitle")}
              description={t("requests.emptyDescription")}
              action={
                <Link
                  href="/requests/new"
                  className="inline-block rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700"
                >
                  {t("requests.newRequest")}
                </Link>
              }
            />
          )}
          <Pagination page={page} pageCount={pageCount} total={result.data.count} onChange={setPage} />
        </div>
      ) : null}
    </AppShell>
  );
}

export default function RequestsPage() {
  return (
    <ProtectedRoute>
      <RequestsContent />
    </ProtectedRoute>
  );
}

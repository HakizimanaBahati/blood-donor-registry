"use client";

import { useI18n } from "@/components/I18nProvider";

export function Pagination({
  page,
  pageCount,
  total,
  onChange,
}: {
  page: number;
  pageCount: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const { t, formatNumber } = useI18n();
  if (total === 0) return null;

  const lastPage = Math.max(pageCount, 1);

  return (
    <nav className="flex flex-wrap items-center justify-between gap-3" aria-label={t("pagination.aria")}>
      <p className="text-sm text-slate-500">
        {t("pagination.page", {
          page: formatNumber(page),
          pageCount: formatNumber(lastPage),
          total: formatNumber(total),
        })}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onChange(page - 1)}
          disabled={page <= 1}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 hover:enabled:bg-slate-50"
        >
          {t("pagination.previous")}
        </button>
        <button
          type="button"
          onClick={() => onChange(page + 1)}
          disabled={page >= pageCount}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 hover:enabled:bg-slate-50"
        >
          {t("pagination.next")}
        </button>
      </div>
    </nav>
  );
}

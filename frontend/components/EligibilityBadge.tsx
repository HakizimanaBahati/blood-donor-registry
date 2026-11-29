"use client";

import { useI18n } from "@/components/I18nProvider";
import { badgeClasses } from "@/lib/format";
import type { EligibilityBadgeValue } from "@/lib/constants";

export function EligibilityBadge({
  badge,
  compact = false,
}: {
  badge: EligibilityBadgeValue;
  compact?: boolean;
}) {
  const { t, badgeLabel } = useI18n();
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${badgeClasses(badge)}`}
      title={t("badges.title")}
    >
      {badgeLabel(badge)}
      {compact ? null : <span className="sr-only"> {t("badges.serverVerified")}</span>}
    </span>
  );
}

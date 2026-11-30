"use client";

import { Droplets, MailCheck } from "lucide-react";
import Link from "next/link";

import { LanguageSelector } from "@/components/LanguageSelector";
import { useI18n } from "@/components/I18nProvider";

export default function RegistrationSubmittedPage() {
  const { t } = useI18n();

  return (
    <main className="relative flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 via-white to-rose-50 px-4 py-10">
      <div className="absolute right-4 top-4">
        <LanguageSelector />
      </div>
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-600 text-white shadow-lg shadow-rose-200">
            <Droplets className="h-6 w-6" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-xl font-bold">{t("common.appName")}</h1>
            <p className="text-xs text-slate-500">{t("login.portalSubtitle")}</p>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <MailCheck className="h-9 w-9 text-emerald-600" aria-hidden="true" />
          <h2 className="mt-4 text-lg font-semibold">{t("registration.successTitle")}</h2>
          <p className="mt-2 text-sm text-slate-600">{t("registration.successDescription")}</p>
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            {t("registration.successHint")}
          </p>
          <Link
            href="/login"
            className="mt-6 inline-flex w-full items-center justify-center rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-700"
          >
            {t("registration.goToSignIn")}
          </Link>
        </div>
      </div>
    </main>
  );
}

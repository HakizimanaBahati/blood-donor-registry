"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { useAuth } from "@/components/AuthProvider";
import { useI18n } from "@/components/I18nProvider";
import { LanguageSelector } from "@/components/LanguageSelector";
import { LoadingState } from "@/components/StateViews";
import type { TranslationKey } from "@/lib/i18n";
import { supabase } from "@/lib/supabase";

function safeCallbackMessage(errorCode: string | null, errorDescription: string | null): TranslationKey {
  if (errorCode === "otp_expired") return "auth.expiredLink";
  if (errorCode === "access_denied" || errorDescription) return "auth.unusableLink";
  return "auth.genericLinkError";
}

function AuthCallbackContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { status, markRecovery } = useAuth();
  const { t } = useI18n();
  const [message, setMessage] = useState<TranslationKey | null>(null);

  useEffect(() => {
    let active = true;

    async function handleCallback() {
      const error = searchParams.get("error");
      const errorCode = searchParams.get("error_code");
      const errorDescription = searchParams.get("error_description");
      if (error || errorCode || errorDescription) {
        if (active) setMessage(safeCallbackMessage(errorCode, errorDescription));
        return;
      }

      const code = searchParams.get("code");
      if (code) {
        const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
        if (!active) return;
        if (exchangeError) {
          // detectSessionInUrl may have already exchanged the code; fall back to session check.
          const { data: existing } = await supabase.auth.getSession();
          if (!active) return;
          if (!existing.session) {
            setMessage("auth.expiredLink");
            return;
          }
        }
      }

      const { data, error: sessionError } = await supabase.auth.getSession();
      if (!active) return;
      if (sessionError || !data.session) {
        setMessage("auth.noSession");
        return;
      }

      markRecovery();
      router.replace("/auth/reset-password");
    }

    void handleCallback();
    return () => {
      active = false;
    };
  }, [router, searchParams, markRecovery]);

  useEffect(() => {
    if (status === "recovery") {
      router.replace("/auth/reset-password");
    }
  }, [router, status]);

  if (message) {
    return (
      <main className="relative flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
        <div className="absolute right-4 top-4">
          <LanguageSelector />
        </div>
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">{t("auth.callbackTitle")}</h1>
          <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">
            {t(message)}
          </p>
          <button
            type="button"
            onClick={() => router.replace("/login")}
            className="mt-5 w-full rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700"
          >
            {t("auth.callbackBack")}
          </button>
        </div>
      </main>
    );
  }

  return <LoadingState label={t("auth.processing")} />;
}

export default function AuthCallbackPage() {
  const { t } = useI18n();
  return (
    <Suspense fallback={<LoadingState label={t("auth.processing")} />}>
      <AuthCallbackContent />
    </Suspense>
  );
}

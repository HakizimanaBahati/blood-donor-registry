"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { useAuth } from "@/components/AuthProvider";
import { useI18n } from "@/components/I18nProvider";
import { LanguageSelector } from "@/components/LanguageSelector";
import { LoadingState } from "@/components/StateViews";
import type { TranslationKey } from "@/lib/i18n";
import { dashboardPath } from "@/lib/navigation";
import { supabase } from "@/lib/supabase";

function isSafePassword(password: string): TranslationKey | null {
  if (password.length < 8) return "auth.passwordTooShort";
  return null;
}

export default function ResetPasswordPage() {
  const router = useRouter();
  const { status, profile, completeRecovery, signOut } = useAuth();
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [success, setSuccess] = useState<TranslationKey | null>(null);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [hasRecoverySession, setHasRecoverySession] = useState(false);

  useEffect(() => {
    let active = true;

    async function verifyRecoverySession() {
      if (status === "loading") return;
      if (status === "recovery") {
        if (active) {
          setHasRecoverySession(true);
          setSessionChecked(true);
        }
        return;
      }

      // If the provider hasn't marked recovery, only allow when a Supabase session exists
      // and the user reached this page through the recovery flow. We avoid exposing normal
      // authenticated access by requiring explicit recovery status; fallback checks session
      // only to avoid false negatives during event timing.
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (!active) return;
      if (sessionError || !data.session) {
        setHasRecoverySession(false);
        setSessionChecked(true);
        return;
      }

      // Session exists but provider doesn't report recovery - treat as not allowed.
      setHasRecoverySession(false);
      setSessionChecked(true);
    }

    void verifyRecoverySession();
    return () => {
      active = false;
    };
  }, [status]);

  useEffect(() => {
    if (!sessionChecked) return;
    if (hasRecoverySession) return;
    if (status === "authenticated" && profile) {
      router.replace(dashboardPath(profile.role));
      return;
    }
    if (status === "unauthenticated") {
      router.replace("/login");
    }
  }, [hasRecoverySession, profile, router, sessionChecked, status]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    const passwordError = isSafePassword(password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (password !== confirmPassword) {
      setError("auth.passwordsDontMatch");
      return;
    }

    setBusy(true);
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !sessionData.session) {
        setError("auth.recoveryInvalid");
        return;
      }

      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        setError("auth.updateFailed");
        return;
      }

      setSuccess("auth.passwordUpdated");
      const nextProfile = await completeRecovery();
      if (nextProfile) {
        router.replace(dashboardPath(nextProfile.role));
        return;
      }

      // If profile cannot be resolved, sign out safely rather than leaving an ambiguous session.
      await signOut();
      router.replace("/login");
    } catch {
      setError("auth.updateFailedGeneric");
    } finally {
      setBusy(false);
    }
  }

  if (status === "loading" || !sessionChecked) {
    return <LoadingState label={t("auth.checkingSession")} />;
  }

  if (!hasRecoverySession) {
    return <LoadingState label={t("auth.redirecting")} />;
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
      <div className="absolute right-4 top-4">
        <LanguageSelector />
      </div>
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-xl font-semibold text-slate-900">{t("auth.resetTitle")}</h1>
        <p className="mt-2 text-sm text-slate-500">{t("auth.resetDescription")}</p>

        {error ? (
          <p className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">
            {t(error)}
          </p>
        ) : null}
        {success ? (
          <p className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700" role="status">
            {t(success)}
          </p>
        ) : null}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="new-password" className="block text-sm font-medium text-slate-700">
              {t("auth.newPassword")}
            </label>
            <input
              id="new-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-rose-500"
              placeholder={t("auth.newPasswordPlaceholder")}
            />
          </div>
          <div>
            <label htmlFor="confirm-password" className="block text-sm font-medium text-slate-700">
              {t("auth.confirmPassword")}
            </label>
            <input
              id="confirm-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-rose-500"
              placeholder={t("auth.confirmPlaceholder")}
            />
          </div>
          <button
            type="submit"
            disabled={busy || Boolean(success)}
            className="w-full rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            {busy ? t("auth.updatingPassword") : t("auth.updatePassword")}
          </button>
        </form>

        <button
          type="button"
          onClick={() => {
            void signOut().then(() => router.replace("/login"));
          }}
          className="mt-4 w-full text-sm font-medium text-slate-500 hover:text-slate-700"
        >
          {t("auth.cancelAndReturn")}
        </button>
      </div>
    </main>
  );
}

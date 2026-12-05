"use client";

import { Droplets, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type FormEvent } from "react";

import { useAuth } from "@/components/AuthProvider";
import { useI18n } from "@/components/I18nProvider";
import { LanguageSelector } from "@/components/LanguageSelector";
import { LoadingState } from "@/components/StateViews";
import { postLoginPath } from "@/lib/navigation";
import type { TranslationKey } from "@/lib/i18n";
import { isDevLoginEnabled, supabase } from "@/lib/supabase";
import type { DemoUser } from "@/services/auth";

const DEMO_USERS: { key: DemoUser; label: TranslationKey; hint: TranslationKey }[] = [
  { key: "admin", label: "login.adminLabel", hint: "login.adminHint" },
  { key: "hospital1", label: "login.hospitalALabel", hint: "login.hospitalAHint" },
  { key: "hospital2", label: "login.hospitalBLabel", hint: "login.hospitalBHint" },
];

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next");
  const { profile, status, error, signInWithPassword, signInWithDemo } = useAuth();
  const { t } = useI18n();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [localError, setLocalError] = useState<TranslationKey | null>(null);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotMessage, setForgotMessage] = useState<TranslationKey | null>(null);
  const [forgotError, setForgotError] = useState<TranslationKey | null>(null);

  useEffect(() => {
    if (status === "recovery") {
      router.replace("/auth/reset-password");
      return;
    }
    if (status === "authenticated" && profile && !showForgotPassword) {
      router.replace(postLoginPath(nextPath, profile.role));
    }
  }, [status, profile, nextPath, router, showForgotPassword]);

  // Keep the provider's specific error (for example, a CORS/network failure
  // from /api/auth/me/) visible instead of replacing it with a credential hint.
  useEffect(() => {
    if (error && localError === "login.signInFailed") setLocalError(null);
  }, [error, localError]);

  async function handlePasswordSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("password");
    setLocalError(null);
    const result = await signInWithPassword(email, password);
    setBusy(null);
    if (!result) setLocalError("login.signInFailed");
  }

  async function handleDemoSignIn(user: DemoUser) {
    setBusy(user);
    setLocalError(null);
    const result = await signInWithDemo(user);
    setBusy(null);
    if (!result) setLocalError("login.demoSignInFailed");
  }

  async function handleForgotPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setForgotBusy(true);
    setForgotError(null);
    setForgotMessage(null);
    try {
      const redirectTo = `${window.location.origin}/auth/callback`;
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(forgotEmail.trim(), {
        redirectTo,
      });
      if (resetError) {
        setForgotError("login.resetEmailError");
        return;
      }
      setForgotMessage("login.resetSent");
    } catch {
      setForgotError("login.resetEmailError");
    } finally {
      setForgotBusy(false);
    }
  }

  const showError = localError ? t(localError) : error;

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
          <h2 className="text-lg font-semibold">{t("login.title")}</h2>
          <p className="mt-1 text-sm text-slate-500">{t("login.description")}</p>

          {status === "loading" ? (
            <div className="mt-4">
              <LoadingState label={t("login.checkingSession")} />
            </div>
          ) : null}

          {showError ? (
            <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">
              {showError}
            </div>
          ) : null}

          <form onSubmit={handlePasswordSignIn} className="mt-6 space-y-4">
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-slate-700">
                {t("common.email")}
              </label>
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-rose-500"
                placeholder={t("login.emailPlaceholder")}
              />
            </div>
            <div>
              <label htmlFor="password" className="block text-sm font-medium text-slate-700">
                {t("common.password")}
              </label>
              <input
                id="password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-rose-500"
                placeholder="••••••••"
              />
            </div>
            <button
              type="submit"
              disabled={Boolean(busy)}
              className="w-full rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {busy === "password" ? t("login.signingIn") : t("login.signInButton")}
            </button>
          </form>

          <div className="mt-4 text-center">
            <button
              type="button"
              onClick={() => {
                setShowForgotPassword((value) => !value);
                setForgotError(null);
                setForgotMessage(null);
                if (!showForgotPassword && !forgotEmail) setForgotEmail(email);
              }}
              className="text-sm font-medium text-rose-700 hover:text-rose-800"
            >
              {showForgotPassword ? t("login.backToSignIn") : t("login.forgotPassword")}
            </button>
          </div>

          <p className="mt-3 border-t border-slate-100 pt-4 text-center text-sm text-slate-600">
            {t("login.signUpPrompt")}{" "}
            <Link href="/register" className="font-semibold text-rose-700 hover:text-rose-800">
              {t("login.signUpLink")}
            </Link>
          </p>

          {showForgotPassword ? (
            <form onSubmit={handleForgotPassword} className="mt-4 space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <label htmlFor="forgot-email" className="block text-sm font-medium text-slate-700">
                  {t("login.resetEmailLabel")}
                </label>
                <input
                  id="forgot-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={forgotEmail}
                  onChange={(event) => setForgotEmail(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-rose-500"
                  placeholder={t("login.emailPlaceholder")}
                />
              </div>
              {forgotMessage ? (
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700" role="status">
                  {t(forgotMessage)}
                </p>
              ) : null}
              {forgotError ? (
                <p className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">
                  {t(forgotError)}
                </p>
              ) : null}
              <button
                type="submit"
                disabled={forgotBusy}
                className="w-full rounded-lg border border-rose-200 bg-white px-4 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
              >
                {forgotBusy ? t("login.sendingLink") : t("login.sendLink")}
              </button>
            </form>
          ) : null}

          {isDevLoginEnabled() ? (
            <div className="mt-7 border-t border-slate-200 pt-6">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                {t("login.demoAccounts")}
              </div>
              <p className="mt-2 text-xs text-slate-500">{t("login.demoDescription")}</p>
              <div className="mt-3 space-y-2">
                {DEMO_USERS.map((demo) => (
                  <button
                    key={demo.key}
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => handleDemoSignIn(demo.key)}
                    className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-left hover:border-rose-300 hover:bg-rose-50/60 disabled:opacity-50"
                  >
                    <span>
                      <span className="block text-sm font-semibold text-slate-800">{t(demo.label)}</span>
                      <span className="block text-xs text-slate-500">{t(demo.hint)}</span>
                    </span>
                    <span className="text-xs font-semibold text-rose-600">
                      {busy === demo.key ? "…" : t("common.enterArrow")}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <p className="mt-5 text-center text-xs text-slate-400">{t("login.eligibilityNotice")}</p>
      </div>
    </main>
  );
}

export default function LoginPage() {
  const { t } = useI18n();
  return (
    <Suspense fallback={<LoadingState label={t("login.preparing")} />}>
      <LoginForm />
    </Suspense>
  );
}

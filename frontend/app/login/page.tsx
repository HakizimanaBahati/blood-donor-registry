"use client";

import { Droplets, Eye, EyeOff, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type FormEvent } from "react";

import { useAuth } from "@/components/AuthProvider";
import { BrandMark } from "@/components/BrandMark";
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
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [localError, setLocalError] = useState<TranslationKey | null>(null);
  const [resetFeedback, setResetFeedback] = useState<TranslationKey | null>(null);

  useEffect(() => {
    if (status === "recovery") {
      router.replace("/auth/reset-password");
      return;
    }
    if (status === "authenticated" && profile && !busy && !localError) {
      router.replace(postLoginPath(nextPath, profile.role));
    }
  }, [status, profile, nextPath, router, busy, localError]);

  // Keep the provider's specific error (for example, a CORS/network failure
  // from /api/auth/me/) visible instead of replacing it with a credential hint.
  useEffect(() => {
    if (error && localError === "login.signInFailed") setLocalError(null);
  }, [error, localError]);

  async function handlePasswordSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("password");
    setLocalError(null);
    setResetFeedback(null);
    const result = await signInWithPassword(email, password);
    setBusy(null);
    if (!result) setLocalError("login.signInFailed");
  }

  async function handlePasswordReset() {
    const normalizedEmail = email.trim();
    if (!normalizedEmail) {
      setResetFeedback("login.resetEmailRequired");
      return;
    }

    setBusy("reset");
    setLocalError(null);
    setResetFeedback(null);
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: `${window.location.origin}/auth/callback`,
      });
      setResetFeedback(resetError ? "login.resetEmailFailed" : "login.resetEmailSent");
    } catch {
      setResetFeedback("login.resetEmailFailed");
    } finally {
      setBusy(null);
    }
  }

  async function handleDemoSignIn(user: DemoUser) {
    setBusy(user);
    setLocalError(null);
    setResetFeedback(null);
    const result = await signInWithDemo(user);
    setBusy(null);
    if (!result) setLocalError("login.demoSignInFailed");
  }

  const showError = localError ? t(localError) : error;

  return (
    <main className="relative min-h-screen overflow-hidden bg-slate-950 px-4 pb-8 pt-20 sm:px-6 sm:py-10">
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -left-40 -top-40 h-[28rem] w-[28rem] rounded-full bg-rose-600/20 blur-3xl" />
        <div className="absolute -bottom-48 -right-32 h-[32rem] w-[32rem] rounded-full bg-rose-900/25 blur-3xl" />
      </div>
      <div className="absolute right-4 top-4 z-20 rounded-xl border border-white/10 bg-white/95 p-1 shadow-lg sm:right-6 sm:top-6">
        <LanguageSelector />
      </div>

      <div className="relative mx-auto flex min-h-[calc(100vh-5rem)] max-w-6xl items-center">
        <div className="grid w-full items-center gap-8 lg:grid-cols-[1.05fr_0.95fr] lg:gap-12">
          <section className="relative hidden min-h-[600px] flex-col justify-between overflow-hidden rounded-[2rem] border border-white/10 bg-gradient-to-br from-rose-700 via-rose-800 to-slate-950 p-10 text-white shadow-2xl xl:p-14 lg:flex">
            <div className="relative z-10">
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/20">
                  <BrandMark size={48} className="rounded-2xl" />
                </span>
                <div>
                  <p className="text-lg font-bold leading-tight">{t("common.appName")}</p>
                  <p className="mt-1 text-xs text-rose-100">{t("login.portalSubtitle")}</p>
                </div>
              </div>

              <div className="mt-24 max-w-xl">
                <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-rose-50">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  {t("login.secureAccess")}
                </p>
                <h2 className="text-4xl font-bold leading-tight tracking-tight xl:text-5xl">
                  {t("login.heroTitle")}
                </h2>
                <p className="mt-5 max-w-md text-sm leading-7 text-rose-100 xl:text-base">
                  {t("login.heroDescription")}
                </p>
              </div>
            </div>

            <div className="relative z-10 flex items-center gap-3 border-t border-white/15 pt-5 text-xs text-rose-100">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              </span>
              <span>{t("login.eligibilityNotice")}</span>
            </div>

            <div className="pointer-events-none absolute -bottom-24 -right-16 h-80 w-80 rounded-full border border-white/10" aria-hidden="true">
              <div className="absolute inset-8 rounded-full border border-white/10" />
              <div className="absolute inset-16 rounded-full border border-white/10" />
              <div className="absolute inset-24 flex items-center justify-center rounded-full bg-white/5">
                <Droplets className="h-16 w-16 text-white/20" />
              </div>
            </div>
          </section>

          <div className="mx-auto w-full max-w-md lg:mx-0 lg:ml-auto">
            <div className="mb-6 flex items-center justify-center gap-3 lg:hidden">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-600 text-white shadow-lg shadow-rose-950/30">
                <BrandMark size={44} className="rounded-2xl" />
              </span>
              <div>
                <p className="text-lg font-bold text-white">{t("common.appName")}</p>
                <p className="text-xs text-slate-300">{t("login.portalSubtitle")}</p>
              </div>
            </div>

            <div className="rounded-3xl border border-white/50 bg-white p-6 shadow-2xl shadow-black/25 sm:p-8">
              <div className="mb-6">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-rose-700">
                  {t("common.appName")}
                </p>
                <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950">
                  {t("login.title")}
                </h1>
                <p className="mt-2 text-sm leading-6 text-slate-500">{t("login.description")}</p>
              </div>

              {status === "loading" ? (
                <div className="mb-4">
                  <LoadingState label={t("login.checkingSession")} />
                </div>
              ) : null}

              {showError ? (
                <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">
                  {showError}
                </div>
              ) : null}
              {resetFeedback ? (
                <div
                  className={`mb-4 rounded-xl border p-3 text-sm ${
                    resetFeedback === "login.resetEmailSent"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-rose-200 bg-rose-50 text-rose-700"
                  }`}
                  role={resetFeedback === "login.resetEmailSent" ? "status" : "alert"}
                >
                  {t(resetFeedback)}
                </div>
              ) : null}

              <form onSubmit={handlePasswordSignIn} className="space-y-4">
                <div>
                  <label htmlFor="email" className="block text-sm font-semibold text-slate-700">
                    {t("common.email")}
                  </label>
                  <input
                    id="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      setResetFeedback(null);
                    }}
                    disabled={Boolean(busy)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm shadow-sm transition placeholder:text-slate-400 focus:border-rose-500 focus:outline-none focus:ring-4 focus:ring-rose-100 disabled:bg-slate-50"
                    placeholder={t("login.emailPlaceholder")}
                  />
                </div>
                <div>
                  <label htmlFor="password" className="block text-sm font-semibold text-slate-700">
                    {t("common.password")}
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      disabled={Boolean(busy)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 pr-12 text-sm shadow-sm transition placeholder:text-slate-400 focus:border-rose-500 focus:outline-none focus:ring-4 focus:ring-rose-100 disabled:bg-slate-50"
                      placeholder="••••••••"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((visible) => !visible)}
                      aria-label={t(showPassword ? "login.hidePassword" : "login.showPassword")}
                      aria-pressed={showPassword}
                      className="absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center rounded-r-xl text-slate-500 transition hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-rose-600"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  <div className="mt-2 text-right">
                    <button
                      type="button"
                      onClick={handlePasswordReset}
                      disabled={Boolean(busy)}
                      className="text-sm font-semibold text-rose-700 transition hover:text-rose-800 disabled:opacity-50"
                    >
                      {busy === "reset" ? t("login.sendingReset") : t("login.forgotPassword")}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={Boolean(busy)}
                  className="flex w-full items-center justify-center rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-rose-200 transition hover:-translate-y-0.5 hover:bg-rose-700 hover:shadow-rose-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:translate-y-0 disabled:opacity-60 disabled:shadow-none"
                >
                  {busy === "password" ? t("login.signingIn") : t("login.signInButton")}
                </button>
              </form>

              <p className="mt-5 border-t border-slate-100 pt-4 text-center text-sm text-slate-600">
                {t("login.signUpPrompt")}{" "}
                <Link href="/register" className="font-semibold text-rose-700 hover:text-rose-800">
                  {t("login.signUpLink")}
                </Link>
              </p>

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
                        className="flex w-full items-center justify-between rounded-xl border border-slate-200 px-3 py-2.5 text-left transition hover:border-rose-300 hover:bg-rose-50/60 disabled:opacity-50"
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
            <p className="mt-4 text-center text-xs leading-5 text-slate-400 lg:hidden">
              {t("login.eligibilityNotice")}
            </p>
          </div>
        </div>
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

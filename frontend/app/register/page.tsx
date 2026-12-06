"use client";

import { Check, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { LanguageSelector } from "@/components/LanguageSelector";
import { BrandMark } from "@/components/BrandMark";
import { useI18n } from "@/components/I18nProvider";
import { ApiError } from "@/lib/api";
import { registerUser } from "@/services/auth";

interface PasswordChecks {
  length: boolean;
  lower: boolean;
  upper: boolean;
  number: boolean;
  symbol: boolean;
}

function checkPassword(value: string): PasswordChecks {
  return {
    length: value.length >= 12,
    lower: /[a-z]/.test(value),
    upper: /[A-Z]/.test(value),
    number: /[0-9]/.test(value),
    symbol: /[^A-Za-z0-9]/.test(value),
  };
}

export default function RegisterPage() {
  const router = useRouter();
  const { t } = useI18n();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checks = checkPassword(password);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError(t("registration.passwordMismatch"));
      return;
    }
    if (Object.values(checks).some((passed) => !passed)) {
      setError(t("registration.passwordHint"));
      return;
    }

    setBusy(true);
    try {
      await registerUser({
        full_name: fullName.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        password,
        password_confirm: confirmPassword,
      });
      router.replace("/register/submitted");
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : t("registration.failed"));
    } finally {
      setBusy(false);
    }
  }

  const requirements = [
    { key: "requirementLength" as const, passed: checks.length },
    { key: "requirementLower" as const, passed: checks.lower },
    { key: "requirementUpper" as const, passed: checks.upper },
    { key: "requirementNumber" as const, passed: checks.number },
    { key: "requirementSymbol" as const, passed: checks.symbol },
  ];

  return (
    <main className="relative flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 via-white to-rose-50 px-4 py-10">
      <div className="absolute right-4 top-4">
        <LanguageSelector />
      </div>
      <div className="w-full max-w-lg">
        <div className="mb-6 flex items-center justify-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-600 text-white shadow-lg shadow-rose-200">
            <BrandMark size={44} className="rounded-2xl" />
          </span>
          <div>
            <h1 className="text-xl font-bold">{t("common.appName")}</h1>
            <p className="text-xs text-slate-500">{t("login.portalSubtitle")}</p>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <h2 className="text-lg font-semibold">{t("registration.title")}</h2>
          <p className="mt-1 text-sm text-slate-500">{t("registration.description")}</p>

          {error ? (
            <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">
              {error}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="register-name" className="block text-sm font-medium text-slate-700">
                {t("common.fullName")}
              </label>
              <input
                id="register-name"
                type="text"
                required
                autoComplete="name"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                disabled={busy}
                placeholder={t("registration.fullNamePlaceholder")}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-100 disabled:bg-slate-50"
              />
            </div>

            <div>
              <label htmlFor="register-email" className="block text-sm font-medium text-slate-700">
                {t("common.email")}
              </label>
              <input
                id="register-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                disabled={busy}
                placeholder={t("registration.emailPlaceholder")}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-100 disabled:bg-slate-50"
              />
            </div>

            <div>
              <label htmlFor="register-phone" className="block text-sm font-medium text-slate-700">
                {t("common.phone")}
              </label>
              <input
                id="register-phone"
                type="tel"
                required
                autoComplete="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                disabled={busy}
                placeholder={t("registration.phonePlaceholder")}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-100 disabled:bg-slate-50"
              />
            </div>

            <div>
              <label htmlFor="register-password" className="block text-sm font-medium text-slate-700">
                {t("common.password")}
              </label>
              <input
                id="register-password"
                type="password"
                required
                minLength={12}
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={busy}
                aria-describedby="register-password-hint register-password-requirements"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-100 disabled:bg-slate-50"
              />
              <p id="register-password-hint" className="mt-1 text-xs text-slate-500">
                {t("registration.passwordHint")}
              </p>
              <div
                id="register-password-requirements"
                className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3"
              >
                <p className="text-xs font-semibold text-slate-700">{t("registration.passwordRequirementsTitle")}</p>
                <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                  {requirements.map((requirement) => (
                    <li
                      key={requirement.key}
                      className={`flex items-center gap-1.5 text-xs ${
                        requirement.passed ? "text-emerald-700" : "text-slate-500"
                      }`}
                    >
                      {requirement.passed ? (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {t(`registration.${requirement.key}`)}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div>
              <label htmlFor="register-confirm" className="block text-sm font-medium text-slate-700">
                {t("registration.confirmPassword")}
              </label>
              <input
                id="register-confirm"
                type="password"
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                disabled={busy}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-100 disabled:bg-slate-50"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:opacity-50"
            >
              {busy ? t("registration.submitting") : t("registration.submit")}
            </button>
          </form>

          <p className="mt-5 text-center text-sm text-slate-600">
            <Link href="/login" className="font-semibold text-rose-700 hover:text-rose-800">
              {t("registration.signInLink")}
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}

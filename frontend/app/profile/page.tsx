"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";

import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { useI18n } from "@/components/I18nProvider";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { initials } from "@/lib/format";
import {
  ACCEPTED_AVATAR_TYPES,
  AVATAR_BUCKET,
  MAX_AVATAR_SIZE,
  signedAvatarUrl,
} from "@/lib/profile-image";
import { supabase } from "@/lib/supabase";
import { dashboardPath } from "@/lib/navigation";
import type { TranslationKey } from "@/lib/i18n";
import type { AccountStatus } from "@/types";
import { updateProfile } from "@/services/auth";

const STATUS_LABELS: Record<AccountStatus, TranslationKey> = {
  pending: "accountStatus.pending",
  approved: "accountStatus.approved",
  active: "accountStatus.active",
  rejected: "accountStatus.rejected",
  suspended: "accountStatus.suspended",
};

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function ProfileContent() {
  const { profile, signOut, refresh } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const photoInput = useRef<HTMLInputElement>(null);
  const [fullName, setFullName] = useState(profile?.full_name ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [photo, setPhoto] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [savedAvatarUrl, setSavedAvatarUrl] = useState<string | null>(null);
  const [avatarLoadError, setAvatarLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!profile) return;
    setFullName(profile.full_name);
    setPhone(profile.phone ?? "");
  }, [profile]);

  useEffect(() => {
    if (!photo) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  useEffect(() => {
    let active = true;
    setAvatarLoadError(false);
    if (!profile?.avatar_path) {
      setSavedAvatarUrl(null);
      return () => {
        active = false;
      };
    }
    signedAvatarUrl(profile.avatar_path, profile.updated_at)
      .then((url) => {
        if (active) setSavedAvatarUrl(url);
      })
      .catch(() => {
        if (active) {
          setSavedAvatarUrl(null);
          setAvatarLoadError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [profile?.avatar_path, profile?.updated_at]);

  if (!profile) return null;
  const savedProfile = profile;

  const roleLabel =
    profile.role === "admin" ? t("common.admin") : profile.role === "hospital" ? t("common.hospital") : profile.role;
  const displayedAvatar = previewUrl ?? savedAvatarUrl;

  function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    setError(null);
    setNotice(null);
    if (selected && !ACCEPTED_AVATAR_TYPES.some((type) => type === selected.type)) {
      setPhoto(null);
      setError(t("profile.photoTypeError"));
      event.target.value = "";
      return;
    }
    if (selected && selected.size > MAX_AVATAR_SIZE) {
      setPhoto(null);
      setError(t("profile.photoSizeError"));
      event.target.value = "";
      return;
    }
    setPhoto(selected);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      let avatarPath = savedProfile.avatar_path ?? null;
      if (photo) {
        const { error: uploadError } = await supabase.storage
          .from(AVATAR_BUCKET)
          .upload(`${savedProfile.id}/avatar`, photo, {
            cacheControl: "3600",
            contentType: photo.type,
            upsert: true,
          });
        if (uploadError) throw new Error(t("profile.photoUploadFailed"));
        avatarPath = `${savedProfile.id}/avatar`;
      }

      await updateProfile({
        full_name: fullName.trim(),
        phone: phone.trim() || null,
        avatar_path: avatarPath,
      });
      setPhoto(null);
      setNotice(t("profile.saved"));
      await refresh();
    } catch (reason) {
      setError(messageOf(reason, t("profile.saveFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title={t("profile.title")} description={t("profile.description")}>
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-2">
          <div className="flex flex-wrap items-center gap-4 border-b border-slate-100 pb-6">
            {displayedAvatar ? (
              <Image
                src={displayedAvatar}
                alt={t("profile.photoAlt")}
                width={88}
                height={88}
                unoptimized
                className="h-[88px] w-[88px] rounded-full border border-slate-200 object-cover"
              />
            ) : (
              <span className="flex h-[88px] w-[88px] items-center justify-center rounded-full bg-rose-100 text-2xl font-bold text-rose-700">
                {initials(profile.full_name)}
              </span>
            )}
            <div className="min-w-0">
              <h2 className="text-xl font-bold">{profile.full_name}</h2>
              <p className="mt-1 text-sm text-slate-500">
                {roleLabel} {t("profile.account")}
              </p>
              {profile.email ? <p className="mt-1 break-all text-sm text-slate-500">{profile.email}</p> : null}
            </div>
          </div>

          {error ? (
            <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">
              {error}
            </div>
          ) : null}
          {notice ? (
            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800" role="status">
              {notice}
            </div>
          ) : null}
          {avatarLoadError ? (
            <p className="mt-4 text-sm text-amber-700" role="status">{t("profile.photoLoadFailed")}</p>
          ) : null}

          <form onSubmit={(event) => void handleSave(event)} className="mt-5 space-y-4">
            <label className="block text-sm">
              <span className="font-medium text-slate-700">{t("common.fullName")}</span>
              <input
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                required
                minLength={2}
                maxLength={200}
                autoComplete="name"
                disabled={busy}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-100 disabled:bg-slate-50"
              />
            </label>

            <label className="block text-sm">
              <span className="font-medium text-slate-700">{t("common.phone")}</span>
              <input
                type="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                autoComplete="tel"
                maxLength={40}
                disabled={busy}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-100 disabled:bg-slate-50"
              />
            </label>

            <div>
              <p className="text-sm font-medium text-slate-700">{t("profile.photo")}</p>
              <input
                ref={photoInput}
                type="file"
                accept={ACCEPTED_AVATAR_TYPES.join(",")}
                onChange={handlePhotoChange}
                disabled={busy}
                className="sr-only"
                aria-label={t("profile.choosePhoto")}
              />
              <button
                type="button"
                onClick={() => photoInput.current?.click()}
                disabled={busy}
                className="mt-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {t("profile.choosePhoto")}
              </button>
              <p className="mt-1 text-xs text-slate-500">{t("profile.photoHint")}</p>
              {photo ? <p className="mt-1 text-xs text-slate-600">{photo.name}</p> : null}
            </div>

            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {busy ? t("profile.saving") : t("profile.save")}
            </button>
          </form>

          <dl className="mt-6 divide-y divide-slate-100 border-t border-slate-100">
            <div className="flex flex-wrap justify-between gap-2 py-3 text-sm">
              <dt className="text-slate-500">{t("profile.profileId")}</dt>
              <dd className="font-mono text-xs text-slate-700">{profile.id}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2 py-3 text-sm">
              <dt className="text-slate-500">{t("profile.role")}</dt>
              <dd className="font-semibold">{roleLabel}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2 py-3 text-sm">
              <dt className="text-slate-500">{t("common.status")}</dt>
              <dd>
                <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                  {profile.status ? t(STATUS_LABELS[profile.status]) : t("common.notRecorded")}
                </span>
              </dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2 py-3 text-sm">
              <dt className="text-slate-500">{t("profile.hospitalId")}</dt>
              <dd className="font-mono text-xs text-slate-700">
                {profile.hospital_id ?? t("common.notApplicable")}
              </dd>
            </div>
          </dl>

          <div className="mt-6 flex flex-wrap gap-2">
            <Link
              href={dashboardPath(profile.role)}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              {t("common.goToDashboard")}
            </Link>
            <button
              type="button"
              onClick={async () => {
                await signOut();
                router.replace("/login");
              }}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              {t("common.signOut")}
            </button>
          </div>
        </section>

        <aside className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            {t("profile.permissionsTitle")}
          </h2>
          <ul className="mt-4 space-y-3 text-sm leading-relaxed text-slate-600">
            <li>{t("profile.permission1")}</li>
            <li>{t("profile.permission2")}</li>
            <li>{t("profile.permission3")}</li>
            <li>{t("profile.permission4")}</li>
          </ul>
        </aside>
      </div>
    </AppShell>
  );
}

export default function ProfilePage() {
  return (
    <ProtectedRoute>
      <ProfileContent />
    </ProtectedRoute>
  );
}

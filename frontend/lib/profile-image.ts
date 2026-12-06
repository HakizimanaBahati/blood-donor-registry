import { supabase } from "@/lib/supabase";

export const AVATAR_BUCKET = "avatars";
export const MAX_AVATAR_SIZE = 5 * 1024 * 1024;
export const ACCEPTED_AVATAR_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export async function signedAvatarUrl(
  path: string | null | undefined,
  updatedAt?: string | null,
): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await supabase.storage.from(AVATAR_BUCKET).createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) throw new Error("Could not load the profile photo.");
  const url = data.signedUrl;
  if (!updatedAt) return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}v=${encodeURIComponent(updatedAt)}`;
}

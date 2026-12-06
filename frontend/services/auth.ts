import { apiRequest } from "@/lib/api";
import type { Profile, ProfileUpdatePayload, RegistrationPayload, RegistrationResponse } from "@/types";

export type DemoUser = "admin" | "hospital1" | "hospital2";

interface DevLoginResponse {
  access_token: string;
  role: "admin" | "hospital";
  user_id: string;
}

export function fetchProfile(token?: string | null): Promise<Profile> {
  return apiRequest<Profile>("/api/auth/me/", token === undefined ? {} : { token });
}

export function updateProfile(payload: ProfileUpdatePayload): Promise<Profile> {
  return apiRequest<Profile>("/api/auth/me/", { method: "PATCH", body: payload });
}

/** Public self-registration: the API always creates a pending, unprivileged account. */
export function registerUser(payload: RegistrationPayload): Promise<RegistrationResponse> {
  return apiRequest<RegistrationResponse>("/api/auth/register/", {
    method: "POST",
    body: payload,
    skipAuth: true,
  });
}

export async function devLogin(user: DemoUser): Promise<DevLoginResponse> {
  return apiRequest<DevLoginResponse>("/api/auth/dev-login/", {
    method: "POST",
    body: { user },
    skipAuth: true,
  });
}

export function requestLogout(): Promise<{ message: string }> {
  return apiRequest<{ message: string }>("/api/auth/logout/", { method: "POST" });
}

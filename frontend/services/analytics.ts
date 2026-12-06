import { apiRequest } from "@/lib/api";
import type { DashboardSummary, DonorsByBloodType } from "@/types";

export function getDonorsPerBloodType(signal?: AbortSignal): Promise<DonorsByBloodType> {
  return apiRequest<DonorsByBloodType>("/api/analytics/donors-per-blood-type/", { signal });
}

export function getDashboardSummary(signal?: AbortSignal): Promise<DashboardSummary> {
  return apiRequest<DashboardSummary>("/api/analytics/summary/", { signal });
}

export type AssistantServiceTier = "free" | "paid" | null;

export function getAssistantStatus(
  signal?: AbortSignal,
): Promise<{ available: boolean; service_tier: AssistantServiceTier }> {
  return apiRequest<{ available: boolean; service_tier: AssistantServiceTier }>(
    "/api/analytics/assistant/",
    { signal },
  );
}

export function sendAssistantMessage(
  message: string,
  signal?: AbortSignal,
): Promise<{ reply: string }> {
  return apiRequest<{ reply: string }>("/api/analytics/assistant/", {
    method: "POST",
    body: { message },
    signal,
  });
}

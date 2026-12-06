import { apiRequest } from "@/lib/api";
import type { DashboardSummary, DonorsByBloodType } from "@/types";

export function getDonorsPerBloodType(signal?: AbortSignal): Promise<DonorsByBloodType> {
  return apiRequest<DonorsByBloodType>("/api/analytics/donors-per-blood-type/", { signal });
}

export function getDashboardSummary(signal?: AbortSignal): Promise<DashboardSummary> {
  return apiRequest<DashboardSummary>("/api/analytics/summary/", { signal });
}

export function getAssistantStatus(signal?: AbortSignal): Promise<{ available: boolean }> {
  return apiRequest<{ available: boolean }>("/api/analytics/assistant/", { signal });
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

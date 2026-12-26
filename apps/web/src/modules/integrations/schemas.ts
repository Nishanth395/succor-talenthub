import { z } from "zod";

export const INTEGRATION_PROVIDERS = ["GOOGLE_WORKSPACE", "MICROSOFT_365"] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

export const SYNC_STATUSES = [
  "ACTIVE",
  "REAUTH_REQUIRED",
  "PAUSED",
  "ERROR",
  "DISCONNECTED",
] as const;
export type SyncStatus = (typeof SYNC_STATUSES)[number];

export const providerSlugSchema = z.enum(["google", "microsoft"]);
export type ProviderSlug = z.infer<typeof providerSlugSchema>;

export function slugToProvider(slug: ProviderSlug): IntegrationProvider {
  return slug === "google" ? "GOOGLE_WORKSPACE" : "MICROSOFT_365";
}

export const updateConnectionStatusSchema = z.object({
  syncStatus: z.enum(["ACTIVE", "PAUSED"]),
});

export type UpdateConnectionStatusInput = z.infer<typeof updateConnectionStatusSchema>;

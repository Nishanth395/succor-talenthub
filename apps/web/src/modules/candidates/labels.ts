import type {
  AvailabilityStatus,
  EmploymentPreference,
  SuitabilityStatus,
} from "@/modules/candidates/schemas";

export const EMPLOYMENT_PREFERENCE_OPTIONS: ReadonlyArray<{
  value: EmploymentPreference;
  label: string;
}> = [
  { value: "C2C", label: "C2C" },
  { value: "W2", label: "W2" },
  { value: "FULL_TIME", label: "Full-Time" },
  { value: "1099", label: "1099" },
];

export const AVAILABILITY_STATUS_OPTIONS: ReadonlyArray<{
  value: AvailabilityStatus;
  label: string;
}> = [
  { value: "IMMEDIATE", label: "Immediate" },
  { value: "WITHIN_15_DAYS", label: "Within 15 days" },
  { value: "WITHIN_30_DAYS", label: "Within 30 days" },
  { value: "WITHIN_60_DAYS", label: "Within 60 days" },
  { value: "NOT_AVAILABLE", label: "Not available" },
  { value: "UNKNOWN", label: "Unknown" },
];

export const SUITABILITY_STATUS_OPTIONS: ReadonlyArray<{
  value: SuitabilityStatus;
  label: string;
}> = [
  { value: "UNREVIEWED", label: "Unreviewed" },
  { value: "SUITABLE", label: "Suitable" },
  { value: "HOLD", label: "Hold" },
  { value: "UNSUITABLE", label: "Unsuitable" },
];

export function formatEmploymentPreference(value: EmploymentPreference): string {
  return EMPLOYMENT_PREFERENCE_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

export function formatAvailabilityStatus(value: AvailabilityStatus): string {
  return AVAILABILITY_STATUS_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

export function formatSuitabilityStatus(value: SuitabilityStatus): string {
  return SUITABILITY_STATUS_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

export function suitabilitySemanticStatus(
  status: SuitabilityStatus,
): "READY" | "PENDING" | "FAILED" | "DRAFT" {
  if (status === "SUITABLE") return "READY";
  if (status === "UNSUITABLE") return "FAILED";
  if (status === "HOLD") return "PENDING";
  return "DRAFT";
}

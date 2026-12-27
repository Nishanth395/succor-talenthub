import { createHash } from "node:crypto";

export interface RequirementFingerprintInput {
  title: string;
  description: string;
  requiredSkills: readonly string[];
  preferredSkills: readonly string[];
  minExperienceYears: number | null;
  maxExperienceYears: number | null;
  locationCity: string | null;
  locationCountry: string | null;
  workMode: string;
  employmentType: string;
}

function normText(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function normList(items: readonly string[]): string[] {
  return Array.from(new Set(items.map((s) => normText(s)).filter(Boolean))).sort();
}

/**
 * Computes a deterministic 64-char SHA-256 fingerprint over requirement-bearing job fields.
 * Intentionally excludes cosmetic fields (priority, billRate, notes) so non-matching edits
 * never bump `version_number` or trigger duplicate recruiter alerts.
 */
export function computeRequirementFingerprint(input: RequirementFingerprintInput): string {
  const canonical = JSON.stringify({
    title: normText(input.title),
    description: normText(input.description),
    requiredSkills: normList(input.requiredSkills),
    preferredSkills: normList(input.preferredSkills),
    minExp: input.minExperienceYears,
    maxExp: input.maxExperienceYears,
    city: normText(input.locationCity),
    country: normText(input.locationCountry),
    workMode: normText(input.workMode),
    employmentType: normText(input.employmentType),
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/** Normalized fingerprint for duplicate intake detection against active OPEN jobs. */
export function computeIntakeFingerprint(title: string, skills: readonly string[]): string {
  const canonical = JSON.stringify({
    title: normText(title),
    skills: normList(skills),
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

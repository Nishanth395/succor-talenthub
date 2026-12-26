/**
 * Single centralized, configurable business rule for experience categorization.
 * Original numeric `totalExperienceYears` is always preserved alongside the derived band.
 */
export const EXPERIENCE_BANDS = ["JUNIOR", "MID_LEVEL", "SENIOR", "LEAD", "PRINCIPAL"] as const;

export type ExperienceBand = (typeof EXPERIENCE_BANDS)[number];

export interface ExperienceBandDefinition {
  code: ExperienceBand;
  label: string;
  minYearsInclusive: number;
  maxYearsExclusive: number | null;
}

export const EXPERIENCE_BAND_DEFINITIONS: readonly ExperienceBandDefinition[] = [
  { code: "JUNIOR", label: "Junior (0–2 yrs)", minYearsInclusive: 0, maxYearsExclusive: 2 },
  { code: "MID_LEVEL", label: "Mid-Level (2–5 yrs)", minYearsInclusive: 2, maxYearsExclusive: 5 },
  { code: "SENIOR", label: "Senior (5–8 yrs)", minYearsInclusive: 5, maxYearsExclusive: 8 },
  { code: "LEAD", label: "Lead (8–12 yrs)", minYearsInclusive: 8, maxYearsExclusive: 12 },
  {
    code: "PRINCIPAL",
    label: "Principal (12+ yrs)",
    minYearsInclusive: 12,
    maxYearsExclusive: null,
  },
];

export function deriveExperienceBand(
  years: number | string | null | undefined,
): ExperienceBand | null {
  if (years === null || years === undefined || years === "") return null;
  const num = typeof years === "string" ? Number(years) : years;
  if (!Number.isFinite(num) || num < 0) return null;
  for (const def of EXPERIENCE_BAND_DEFINITIONS) {
    if (
      num >= def.minYearsInclusive &&
      (def.maxYearsExclusive === null || num < def.maxYearsExclusive)
    ) {
      return def.code;
    }
  }
  return "PRINCIPAL";
}

export function getExperienceBandBounds(band: ExperienceBand): {
  minInclusive: number;
  maxExclusive: number | null;
} {
  const def = EXPERIENCE_BAND_DEFINITIONS.find((d) => d.code === band);
  if (!def) {
    return { minInclusive: 0, maxExclusive: null };
  }
  return { minInclusive: def.minYearsInclusive, maxExclusive: def.maxYearsExclusive };
}

export function getExperienceBandLabel(band: ExperienceBand): string {
  return EXPERIENCE_BAND_DEFINITIONS.find((d) => d.code === band)?.label ?? band;
}

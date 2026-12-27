/**
 * Transparent, deterministic Resume-to-JD matching scoring engine.
 *
 * Design principles:
 * - Single LLM responses NEVER compute the final percentage.
 * - All weights are configurable and normalized over ONLY applicable & evaluable dimensions.
 * - Missing candidate data is marked `UNKNOWN` (excluded from denominator), NEVER assumed negative.
 * - Facts extracted from profile/skills are strictly distinguished from inferred/text matches.
 * - Always returns `requiresHumanReview: true`. Never triggers automatic rejection.
 */

import { ValidationError } from "@/lib/errors";
import type { AvailabilityStatus, EmploymentPreference } from "@/modules/candidates/schemas";

export interface MatchingWeights {
  requiredSkills: number;
  preferredSkills: number;
  relevantExperience: number;
  titleRelevance: number;
  employmentPreference: number;
  availability: number;
  location: number;
}

export const DEFAULT_MATCHING_WEIGHTS: Readonly<MatchingWeights> = {
  requiredSkills: 0.4,
  preferredSkills: 0.15,
  relevantExperience: 0.2,
  titleRelevance: 0.1,
  employmentPreference: 0.05,
  availability: 0.05,
  location: 0.05,
};

export const LOW_EVIDENCE_COVERAGE_THRESHOLD = 50;
export const HIGH_EVIDENCE_COVERAGE_THRESHOLD = 80;

export type ConfidenceLevel = "HIGH" | "MEDIUM" | "LOW";

export function classifyConfidenceLevel(evaluabilityCoverage: number): ConfidenceLevel {
  if (evaluabilityCoverage < LOW_EVIDENCE_COVERAGE_THRESHOLD) return "LOW";
  if (evaluabilityCoverage < HIGH_EVIDENCE_COVERAGE_THRESHOLD) return "MEDIUM";
  return "HIGH";
}

/**
 * Merges custom overrides with defaults and validates strictly:
 * - Rejects negative, > 1, NaN, or Infinity values on every dimension.
 * - Rejects zero-sum effective weights so scoring can never silently return null.
 */
export function validateMatchingWeights(customWeights?: Partial<MatchingWeights>): MatchingWeights {
  const merged: MatchingWeights = {
    requiredSkills: customWeights?.requiredSkills ?? DEFAULT_MATCHING_WEIGHTS.requiredSkills,
    preferredSkills: customWeights?.preferredSkills ?? DEFAULT_MATCHING_WEIGHTS.preferredSkills,
    relevantExperience:
      customWeights?.relevantExperience ?? DEFAULT_MATCHING_WEIGHTS.relevantExperience,
    titleRelevance: customWeights?.titleRelevance ?? DEFAULT_MATCHING_WEIGHTS.titleRelevance,
    employmentPreference:
      customWeights?.employmentPreference ?? DEFAULT_MATCHING_WEIGHTS.employmentPreference,
    availability: customWeights?.availability ?? DEFAULT_MATCHING_WEIGHTS.availability,
    location: customWeights?.location ?? DEFAULT_MATCHING_WEIGHTS.location,
  };

  let sum = 0;
  for (const [key, value] of Object.entries(merged) as Array<[DimensionKey, number]>) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new ValidationError(`Invalid matching weight for "${key}".`, [
        { field: `weights.${key}`, issue: "Weight must be a finite number between 0 and 1." },
      ]);
    }
    if (value < 0 || value > 1) {
      throw new ValidationError(`Matching weight for "${key}" is out of range.`, [
        { field: `weights.${key}`, issue: "Weight must be between 0 and 1." },
      ]);
    }
    sum += value;
  }

  if (sum <= 0) {
    throw new ValidationError("Effective matching weights must sum to greater than zero.", [
      { field: "weights", issue: "At least one effective weight must be greater than zero." },
    ]);
  }

  return merged;
}

/**
 * Evidence-aware ranking policy:
 * 1. Scored candidates rank above unscored (`overallScore === null`).
 * 2. Candidates with sufficient evidence (`evaluabilityCoverage >= 50%`) rank ahead of
 *    low-evidence candidates (`evaluabilityCoverage < 50%`) so sparse profiles do not
 *    leapfrog thoroughly evaluated matches on a high partial percentage alone.
 * 3. Within the same evidence tier, rank by `overallScore DESC`, then `evaluabilityCoverage DESC`.
 */
export function compareMatchesByEvidence(
  a: Pick<MatchScoreResult, "overallScore" | "evaluabilityCoverage">,
  b: Pick<MatchScoreResult, "overallScore" | "evaluabilityCoverage">,
): number {
  const hasScoreA = a.overallScore !== null;
  const hasScoreB = b.overallScore !== null;
  if (hasScoreA !== hasScoreB) return hasScoreB ? 1 : -1;
  if (!hasScoreA && !hasScoreB) return b.evaluabilityCoverage - a.evaluabilityCoverage;

  const sufficientA = a.evaluabilityCoverage >= LOW_EVIDENCE_COVERAGE_THRESHOLD;
  const sufficientB = b.evaluabilityCoverage >= LOW_EVIDENCE_COVERAGE_THRESHOLD;
  if (sufficientA !== sufficientB) return sufficientB ? 1 : -1;

  const scoreDiff = (b.overallScore ?? -1) - (a.overallScore ?? -1);
  if (scoreDiff !== 0) return scoreDiff;
  return b.evaluabilityCoverage - a.evaluabilityCoverage;
}

export type DimensionKey = keyof MatchingWeights;
export type DimensionStatus = "EVALUATED" | "UNKNOWN" | "NOT_APPLICABLE";
export type EvidenceType =
  "PROFILE_FACT" | "RESUME_TEXT_MATCH" | "INFERRED_OVERLAP" | "UNKNOWN" | "NOT_APPLICABLE";

export interface ScoreDimension {
  key: DimensionKey;
  label: string;
  configuredWeight: number;
  effectiveWeight: number;
  status: DimensionStatus;
  evidenceType: EvidenceType;
  rawScore: number | null; // 0..100 or null when unknown/not applicable
  weightedContribution: number; // effectiveWeight * rawScore
  explanation: string;
}

export interface MatchJobCriteria {
  title: string;
  description: string;
  requiredSkills: string[];
  preferredSkills: string[];
  minExperienceYears?: number | null;
  maxExperienceYears?: number | null;
  workMode?: "ONSITE" | "HYBRID" | "REMOTE" | null;
  employmentType?: "FULL_TIME" | "CONTRACT" | "CONTRACT_TO_HIRE" | null;
  locationCity?: string | null;
  locationCountry?: string | null;
}

export interface MatchCandidateInput {
  candidateId: string;
  fullName: string;
  currentTitle: string | null;
  totalExperienceYears: number | null;
  skills: Array<{ name: string; yearsExperience: number | null; source: string }>;
  resumeParsedText: string | null;
  employmentPreferences: EmploymentPreference[];
  availabilityStatus: AvailabilityStatus;
  availabilityDate: string | null;
  isBench: boolean;
  benchStartDate: string | null;
  locationCity: string | null;
  locationCountry: string | null;
}

export interface SkillMatchDetail {
  skill: string;
  evidenceType: "PROFILE_FACT" | "RESUME_TEXT_MATCH";
}

export interface MatchScoreResult {
  candidateId: string;
  overallScore: number | null; // 0..100 rounded to 1 decimal, null if nothing evaluable
  evaluabilityCoverage: number; // 0..100 percentage of applicable weight that could be evaluated
  confidenceLevel: ConfidenceLevel;
  matchedRequiredSkills: SkillMatchDetail[];
  missingRequiredSkills: string[];
  matchedPreferredSkills: SkillMatchDetail[];
  missingPreferredSkills: string[];
  additionalRelevantSkills: string[];
  dimensions: ScoreDimension[];
  appliedWeights: MatchingWeights;
  unknownDimensions: DimensionKey[];
  notApplicableDimensions: DimensionKey[];
  requiresHumanReview: true;
  explanationSource: "DETERMINISTIC";
}

const STOP_WORDS = new Set([
  "and",
  "the",
  "for",
  "with",
  "that",
  "this",
  "from",
  "senior",
  "junior",
  "lead",
  "staff",
  "principal",
  "engineer",
  "developer",
  "role",
  "position",
]);

function normalizeSkill(value: string): string {
  return value.trim().toLowerCase();
}

function dedupeSkills(skills: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of skills) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    const key = normalizeSkill(trimmed);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

function textContainsToken(haystackLower: string, term: string): boolean {
  const needle = normalizeSkill(term);
  if (!needle) return false;
  // Use simple word-boundary check for short tokens like "C", "R", "Go", "SQL"
  if (needle.length <= 3 && /^[a-z0-9]+$/i.test(needle)) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${escaped}\\b`, "i").test(haystackLower);
  }
  return haystackLower.includes(needle);
}

function matchSkillList(
  targetSkills: readonly string[],
  profileSkillsLower: Set<string>,
  resumeTextLower: string,
): { matched: SkillMatchDetail[]; missing: string[] } {
  const matched: SkillMatchDetail[] = [];
  const missing: string[] = [];
  for (const skill of targetSkills) {
    const norm = normalizeSkill(skill);
    if (profileSkillsLower.has(norm)) {
      matched.push({ skill, evidenceType: "PROFILE_FACT" });
    } else if (resumeTextLower && textContainsToken(resumeTextLower, skill)) {
      matched.push({ skill, evidenceType: "RESUME_TEXT_MATCH" });
    } else {
      missing.push(skill);
    }
  }
  return { matched, missing };
}

function computeTitleRelevance(
  jobTitle: string,
  candidateTitle: string | null,
): {
  score: number | null;
  explanation: string;
} {
  if (!candidateTitle || !candidateTitle.trim()) {
    return {
      score: null,
      explanation: "Candidate current title is missing — marked unknown.",
    };
  }
  const jobLower = jobTitle.trim().toLowerCase();
  const candLower = candidateTitle.trim().toLowerCase();
  if (jobLower === candLower || candLower.includes(jobLower) || jobLower.includes(candLower)) {
    return {
      score: 100,
      explanation: `Title "${candidateTitle}" closely aligns with target role "${jobTitle}".`,
    };
  }

  const jobTokens = new Set(
    jobLower.split(/[^a-z0-9]+/).filter((t) => t.length >= 2 && !STOP_WORDS.has(t)),
  );
  const candTokens = new Set(
    candLower.split(/[^a-z0-9]+/).filter((t) => t.length >= 2 && !STOP_WORDS.has(t)),
  );
  if (jobTokens.size === 0 || candTokens.size === 0) {
    return {
      score: 50,
      explanation: `Partial comparison between "${candidateTitle}" and "${jobTitle}".`,
    };
  }

  let overlap = 0;
  for (const token of jobTokens) {
    if (candTokens.has(token)) overlap += 1;
  }
  const score = Math.round((overlap / jobTokens.size) * 100);
  return {
    score,
    explanation:
      overlap > 0
        ? `Inferred keyword overlap (${overlap}/${jobTokens.size}) between "${candidateTitle}" and "${jobTitle}".`
        : `No direct keyword overlap between "${candidateTitle}" and "${jobTitle}". Review responsibilities manually.`,
  };
}

function computeExperienceScore(
  candYears: number | null,
  minYears: number | null | undefined,
  maxYears: number | null | undefined,
): { status: DimensionStatus; score: number | null; explanation: string } {
  if (minYears == null && maxYears == null) {
    return {
      status: "NOT_APPLICABLE",
      score: null,
      explanation: "No experience range specified on job requirement.",
    };
  }
  if (candYears === null || !Number.isFinite(candYears)) {
    return {
      status: "UNKNOWN",
      score: null,
      explanation: "Candidate total experience is not recorded — marked unknown.",
    };
  }
  const min = minYears ?? 0;
  const max = maxYears ?? null;
  if (candYears >= min && (max === null || candYears <= max)) {
    return {
      status: "EVALUATED",
      score: 100,
      explanation: `${candYears} yrs meets target range (${min}${max !== null ? `–${max}` : "+"} yrs).`,
    };
  }
  if (candYears < min) {
    const gap = min - candYears;
    const score = Math.max(0, Math.round((candYears / Math.max(min, 1)) * 100));
    return {
      status: "EVALUATED",
      score,
      explanation: `${candYears} yrs is ${gap.toFixed(1)} yrs below minimum (${min} yrs).`,
    };
  }
  // Slightly above max experience is softly penalized rather than harshly rejected
  const overage = candYears - (max ?? candYears);
  const score = Math.max(60, Math.round(100 - overage * 5));
  return {
    status: "EVALUATED",
    score,
    explanation: `${candYears} yrs exceeds preferred maximum (${max} yrs); confirm seniority/rate alignment.`,
  };
}

function computeEmploymentPreferenceScore(
  candPrefs: readonly EmploymentPreference[],
  jobType: MatchJobCriteria["employmentType"],
): { status: DimensionStatus; score: number | null; explanation: string } {
  if (!jobType) {
    return {
      status: "NOT_APPLICABLE",
      score: null,
      explanation: "Job employment type not specified.",
    };
  }
  if (candPrefs.length === 0) {
    return {
      status: "UNKNOWN",
      score: null,
      explanation: "Candidate employment preferences are not recorded — marked unknown.",
    };
  }
  const prefSet = new Set(candPrefs);
  if (jobType === "FULL_TIME") {
    if (prefSet.has("FULL_TIME")) {
      return {
        status: "EVALUATED",
        score: 100,
        explanation: "Candidate accepts Full-Time employment.",
      };
    }
    return {
      status: "EVALUATED",
      score: 25,
      explanation: `Candidate prefers ${candPrefs.join(", ")} while job is Full-Time.`,
    };
  }
  // CONTRACT / CONTRACT_TO_HIRE
  const acceptsContract = prefSet.has("C2C") || prefSet.has("W2") || prefSet.has("1099");
  if (acceptsContract) {
    return {
      status: "EVALUATED",
      score: 100,
      explanation: `Candidate accepts contract engagement (${candPrefs.join(", ")}).`,
    };
  }
  return {
    status: "EVALUATED",
    score: jobType === "CONTRACT_TO_HIRE" ? 65 : 25,
    explanation: `Candidate prefers ${candPrefs.join(", ")} while job is ${jobType.replace(/_/g, " ")}.`,
  };
}

function computeAvailabilityScore(
  availabilityStatus: AvailabilityStatus,
  isBench: boolean,
): { status: DimensionStatus; score: number | null; explanation: string } {
  if (availabilityStatus === "UNKNOWN") {
    if (isBench) {
      return {
        status: "EVALUATED",
        score: 90,
        explanation: "Candidate is marked on Bench (exact availability date not specified).",
      };
    }
    return {
      status: "UNKNOWN",
      score: null,
      explanation: "Candidate availability is unknown — not assumed unavailable.",
    };
  }
  const scoreMap: Record<
    Exclude<AvailabilityStatus, "UNKNOWN">,
    { score: number; label: string }
  > = {
    IMMEDIATE: { score: 100, label: "Immediate availability." },
    WITHIN_15_DAYS: { score: 90, label: "Available within 15 days." },
    WITHIN_30_DAYS: { score: 75, label: "Available within 30 days." },
    WITHIN_60_DAYS: { score: 50, label: "Available within 60 days." },
    NOT_AVAILABLE: { score: 10, label: "Currently marked not available." },
  };
  const entry = scoreMap[availabilityStatus];
  return {
    status: "EVALUATED",
    score: entry.score,
    explanation: isBench ? `${entry.label} (Bench resource.)` : entry.label,
  };
}

function computeLocationScore(
  job: MatchJobCriteria,
  candCity: string | null,
  candCountry: string | null,
): { status: DimensionStatus; score: number | null; explanation: string } {
  if (job.workMode === "REMOTE") {
    return {
      status: "NOT_APPLICABLE",
      score: null,
      explanation: "Remote role — location weight redistributed across applicable dimensions.",
    };
  }
  if (!job.locationCity && !job.locationCountry) {
    return {
      status: "NOT_APPLICABLE",
      score: null,
      explanation: "Job location not specified — weight redistributed.",
    };
  }
  if (!candCity && !candCountry) {
    return {
      status: "UNKNOWN",
      score: null,
      explanation: "Candidate location is missing — marked unknown.",
    };
  }
  const jobCity = job.locationCity?.trim().toLowerCase() ?? "";
  const jobCountry = job.locationCountry?.trim().toLowerCase() ?? "";
  const cCity = candCity?.trim().toLowerCase() ?? "";
  const cCountry = candCountry?.trim().toLowerCase() ?? "";

  if (jobCity && cCity && jobCity === cCity) {
    return {
      status: "EVALUATED",
      score: 100,
      explanation: `Exact city match (${candCity}).`,
    };
  }
  if (jobCountry && cCountry && jobCountry === cCountry) {
    return {
      status: "EVALUATED",
      score: job.workMode === "HYBRID" ? 65 : 50,
      explanation: `Same country (${candCountry}), different city from ${job.locationCity ?? job.locationCountry}.`,
    };
  }
  return {
    status: "EVALUATED",
    score: 20,
    explanation: `Candidate location (${[candCity, candCountry].filter(Boolean).join(", ")}) differs from target (${[job.locationCity, job.locationCountry].filter(Boolean).join(", ")}). Confirm relocation willingness.`,
  };
}

/**
 * Evaluates a candidate against job criteria using transparent deterministic scoring
 * and automatic weight normalization over applicable/evaluable dimensions.
 */
export function evaluateCandidateMatch(
  job: MatchJobCriteria,
  candidate: MatchCandidateInput,
  customWeights?: Partial<MatchingWeights>,
): MatchScoreResult {
  const weights = validateMatchingWeights(customWeights);

  const reqSkills = dedupeSkills(job.requiredSkills);
  const prefSkills = dedupeSkills(job.preferredSkills);
  const profileSkillsLower = new Set(candidate.skills.map((s) => normalizeSkill(s.name)));
  const resumeTextLower = (candidate.resumeParsedText ?? "").toLowerCase();
  const hasAnySkillEvidence = candidate.skills.length > 0 || resumeTextLower.length >= 20;

  const reqEval = matchSkillList(reqSkills, profileSkillsLower, resumeTextLower);
  const prefEval = matchSkillList(prefSkills, profileSkillsLower, resumeTextLower);

  const reqOrPrefLower = new Set([...reqSkills, ...prefSkills].map(normalizeSkill));
  const additionalRelevantSkills = candidate.skills
    .map((s) => s.name)
    .filter((name) => !reqOrPrefLower.has(normalizeSkill(name)))
    .slice(0, 20);

  const rawDimensions: Array<{
    key: DimensionKey;
    label: string;
    configuredWeight: number;
    status: DimensionStatus;
    evidenceType: EvidenceType;
    rawScore: number | null;
    explanation: string;
  }> = [];

  // 1. Required skills
  if (reqSkills.length === 0) {
    rawDimensions.push({
      key: "requiredSkills",
      label: "Required Skills",
      configuredWeight: weights.requiredSkills,
      status: "NOT_APPLICABLE",
      evidenceType: "NOT_APPLICABLE",
      rawScore: null,
      explanation: "No required skills listed for this job.",
    });
  } else if (!hasAnySkillEvidence) {
    rawDimensions.push({
      key: "requiredSkills",
      label: "Required Skills",
      configuredWeight: weights.requiredSkills,
      status: "UNKNOWN",
      evidenceType: "UNKNOWN",
      rawScore: null,
      explanation: "No structured skills or approved parsed resume text available yet.",
    });
  } else {
    const score = Math.round((reqEval.matched.length / reqSkills.length) * 100);
    const hasResumeOnly = reqEval.matched.some((m) => m.evidenceType === "RESUME_TEXT_MATCH");
    rawDimensions.push({
      key: "requiredSkills",
      label: "Required Skills",
      configuredWeight: weights.requiredSkills,
      status: "EVALUATED",
      evidenceType: hasResumeOnly ? "RESUME_TEXT_MATCH" : "PROFILE_FACT",
      rawScore: score,
      explanation: `Matched ${reqEval.matched.length}/${reqSkills.length} required skills${
        reqEval.missing.length > 0 ? ` (missing: ${reqEval.missing.join(", ")})` : ""
      }.`,
    });
  }

  // 2. Preferred skills
  if (prefSkills.length === 0) {
    rawDimensions.push({
      key: "preferredSkills",
      label: "Preferred Skills",
      configuredWeight: weights.preferredSkills,
      status: "NOT_APPLICABLE",
      evidenceType: "NOT_APPLICABLE",
      rawScore: null,
      explanation: "No preferred skills listed for this job.",
    });
  } else if (!hasAnySkillEvidence) {
    rawDimensions.push({
      key: "preferredSkills",
      label: "Preferred Skills",
      configuredWeight: weights.preferredSkills,
      status: "UNKNOWN",
      evidenceType: "UNKNOWN",
      rawScore: null,
      explanation: "No structured skills or approved parsed resume text available yet.",
    });
  } else {
    const score = Math.round((prefEval.matched.length / prefSkills.length) * 100);
    const hasResumeOnly = prefEval.matched.some((m) => m.evidenceType === "RESUME_TEXT_MATCH");
    rawDimensions.push({
      key: "preferredSkills",
      label: "Preferred Skills",
      configuredWeight: weights.preferredSkills,
      status: "EVALUATED",
      evidenceType: hasResumeOnly ? "RESUME_TEXT_MATCH" : "PROFILE_FACT",
      rawScore: score,
      explanation: `Matched ${prefEval.matched.length}/${prefSkills.length} preferred skills.`,
    });
  }

  // 3. Relevant experience
  const expResult = computeExperienceScore(
    candidate.totalExperienceYears,
    job.minExperienceYears,
    job.maxExperienceYears,
  );
  rawDimensions.push({
    key: "relevantExperience",
    label: "Relevant Experience",
    configuredWeight: weights.relevantExperience,
    status: expResult.status,
    evidenceType: expResult.status === "EVALUATED" ? "PROFILE_FACT" : expResult.status,
    rawScore: expResult.score,
    explanation: expResult.explanation,
  });

  // 4. Title relevance
  const titleResult = computeTitleRelevance(job.title, candidate.currentTitle);
  rawDimensions.push({
    key: "titleRelevance",
    label: "Job Title Relevance",
    configuredWeight: weights.titleRelevance,
    status: titleResult.score === null ? "UNKNOWN" : "EVALUATED",
    evidenceType: titleResult.score === null ? "UNKNOWN" : "INFERRED_OVERLAP",
    rawScore: titleResult.score,
    explanation: titleResult.explanation,
  });

  // 5. Employment preference compatibility
  const empResult = computeEmploymentPreferenceScore(
    candidate.employmentPreferences,
    job.employmentType,
  );
  rawDimensions.push({
    key: "employmentPreference",
    label: "Employment Preference",
    configuredWeight: weights.employmentPreference,
    status: empResult.status,
    evidenceType: empResult.status === "EVALUATED" ? "PROFILE_FACT" : empResult.status,
    rawScore: empResult.score,
    explanation: empResult.explanation,
  });

  // 6. Availability compatibility
  const availResult = computeAvailabilityScore(candidate.availabilityStatus, candidate.isBench);
  rawDimensions.push({
    key: "availability",
    label: "Availability",
    configuredWeight: weights.availability,
    status: availResult.status,
    evidenceType: availResult.status === "EVALUATED" ? "PROFILE_FACT" : availResult.status,
    rawScore: availResult.score,
    explanation: availResult.explanation,
  });

  // 7. Location compatibility
  const locResult = computeLocationScore(job, candidate.locationCity, candidate.locationCountry);
  rawDimensions.push({
    key: "location",
    label: "Location Compatibility",
    configuredWeight: weights.location,
    status: locResult.status,
    evidenceType: locResult.status === "EVALUATED" ? "PROFILE_FACT" : locResult.status,
    rawScore: locResult.score,
    explanation: locResult.explanation,
  });

  // Normalize weights strictly over EVALUATED dimensions
  const applicableTotal = rawDimensions
    .filter((d) => d.status !== "NOT_APPLICABLE")
    .reduce((sum, d) => sum + d.configuredWeight, 0);
  const evaluatedTotal = rawDimensions
    .filter((d) => d.status === "EVALUATED" && d.rawScore !== null)
    .reduce((sum, d) => sum + d.configuredWeight, 0);

  const dimensions: ScoreDimension[] = rawDimensions.map((d) => {
    const isEval = d.status === "EVALUATED" && d.rawScore !== null && evaluatedTotal > 0;
    const effectiveWeight = isEval ? d.configuredWeight / evaluatedTotal : 0;
    const weightedContribution = isEval ? effectiveWeight * (d.rawScore ?? 0) : 0;
    return {
      ...d,
      effectiveWeight: Math.round(effectiveWeight * 10000) / 10000,
      weightedContribution: Math.round(weightedContribution * 100) / 100,
    };
  });

  const overallScore =
    evaluatedTotal > 0
      ? Math.round(
          Math.min(
            100,
            Math.max(
              0,
              dimensions.reduce((sum, d) => sum + d.weightedContribution, 0),
            ),
          ) * 10,
        ) / 10
      : null;

  const evaluabilityCoverage =
    applicableTotal > 0 ? Math.round((evaluatedTotal / applicableTotal) * 100) : 0;
  const confidenceLevel = classifyConfidenceLevel(evaluabilityCoverage);

  return {
    candidateId: candidate.candidateId,
    overallScore,
    evaluabilityCoverage,
    confidenceLevel,
    matchedRequiredSkills: reqEval.matched,
    missingRequiredSkills: reqEval.missing,
    matchedPreferredSkills: prefEval.matched,
    missingPreferredSkills: prefEval.missing,
    additionalRelevantSkills,
    dimensions,
    appliedWeights: weights,
    unknownDimensions: dimensions.filter((d) => d.status === "UNKNOWN").map((d) => d.key),
    notApplicableDimensions: dimensions
      .filter((d) => d.status === "NOT_APPLICABLE")
      .map((d) => d.key),
    requiresHumanReview: true,
    explanationSource: "DETERMINISTIC",
  };
}

import { computeIntakeFingerprint } from "@/modules/job-alerts/fingerprint";

const KNOWN_SKILLS = [
  "python",
  "pyspark",
  "sql",
  "postgresql",
  "snowflake",
  "databricks",
  "bigquery",
  "airflow",
  "dbt",
  "aws",
  "gcp",
  "azure",
  "java",
  "spring boot",
  "typescript",
  "javascript",
  "react",
  "next.js",
  "node.js",
  "docker",
  "kubernetes",
  "terraform",
  "kafka",
  "fastapi",
  "graphql",
];

/**
 * Treats pasted/email/API requirement text strictly as untrusted data.
 * Strips `<script>`/`<style>` blocks, HTML tags, and control characters before extraction.
 */
export function sanitizeUntrustedRequirementText(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .trim()
    .slice(0, 20000);
}

export interface ExtractedRequirementDraft {
  sanitizedText: string;
  title: string;
  skills: string[];
  location: string | null;
  minExp: number | null;
  maxExp: number | null;
  workMode: "ONSITE" | "HYBRID" | "REMOTE" | null;
  employmentType: "FULL_TIME" | "CONTRACT" | "C2C" | "W2" | null;
  intakeFingerprint: string;
}

/**
 * Deterministic, safe draft extractor (zero shell execution, zero external LLM calls).
 * Every extracted intake still requires mandatory authorized human approval before activation.
 */
export function extractRequirementDraft(params: {
  rawText: string;
  titleOverride?: string;
  skillsOverride?: string[];
  locationOverride?: string;
  minExpOverride?: number;
  maxExpOverride?: number;
  workModeOverride?: "ONSITE" | "HYBRID" | "REMOTE";
  employmentTypeOverride?: "FULL_TIME" | "CONTRACT" | "C2C" | "W2";
}): ExtractedRequirementDraft {
  const sanitizedText = sanitizeUntrustedRequirementText(params.rawText);
  const lower = sanitizedText.toLowerCase();

  const firstLine = sanitizedText
    .split("\n")
    .map((l) => l.replace(/^(role|title|position|subject)\s*:\s*/i, "").trim())
    .find((l) => l.length >= 3);
  const title = (params.titleOverride?.trim() || firstLine || "Untitled Requirement").slice(0, 200);

  const detectedSkills = KNOWN_SKILLS.filter((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(lower);
  });
  const skills = Array.from(
    new Set([...(params.skillsOverride ?? []).map((s) => s.trim()), ...detectedSkills]),
  )
    .filter(Boolean)
    .slice(0, 40);

  const expMatch = /(\d{1,2})\s*(?:-|to)\s*(\d{1,2})\s*(?:\+?\s*)?(?:years|yrs)/i.exec(
    sanitizedText,
  );
  const singleExpMatch = /(\d{1,2})\s*\+?\s*(?:years|yrs)/i.exec(sanitizedText);
  const minExp =
    params.minExpOverride ??
    (expMatch ? Number(expMatch[1]) : singleExpMatch ? Number(singleExpMatch[1]) : null);
  const maxExp = params.maxExpOverride ?? (expMatch ? Number(expMatch[2]) : null);

  const workMode =
    params.workModeOverride ??
    (/\bremote\b/i.test(lower)
      ? "REMOTE"
      : /\bhybrid\b/i.test(lower)
        ? "HYBRID"
        : /\bonsite\b|\bon-site\b/i.test(lower)
          ? "ONSITE"
          : null);

  const employmentType =
    params.employmentTypeOverride ??
    (/\bc2c\b/i.test(lower)
      ? "C2C"
      : /\bw2\b/i.test(lower)
        ? "W2"
        : /\bcontract\b/i.test(lower)
          ? "CONTRACT"
          : /\bfull[- ]?time\b/i.test(lower)
            ? "FULL_TIME"
            : null);

  const locMatch = /location\s*:\s*([^\n,;]{2,80})/i.exec(sanitizedText);
  const location = params.locationOverride?.trim() || locMatch?.[1]?.trim() || null;

  return {
    sanitizedText,
    title,
    skills,
    location,
    minExp,
    maxExp,
    workMode,
    employmentType,
    intakeFingerprint: computeIntakeFingerprint(title, skills),
  };
}

/**
 * Simple Jaccard token similarity check to flag likely duplicate active OPEN jobs.
 */
export function findLikelyDuplicateJobId(params: {
  title: string;
  skills: readonly string[];
  activeJobs: ReadonlyArray<{ id: string; title: string; skills: readonly string[] }>;
}): string | null {
  const targetTokens = new Set(
    `${params.title} ${params.skills.join(" ")}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2),
  );
  if (targetTokens.size === 0) return null;

  for (const job of params.activeJobs) {
    const jobTokens = new Set(
      `${job.title} ${job.skills.join(" ")}`
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 2),
    );
    if (jobTokens.size === 0) continue;
    let inter = 0;
    for (const tok of targetTokens) {
      if (jobTokens.has(tok)) inter += 1;
    }
    const union = targetTokens.size + jobTokens.size - inter;
    const score = union > 0 ? inter / union : 0;
    if (score >= 0.7) {
      return job.id;
    }
  }
  return null;
}

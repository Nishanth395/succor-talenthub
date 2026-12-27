import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AiEmbeddingClient } from "@/lib/ai/client";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import {
  BOOLEAN_SEARCH_TEMPLATES,
  evaluateBooleanAst,
  generateBooleanQuery,
  MAX_PAREN_DEPTH,
  validateBooleanQuery,
} from "@/modules/matching/boolean-search";
import type { MatchCandidateRecord, MatchingRepository } from "@/modules/matching/repository";
import {
  matchCandidatesRequestSchema,
  resourceSearchQuerySchema,
} from "@/modules/matching/schemas";
import {
  classifyConfidenceLevel,
  compareMatchesByEvidence,
  DEFAULT_MATCHING_WEIGHTS,
  evaluateCandidateMatch,
  type MatchJobCriteria,
  validateMatchingWeights,
} from "@/modules/matching/scoring";
import { createMatchingService } from "@/modules/matching/service";

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: "00000000-0000-0000-0000-000000000010",
    identityUid: "fb-rec-1",
    email: "rec@succortech.example",
    fullName: "Recruiter One",
    roles: ["RECRUITER"],
    managedAccountIds: [],
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<MatchCandidateRecord> = {}): MatchCandidateRecord {
  return {
    candidateId: "00000000-0000-0000-0000-000000000101",
    fullName: "Asha Verma",
    currentTitle: "Senior Data Engineer",
    currentCompany: "DataWorks",
    totalExperienceYears: 6,
    skills: [
      { name: "Python", yearsExperience: 5, source: "RECRUITER_ADDED" },
      { name: "PySpark", yearsExperience: 3, source: "RECRUITER_ADDED" },
      { name: "Snowflake", yearsExperience: 2, source: "RECRUITER_ADDED" },
      { name: "Docker", yearsExperience: 2, source: "RECRUITER_ADDED" },
    ],
    resumeParsedText: "Built scalable ETL pipelines using Airflow and SQL.",
    latestResumeVersionId: "00000000-0000-0000-0000-000000000201",
    employmentPreferences: ["C2C", "W2"],
    availabilityStatus: "IMMEDIATE",
    availabilityDate: null,
    isBench: true,
    benchStartDate: "2026-12-01",
    locationCity: "Hyderabad",
    locationCountry: "IN",
    ...overrides,
  };
}

function makeJob(overrides: Partial<MatchJobCriteria> = {}): MatchJobCriteria {
  return {
    title: "Data Engineer",
    description: "Python and PySpark ETL engineer with Snowflake or Airflow.",
    requiredSkills: ["Python", "PySpark", "SQL"],
    preferredSkills: ["Snowflake", "dbt"],
    minExperienceYears: 4,
    maxExperienceYears: 9,
    workMode: "HYBRID",
    employmentType: "CONTRACT",
    locationCity: "Hyderabad",
    locationCountry: "IN",
    ...overrides,
  };
}

describe("Phase C: Boolean search generator & validator", () => {
  it("generates parenthesized, quoted Boolean queries and preserves original requirement", () => {
    const out = generateBooleanQuery({
      jobTitle: "Data Engineer",
      alternativeTitles: ["ETL Developer"],
      requiredSkills: ["Python", "PySpark"],
      preferredSkills: ["Snowflake", "BigQuery"],
      technologies: ["Airflow", "dbt"],
      excludedTerms: ["Intern"],
      location: "Austin",
      minExperienceYears: 4,
      maxExperienceYears: 10,
      employmentPreferences: ["C2C", "W2"],
      originalRequirement: "Need senior Data Engineer for lakehouse migration.",
    });

    expect(out.query).toContain('("Data Engineer" OR "ETL Developer")');
    expect(out.query).toContain("AND Python");
    expect(out.query).toContain("AND (Airflow OR dbt)");
    expect(out.query).toContain("NOT Intern");
    expect(out.originalRequirement).toBe("Need senior Data Engineer for lakehouse migration.");
    expect(validateBooleanQuery(out.query).valid).toBe(true);
    expect(BOOLEAN_SEARCH_TEMPLATES.length).toBeGreaterThanOrEqual(5);
  });

  it("catches invalid Boolean syntax and safely warns on SQL punctuation", () => {
    expect(validateBooleanQuery("").valid).toBe(false);
    expect(validateBooleanQuery('("Data Engineer" OR "ETL Developer"').valid).toBe(false);
    expect(validateBooleanQuery("()").valid).toBe(false);
    expect(validateBooleanQuery('"unclosed phrase').valid).toBe(false);
    expect(validateBooleanQuery("Python AND").valid).toBe(false);
    expect(validateBooleanQuery("Python OR").valid).toBe(false);
    expect(validateBooleanQuery("Python NOT").valid).toBe(false);

    const sqlLike = validateBooleanQuery("Python; DROP TABLE candidates --");
    expect(sqlLike.warnings.length).toBeGreaterThan(0);
  });

  it("evaluates Boolean AST with exact phrases, OR, AND, and NOT", () => {
    const parsed = validateBooleanQuery(
      '("Data Engineer" OR "ETL Developer") AND Python AND (Snowflake OR BigQuery) NOT Intern',
    );
    expect(parsed.valid).toBe(true);
    expect(
      evaluateBooleanAst(
        parsed.ast!,
        "Senior Data Engineer experienced in Python and Snowflake pipelines.",
      ),
    ).toBe(true);
    expect(evaluateBooleanAst(parsed.ast!, "Data Engineer Intern with Python and Snowflake.")).toBe(
      false,
    );
    expect(evaluateBooleanAst(parsed.ast!, "Backend Developer with Java and Kafka.")).toBe(false);
  });

  it("validates technology resource inventory filters", () => {
    const valid = resourceSearchQuerySchema.parse({
      primaryTech: "Python",
      secondaryTech: "React, TypeScript",
      minExperience: "2",
      maxExperience: "10",
      employmentPreferences: "c2c,w2",
      isBench: "true",
      sortBy: "EXPERIENCE",
    });
    expect(valid.secondaryTech).toEqual(["React", "TypeScript"]);
    expect(valid.employmentPreferences).toEqual(["C2C", "W2"]);
    expect(() =>
      resourceSearchQuerySchema.parse({ minExperience: "9", maxExperience: "2" }),
    ).toThrow();
  });
});

describe("Phase C: deterministic Resume-to-JD scoring & weight normalization", () => {
  it("scores matched/missing skills, distinguishes profile facts vs resume text, and tracks extras", () => {
    const result = evaluateCandidateMatch(makeJob(), makeCandidate());
    expect(result.requiresHumanReview).toBe(true);
    expect(result.overallScore).not.toBeNull();
    expect(result.overallScore!).toBeGreaterThan(80);
    expect(result.matchedRequiredSkills).toEqual([
      { skill: "Python", evidenceType: "PROFILE_FACT" },
      { skill: "PySpark", evidenceType: "PROFILE_FACT" },
      { skill: "SQL", evidenceType: "RESUME_TEXT_MATCH" },
    ]);
    expect(result.missingRequiredSkills).toEqual([]);
    expect(result.matchedPreferredSkills).toEqual([
      { skill: "Snowflake", evidenceType: "PROFILE_FACT" },
    ]);
    expect(result.missingPreferredSkills).toEqual(["dbt"]);
    expect(result.additionalRelevantSkills).toContain("Docker");
    expect(result.evaluabilityCoverage).toBe(100);
  });

  it("marks missing candidate data UNKNOWN (never 0) and redistributes weights on REMOTE roles", () => {
    const sparseCandidate = makeCandidate({
      totalExperienceYears: null,
      skills: [{ name: "Python", yearsExperience: null, source: "RECRUITER_ADDED" }],
      resumeParsedText: null,
      employmentPreferences: [],
      availabilityStatus: "UNKNOWN",
      isBench: false,
      locationCity: null,
      locationCountry: null,
    });
    const remoteJob = makeJob({
      workMode: "REMOTE",
      requiredSkills: ["Python"],
      preferredSkills: [],
      locationCity: null,
      locationCountry: null,
    });

    const result = evaluateCandidateMatch(remoteJob, sparseCandidate);
    expect(result.notApplicableDimensions).toContain("location");
    expect(result.notApplicableDimensions).toContain("preferredSkills");
    expect(result.unknownDimensions).toContain("relevantExperience");
    expect(result.unknownDimensions).toContain("employmentPreference");
    expect(result.unknownDimensions).toContain("availability");
    expect(result.evaluabilityCoverage).toBeLessThan(100);

    const effWeightSum = result.dimensions.reduce((sum, d) => sum + d.effectiveWeight, 0);
    expect(effWeightSum).toBeCloseTo(1, 2);
    // Python matched (100%) and title matched (100%) -> should NOT be dragged down by missing fields!
    expect(result.overallScore).toBe(100);
  });

  it("supports custom configurable weights and soft experience range scoring", () => {
    const belowMin = evaluateCandidateMatch(
      makeJob({ minExperienceYears: 10, maxExperienceYears: 15 }),
      makeCandidate({ totalExperienceYears: 5 }),
    );
    const expDim = belowMin.dimensions.find((d) => d.key === "relevantExperience");
    expect(expDim?.rawScore).toBe(50);

    const aboveMax = evaluateCandidateMatch(
      makeJob({ minExperienceYears: 2, maxExperienceYears: 4 }),
      makeCandidate({ totalExperienceYears: 6 }),
    );
    const overDim = aboveMax.dimensions.find((d) => d.key === "relevantExperience");
    expect(overDim?.rawScore).toBe(90);

    const custom = evaluateCandidateMatch(makeJob(), makeCandidate(), {
      ...DEFAULT_MATCHING_WEIGHTS,
      requiredSkills: 0.7,
      preferredSkills: 0.3,
      relevantExperience: 0,
      titleRelevance: 0,
      employmentPreference: 0,
      availability: 0,
      location: 0,
    });
    expect(custom.appliedWeights.requiredSkills).toBe(0.7);
    expect(custom.overallScore).not.toBeNull();
  });
});

describe("Phase C: service RBAC, bench ranking, AI failure handling & human review", () => {
  function setup(aiClient?: AiEmbeddingClient) {
    const audits: AuditEventInput[] = [];
    const auditWriter: AuditLogWriter = {
      write: vi.fn(async (event) => {
        audits.push(event);
      }),
    };
    const strongBench = makeCandidate({
      candidateId: "00000000-0000-0000-0000-000000000101",
      fullName: "Strong Bench",
      isBench: true,
    });
    const weakBench = makeCandidate({
      candidateId: "00000000-0000-0000-0000-000000000102",
      fullName: "Weak Bench",
      isBench: true,
      currentTitle: "Receptionist",
      skills: [{ name: "Excel", yearsExperience: 2, source: "RECRUITER_ADDED" }],
      resumeParsedText: "Front desk scheduling.",
      employmentPreferences: ["FULL_TIME"],
      availabilityStatus: "NOT_AVAILABLE",
    });

    const repository: MatchingRepository = {
      searchResources: vi.fn(async () => []),
      loadJobCriteria: vi.fn(async () => ({
        ...makeJob(),
        jobId: "00000000-0000-0000-0000-000000000300",
        jobCode: "STS-2026-0001",
        accountId: "00000000-0000-0000-0000-000000000400",
        status: "OPEN",
      })),
      loadMatchableCandidates: vi.fn(async () => [weakBench, strongBench]),
      saveMatchReview: vi.fn(async (input, actorId) => ({
        id: "00000000-0000-0000-0000-000000000500",
        jobId: input.jobId ?? null,
        candidateId: input.candidateId,
        candidateName: "Strong Bench",
        resumeVersionId: input.resumeVersionId ?? null,
        overallScore: input.overallScore ?? null,
        evaluabilityCoverage: input.evaluabilityCoverage,
        scoringWeights: input.scoringWeights,
        scoreBreakdown: input.scoreBreakdown,
        reviewStatus: input.reviewStatus,
        reviewerNotes: input.reviewerNotes ?? null,
        explanationSource: input.explanationSource,
        reviewedBy: actorId,
        reviewedByName: "Recruiter One",
        reviewedAt: new Date("2026-12-27T00:00:00Z"),
        createdAt: new Date("2026-12-27T00:00:00Z"),
      })),
      listMatchReviews: vi.fn(async () => []),
    };

    return {
      service: createMatchingService({ repository, auditWriter, aiClient }),
      repository,
      audits,
    };
  }

  it("blocks HR and ACCOUNT_TEAM from unrestricted resource search and matching", async () => {
    const { service } = setup();
    for (const role of ["HR", "ACCOUNT_TEAM"] as const) {
      const actor = makeActor({ roles: [role], managedAccountIds: ["acc-1"] });
      await expect(
        service.searchResources(actor, { sortBy: "UPDATED", limit: 20 }),
      ).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        service.evaluateMatches(
          actor,
          { title: "Data Engineer", benchOnly: true, includeAiExplanation: false, limit: 10 },
          "req_deny",
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        service.recordMatchReview(
          actor,
          {
            candidateId: "00000000-0000-0000-0000-000000000101",
            reviewStatus: "RELEVANT",
            evaluabilityCoverage: 90,
            scoringWeights: {},
            scoreBreakdown: {},
            explanationSource: "DETERMINISTIC",
          },
          "req_deny_rev",
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("ranks stronger bench candidates higher and writes BENCH_MATCH_VIEWED audit", async () => {
    const { service, audits } = setup();
    const res = await service.evaluateMatches(
      makeActor({ roles: ["MANAGER"] }),
      {
        jobId: "00000000-0000-0000-0000-000000000300",
        benchOnly: true,
        includeAiExplanation: false,
        limit: 10,
      },
      "req_bench",
    );
    expect(res.matches[0]?.fullName).toBe("Strong Bench");
    expect((res.matches[0]?.overallScore ?? 0) > (res.matches[1]?.overallScore ?? 0)).toBe(true);
    expect(audits[0]).toMatchObject({ action: "BENCH_MATCH_VIEWED" });
  });

  it("degrades gracefully when AI provider fails/times out and strips candidate PII", async () => {
    const explainSpy = vi.fn(async () => {
      throw new Error("AI timeout after 8000ms");
    });
    const aiClient: AiEmbeddingClient = {
      embedQuery: vi.fn(),
      explainMatch: explainSpy,
    };
    const { service } = setup(aiClient);

    const res = await service.evaluateMatches(
      makeActor(),
      {
        jobId: "00000000-0000-0000-0000-000000000300",
        benchOnly: false,
        includeAiExplanation: true,
        limit: 5,
      },
      "req_ai_fail",
    );

    expect(res.matches.length).toBe(2);
    expect(res.matches[0]?.overallScore).not.toBeNull();
    expect(res.aiNotice).toContain("AI timeout");
    expect(explainSpy).toHaveBeenCalledTimes(1);
    const sentPayload = JSON.stringify(explainSpy.mock.calls[0]);
    expect(sentPayload).not.toContain("Strong Bench");
    expect(sentPayload).not.toContain("Weak Bench");
  });

  it("persists human review decisions and logs MATCH_REVIEW_RECORDED", async () => {
    const { service, audits } = setup();
    const saved = await service.recordMatchReview(
      makeActor({ roles: ["RECRUITER"] }),
      {
        jobId: "00000000-0000-0000-0000-000000000300",
        candidateId: "00000000-0000-0000-0000-000000000101",
        overallScore: 91.5,
        evaluabilityCoverage: 100,
        scoringWeights: { ...DEFAULT_MATCHING_WEIGHTS },
        scoreBreakdown: {},
        reviewStatus: "RELEVANT",
        reviewerNotes: "Strong ETL experience — schedule screening call.",
        explanationSource: "DETERMINISTIC",
      },
      "req_rev_ok",
    );
    expect(saved.reviewStatus).toBe("RELEVANT");
    expect(audits[0]).toMatchObject({ action: "MATCH_REVIEW_RECORDED" });
  });
});

describe("Phase C: migration 0008 & Drizzle journal alignment", () => {
  it("registers 0008_phase_c_matching_reviews cleanly in _journal.json and SQL exists", () => {
    const repoRoot = resolve(process.cwd(), "..", "..");
    const journalPath = resolve(repoRoot, "db/migrations/meta/_journal.json");
    const sqlPath = resolve(repoRoot, "db/migrations/0008_phase_c_matching_reviews.sql");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
      entries: Array<{ idx: number; tag: string }>;
    };
    const last = journal.entries[journal.entries.length - 1];
    expect(last?.idx).toBe(8);
    expect(last?.tag).toBe("0008_phase_c_matching_reviews");

    const sqlText = readFileSync(sqlPath, "utf8");
    expect(sqlText).toContain("candidate_match_reviews");
    expect(sqlText).toContain("idx_skills_lower_name");
    expect(sqlText).toContain("ON DELETE set null");
    expect(sqlText).toContain("candidate_match_reviews_coverage_range_check");
    expect(sqlText).toContain(
      'GRANT SELECT, INSERT ON TABLE "candidate_match_reviews" TO talenthub_app',
    );
    expect(sqlText).toContain(
      'REVOKE UPDATE, DELETE ON TABLE "candidate_match_reviews" FROM talenthub_app',
    );
  });
});

describe("Phase C hardening: weights, confidence ranking, Boolean depth & preferred skills", () => {
  it("rejects zero-sum, negative, extreme (>1), NaN, and Infinity weights via API schema and direct call", () => {
    const zeroWeights = {
      requiredSkills: 0,
      preferredSkills: 0,
      relevantExperience: 0,
      titleRelevance: 0,
      employmentPreference: 0,
      availability: 0,
      location: 0,
    };

    expect(
      matchCandidatesRequestSchema.safeParse({
        title: "Data Engineer",
        weights: zeroWeights,
      }).success,
    ).toBe(false);

    expect(() => validateMatchingWeights(zeroWeights)).toThrow(/greater than zero/i);
    expect(() =>
      evaluateCandidateMatch(makeJob(), makeCandidate(), { requiredSkills: -0.2 }),
    ).toThrow(/out of range/i);
    expect(() => evaluateCandidateMatch(makeJob(), makeCandidate(), { requiredSkills: 5 })).toThrow(
      /out of range/i,
    );
    expect(() =>
      evaluateCandidateMatch(makeJob(), makeCandidate(), { requiredSkills: Number.NaN }),
    ).toThrow(/Invalid matching weight/i);
    expect(() =>
      evaluateCandidateMatch(makeJob(), makeCandidate(), {
        preferredSkills: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(/Invalid matching weight/i);
  });

  it("classifies confidence levels and ranks sufficient-evidence candidates above low-evidence scores", () => {
    expect(classifyConfidenceLevel(0)).toBe("LOW");
    expect(classifyConfidenceLevel(49.9)).toBe("LOW");
    expect(classifyConfidenceLevel(50)).toBe("MEDIUM");
    expect(classifyConfidenceLevel(79.9)).toBe("MEDIUM");
    expect(classifyConfidenceLevel(80)).toBe("HIGH");
    expect(classifyConfidenceLevel(100)).toBe("HIGH");

    const lowEvidenceHighPct = { overallScore: 100, evaluabilityCoverage: 25 };
    const verifiedStrong = { overallScore: 88, evaluabilityCoverage: 95 };
    const unscored = { overallScore: null, evaluabilityCoverage: 0 };

    const ranked = [unscored, lowEvidenceHighPct, verifiedStrong].sort(compareMatchesByEvidence);
    expect(ranked).toEqual([verifiedStrong, lowEvidenceHighPct, unscored]);

    const result = evaluateCandidateMatch(
      makeJob(),
      makeCandidate({
        totalExperienceYears: null,
        skills: [],
        resumeParsedText: null,
        employmentPreferences: [],
        availabilityStatus: "UNKNOWN",
        isBench: false,
        locationCity: null,
        locationCountry: null,
      }),
    );
    expect(result.evaluabilityCoverage).toBeLessThan(50);
    expect(result.confidenceLevel).toBe("LOW");
  });

  it("enforces MAX_PAREN_DEPTH and keeps preferred skills out of mandatory AND filters", () => {
    const withinLimit = `${"(".repeat(MAX_PAREN_DEPTH)}Python${")".repeat(MAX_PAREN_DEPTH)}`;
    expect(validateBooleanQuery(withinLimit).valid).toBe(true);

    const tooDeep = `${"(".repeat(MAX_PAREN_DEPTH + 1)}Python${")".repeat(MAX_PAREN_DEPTH + 1)}`;
    const deepResult = validateBooleanQuery(tooDeep);
    expect(deepResult.valid).toBe(false);
    expect(deepResult.errors.some((e) => e.includes(`depth (${MAX_PAREN_DEPTH})`))).toBe(true);

    const generated = generateBooleanQuery({
      jobTitle: "Data Engineer",
      requiredSkills: ["Python"],
      preferredSkills: ["Snowflake", "BigQuery"],
    });
    expect(generated.query).not.toContain("Snowflake");
    expect(generated.query).not.toContain("BigQuery");
    expect(generated.metadata.preferredSkillsNote).toEqual(["Snowflake", "BigQuery"]);

    // When ONLY preferred skills are provided, emit a standalone OR group so query is not empty
    const onlyPreferred = generateBooleanQuery({
      preferredSkills: ["Snowflake", "BigQuery"],
    });
    expect(onlyPreferred.query).toBe("(Snowflake OR BigQuery)");
  });
});

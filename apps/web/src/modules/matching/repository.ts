import "server-only";

import { and, desc, eq, ilike, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  candidateMatchReviews,
  candidates,
  candidateSkills,
  jobs,
  jobSkills,
  resumeVersions,
  skills,
  users,
} from "@/lib/db/schema";
import { NotFoundError } from "@/lib/errors";
import {
  deriveExperienceBand,
  type ExperienceBand,
  getExperienceBandBounds,
} from "@/modules/candidates/experience-bands";
import type { AvailabilityStatus, EmploymentPreference } from "@/modules/candidates/schemas";
import type { BooleanAstNode } from "@/modules/matching/boolean-search";
import type {
  CreateMatchReviewInput,
  MatchReviewStatus,
  ResourceSearchQuery,
} from "@/modules/matching/schemas";
import type { MatchCandidateInput, MatchJobCriteria } from "@/modules/matching/scoring";

export interface ResourceInventoryItem {
  candidateId: string;
  fullName: string;
  currentTitle: string | null;
  currentCompany: string | null;
  primaryTechnology: string | null;
  secondaryTechnologies: string[];
  totalExperienceYears: number | null;
  experienceBand: ExperienceBand | null;
  relevantExperienceYears: number | null;
  employmentPreferences: EmploymentPreference[];
  availabilityStatus: AvailabilityStatus;
  availabilityDate: string | null;
  isBench: boolean;
  benchStartDate: string | null;
  locationCity: string | null;
  locationCountry: string | null;
  resumeCount: number;
  latestResumeVersionId: string | null;
  updatedAt: Date;
}

export interface MatchCandidateRecord extends MatchCandidateInput {
  latestResumeVersionId: string | null;
  currentCompany: string | null;
}

export interface JobMatchMetadata extends MatchJobCriteria {
  jobId: string;
  jobCode: string;
  accountId: string;
  status: string;
}

export interface MatchReviewRecord {
  id: string;
  jobId: string | null;
  candidateId: string;
  candidateName: string | null;
  resumeVersionId: string | null;
  overallScore: number | null;
  evaluabilityCoverage: number;
  scoringWeights: Record<string, number>;
  scoreBreakdown: Record<string, unknown>;
  reviewStatus: MatchReviewStatus;
  reviewerNotes: string | null;
  explanationSource: "DETERMINISTIC" | "AI_ASSISTED";
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}

export interface MatchingRepository {
  searchResources(
    query: ResourceSearchQuery,
    booleanAst?: BooleanAstNode,
  ): Promise<ResourceInventoryItem[]>;
  loadJobCriteria(jobId: string): Promise<JobMatchMetadata | null>;
  loadMatchableCandidates(params: {
    benchOnly: boolean;
    candidateIds?: readonly string[];
    limit: number;
  }): Promise<MatchCandidateRecord[]>;
  saveMatchReview(input: CreateMatchReviewInput, actorId: string): Promise<MatchReviewRecord>;
  listMatchReviews(params: {
    jobId?: string;
    candidateId?: string;
    limit?: number;
  }): Promise<MatchReviewRecord[]>;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * Translates a validated Boolean AST strictly into parameterized Drizzle SQL predicates.
 * Never interpolates raw user text into SQL strings.
 */
function compileBooleanAstToSql(node: BooleanAstNode): SQL {
  switch (node.type) {
    case "TERM": {
      const pattern = `%${escapeLikePattern(node.value)}%`;
      return sql`(
        COALESCE(${candidates.fullName}, '') ILIKE ${pattern} ESCAPE '\\'
        OR COALESCE(${candidates.currentTitle}, '') ILIKE ${pattern} ESCAPE '\\'
        OR COALESCE(${candidates.currentCompany}, '') ILIKE ${pattern} ESCAPE '\\'
        OR COALESCE(${candidates.locationCity}, '') ILIKE ${pattern} ESCAPE '\\'
        OR COALESCE(${candidates.locationCountry}, '') ILIKE ${pattern} ESCAPE '\\'
        OR EXISTS (
          SELECT 1 FROM candidate_skills cs
          INNER JOIN skills s ON s.id = cs.skill_id
          WHERE cs.candidate_id = ${candidates.id}
            AND s.name ILIKE ${pattern} ESCAPE '\\'
        )
        OR EXISTS (
          SELECT 1 FROM resume_versions rv
          WHERE rv.candidate_id = ${candidates.id}
            AND rv.parse_status <> 'PENDING_UPLOAD'
            AND COALESCE(rv.parsed_text, '') ILIKE ${pattern} ESCAPE '\\'
        )
      )`;
    }
    case "NOT":
      return sql`NOT (${compileBooleanAstToSql(node.operand)})`;
    case "AND":
      return sql`(${compileBooleanAstToSql(node.left)}) AND (${compileBooleanAstToSql(node.right)})`;
    case "OR":
      return sql`(${compileBooleanAstToSql(node.left)}) OR (${compileBooleanAstToSql(node.right)})`;
  }
}

export function createDrizzleMatchingRepository(): MatchingRepository {
  return {
    async searchResources(query, booleanAst) {
      const db = getDb();
      const conditions: SQL[] = [isNull(candidates.deletedAt)];

      if (query.q) {
        const pattern = `%${escapeLikePattern(query.q)}%`;
        const searchOr = or(
          ilike(candidates.fullName, pattern),
          ilike(candidates.currentTitle, pattern),
          ilike(candidates.currentCompany, pattern),
        );
        if (searchOr) conditions.push(searchOr);
      }

      if (booleanAst) {
        conditions.push(compileBooleanAstToSql(booleanAst));
      }

      if (query.primaryTech) {
        const primaryLower = query.primaryTech.toLowerCase();
        conditions.push(sql`EXISTS (
          SELECT 1 FROM candidate_skills cs
          INNER JOIN skills s ON s.id = cs.skill_id
          WHERE cs.candidate_id = ${candidates.id}
            AND lower(s.name) = ${primaryLower}
        )`);
      }

      if (query.secondaryTech && query.secondaryTech.length > 0) {
        for (const tech of query.secondaryTech) {
          const normalized = tech.toLowerCase();
          conditions.push(sql`EXISTS (
            SELECT 1 FROM candidate_skills cs
            INNER JOIN skills s ON s.id = cs.skill_id
            WHERE cs.candidate_id = ${candidates.id}
              AND lower(s.name) = ${normalized}
          )`);
        }
      }

      if (query.minExperience !== undefined) {
        conditions.push(
          sql`${candidates.totalExperienceYears} IS NOT NULL AND ${candidates.totalExperienceYears}::numeric >= ${query.minExperience}`,
        );
      }
      if (query.maxExperience !== undefined) {
        conditions.push(
          sql`${candidates.totalExperienceYears} IS NOT NULL AND ${candidates.totalExperienceYears}::numeric <= ${query.maxExperience}`,
        );
      }
      if (query.experienceBand) {
        const bounds = getExperienceBandBounds(query.experienceBand);
        if (bounds.maxExclusive !== null) {
          conditions.push(
            sql`${candidates.totalExperienceYears} IS NOT NULL AND ${candidates.totalExperienceYears}::numeric >= ${bounds.minInclusive} AND ${candidates.totalExperienceYears}::numeric < ${bounds.maxExclusive}`,
          );
        } else {
          conditions.push(
            sql`${candidates.totalExperienceYears} IS NOT NULL AND ${candidates.totalExperienceYears}::numeric >= ${bounds.minInclusive}`,
          );
        }
      }

      if (query.employmentPreferences && query.employmentPreferences.length > 0) {
        const prefs = sql.join(
          query.employmentPreferences.map((p) => sql`${p}`),
          sql`, `,
        );
        conditions.push(sql`${candidates.employmentPreferences} && ARRAY[${prefs}]::text[]`);
      }
      if (query.availabilityStatus) {
        conditions.push(eq(candidates.availabilityStatus, query.availabilityStatus));
      }
      if (query.isBench !== undefined) {
        conditions.push(eq(candidates.isBench, query.isBench === "true"));
      }
      if (query.location) {
        const locPattern = `%${escapeLikePattern(query.location)}%`;
        conditions.push(
          sql`(COALESCE(${candidates.locationCity}, '') ILIKE ${locPattern} ESCAPE '\\' OR COALESCE(${candidates.locationCountry}, '') ILIKE ${locPattern} ESCAPE '\\')`,
        );
      }

      const orderBy =
        query.sortBy === "EXPERIENCE"
          ? desc(sql`COALESCE(${candidates.totalExperienceYears}::numeric, -1)`)
          : query.sortBy === "NAME"
            ? candidates.fullName
            : desc(candidates.updatedAt);

      const rows = await db
        .select({
          id: candidates.id,
          fullName: candidates.fullName,
          currentTitle: candidates.currentTitle,
          currentCompany: candidates.currentCompany,
          totalExperienceYears: candidates.totalExperienceYears,
          employmentPreferences: candidates.employmentPreferences,
          availabilityStatus: candidates.availabilityStatus,
          availabilityDate: candidates.availabilityDate,
          isBench: candidates.isBench,
          benchStartDate: candidates.benchStartDate,
          locationCity: candidates.locationCity,
          locationCountry: candidates.locationCountry,
          currentResumeVersionId: candidates.currentResumeVersionId,
          updatedAt: candidates.updatedAt,
        })
        .from(candidates)
        .where(and(...conditions))
        .orderBy(orderBy, desc(candidates.id))
        .limit(query.limit);

      if (rows.length === 0) return [];
      const ids = rows.map((r) => r.id);

      const [skillRows, resumeRows] = await Promise.all([
        db
          .select({
            candidateId: candidateSkills.candidateId,
            name: skills.name,
            yearsExperience: candidateSkills.yearsExperience,
          })
          .from(candidateSkills)
          .innerJoin(skills, eq(candidateSkills.skillId, skills.id))
          .where(inArray(candidateSkills.candidateId, ids)),
        db
          .select({
            id: resumeVersions.id,
            candidateId: resumeVersions.candidateId,
            parseStatus: resumeVersions.parseStatus,
            versionNumber: resumeVersions.versionNumber,
          })
          .from(resumeVersions)
          .where(inArray(resumeVersions.candidateId, ids))
          .orderBy(desc(resumeVersions.versionNumber)),
      ]);

      const skillsByCand = new Map<
        string,
        Array<{ name: string; yearsExperience: number | null }>
      >();
      for (const s of skillRows) {
        const list = skillsByCand.get(s.candidateId) ?? [];
        list.push({
          name: s.name,
          yearsExperience: s.yearsExperience !== null ? Number(s.yearsExperience) : null,
        });
        skillsByCand.set(s.candidateId, list);
      }

      const resumeCountMap = new Map<string, number>();
      const latestResumeMap = new Map<string, string>();
      for (const rv of resumeRows) {
        if (!rv.candidateId || rv.parseStatus === "PENDING_UPLOAD") continue;
        resumeCountMap.set(rv.candidateId, (resumeCountMap.get(rv.candidateId) ?? 0) + 1);
        if (!latestResumeMap.has(rv.candidateId)) {
          latestResumeMap.set(rv.candidateId, rv.id);
        }
      }

      const targetPrimaryLower = query.primaryTech?.toLowerCase() ?? null;

      return rows.map((row) => {
        const candSkills = (skillsByCand.get(row.id) ?? []).sort(
          (a, b) => (b.yearsExperience ?? -1) - (a.yearsExperience ?? -1),
        );
        const primarySkillObj = targetPrimaryLower
          ? (candSkills.find((s) => s.name.toLowerCase() === targetPrimaryLower) ?? candSkills[0])
          : candSkills[0];
        const primaryTech = primarySkillObj?.name ?? null;
        const secondaryTechs = candSkills.map((s) => s.name).filter((name) => name !== primaryTech);
        const totalYears =
          row.totalExperienceYears !== null ? Number(row.totalExperienceYears) : null;

        return {
          candidateId: row.id,
          fullName: row.fullName,
          currentTitle: row.currentTitle,
          currentCompany: row.currentCompany,
          primaryTechnology: primaryTech,
          secondaryTechnologies: secondaryTechs,
          totalExperienceYears: Number.isFinite(totalYears) ? totalYears : null,
          experienceBand: deriveExperienceBand(row.totalExperienceYears),
          relevantExperienceYears: primarySkillObj?.yearsExperience ?? null,
          employmentPreferences: (row.employmentPreferences ?? []) as EmploymentPreference[],
          availabilityStatus: row.availabilityStatus as AvailabilityStatus,
          availabilityDate: row.availabilityDate,
          isBench: row.isBench,
          benchStartDate: row.benchStartDate,
          locationCity: row.locationCity,
          locationCountry: row.locationCountry,
          resumeCount: resumeCountMap.get(row.id) ?? 0,
          latestResumeVersionId: row.currentResumeVersionId ?? latestResumeMap.get(row.id) ?? null,
          updatedAt: row.updatedAt,
        };
      });
    },

    async loadJobCriteria(jobId) {
      const db = getDb();
      const [job] = await db
        .select({
          id: jobs.id,
          jobCode: jobs.jobCode,
          accountId: jobs.accountId,
          status: jobs.status,
          title: jobs.title,
          description: jobs.description,
          workMode: jobs.workMode,
          employmentType: jobs.employmentType,
          minExperienceYears: jobs.minExperienceYears,
          maxExperienceYears: jobs.maxExperienceYears,
          locationCity: jobs.locationCity,
          locationCountry: jobs.locationCountry,
        })
        .from(jobs)
        .where(and(eq(jobs.id, jobId), isNull(jobs.deletedAt)))
        .limit(1);
      if (!job) return null;

      const skillRows = await db
        .select({
          name: skills.name,
          isRequired: jobSkills.isRequired,
        })
        .from(jobSkills)
        .innerJoin(skills, eq(jobSkills.skillId, skills.id))
        .where(eq(jobSkills.jobId, jobId));

      return {
        jobId: job.id,
        jobCode: job.jobCode,
        accountId: job.accountId,
        status: job.status,
        title: job.title,
        description: job.description,
        requiredSkills: skillRows.filter((s) => s.isRequired).map((s) => s.name),
        preferredSkills: skillRows.filter((s) => !s.isRequired).map((s) => s.name),
        minExperienceYears: job.minExperienceYears !== null ? Number(job.minExperienceYears) : null,
        maxExperienceYears: job.maxExperienceYears !== null ? Number(job.maxExperienceYears) : null,
        workMode: job.workMode as "ONSITE" | "HYBRID" | "REMOTE",
        employmentType: job.employmentType as "FULL_TIME" | "CONTRACT" | "CONTRACT_TO_HIRE",
        locationCity: job.locationCity,
        locationCountry: job.locationCountry,
      };
    },

    async loadMatchableCandidates({ benchOnly, candidateIds, limit }) {
      const db = getDb();
      const conditions: SQL[] = [isNull(candidates.deletedAt)];
      if (benchOnly) conditions.push(eq(candidates.isBench, true));
      if (candidateIds && candidateIds.length > 0) {
        conditions.push(inArray(candidates.id, [...candidateIds]));
      }

      const rows = await db
        .select({
          id: candidates.id,
          fullName: candidates.fullName,
          currentTitle: candidates.currentTitle,
          currentCompany: candidates.currentCompany,
          totalExperienceYears: candidates.totalExperienceYears,
          employmentPreferences: candidates.employmentPreferences,
          availabilityStatus: candidates.availabilityStatus,
          availabilityDate: candidates.availabilityDate,
          isBench: candidates.isBench,
          benchStartDate: candidates.benchStartDate,
          locationCity: candidates.locationCity,
          locationCountry: candidates.locationCountry,
          currentResumeVersionId: candidates.currentResumeVersionId,
        })
        .from(candidates)
        .where(and(...conditions))
        .orderBy(desc(candidates.updatedAt))
        .limit(limit);

      if (rows.length === 0) return [];
      const ids = rows.map((r) => r.id);

      const [skillRows, resumeRows] = await Promise.all([
        db
          .select({
            candidateId: candidateSkills.candidateId,
            name: skills.name,
            yearsExperience: candidateSkills.yearsExperience,
            source: candidateSkills.source,
          })
          .from(candidateSkills)
          .innerJoin(skills, eq(candidateSkills.skillId, skills.id))
          .where(inArray(candidateSkills.candidateId, ids)),
        db
          .select({
            id: resumeVersions.id,
            candidateId: resumeVersions.candidateId,
            parsedText: resumeVersions.parsedText,
            parseStatus: resumeVersions.parseStatus,
            versionNumber: resumeVersions.versionNumber,
          })
          .from(resumeVersions)
          .where(inArray(resumeVersions.candidateId, ids))
          .orderBy(desc(resumeVersions.versionNumber)),
      ]);

      const skillMap = new Map<
        string,
        Array<{ name: string; yearsExperience: number | null; source: string }>
      >();
      for (const s of skillRows) {
        const list = skillMap.get(s.candidateId) ?? [];
        list.push({
          name: s.name,
          yearsExperience: s.yearsExperience !== null ? Number(s.yearsExperience) : null,
          source: s.source,
        });
        skillMap.set(s.candidateId, list);
      }

      const resumeMap = new Map<string, { id: string; parsedText: string | null }>();
      for (const rv of resumeRows) {
        if (!rv.candidateId || rv.parseStatus === "PENDING_UPLOAD") continue;
        if (!resumeMap.has(rv.candidateId)) {
          resumeMap.set(rv.candidateId, {
            id: rv.id,
            parsedText: rv.parsedText ? rv.parsedText.slice(0, 15_000) : null,
          });
        }
      }

      return rows.map((r) => {
        const latestResume = resumeMap.get(r.id);
        return {
          candidateId: r.id,
          fullName: r.fullName,
          currentTitle: r.currentTitle,
          currentCompany: r.currentCompany,
          totalExperienceYears:
            r.totalExperienceYears !== null ? Number(r.totalExperienceYears) : null,
          skills: skillMap.get(r.id) ?? [],
          resumeParsedText: latestResume?.parsedText ?? null,
          latestResumeVersionId: r.currentResumeVersionId ?? latestResume?.id ?? null,
          employmentPreferences: (r.employmentPreferences ?? []) as EmploymentPreference[],
          availabilityStatus: r.availabilityStatus as AvailabilityStatus,
          availabilityDate: r.availabilityDate,
          isBench: r.isBench,
          benchStartDate: r.benchStartDate,
          locationCity: r.locationCity,
          locationCountry: r.locationCountry,
        };
      });
    },

    async saveMatchReview(input, actorId) {
      const db = getDb();
      const [cand] = await db
        .select({ id: candidates.id })
        .from(candidates)
        .where(and(eq(candidates.id, input.candidateId), isNull(candidates.deletedAt)))
        .limit(1);
      if (!cand) throw new NotFoundError("Candidate not found.");

      const [inserted] = await db
        .insert(candidateMatchReviews)
        .values({
          jobId: input.jobId ?? null,
          candidateId: input.candidateId,
          resumeVersionId: input.resumeVersionId ?? null,
          overallScore:
            input.overallScore !== null && input.overallScore !== undefined
              ? String(input.overallScore)
              : null,
          evaluabilityCoverage: String(input.evaluabilityCoverage),
          scoringWeights: input.scoringWeights,
          scoreBreakdown: input.scoreBreakdown,
          reviewStatus: input.reviewStatus,
          reviewerNotes: input.reviewerNotes ?? null,
          explanationSource: input.explanationSource,
          reviewedBy: actorId,
          reviewedAt: new Date(),
        })
        .returning();

      if (!inserted) throw new Error("Failed to persist match review.");

      const loaded = await this.listMatchReviews({
        jobId: input.jobId ?? undefined,
        candidateId: input.candidateId,
        limit: 5,
      });
      return (
        loaded.find((r) => r.id === inserted.id) ?? {
          id: inserted.id,
          jobId: inserted.jobId,
          candidateId: inserted.candidateId,
          candidateName: null,
          resumeVersionId: inserted.resumeVersionId,
          overallScore: inserted.overallScore !== null ? Number(inserted.overallScore) : null,
          evaluabilityCoverage: Number(inserted.evaluabilityCoverage),
          scoringWeights: inserted.scoringWeights,
          scoreBreakdown: inserted.scoreBreakdown,
          reviewStatus: inserted.reviewStatus as MatchReviewStatus,
          reviewerNotes: inserted.reviewerNotes,
          explanationSource: inserted.explanationSource as "DETERMINISTIC" | "AI_ASSISTED",
          reviewedBy: inserted.reviewedBy,
          reviewedByName: null,
          reviewedAt: inserted.reviewedAt,
          createdAt: inserted.createdAt,
        }
      );
    },

    async listMatchReviews({ jobId, candidateId, limit = 50 }) {
      const db = getDb();
      const conditions: SQL[] = [];
      if (jobId) conditions.push(eq(candidateMatchReviews.jobId, jobId));
      if (candidateId) conditions.push(eq(candidateMatchReviews.candidateId, candidateId));

      const rows = await db
        .select({
          id: candidateMatchReviews.id,
          jobId: candidateMatchReviews.jobId,
          candidateId: candidateMatchReviews.candidateId,
          candidateName: candidates.fullName,
          resumeVersionId: candidateMatchReviews.resumeVersionId,
          overallScore: candidateMatchReviews.overallScore,
          evaluabilityCoverage: candidateMatchReviews.evaluabilityCoverage,
          scoringWeights: candidateMatchReviews.scoringWeights,
          scoreBreakdown: candidateMatchReviews.scoreBreakdown,
          reviewStatus: candidateMatchReviews.reviewStatus,
          reviewerNotes: candidateMatchReviews.reviewerNotes,
          explanationSource: candidateMatchReviews.explanationSource,
          reviewedBy: candidateMatchReviews.reviewedBy,
          reviewedByName: users.fullName,
          reviewedAt: candidateMatchReviews.reviewedAt,
          createdAt: candidateMatchReviews.createdAt,
        })
        .from(candidateMatchReviews)
        .leftJoin(candidates, eq(candidateMatchReviews.candidateId, candidates.id))
        .leftJoin(users, eq(candidateMatchReviews.reviewedBy, users.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(candidateMatchReviews.createdAt))
        .limit(limit);

      return rows.map((r) => ({
        ...r,
        overallScore: r.overallScore !== null ? Number(r.overallScore) : null,
        evaluabilityCoverage: Number(r.evaluabilityCoverage),
        reviewStatus: r.reviewStatus as MatchReviewStatus,
        explanationSource: r.explanationSource as "DETERMINISTIC" | "AI_ASSISTED",
      }));
    },
  };
}

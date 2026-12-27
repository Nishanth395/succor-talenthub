import "server-only";

import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  candidates,
  candidateSkills,
  jobAssignments,
  jobRequirementAlerts,
  jobRequirementEvaluations,
  jobRequirementIntakes,
  jobRequirementVersions,
  jobs,
  jobSkills,
  organizationSettings,
  roles,
  skills,
  userRoles,
  users,
} from "@/lib/db/schema";
import { ConflictError, NotFoundError } from "@/lib/errors";
import type { AvailabilityStatus, EmploymentPreference } from "@/modules/candidates/schemas";
import {
  type IntakeSourceType,
  type IntakeStatus,
  type JobAlertPolicy,
  jobAlertPolicySchema,
  type JobAlertStatus,
} from "@/modules/job-alerts/schemas";
import type {
  ConfidenceLevel,
  MatchCandidateInput,
  MatchJobCriteria,
} from "@/modules/matching/scoring";

export interface OpenJobMatchContext {
  jobId: string;
  jobCode: string;
  accountId: string;
  criteria: MatchJobCriteria;
  assignedRecruiterUserIds: string[];
}

export interface JobRequirementVersionRecord {
  id: string;
  jobId: string;
  versionNumber: number;
  requirementFingerprint: string;
  snapshot: Record<string, unknown>;
  changeSummary: string | null;
  createdBy: string | null;
  createdAt: Date;
}

export interface JobAlertRecord {
  id: string;
  jobId: string;
  jobCode: string | null;
  jobTitle: string | null;
  requirementVersionId: string;
  candidateId: string;
  candidateName: string | null;
  recipientUserId: string;
  overallScore: number;
  evaluabilityCoverage: number;
  confidenceLevel: ConfidenceLevel;
  matchedSkills: string[];
  missingSkills: string[];
  explanationSummary: string;
  status: JobAlertStatus;
  dismissReason: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  notificationId: string | null;
  idempotencyKey: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface JobIntakeRecord {
  id: string;
  sourceType: IntakeSourceType;
  sourceMessageId: string | null;
  senderEmail: string | null;
  accountId: string | null;
  rawText: string;
  extractedTitle: string;
  extractedSkills: string[];
  extractedLocation: string | null;
  extractedMinExp: number | null;
  extractedMaxExp: number | null;
  extractedWorkMode: string | null;
  extractedEmploymentType: string | null;
  intakeFingerprint: string;
  duplicateOfJobId: string | null;
  status: IntakeStatus;
  reviewNotes: string | null;
  submittedBy: string;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  createdJobId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface JobAlertsScope {
  recipientUserId?: string;
  allowedAccountIds?: string[];
}

export interface JobAlertsRepository {
  getPolicy(): Promise<JobAlertPolicy>;
  listManagerUserIds(): Promise<string[]>;
  listOpenJobsForMatching(jobId?: string): Promise<OpenJobMatchContext[]>;
  listOpenJobFingerprints(): Promise<Array<{ id: string; title: string; skills: string[] }>>;
  listCandidateInputs(): Promise<MatchCandidateInput[]>;
  getLatestRequirementVersion(jobId: string): Promise<JobRequirementVersionRecord | null>;
  ensureRequirementVersionWithLock(params: {
    jobId: string;
    requirementFingerprint: string;
    snapshot: Record<string, unknown>;
    changeSummary: string | null;
    createdBy: string | null;
  }): Promise<{
    version: JobRequirementVersionRecord;
    created: boolean;
    alreadyEvaluated: boolean;
  }>;
  markVersionEvaluated(params: {
    jobId: string;
    requirementVersionId: string;
    alertsCreated: number;
    unassignedEscalations: number;
    automationRunId: string | null;
  }): Promise<void>;
  createRequirementVersion(params: {
    jobId: string;
    versionNumber: number;
    requirementFingerprint: string;
    snapshot: Record<string, unknown>;
    changeSummary: string | null;
    createdBy: string | null;
  }): Promise<JobRequirementVersionRecord>;
  createAlertIdempotent(params: {
    jobId: string;
    requirementVersionId: string;
    candidateId: string;
    recipientUserId: string;
    overallScore: number;
    evaluabilityCoverage: number;
    confidenceLevel: ConfidenceLevel;
    matchedSkills: string[];
    missingSkills: string[];
    explanationSummary: string;
    notificationId: string | null;
    automationRunId: string | null;
    idempotencyKey: string;
  }): Promise<{ alert: JobAlertRecord; created: boolean }>;
  linkAlertNotification(params: {
    alertId: string;
    notificationId: string;
  }): Promise<JobAlertRecord>;
  listAlerts(scope: JobAlertsScope, limit?: number): Promise<JobAlertRecord[]>;
  findAlertById(id: string): Promise<JobAlertRecord | null>;
  updateAlertReview(params: {
    id: string;
    status: "REVIEWED" | "DISMISSED";
    dismissReason: string | null;
    reviewerId: string;
    now: Date;
  }): Promise<JobAlertRecord>;
  createIntake(params: {
    sourceType: IntakeSourceType;
    sourceMessageId: string | null;
    senderEmail: string | null;
    accountId: string | null;
    rawText: string;
    extractedTitle: string;
    extractedSkills: string[];
    extractedLocation: string | null;
    extractedMinExp: number | null;
    extractedMaxExp: number | null;
    extractedWorkMode: string | null;
    extractedEmploymentType: string | null;
    intakeFingerprint: string;
    duplicateOfJobId: string | null;
    submittedBy: string;
  }): Promise<JobIntakeRecord>;
  listIntakes(scope: JobAlertsScope, limit?: number): Promise<JobIntakeRecord[]>;
  findIntakeById(id: string): Promise<JobIntakeRecord | null>;
  resolveIntakeDecision(params: {
    id: string;
    decision: "APPROVED" | "REJECTED" | "DUPLICATE";
    duplicateOfJobId: string | null;
    reviewNotes: string | null;
    reviewerId: string;
    now: Date;
    createJobPayload?: {
      accountId: string;
      title: string;
      description: string;
      skills: string[];
      locationCity: string | null;
      minExp: number | null;
      maxExp: number | null;
      workMode: "ONSITE" | "HYBRID" | "REMOTE";
      employmentType: "FULL_TIME" | "CONTRACT" | "CONTRACT_TO_HIRE";
    };
  }): Promise<{ intake: JobIntakeRecord; createdJobId: string | null }>;
}

function mapAlert(
  row: typeof jobRequirementAlerts.$inferSelect,
  joins?: { jobCode?: string | null; jobTitle?: string | null; candidateName?: string | null },
): JobAlertRecord {
  return {
    ...row,
    jobCode: joins?.jobCode ?? null,
    jobTitle: joins?.jobTitle ?? null,
    candidateName: joins?.candidateName ?? null,
    overallScore: Number(row.overallScore),
    evaluabilityCoverage: Number(row.evaluabilityCoverage),
    confidenceLevel: row.confidenceLevel as ConfidenceLevel,
    status: row.status as JobAlertStatus,
  };
}

function mapIntake(row: typeof jobRequirementIntakes.$inferSelect): JobIntakeRecord {
  return {
    ...row,
    sourceType: row.sourceType as IntakeSourceType,
    status: row.status as IntakeStatus,
    extractedMinExp: row.extractedMinExp !== null ? Number(row.extractedMinExp) : null,
    extractedMaxExp: row.extractedMaxExp !== null ? Number(row.extractedMaxExp) : null,
  };
}

export function createDrizzleJobAlertsRepository(): JobAlertsRepository {
  return {
    async getPolicy() {
      const db = getDb();
      const [row] = await db
        .select({ value: organizationSettings.value })
        .from(organizationSettings)
        .where(eq(organizationSettings.key, "job_alert_policy"))
        .limit(1);
      const parsed = jobAlertPolicySchema.safeParse(row?.value ?? {});
      return parsed.success ? parsed.data : jobAlertPolicySchema.parse({});
    },

    async listManagerUserIds() {
      const db = getDb();
      const rows = await db
        .select({ userId: userRoles.userId })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .innerJoin(users, eq(users.id, userRoles.userId))
        .where(and(eq(roles.code, "MANAGER"), eq(users.isActive, true), isNull(users.deletedAt)));
      return rows.map((r) => r.userId);
    },

    async listOpenJobsForMatching(jobId) {
      const db = getDb();
      const conds = [eq(jobs.status, "OPEN"), isNull(jobs.deletedAt)];
      if (jobId) conds.push(eq(jobs.id, jobId));
      const jobRows = await db
        .select()
        .from(jobs)
        .where(and(...conds))
        .limit(50);

      const results: OpenJobMatchContext[] = [];
      for (const j of jobRows) {
        const skillRows = await db
          .select({ name: skills.name, isRequired: jobSkills.isRequired })
          .from(jobSkills)
          .innerJoin(skills, eq(skills.id, jobSkills.skillId))
          .where(eq(jobSkills.jobId, j.id));
        const assignRows = await db
          .select({ userId: jobAssignments.userId })
          .from(jobAssignments)
          .innerJoin(users, eq(users.id, jobAssignments.userId))
          .where(
            and(
              eq(jobAssignments.jobId, j.id),
              isNull(jobAssignments.unassignedAt),
              eq(users.isActive, true),
              isNull(users.deletedAt),
            ),
          );

        results.push({
          jobId: j.id,
          jobCode: j.jobCode,
          accountId: j.accountId,
          criteria: {
            title: j.title,
            description: j.description,
            requiredSkills: skillRows.filter((s) => s.isRequired).map((s) => s.name),
            preferredSkills: skillRows.filter((s) => !s.isRequired).map((s) => s.name),
            minExperienceYears: j.minExperienceYears !== null ? Number(j.minExperienceYears) : null,
            maxExperienceYears: j.maxExperienceYears !== null ? Number(j.maxExperienceYears) : null,
            workMode: j.workMode as "ONSITE" | "HYBRID" | "REMOTE",
            employmentType: j.employmentType as "FULL_TIME" | "CONTRACT" | "CONTRACT_TO_HIRE",
            locationCity: j.locationCity,
            locationCountry: j.locationCountry,
          },
          assignedRecruiterUserIds: Array.from(new Set(assignRows.map((a) => a.userId))),
        });
      }
      return results;
    },

    async listOpenJobFingerprints() {
      const open = await this.listOpenJobsForMatching();
      return open.map((j) => ({
        id: j.jobId,
        title: j.criteria.title,
        skills: [...j.criteria.requiredSkills, ...j.criteria.preferredSkills],
      }));
    },

    async listCandidateInputs() {
      const db = getDb();
      const candRows = await db
        .select()
        .from(candidates)
        .where(and(eq(candidates.status, "ACTIVE"), isNull(candidates.deletedAt)))
        .limit(200);

      const results: MatchCandidateInput[] = [];
      for (const c of candRows) {
        const sRows = await db
          .select({
            name: skills.name,
            yearsExperience: candidateSkills.yearsExperience,
            source: candidateSkills.source,
          })
          .from(candidateSkills)
          .innerJoin(skills, eq(skills.id, candidateSkills.skillId))
          .where(eq(candidateSkills.candidateId, c.id));

        results.push({
          candidateId: c.id,
          fullName: c.fullName,
          currentTitle: c.currentTitle,
          totalExperienceYears:
            c.totalExperienceYears !== null ? Number(c.totalExperienceYears) : null,
          skills: sRows.map((s) => ({
            name: s.name,
            yearsExperience: s.yearsExperience !== null ? Number(s.yearsExperience) : null,
            source: s.source,
          })),
          resumeParsedText: null,
          employmentPreferences: (c.employmentPreferences ?? []) as EmploymentPreference[],
          availabilityStatus: (c.availabilityStatus ?? "UNKNOWN") as AvailabilityStatus,
          availabilityDate: c.availabilityDate,
          isBench: c.isBench,
          benchStartDate: c.benchStartDate,
          locationCity: c.locationCity,
          locationCountry: c.locationCountry,
        });
      }
      return results;
    },

    async getLatestRequirementVersion(jobId) {
      const db = getDb();
      const [row] = await db
        .select()
        .from(jobRequirementVersions)
        .where(eq(jobRequirementVersions.jobId, jobId))
        .orderBy(desc(jobRequirementVersions.versionNumber))
        .limit(1);
      return row ?? null;
    },

    async ensureRequirementVersionWithLock(params) {
      const db = getDb();
      return db.transaction(async (tx) => {
        // Lock the parent job row so concurrent evaluations cannot collide on version_number.
        const [jobRow] = await tx
          .select({ id: jobs.id })
          .from(jobs)
          .where(eq(jobs.id, params.jobId))
          .for("update")
          .limit(1);
        if (!jobRow) throw new NotFoundError("Job order not found.");

        const [latest] = await tx
          .select()
          .from(jobRequirementVersions)
          .where(eq(jobRequirementVersions.jobId, params.jobId))
          .orderBy(desc(jobRequirementVersions.versionNumber))
          .limit(1);

        if (latest && latest.requirementFingerprint === params.requirementFingerprint) {
          const [evalRow] = await tx
            .select({ id: jobRequirementEvaluations.id })
            .from(jobRequirementEvaluations)
            .where(eq(jobRequirementEvaluations.requirementVersionId, latest.id))
            .limit(1);
          return {
            version: latest,
            created: false,
            alreadyEvaluated: Boolean(evalRow),
          };
        }

        const nextVersionNumber = (latest?.versionNumber ?? 0) + 1;
        const [inserted] = await tx
          .insert(jobRequirementVersions)
          .values({
            jobId: params.jobId,
            versionNumber: nextVersionNumber,
            requirementFingerprint: params.requirementFingerprint,
            snapshot: params.snapshot,
            changeSummary:
              params.changeSummary ?? (latest ? "Requirement updated" : "Initial OPEN requirement"),
            createdBy: params.createdBy,
          })
          .returning();
        return {
          version: inserted!,
          created: true,
          alreadyEvaluated: false,
        };
      });
    },

    async markVersionEvaluated(params) {
      const db = getDb();
      await db
        .insert(jobRequirementEvaluations)
        .values({
          jobId: params.jobId,
          requirementVersionId: params.requirementVersionId,
          status: "COMPLETED",
          alertsCreated: params.alertsCreated,
          unassignedEscalations: params.unassignedEscalations,
          automationRunId: params.automationRunId,
        })
        .onConflictDoNothing({ target: jobRequirementEvaluations.requirementVersionId });
    },

    async createRequirementVersion(params) {
      const db = getDb();
      const [inserted] = await db
        .insert(jobRequirementVersions)
        .values({
          jobId: params.jobId,
          versionNumber: params.versionNumber,
          requirementFingerprint: params.requirementFingerprint,
          snapshot: params.snapshot,
          changeSummary: params.changeSummary,
          createdBy: params.createdBy,
        })
        .returning();
      return inserted!;
    },

    async createAlertIdempotent(params) {
      const db = getDb();
      const [inserted] = await db
        .insert(jobRequirementAlerts)
        .values({
          jobId: params.jobId,
          requirementVersionId: params.requirementVersionId,
          candidateId: params.candidateId,
          recipientUserId: params.recipientUserId,
          overallScore: params.overallScore.toFixed(2),
          evaluabilityCoverage: params.evaluabilityCoverage.toFixed(2),
          confidenceLevel: params.confidenceLevel,
          matchedSkills: params.matchedSkills,
          missingSkills: params.missingSkills,
          explanationSummary: params.explanationSummary,
          status: "SENT_IN_APP",
          notificationId: params.notificationId,
          automationRunId: params.automationRunId,
          idempotencyKey: params.idempotencyKey,
        })
        .onConflictDoNothing()
        .returning();

      if (inserted) return { alert: mapAlert(inserted), created: true };
      const [existing] = await db
        .select()
        .from(jobRequirementAlerts)
        .where(eq(jobRequirementAlerts.idempotencyKey, params.idempotencyKey))
        .limit(1);
      if (!existing) throw new Error("Failed to resolve idempotent job alert.");
      return { alert: mapAlert(existing), created: false };
    },

    async linkAlertNotification(params) {
      const db = getDb();
      const [updated] = await db
        .update(jobRequirementAlerts)
        .set({
          notificationId: params.notificationId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(jobRequirementAlerts.id, params.alertId),
            isNull(jobRequirementAlerts.notificationId),
          ),
        )
        .returning();
      if (updated) return mapAlert(updated);
      const [existing] = await db
        .select()
        .from(jobRequirementAlerts)
        .where(eq(jobRequirementAlerts.id, params.alertId))
        .limit(1);
      if (!existing) throw new NotFoundError("Job alert not found.");
      return mapAlert(existing);
    },

    async listAlerts(scope, limit = 100) {
      const db = getDb();
      const conds = [];
      if (scope.recipientUserId) {
        conds.push(eq(jobRequirementAlerts.recipientUserId, scope.recipientUserId));
      }
      const rows = await db
        .select({
          al: jobRequirementAlerts,
          jobCode: jobs.jobCode,
          jobTitle: jobs.title,
          candidateName: candidates.fullName,
        })
        .from(jobRequirementAlerts)
        .innerJoin(jobs, eq(jobRequirementAlerts.jobId, jobs.id))
        .innerJoin(candidates, eq(jobRequirementAlerts.candidateId, candidates.id))
        .where(conds.length > 0 ? and(...conds) : undefined)
        .orderBy(desc(jobRequirementAlerts.createdAt))
        .limit(limit);
      return rows.map((r) =>
        mapAlert(r.al, {
          jobCode: r.jobCode,
          jobTitle: r.jobTitle,
          candidateName: r.candidateName,
        }),
      );
    },

    async findAlertById(id) {
      const db = getDb();
      const [row] = await db
        .select({
          al: jobRequirementAlerts,
          jobCode: jobs.jobCode,
          jobTitle: jobs.title,
          candidateName: candidates.fullName,
        })
        .from(jobRequirementAlerts)
        .innerJoin(jobs, eq(jobRequirementAlerts.jobId, jobs.id))
        .innerJoin(candidates, eq(jobRequirementAlerts.candidateId, candidates.id))
        .where(eq(jobRequirementAlerts.id, id))
        .limit(1);
      return row
        ? mapAlert(row.al, {
            jobCode: row.jobCode,
            jobTitle: row.jobTitle,
            candidateName: row.candidateName,
          })
        : null;
    },

    async updateAlertReview(params) {
      const db = getDb();
      const [updated] = await db
        .update(jobRequirementAlerts)
        .set({
          status: params.status,
          dismissReason: params.status === "DISMISSED" ? params.dismissReason : null,
          reviewedBy: params.reviewerId,
          reviewedAt: params.now,
          updatedAt: params.now,
        })
        .where(eq(jobRequirementAlerts.id, params.id))
        .returning();
      if (!updated) throw new NotFoundError("Job alert not found.");
      return mapAlert(updated);
    },

    async createIntake(params) {
      const db = getDb();
      const [inserted] = await db
        .insert(jobRequirementIntakes)
        .values({
          sourceType: params.sourceType,
          sourceMessageId: params.sourceMessageId,
          senderEmail: params.senderEmail,
          accountId: params.accountId,
          rawText: params.rawText,
          extractedTitle: params.extractedTitle,
          extractedSkills: params.extractedSkills,
          extractedLocation: params.extractedLocation,
          extractedMinExp:
            params.extractedMinExp !== null ? params.extractedMinExp.toFixed(1) : null,
          extractedMaxExp:
            params.extractedMaxExp !== null ? params.extractedMaxExp.toFixed(1) : null,
          extractedWorkMode: params.extractedWorkMode,
          extractedEmploymentType: params.extractedEmploymentType,
          intakeFingerprint: params.intakeFingerprint,
          duplicateOfJobId: params.duplicateOfJobId,
          status: params.duplicateOfJobId ? "DUPLICATE" : "PENDING_REVIEW",
          submittedBy: params.submittedBy,
        })
        .onConflictDoNothing({ target: jobRequirementIntakes.sourceMessageId })
        .returning();
      if (!inserted) {
        throw new ConflictError("A requirement intake with this sourceMessageId already exists.");
      }
      return mapIntake(inserted);
    },

    async listIntakes(scope, limit = 100) {
      const db = getDb();
      const conds = [];
      if (scope.allowedAccountIds !== undefined) {
        if (scope.allowedAccountIds.length === 0) return [];
        conds.push(inArray(jobRequirementIntakes.accountId, scope.allowedAccountIds));
      }
      const rows = await db
        .select()
        .from(jobRequirementIntakes)
        .where(conds.length > 0 ? and(...conds) : undefined)
        .orderBy(desc(jobRequirementIntakes.createdAt))
        .limit(limit);
      return rows.map(mapIntake);
    },

    async findIntakeById(id) {
      const db = getDb();
      const [row] = await db
        .select()
        .from(jobRequirementIntakes)
        .where(eq(jobRequirementIntakes.id, id))
        .limit(1);
      return row ? mapIntake(row) : null;
    },

    async resolveIntakeDecision(params) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(jobRequirementIntakes)
          .where(eq(jobRequirementIntakes.id, params.id))
          .for("update")
          .limit(1);
        if (!current) throw new NotFoundError("Requirement intake not found.");
        if (current.status !== "PENDING_REVIEW") {
          throw new ConflictError(`Intake has already been decided (${current.status}).`);
        }

        let createdJobId: string | null = null;
        if (params.decision === "APPROVED" && params.createJobPayload) {
          const jobCode = `JOB-IN-${randomUUID().slice(0, 6).toUpperCase()}`;
          const [job] = await tx
            .insert(jobs)
            .values({
              jobCode,
              accountId: params.createJobPayload.accountId,
              title: params.createJobPayload.title,
              description: params.createJobPayload.description,
              locationCity: params.createJobPayload.locationCity,
              workMode: params.createJobPayload.workMode,
              employmentType: params.createJobPayload.employmentType,
              minExperienceYears:
                params.createJobPayload.minExp !== null
                  ? params.createJobPayload.minExp.toFixed(1)
                  : null,
              maxExperienceYears:
                params.createJobPayload.maxExp !== null
                  ? params.createJobPayload.maxExp.toFixed(1)
                  : null,
              status: "OPEN",
              priority: "MEDIUM",
              createdBy: params.reviewerId,
              updatedBy: params.reviewerId,
            })
            .returning();
          createdJobId = job!.id;

          for (const skillName of params.createJobPayload.skills) {
            const name = skillName.trim();
            if (!name) continue;
            const [existingSkill] = await tx
              .select({ id: skills.id })
              .from(skills)
              .where(sql`lower(${skills.name}) = lower(${name})`)
              .limit(1);
            let skillId = existingSkill?.id;
            if (!skillId) {
              const [insertedSkill] = await tx
                .insert(skills)
                .values({ name })
                .returning({ id: skills.id });
              skillId = insertedSkill?.id;
            }
            if (skillId) {
              await tx
                .insert(jobSkills)
                .values({ jobId: createdJobId, skillId, isRequired: true })
                .onConflictDoNothing();
            }
          }
        }

        const [updated] = await tx
          .update(jobRequirementIntakes)
          .set({
            status: params.decision,
            duplicateOfJobId: params.duplicateOfJobId ?? current.duplicateOfJobId,
            reviewNotes: params.reviewNotes,
            reviewedBy: params.reviewerId,
            reviewedAt: params.now,
            createdJobId,
            updatedAt: params.now,
          })
          .where(eq(jobRequirementIntakes.id, params.id))
          .returning();

        return { intake: mapIntake(updated!), createdJobId };
      });
    },
  };
}

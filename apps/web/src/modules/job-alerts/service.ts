import "server-only";

import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { computeRequirementFingerprint } from "@/modules/job-alerts/fingerprint";
import {
  extractRequirementDraft,
  findLikelyDuplicateJobId,
} from "@/modules/job-alerts/intake-extractor";
import type {
  JobAlertRecord,
  JobAlertsRepository,
  JobIntakeRecord,
} from "@/modules/job-alerts/repository";
import type {
  CreateRequirementIntakeInput,
  IntakeDecisionInput,
  ReviewJobAlertInput,
} from "@/modules/job-alerts/schemas";
import { compareMatchesByEvidence, evaluateCandidateMatch } from "@/modules/matching/scoring";
import {
  createNotificationsService,
  type NotificationsServiceDeps,
} from "@/modules/notifications/service";

export interface JobAlertsServiceDeps {
  repository: JobAlertsRepository;
  auditWriter: AuditLogWriter;
  notificationsDeps?: NotificationsServiceDeps;
}

/**
 * Phase D6 Intelligent Job Alerts & Human-Reviewed Requirement Intake Service.
 *
 * - Exclusively reuses Phase C `evaluateCandidateMatch()` (zero second scoring algorithm).
 * - Targets strictly active assigned recruiters (or MANAGER escalation when unassigned).
 * - Never sends candidate recommendations to HR or ACCOUNT_TEAM.
 * - Treats pasted/email/API requirement text as untrusted input.
 * - Only approved intakes can create an OPEN job and trigger matching.
 * - All notifications stay strictly DRY_RUN (`sendEmail: false`, category `JOB_ALERT`).
 */
export function createJobAlertsService(deps: JobAlertsServiceDeps) {
  function isRecruiterOnly(actor: AuthenticatedActor): boolean {
    return (
      actor.roles.includes("RECRUITER") &&
      !actor.roles.includes("MANAGER") &&
      !actor.roles.includes("SUPER_ADMIN")
    );
  }

  function isAccountTeamOnly(actor: AuthenticatedActor): boolean {
    return (
      actor.roles.includes("ACCOUNT_TEAM") &&
      !actor.roles.includes("MANAGER") &&
      !actor.roles.includes("SUPER_ADMIN") &&
      !actor.roles.includes("RECRUITER")
    );
  }

  async function notifyJobAlert(params: {
    recipientUserId: string;
    title: string;
    body: string;
    entityType: string;
    entityId: string;
    actionUrl: string;
    idempotencyKey: string;
    severity: "INFO" | "ACTION_REQUIRED";
    requestId: string;
  }): Promise<string | null> {
    if (!deps.notificationsDeps) return null;
    const notif = createNotificationsService(deps.notificationsDeps);
    const res = await notif.createNotification(
      {
        recipientUserId: params.recipientUserId,
        category: "JOB_ALERT",
        severity: params.severity,
        title: params.title,
        body: params.body,
        entityType: params.entityType,
        entityId: params.entityId,
        actionUrl: params.actionUrl,
        idempotencyKey: params.idempotencyKey,
        sendEmail: false, // DRY_RUN safe — zero real emails sent.
      },
      { requestId: params.requestId },
    );
    if (!res.notification?.id) {
      throw new Error("Notification persistence did not return a notification ID.");
    }
    return res.notification.id;
  }

  return {
    async listAlerts(actor: AuthenticatedActor, limit = 100): Promise<JobAlertRecord[]> {
      if (actor.roles.includes("SUPER_ADMIN") || actor.roles.includes("MANAGER")) {
        assertAuthorized(actor, "job_alerts:read");
        return deps.repository.listAlerts({}, limit);
      }
      if (actor.roles.includes("RECRUITER")) {
        assertAuthorized(actor, "job_alerts:read");
        return deps.repository.listAlerts({ recipientUserId: actor.userId }, limit);
      }
      throw new ForbiddenError("Your role does not have access to candidate job alerts.");
    },

    async reviewAlert(
      actor: AuthenticatedActor,
      alertId: string,
      input: ReviewJobAlertInput,
      requestId: string,
    ): Promise<JobAlertRecord> {
      const existing = await deps.repository.findAlertById(alertId);
      if (!existing) throw new NotFoundError("Job alert not found.");

      const isAllowed =
        actor.roles.includes("SUPER_ADMIN") ||
        actor.roles.includes("MANAGER") ||
        (isRecruiterOnly(actor) && existing.recipientUserId === actor.userId);
      if (!isAllowed) {
        throw new ForbiddenError("You do not have permission to review this job alert.");
      }

      const updated = await deps.repository.updateAlertReview({
        id: alertId,
        status: input.status,
        dismissReason: input.dismissReason ?? null,
        reviewerId: actor.userId,
        now: new Date(),
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: `JOB_ALERT_${input.status}`,
        entityType: "job_requirement_alert",
        entityId: alertId,
        requestId,
        changes: { status: input.status, jobId: existing.jobId },
      });
      return updated;
    },

    async submitIntake(
      actor: AuthenticatedActor,
      input: CreateRequirementIntakeInput,
      requestId: string,
    ): Promise<JobIntakeRecord> {
      if (isAccountTeamOnly(actor)) {
        if (!input.accountId) {
          throw new ValidationError("accountId is required for Account Team requirement intake.");
        }
        assertAuthorized(actor, "intake:submit", { accountId: input.accountId });
      } else {
        assertAuthorized(actor, "intake:submit", { accountId: input.accountId });
      }

      const extracted = extractRequirementDraft({
        rawText: input.rawText,
        titleOverride: input.titleOverride,
        skillsOverride: input.skillsOverride,
        locationOverride: input.locationOverride,
        minExpOverride: input.minExpOverride,
        maxExpOverride: input.maxExpOverride,
        workModeOverride: input.workModeOverride,
        employmentTypeOverride: input.employmentTypeOverride,
      });

      const activeJobs = await deps.repository.listOpenJobFingerprints();
      const duplicateOfJobId = findLikelyDuplicateJobId({
        title: extracted.title,
        skills: extracted.skills,
        activeJobs,
      });

      const created = await deps.repository.createIntake({
        sourceType: input.sourceType,
        sourceMessageId: input.sourceMessageId ?? null,
        senderEmail: input.senderEmail ?? null,
        accountId: input.accountId ?? null,
        rawText: extracted.sanitizedText,
        extractedTitle: extracted.title,
        extractedSkills: extracted.skills,
        extractedLocation: extracted.location,
        extractedMinExp: extracted.minExp,
        extractedMaxExp: extracted.maxExp,
        extractedWorkMode: extracted.workMode,
        extractedEmploymentType: extracted.employmentType,
        intakeFingerprint: extracted.intakeFingerprint,
        duplicateOfJobId,
        submittedBy: actor.userId,
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: duplicateOfJobId ? "JOB_INTAKE_DUPLICATE_FLAGGED" : "JOB_INTAKE_SUBMITTED",
        entityType: "job_requirement_intake",
        entityId: created.id,
        requestId,
        changes: {
          sourceType: created.sourceType,
          accountId: created.accountId,
          duplicateOfJobId,
        },
      });
      return created;
    },

    async listIntakes(actor: AuthenticatedActor, limit = 100): Promise<JobIntakeRecord[]> {
      if (actor.roles.includes("SUPER_ADMIN") || actor.roles.includes("MANAGER")) {
        assertAuthorized(actor, "intake:read");
        return deps.repository.listIntakes({}, limit);
      }
      if (actor.roles.includes("RECRUITER")) {
        assertAuthorized(actor, "intake:read");
        return deps.repository.listIntakes({}, limit);
      }
      if (actor.roles.includes("ACCOUNT_TEAM")) {
        assertAuthorized(actor, "intake:read");
        return deps.repository.listIntakes({ allowedAccountIds: actor.managedAccountIds }, limit);
      }
      throw new ForbiddenError("Your role does not have access to requirement intakes.");
    },

    async decideIntake(
      actor: AuthenticatedActor,
      intakeId: string,
      input: IntakeDecisionInput,
      requestId: string,
    ): Promise<{ intake: JobIntakeRecord; createdJobId: string | null }> {
      // Strictly MANAGER & SUPER_ADMIN only — never RECRUITER, HR, or ACCOUNT_TEAM.
      assertAuthorized(actor, "intake:review");
      const existing = await deps.repository.findIntakeById(intakeId);
      if (!existing) throw new NotFoundError("Requirement intake not found.");

      let createJobPayload: Parameters<
        JobAlertsRepository["resolveIntakeDecision"]
      >[0]["createJobPayload"];
      if (input.decision === "APPROVED") {
        const accountId = input.accountId ?? existing.accountId;
        if (!accountId) {
          throw new ValidationError("accountId is required before approving a requirement intake.");
        }
        const empType =
          existing.extractedEmploymentType === "CONTRACT" ||
          existing.extractedEmploymentType === "C2C"
            ? "CONTRACT"
            : "FULL_TIME";
        createJobPayload = {
          accountId,
          title: input.title ?? existing.extractedTitle,
          description: existing.rawText,
          skills: existing.extractedSkills,
          locationCity: existing.extractedLocation,
          minExp: existing.extractedMinExp,
          maxExp: existing.extractedMaxExp,
          workMode: (existing.extractedWorkMode as "ONSITE" | "HYBRID" | "REMOTE") ?? "HYBRID",
          employmentType: empType,
        };
      }

      const res = await deps.repository.resolveIntakeDecision({
        id: intakeId,
        decision: input.decision,
        duplicateOfJobId: input.duplicateOfJobId ?? null,
        reviewNotes: input.reviewNotes ?? null,
        reviewerId: actor.userId,
        now: new Date(),
        createJobPayload,
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: `JOB_INTAKE_${input.decision}`,
        entityType: "job_requirement_intake",
        entityId: intakeId,
        requestId,
        changes: { decision: input.decision, createdJobId: res.createdJobId },
      });

      // Only approved intakes trigger intelligent matching.
      if (res.createdJobId) {
        await this.evaluateJobAlerts({
          jobId: res.createdJobId,
          actorId: actor.userId,
          requestId,
        });
      }
      return res;
    },

    /**
     * Evaluates OPEN jobs against active candidates strictly via Phase C `evaluateCandidateMatch()`.
     * Suppresses duplicate alerts when `requirement_fingerprint` is unchanged.
     */
    async evaluateJobAlerts(params: {
      jobId?: string;
      actorId?: string | null;
      requestId: string;
      automationRunId?: string | null;
    }): Promise<{
      jobsChecked: number;
      versionsCreated: number;
      alertsCreated: number;
      unassignedEscalations: number;
      skippedUnchanged: number;
    }> {
      const [policy, openJobs, candidates, managers] = await Promise.all([
        deps.repository.getPolicy(),
        deps.repository.listOpenJobsForMatching(params.jobId),
        deps.repository.listCandidateInputs(),
        deps.repository.listManagerUserIds(),
      ]);

      let versionsCreated = 0;
      let alertsCreated = 0;
      let unassignedEscalations = 0;
      let skippedUnchanged = 0;

      for (const job of openJobs) {
        const fp = computeRequirementFingerprint({
          title: job.criteria.title,
          description: job.criteria.description,
          requiredSkills: job.criteria.requiredSkills,
          preferredSkills: job.criteria.preferredSkills,
          minExperienceYears: job.criteria.minExperienceYears ?? null,
          maxExperienceYears: job.criteria.maxExperienceYears ?? null,
          locationCity: job.criteria.locationCity ?? null,
          locationCountry: job.criteria.locationCountry ?? null,
          workMode: job.criteria.workMode ?? "HYBRID",
          employmentType: job.criteria.employmentType ?? "FULL_TIME",
        });

        const {
          version,
          created: versionCreated,
          alreadyEvaluated,
        } = await deps.repository.ensureRequirementVersionWithLock({
          jobId: job.jobId,
          requirementFingerprint: fp,
          snapshot: {
            title: job.criteria.title,
            requiredSkills: job.criteria.requiredSkills,
            preferredSkills: job.criteria.preferredSkills,
            minExperienceYears: job.criteria.minExperienceYears ?? null,
            maxExperienceYears: job.criteria.maxExperienceYears ?? null,
          },
          changeSummary: null,
          createdBy: params.actorId ?? null,
        });

        if (alreadyEvaluated) {
          skippedUnchanged += 1;
          continue;
        }
        if (versionCreated) {
          versionsCreated += 1;
        }

        let jobAlertsCreated = 0;
        let jobUnassignedEscalations = 0;

        // If no recruiter is assigned, escalate cleanly to active Managers.
        if (job.assignedRecruiterUserIds.length === 0) {
          if (policy.notifyUnassignedManager) {
            for (const mgrId of managers) {
              const notifId = await notifyJobAlert({
                recipientUserId: mgrId,
                title: `Unassigned OPEN job: ${job.jobCode}`,
                body: `"${job.criteria.title}" (v${version.versionNumber}) has no assigned recruiter. Assign a recruiter to receive candidate match alerts.`,
                entityType: "job",
                entityId: job.jobId,
                actionUrl: `/jobs/${job.jobId}`,
                idempotencyKey: `job_unassigned:${job.jobId}:v${version.versionNumber}:${mgrId}`,
                severity: "ACTION_REQUIRED",
                requestId: params.requestId,
              });
              if (notifId) {
                jobUnassignedEscalations += 1;
              }
            }
          }
          await deps.repository.markVersionEvaluated({
            jobId: job.jobId,
            requirementVersionId: version.id,
            alertsCreated: 0,
            unassignedEscalations: jobUnassignedEscalations,
            automationRunId: params.automationRunId ?? null,
          });
          unassignedEscalations += jobUnassignedEscalations;
          continue;
        }

        // Reuse Phase C deterministic scoring engine exclusively.
        const evaluated = candidates
          .map((cand) => evaluateCandidateMatch(job.criteria, cand))
          .filter(
            (m) =>
              m.overallScore !== null &&
              m.overallScore >= policy.minScoreThreshold &&
              m.evaluabilityCoverage >= policy.minCoverageThreshold,
          )
          .sort(compareMatchesByEvidence)
          .slice(0, policy.maxMatchesPerJob);

        for (const match of evaluated) {
          const matchedSkills = [
            ...match.matchedRequiredSkills.map((s) => s.skill),
            ...match.matchedPreferredSkills.map((s) => s.skill),
          ];
          const missingSkills = match.missingRequiredSkills;
          const lowEvPrefix =
            match.confidenceLevel === "LOW" ? "Low Evidence — Verify Manually. " : "";
          const explanationSummary = `${lowEvPrefix}Score ${match.overallScore}% (${match.evaluabilityCoverage}% evidence, ${match.confidenceLevel}). Matched: ${matchedSkills.join(", ") || "none"}. Missing: ${missingSkills.join(", ") || "none"}.`;

          for (const recUserId of job.assignedRecruiterUserIds) {
            const idempotencyKey = `job_alert:${job.jobId}:v${version.versionNumber}:${match.candidateId}:${recUserId}`;
            const { alert, created } = await deps.repository.createAlertIdempotent({
              jobId: job.jobId,
              requirementVersionId: version.id,
              candidateId: match.candidateId,
              recipientUserId: recUserId,
              overallScore: match.overallScore ?? 0,
              evaluabilityCoverage: match.evaluabilityCoverage,
              confidenceLevel: match.confidenceLevel,
              matchedSkills,
              missingSkills,
              explanationSummary,
              notificationId: null,
              automationRunId: params.automationRunId ?? null,
              idempotencyKey,
            });
            if (created) jobAlertsCreated += 1;

            // Always ensure notification persistence & linkage for fresh AND partially persisted alerts.
            if (deps.notificationsDeps && !alert.notificationId) {
              const notifId = await notifyJobAlert({
                recipientUserId: recUserId,
                title: `Candidate match (${match.overallScore}%) for ${job.jobCode}`,
                body: `${lowEvPrefix}${job.criteria.title} (v${version.versionNumber}) matched a candidate with ${match.evaluabilityCoverage}% evidence coverage. Human review required.`,
                entityType: "job",
                entityId: job.jobId,
                actionUrl: "/job-alerts",
                idempotencyKey,
                severity: "INFO",
                requestId: params.requestId,
              });
              if (!notifId) {
                throw new Error("Notification persistence failed for recruiter job alert.");
              }
              await deps.repository.linkAlertNotification({
                alertId: alert.id,
                notificationId: notifId,
              });
            }
          }
        }

        // Only mark version COMPLETED after all alerts/escalations persisted cleanly.
        await deps.repository.markVersionEvaluated({
          jobId: job.jobId,
          requirementVersionId: version.id,
          alertsCreated: jobAlertsCreated,
          unassignedEscalations: jobUnassignedEscalations,
          automationRunId: params.automationRunId ?? null,
        });
        alertsCreated += jobAlertsCreated;
      }

      return {
        jobsChecked: openJobs.length,
        versionsCreated,
        alertsCreated,
        unassignedEscalations,
        skippedUnchanged,
      };
    },
  };
}

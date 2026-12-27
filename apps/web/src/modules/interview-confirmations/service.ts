import "server-only";

import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { ConflictError, NotFoundError, UnauthorizedError } from "@/lib/errors";
import type {
  InterviewConfirmationRecord,
  InterviewConfirmationsRepository,
} from "@/modules/interview-confirmations/repository";
import type {
  CreateConfirmationRequestInput,
  RespondConfirmationInput,
} from "@/modules/interview-confirmations/schemas";
import {
  computeReminderSchedule,
  computeTokenExpiry,
  formatDateInTimezone,
  generateConfirmationToken,
  hashConfirmationToken,
  verifyTokenHashConstantTime,
} from "@/modules/interview-confirmations/token";
import {
  createNotificationsService,
  type NotificationsServiceDeps,
} from "@/modules/notifications/service";

export type SafeConfirmationView = Omit<InterviewConfirmationRecord, "confirmationTokenHash">;

function stripTokenHash(record: InterviewConfirmationRecord): SafeConfirmationView {
  const { confirmationTokenHash: _omitted, ...safe } = record;
  void _omitted;
  return safe;
}

export interface InterviewConfirmationsServiceDeps {
  repository: InterviewConfirmationsRepository;
  auditWriter: AuditLogWriter;
  notificationsDeps?: NotificationsServiceDeps;
  getAssignedUserIds?: (jobId: string) => Promise<string[]>;
  organizationName?: string;
}

/**
 * Phase D3 Demo & Interview Confirmation Workflow Service.
 *
 * - Never stores or logs raw confirmation tokens (SHA-256 hash only).
 * - Public candidate view exposes strictly minimum necessary interview metadata.
 * - Notifications reuse D1 Notification Core strictly in DRY_RUN / in-app mode (`sendEmail: false`).
 * - Never automatically rejects or disqualifies candidates.
 */
export function createInterviewConfirmationsService(deps: InterviewConfirmationsServiceDeps) {
  const orgName = deps.organizationName ?? "Succor Technology Services";

  async function notifyRecruiter(params: {
    recruiterUserId: string | null;
    title: string;
    body: string;
    jobId: string;
    interviewId: string;
    idempotencyKey: string;
    severity: "INFO" | "ACTION_REQUIRED" | "WARNING";
    requestId: string;
  }): Promise<void> {
    if (!params.recruiterUserId || !deps.notificationsDeps) return;
    try {
      const notif = createNotificationsService(deps.notificationsDeps);
      await notif.createNotification(
        {
          recipientUserId: params.recruiterUserId,
          category: "DEMO_REMINDER",
          severity: params.severity,
          title: params.title,
          body: params.body,
          entityType: "interview",
          entityId: params.interviewId,
          actionUrl: `/jobs/${params.jobId}`,
          idempotencyKey: params.idempotencyKey,
          sendEmail: false, // Keep DRY_RUN safe — zero real emails sent.
        },
        { requestId: params.requestId },
      );
    } catch {
      // Never break confirmation state persistence on optional notification failure.
    }
  }

  return {
    async requestConfirmation(
      actor: AuthenticatedActor,
      interviewId: string,
      input: CreateConfirmationRequestInput,
      requestId: string,
      now = new Date(),
    ): Promise<{
      confirmation: SafeConfirmationView;
      created: boolean;
      confirmationPath: string | null;
      reminderKind: "IMMEDIATE" | "SCHEDULED";
    }> {
      const ctx = await deps.repository.getInterviewContext(interviewId);
      if (!ctx) throw new NotFoundError("Interview not found.");

      const assignedUserIds = deps.getAssignedUserIds
        ? await deps.getAssignedUserIds(ctx.jobId)
        : [ctx.recruiterUserId];

      assertAuthorized(actor, "interviews:write", {
        accountId: ctx.accountId,
        assignedUserIds,
      });

      if (ctx.outcome === "CANCELLED") {
        throw new ConflictError("Cannot request confirmation for a cancelled interview.");
      }

      const schedule = computeReminderSchedule({
        scheduledAt: ctx.scheduledAt,
        now,
        leadMinutes: input.reminderLeadMinutes,
      });
      if (schedule.kind === "PAST") {
        throw new ConflictError("Cannot create confirmation reminders for past interviews.");
      }

      const rawToken = generateConfirmationToken();
      const tokenHash = hashConfirmationToken(rawToken);
      const tokenExpiresAt = computeTokenExpiry({
        scheduledAt: ctx.scheduledAt,
        now,
        ttlHours: input.tokenTtlHours,
      });
      const idempotencyKey = `iv_conf:${interviewId}:${ctx.scheduledAt.toISOString()}`;

      const { record, created } = await deps.repository.createPending({
        interviewId,
        candidateId: ctx.candidateId,
        recruiterUserId: ctx.recruiterUserId,
        tokenHash,
        tokenExpiresAt,
        reminderScheduledFor: schedule.reminderFor,
        idempotencyKey,
      });

      if (created) {
        await deps.auditWriter.write({
          actorId: actor.userId,
          actorRole: actor.roles[0] ?? null,
          action: "INTERVIEW_CONFIRMATION_REQUESTED",
          entityType: "interview",
          entityId: interviewId,
          requestId,
          changes: {
            confirmationId: record.id,
            reminderKind: schedule.kind,
            reminderScheduledFor: schedule.reminderFor.toISOString(),
          },
        });
      }

      return {
        confirmation: stripTokenHash(record),
        created,
        // Return raw path ONLY once on creation (never persisted in DB or logged).
        confirmationPath: created ? `/interview-confirmation/${rawToken}` : null,
        reminderKind: schedule.kind,
      };
    },

    async getConfirmationDetails(
      actor: AuthenticatedActor,
      interviewId: string,
    ): Promise<{
      interview: {
        interviewId: string;
        interviewType: string;
        scheduledAt: Date;
        outcome: string;
        timezone: string;
      };
      active: SafeConfirmationView | null;
      history: SafeConfirmationView[];
    }> {
      const ctx = await deps.repository.getInterviewContext(interviewId);
      if (!ctx) throw new NotFoundError("Interview not found.");

      assertAuthorized(actor, "interviews:read", { accountId: ctx.accountId });

      const [timezone, history] = await Promise.all([
        deps.repository.getOrganizationTimezone(),
        deps.repository.listByInterview(interviewId),
      ]);
      const safeHistory = history.map(stripTokenHash);
      const active =
        safeHistory.find((h) => h.confirmationStatus === "PENDING") ?? safeHistory[0] ?? null;

      return {
        interview: {
          interviewId: ctx.interviewId,
          interviewType: ctx.interviewType,
          scheduledAt: ctx.scheduledAt,
          outcome: ctx.outcome,
          timezone,
        },
        active,
        history: safeHistory,
      };
    },

    /**
     * Public minimal view for `/interview-confirmation/[token]`.
     * Exposes ZERO candidate PII, internal notes, or commercial details.
     */
    async getPublicConfirmationView(rawToken: string, now = new Date()) {
      const providedHash = hashConfirmationToken(rawToken);
      const record = await deps.repository.findByTokenHash(providedHash);
      if (!record || !verifyTokenHashConstantTime(providedHash, record.confirmationTokenHash)) {
        throw new UnauthorizedError("Invalid confirmation link.");
      }

      const ctx = await deps.repository.getInterviewContext(record.interviewId);
      if (!ctx || ctx.outcome === "CANCELLED" || record.confirmationStatus === "CANCELLED") {
        throw new ConflictError("This interview has been cancelled.");
      }
      if (record.confirmationStatus !== "PENDING") {
        throw new ConflictError("This confirmation link has already been used.");
      }
      if (record.tokenExpiresAt.getTime() <= now.getTime()) {
        throw new ConflictError("This confirmation link has expired.");
      }

      const timezone = await deps.repository.getOrganizationTimezone();
      return {
        organizationName: orgName,
        interviewType: ctx.interviewType.replaceAll("_", " "),
        scheduledAtIso: ctx.scheduledAt.toISOString(),
        scheduledAtDisplay: formatDateInTimezone(ctx.scheduledAt, timezone),
        durationMinutes: ctx.durationMinutes,
        timezone,
        status: record.confirmationStatus,
      };
    },

    async respondToConfirmation(
      input: RespondConfirmationInput,
      requestId: string,
      now = new Date(),
    ): Promise<{ status: "CONFIRMED" | "DECLINED"; respondedAt: Date }> {
      const providedHash = hashConfirmationToken(input.token);
      const record = await deps.repository.findByTokenHash(providedHash);
      if (!record || !verifyTokenHashConstantTime(providedHash, record.confirmationTokenHash)) {
        throw new UnauthorizedError("Invalid confirmation link.");
      }

      const ctx = await deps.repository.getInterviewContext(record.interviewId);
      if (!ctx || ctx.outcome === "CANCELLED" || record.confirmationStatus === "CANCELLED") {
        throw new ConflictError("This interview has been cancelled.");
      }
      if (record.confirmationStatus !== "PENDING") {
        throw new ConflictError("This confirmation link has already been used.");
      }
      if (record.tokenExpiresAt.getTime() <= now.getTime()) {
        throw new ConflictError("This confirmation link has expired.");
      }

      const updated = await deps.repository.respondAtomically({
        confirmationId: record.id,
        decision: input.decision,
        declineReason: input.declineReason?.trim() || null,
        respondedAt: now,
      });
      if (!updated) {
        // Concurrent request already consumed this single-use token.
        throw new ConflictError("This confirmation link has already been used.");
      }

      const timezone = await deps.repository.getOrganizationTimezone();
      const whenText = formatDateInTimezone(ctx.scheduledAt, timezone);
      await notifyRecruiter({
        recruiterUserId: updated.recruiterUserId ?? ctx.recruiterUserId,
        title:
          input.decision === "CONFIRMED"
            ? `Candidate confirmed ${ctx.interviewType.replaceAll("_", " ")}`
            : `Candidate declined ${ctx.interviewType.replaceAll("_", " ")}`,
        body:
          input.decision === "CONFIRMED"
            ? `${ctx.candidateName} confirmed availability for ${whenText} (${timezone}).`
            : `${ctx.candidateName} declined availability for ${whenText} (${timezone}).${
                input.declineReason ? ` Reason: ${input.declineReason}` : ""
              }`,
        jobId: ctx.jobId,
        interviewId: ctx.interviewId,
        idempotencyKey: `demo_resp:${updated.id}:${input.decision}`,
        severity: input.decision === "DECLINED" ? "WARNING" : "INFO",
        requestId,
      });

      await deps.auditWriter.write({
        actorId: null,
        actorRole: null,
        action:
          input.decision === "CONFIRMED"
            ? "INTERVIEW_CONFIRMED_BY_CANDIDATE"
            : "INTERVIEW_DECLINED_BY_CANDIDATE",
        entityType: "interview",
        entityId: ctx.interviewId,
        requestId,
        changes: {
          confirmationId: updated.id,
          decision: input.decision,
          hasDeclineReason: Boolean(input.declineReason?.trim()),
        },
      });

      return { status: input.decision, respondedAt: now };
    },

    async handleInterviewRescheduled(params: {
      interviewId: string;
      newScheduledAt: Date;
      actorId: string;
      requestId: string;
      now?: Date;
    }): Promise<{ cancelledCount: number; newConfirmationCreated: boolean }> {
      const now = params.now ?? new Date();
      const cancelled = await deps.repository.cancelPendingForInterview({
        interviewId: params.interviewId,
        newStatus: "CANCELLED",
        now,
      });
      const ctx = await deps.repository.getInterviewContext(params.interviewId);
      if (!ctx || ctx.outcome === "CANCELLED") {
        return { cancelledCount: cancelled.length, newConfirmationCreated: false };
      }

      const schedule = computeReminderSchedule({ scheduledAt: params.newScheduledAt, now });
      let newCreated = false;
      if (schedule.kind !== "PAST") {
        const rawToken = generateConfirmationToken();
        const { created } = await deps.repository.createPending({
          interviewId: params.interviewId,
          candidateId: ctx.candidateId,
          recruiterUserId: ctx.recruiterUserId,
          tokenHash: hashConfirmationToken(rawToken),
          tokenExpiresAt: computeTokenExpiry({ scheduledAt: params.newScheduledAt, now }),
          reminderScheduledFor: schedule.reminderFor,
          idempotencyKey: `iv_conf:${params.interviewId}:${params.newScheduledAt.toISOString()}`,
        });
        newCreated = created;
      }

      const timezone = await deps.repository.getOrganizationTimezone();
      await notifyRecruiter({
        recruiterUserId: ctx.recruiterUserId,
        title: `Interview rescheduled: ${ctx.interviewType.replaceAll("_", " ")}`,
        body: `${ctx.candidateName} moved to ${formatDateInTimezone(params.newScheduledAt, timezone)} (${timezone}). Previous confirmation tokens invalidated.`,
        jobId: ctx.jobId,
        interviewId: ctx.interviewId,
        idempotencyKey: `demo_resched:${ctx.interviewId}:${params.newScheduledAt.toISOString()}`,
        severity: "ACTION_REQUIRED",
        requestId: params.requestId,
      });

      await deps.auditWriter.write({
        actorId: params.actorId,
        actorRole: null,
        action: "INTERVIEW_RESCHEDULED_CONFIRMATION_RESET",
        entityType: "interview",
        entityId: params.interviewId,
        requestId: params.requestId,
        changes: {
          cancelledPrevious: cancelled.length,
          newConfirmationCreated: newCreated,
          newScheduledAt: params.newScheduledAt.toISOString(),
        },
      });

      return { cancelledCount: cancelled.length, newConfirmationCreated: newCreated };
    },

    async handleInterviewCancelled(params: {
      interviewId: string;
      actorId: string;
      requestId: string;
      now?: Date;
    }): Promise<{ cancelledCount: number }> {
      const now = params.now ?? new Date();
      const cancelled = await deps.repository.cancelPendingForInterview({
        interviewId: params.interviewId,
        newStatus: "CANCELLED",
        now,
      });
      const ctx = await deps.repository.getInterviewContext(params.interviewId);
      if (ctx) {
        await notifyRecruiter({
          recruiterUserId: ctx.recruiterUserId,
          title: `Interview cancelled: ${ctx.interviewType.replaceAll("_", " ")}`,
          body: `${ctx.candidateName}'s scheduled ${ctx.interviewType.replaceAll("_", " ")} was cancelled. Pending confirmation tokens invalidated.`,
          jobId: ctx.jobId,
          interviewId: ctx.interviewId,
          idempotencyKey: `demo_cancel:${ctx.interviewId}:${cancelled.length}`,
          severity: "WARNING",
          requestId: params.requestId,
        });
      }

      await deps.auditWriter.write({
        actorId: params.actorId,
        actorRole: null,
        action: "INTERVIEW_CANCELLED_TOKENS_INVALIDATED",
        entityType: "interview",
        entityId: params.interviewId,
        requestId: params.requestId,
        changes: { cancelledCount: cancelled.length },
      });
      return { cancelledCount: cancelled.length };
    },

    /**
     * DRY_RUN-safe reminder & NO_RESPONSE sweep executed by the D2 automation engine.
     */
    async runReminderSweep(
      requestId: string,
      now = new Date(),
    ): Promise<{
      remindersSimulated: number;
      markedNoResponse: number;
      skippedPastOrCancelled: number;
    }> {
      const timezone = await deps.repository.getOrganizationTimezone();
      let remindersSimulated = 0;
      let skippedPastOrCancelled = 0;

      const due = await deps.repository.listDueReminders(now);
      for (const conf of due) {
        const ctx = await deps.repository.getInterviewContext(conf.interviewId);
        if (!ctx || ctx.outcome === "CANCELLED" || ctx.scheduledAt.getTime() <= now.getTime()) {
          skippedPastOrCancelled += 1;
          continue;
        }
        await deps.repository.markReminderSent(conf.id, now);
        remindersSimulated += 1;
        await notifyRecruiter({
          recruiterUserId: conf.recruiterUserId ?? ctx.recruiterUserId,
          title: `Upcoming ${ctx.interviewType.replaceAll("_", " ")} reminder`,
          body: `[DRY_RUN] Reminder triggered for ${ctx.candidateName} at ${formatDateInTimezone(ctx.scheduledAt, timezone)} (${timezone}).`,
          jobId: ctx.jobId,
          interviewId: ctx.interviewId,
          idempotencyKey: `demo_rem_sent:${conf.id}`,
          severity: "INFO",
          requestId,
        });
      }

      let markedNoResponse = 0;
      const timedOut = await deps.repository.listTimedOutPending(now);
      for (const conf of timedOut) {
        const transitioned = await deps.repository.markNoResponse(conf.id, now);
        if (!transitioned) continue;
        markedNoResponse += 1;
        const ctx = await deps.repository.getInterviewContext(conf.interviewId);
        if (ctx) {
          await notifyRecruiter({
            recruiterUserId: conf.recruiterUserId ?? ctx.recruiterUserId,
            title: `No response for ${ctx.interviewType.replaceAll("_", " ")}`,
            body: `${ctx.candidateName} did not respond before the confirmation deadline for ${formatDateInTimezone(ctx.scheduledAt, timezone)} (${timezone}). Follow up manually.`,
            jobId: ctx.jobId,
            interviewId: ctx.interviewId,
            idempotencyKey: `demo_no_resp:${conf.id}`,
            severity: "ACTION_REQUIRED",
            requestId,
          });
        }
      }

      return { remindersSimulated, markedNoResponse, skippedPastOrCancelled };
    },
  };
}

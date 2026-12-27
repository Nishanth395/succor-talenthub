import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type { RoleCode } from "@/lib/constants/roles";
import { ConflictError, ForbiddenError, UnauthorizedError } from "@/lib/errors";
import {
  createPhaseD3AutomationRegistry,
  INTERVIEW_REMINDERS_JOB_KEY,
} from "@/modules/interview-confirmations/handler";
import type {
  InterviewConfirmationRecord,
  InterviewConfirmationsRepository,
  InterviewContext,
} from "@/modules/interview-confirmations/repository";
import { createInterviewConfirmationsService } from "@/modules/interview-confirmations/service";
import {
  computeReminderSchedule,
  computeTokenExpiry,
  createRateLimiter,
  formatDateInTimezone,
  generateConfirmationToken,
  hashConfirmationToken,
  verifyTokenHashConstantTime,
} from "@/modules/interview-confirmations/token";
import { DryRunEmailTransport } from "@/modules/notifications/email-transport";
import type {
  NotificationRecord,
  NotificationsRepository,
} from "@/modules/notifications/repository";
import { INTERVIEW_TYPES } from "@/modules/pipeline/schemas";

const ACCOUNT_A = "00000000-0000-4000-8000-0000000000aa";
const ACCOUNT_B = "00000000-0000-4000-8000-0000000000bb";
const RECRUITER_A = "00000000-0000-4000-8000-000000000011";
const RECRUITER_B = "00000000-0000-4000-8000-000000000012";
const JOB_1 = "00000000-0000-4000-8000-000000000021";
const SUB_1 = "00000000-0000-4000-8000-000000000031";
const CAND_1 = "00000000-0000-4000-8000-000000000041";
const IV_1 = "00000000-0000-4000-8000-000000000051";

function makeActor(
  role: RoleCode,
  opts?: { userId?: string; managedAccountIds?: string[] },
): AuthenticatedActor {
  return {
    userId: opts?.userId ?? RECRUITER_A,
    identityUid: `fb-${role.toLowerCase()}`,
    email: `${role.toLowerCase()}@succortech.example`,
    fullName: `${role} User`,
    roles: [role],
    managedAccountIds: opts?.managedAccountIds ?? [],
  };
}

function makeInMemoryHarness(opts?: {
  scheduledAt?: Date;
  outcome?: string;
  timezone?: string;
  interviewType?: string;
}) {
  const rows = new Map<string, InterviewConfirmationRecord>();
  const keyMap = new Map<string, string>();
  const notificationsList: NotificationRecord[] = [];
  const auditEvents: AuditEventInput[] = [];
  let seq = 0;

  const ctx: InterviewContext = {
    interviewId: IV_1,
    submissionId: SUB_1,
    jobId: JOB_1,
    accountId: ACCOUNT_A,
    candidateId: CAND_1,
    candidateName: "Asha Rao",
    interviewType: opts?.interviewType ?? "CLIENT_DEMO",
    scheduledAt: opts?.scheduledAt ?? new Date("2027-01-15T10:00:00.000Z"),
    durationMinutes: 45,
    outcome: opts?.outcome ?? "PENDING",
    recruiterUserId: RECRUITER_A,
  };

  const repository: InterviewConfirmationsRepository = {
    async getOrganizationTimezone() {
      return opts?.timezone ?? "Asia/Kolkata";
    },
    async getInterviewContext(interviewId) {
      return interviewId === ctx.interviewId ? { ...ctx } : null;
    },
    async listByInterview(interviewId) {
      return Array.from(rows.values())
        .filter((r) => r.interviewId === interviewId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    async findByTokenHash(tokenHash) {
      return Array.from(rows.values()).find((r) => r.confirmationTokenHash === tokenHash) ?? null;
    },
    async createPending(params) {
      const existingPending = Array.from(rows.values()).find(
        (r) => r.interviewId === params.interviewId && r.confirmationStatus === "PENDING",
      );
      if (existingPending) {
        return { record: { ...existingPending }, created: false };
      }
      const existingKeyId = keyMap.get(params.idempotencyKey);
      if (existingKeyId) {
        const hit = rows.get(existingKeyId);
        if (hit) return { record: { ...hit }, created: false };
      }
      seq += 1;
      const id = `00000000-0000-4000-8000-${String(1000 + seq).padStart(12, "0")}`;
      const now = new Date();
      const record: InterviewConfirmationRecord = {
        id,
        interviewId: params.interviewId,
        candidateId: params.candidateId,
        recruiterUserId: params.recruiterUserId,
        confirmationStatus: "PENDING",
        confirmationTokenHash: params.tokenHash,
        tokenExpiresAt: params.tokenExpiresAt,
        requestedAt: now,
        respondedAt: null,
        reminderScheduledFor: params.reminderScheduledFor,
        reminderSentAt: null,
        responseSource: null,
        declineReason: null,
        idempotencyKey: params.idempotencyKey,
        createdAt: new Date(now.getTime() + seq),
        updatedAt: now,
      };
      rows.set(id, record);
      keyMap.set(params.idempotencyKey, id);
      return { record: { ...record }, created: true };
    },
    async respondAtomically({ confirmationId, decision, declineReason, respondedAt }) {
      const row = rows.get(confirmationId);
      if (!row || row.confirmationStatus !== "PENDING") return null;
      const updated: InterviewConfirmationRecord = {
        ...row,
        confirmationStatus: decision,
        respondedAt,
        responseSource: "LINK",
        declineReason: decision === "DECLINED" ? declineReason : null,
        tokenExpiresAt: respondedAt,
        updatedAt: respondedAt,
      };
      rows.set(confirmationId, updated);
      return { ...updated };
    },
    async cancelPendingForInterview({ interviewId, newStatus, now }) {
      const updated: InterviewConfirmationRecord[] = [];
      for (const [id, row] of rows.entries()) {
        if (row.interviewId === interviewId && row.confirmationStatus === "PENDING") {
          const next: InterviewConfirmationRecord = {
            ...row,
            confirmationStatus: newStatus,
            responseSource: "SYSTEM",
            tokenExpiresAt: now,
            updatedAt: now,
          };
          rows.set(id, next);
          updated.push({ ...next });
        }
      }
      return updated;
    },
    async listDueReminders(now) {
      return Array.from(rows.values()).filter(
        (r) =>
          r.confirmationStatus === "PENDING" &&
          r.reminderSentAt === null &&
          r.reminderScheduledFor !== null &&
          r.reminderScheduledFor.getTime() <= now.getTime(),
      );
    },
    async markReminderSent(confirmationId, sentAt) {
      const row = rows.get(confirmationId);
      if (row) {
        rows.set(confirmationId, { ...row, reminderSentAt: sentAt, updatedAt: sentAt });
      }
    },
    async listTimedOutPending(now) {
      return Array.from(rows.values()).filter(
        (r) => r.confirmationStatus === "PENDING" && r.tokenExpiresAt.getTime() <= now.getTime(),
      );
    },
    async markNoResponse(confirmationId, now) {
      const row = rows.get(confirmationId);
      if (!row || row.confirmationStatus !== "PENDING") return null;
      const next: InterviewConfirmationRecord = {
        ...row,
        confirmationStatus: "NO_RESPONSE",
        responseSource: "SYSTEM",
        updatedAt: now,
      };
      rows.set(confirmationId, next);
      return { ...next };
    },
  };

  const notificationsRepo: NotificationsRepository = {
    async createIdempotent({ input }) {
      const dup = notificationsList.find((n) => n.idempotencyKey === input.idempotencyKey);
      if (dup) return { notification: dup, created: false, emailDelivery: null };
      const notif: NotificationRecord = {
        id: `notif-${notificationsList.length + 1}`,
        recipientUserId: input.recipientUserId,
        category: input.category,
        severity: input.severity,
        title: input.title,
        body: input.body,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        actionUrl: input.actionUrl ?? null,
        idempotencyKey: input.idempotencyKey,
        readAt: null,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      notificationsList.push(notif);
      return { notification: notif, created: true, emailDelivery: null };
    },
    async updateDeliveryResult() {
      throw new Error("Unexpected email delivery update in DRY_RUN in-app mode");
    },
    async listForUser() {
      return notificationsList;
    },
    async getUnreadCount() {
      return notificationsList.filter((n) => !n.readAt).length;
    },
    async markRead() {
      throw new Error("unused");
    },
    async markAllRead() {
      return 0;
    },
    async archive() {
      throw new Error("unused");
    },
    async getPreferences() {
      return [];
    },
    async upsertPreferences() {
      return [];
    },
  };

  const auditWriter: AuditLogWriter = {
    async write(event) {
      auditEvents.push(event);
    },
  };

  const emailTransport = new DryRunEmailTransport();
  const emailSendSpy = vi.spyOn(emailTransport, "send");

  const service = createInterviewConfirmationsService({
    repository,
    auditWriter,
    notificationsDeps: {
      repository: notificationsRepo,
      auditWriter,
      emailTransport,
    },
    getAssignedUserIds: async () => [RECRUITER_A],
    organizationName: "Succor Technology Services",
  });

  return {
    service,
    repository,
    ctx,
    rows,
    notificationsList,
    auditEvents,
    emailSendSpy,
  };
}

function extractToken(path: string | null): string {
  if (!path) throw new Error("Expected confirmationPath to be non-null");
  const token = path.split("/").pop();
  if (!token) throw new Error("Missing token in confirmationPath");
  return token;
}

describe("Phase D3 — Demo & Interview Automation", () => {
  it("supports HR and CLIENT_DEMO interview types alongside existing types", () => {
    expect(INTERVIEW_TYPES).toContain("HR");
    expect(INTERVIEW_TYPES).toContain("CLIENT_DEMO");
    expect(INTERVIEW_TYPES).toContain("TECHNICAL");
    expect(INTERVIEW_TYPES).toContain("CLIENT");
  });

  it("creates confirmation request, stores only SHA-256 hash, strips hash from output, and prevents duplicates", async () => {
    const now = new Date("2027-01-15T08:00:00.000Z");
    const h = makeInMemoryHarness({ scheduledAt: new Date("2027-01-15T10:00:00.000Z") });
    const first = await h.service.requestConfirmation(
      makeActor("RECRUITER", { userId: RECRUITER_A }),
      IV_1,
      { reminderLeadMinutes: 30, tokenTtlHours: 48 },
      "req-1",
      now,
    );

    expect(first.created).toBe(true);
    expect(first.reminderKind).toBe("SCHEDULED");
    expect(first.confirmationPath).toMatch(/^\/interview-confirmation\/[A-Za-z0-9_-]{32,}$/);
    expect("confirmationTokenHash" in first.confirmation).toBe(false);

    const rawToken = extractToken(first.confirmationPath);
    const stored = h.rows.get(first.confirmation.id)!;
    expect(stored.confirmationTokenHash).toHaveLength(64);
    expect(stored.confirmationTokenHash).not.toBe(rawToken);
    expect(stored.confirmationTokenHash).toBe(hashConfirmationToken(rawToken));
    expect(stored.reminderScheduledFor?.toISOString()).toBe("2027-01-15T09:30:00.000Z");

    const duplicate = await h.service.requestConfirmation(
      makeActor("RECRUITER", { userId: RECRUITER_A }),
      IV_1,
      { reminderLeadMinutes: 30, tokenTtlHours: 48 },
      "req-2",
      now,
    );
    expect(duplicate.created).toBe(false);
    expect(duplicate.confirmationPath).toBeNull();
    expect(h.rows.size).toBe(1);
    expect(h.auditEvents.some((e) => e.action === "INTERVIEW_CONFIRMATION_REQUESTED")).toBe(true);
  });

  it("handles valid token confirmation, zero-PII public view, single-use replay rejection, and recruiter notification", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const now = new Date("2027-01-15T08:00:00.000Z");
    const h = makeInMemoryHarness({ scheduledAt: new Date("2027-01-15T10:00:00.000Z") });
    const req = await h.service.requestConfirmation(
      makeActor("RECRUITER"),
      IV_1,
      { reminderLeadMinutes: 30, tokenTtlHours: 48 },
      "req-conf",
      now,
    );
    const token = extractToken(req.confirmationPath);

    const pub = await h.service.getPublicConfirmationView(token, now);
    expect(pub.organizationName).toBe("Succor Technology Services");
    expect(pub.interviewType).toBe("CLIENT DEMO");
    expect(pub.timezone).toBe("Asia/Kolkata");
    expect("candidateName" in pub).toBe(false);
    expect("billRate" in pub).toBe(false);

    const res = await h.service.respondToConfirmation(
      { token, decision: "CONFIRMED" },
      "req-resp",
      new Date("2027-01-15T08:15:00.000Z"),
    );
    expect(res.status).toBe("CONFIRMED");
    expect(h.notificationsList).toHaveLength(1);
    expect(h.notificationsList[0]?.recipientUserId).toBe(RECRUITER_A);
    expect(h.notificationsList[0]?.severity).toBe("INFO");
    expect(h.emailSendSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Replay must fail with ConflictError (409).
    await expect(
      h.service.respondToConfirmation(
        { token, decision: "CONFIRMED" },
        "req-replay",
        new Date("2027-01-15T08:20:00.000Z"),
      ),
    ).rejects.toBeInstanceOf(ConflictError);
    fetchSpy.mockRestore();
  });

  it("rejects invalid and expired tokens securely", async () => {
    const now = new Date("2027-01-15T08:00:00.000Z");
    const h = makeInMemoryHarness({ scheduledAt: new Date("2027-01-15T10:00:00.000Z") });
    const req = await h.service.requestConfirmation(
      makeActor("RECRUITER"),
      IV_1,
      { reminderLeadMinutes: 30, tokenTtlHours: 1 },
      "req-exp",
      now,
    );
    const token = extractToken(req.confirmationPath);

    await expect(
      h.service.respondToConfirmation({ token: "x".repeat(40), decision: "CONFIRMED" }, "r-bad"),
    ).rejects.toBeInstanceOf(UnauthorizedError);

    await expect(
      h.service.respondToConfirmation(
        { token, decision: "CONFIRMED" },
        "r-exp",
        new Date("2027-01-15T09:30:00.000Z"),
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("captures DECLINED status with optional decline reason and notifies recruiter", async () => {
    const now = new Date("2027-01-15T08:00:00.000Z");
    const h = makeInMemoryHarness({ scheduledAt: new Date("2027-01-15T10:00:00.000Z") });
    const req = await h.service.requestConfirmation(
      makeActor("RECRUITER"),
      IV_1,
      { reminderLeadMinutes: 30, tokenTtlHours: 48 },
      "req-dec",
      now,
    );
    const token = extractToken(req.confirmationPath);

    const res = await h.service.respondToConfirmation(
      { token, decision: "DECLINED", declineReason: "Prior client call conflict" },
      "req-dec-resp",
      new Date("2027-01-15T08:10:00.000Z"),
    );
    expect(res.status).toBe("DECLINED");
    expect(h.rows.get(req.confirmation.id)?.declineReason).toBe("Prior client call conflict");
    expect(h.notificationsList[0]?.severity).toBe("WARNING");
    expect(h.notificationsList[0]?.body).toContain("Prior client call conflict");
  });

  it("prevents concurrent double-response on the same single-use token", async () => {
    const now = new Date("2027-01-15T08:00:00.000Z");
    const h = makeInMemoryHarness({ scheduledAt: new Date("2027-01-15T10:00:00.000Z") });
    const req = await h.service.requestConfirmation(
      makeActor("RECRUITER"),
      IV_1,
      { reminderLeadMinutes: 30, tokenTtlHours: 48 },
      "req-conc",
      now,
    );
    const token = extractToken(req.confirmationPath);

    const [a, b] = await Promise.allSettled([
      h.service.respondToConfirmation({ token, decision: "CONFIRMED" }, "c1", now),
      h.service.respondToConfirmation({ token, decision: "DECLINED" }, "c2", now),
    ]);
    const fulfilled = [a, b].filter((r) => r.status === "fulfilled");
    const rejected = [a, b].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);
  });

  it("reschedules interviews by invalidating old tokens, preserving history, and creating a new request", async () => {
    const now = new Date("2027-01-15T08:00:00.000Z");
    const h = makeInMemoryHarness({ scheduledAt: new Date("2027-01-15T10:00:00.000Z") });
    const first = await h.service.requestConfirmation(
      makeActor("RECRUITER"),
      IV_1,
      { reminderLeadMinutes: 30, tokenTtlHours: 48 },
      "req-r1",
      now,
    );
    const oldToken = extractToken(first.confirmationPath);

    const newTime = new Date("2027-01-16T14:00:00.000Z");
    h.ctx.scheduledAt = newTime;
    const resched = await h.service.handleInterviewRescheduled({
      interviewId: IV_1,
      newScheduledAt: newTime,
      actorId: RECRUITER_A,
      requestId: "req-resched",
      now,
    });
    expect(resched.cancelledCount).toBe(1);
    expect(resched.newConfirmationCreated).toBe(true);
    expect(h.rows.size).toBe(2);
    expect(h.rows.get(first.confirmation.id)?.confirmationStatus).toBe("CANCELLED");

    await expect(
      h.service.respondToConfirmation({ token: oldToken, decision: "CONFIRMED" }, "req-old", now),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(h.auditEvents.some((e) => e.action === "INTERVIEW_RESCHEDULED_CONFIRMATION_RESET")).toBe(
      true,
    );
  });

  it("cancels pending tokens on interview cancellation and blocks new confirmation requests", async () => {
    const now = new Date("2027-01-15T08:00:00.000Z");
    const h = makeInMemoryHarness({ scheduledAt: new Date("2027-01-15T10:00:00.000Z") });
    const first = await h.service.requestConfirmation(
      makeActor("RECRUITER"),
      IV_1,
      { reminderLeadMinutes: 30, tokenTtlHours: 48 },
      "req-c1",
      now,
    );
    const token = extractToken(first.confirmationPath);

    h.ctx.outcome = "CANCELLED";
    const cancelled = await h.service.handleInterviewCancelled({
      interviewId: IV_1,
      actorId: RECRUITER_A,
      requestId: "req-cancel",
      now,
    });
    expect(cancelled.cancelledCount).toBe(1);

    await expect(
      h.service.respondToConfirmation({ token, decision: "CONFIRMED" }, "req-after", now),
    ).rejects.toBeInstanceOf(ConflictError);

    await expect(
      h.service.requestConfirmation(
        makeActor("RECRUITER"),
        IV_1,
        { reminderLeadMinutes: 30, tokenTtlHours: 48 },
        "req-new-cancelled",
        now,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("handles T-30 scheduling, <30 min immediate requests, and rejects past interviews", async () => {
    const now = new Date("2027-01-15T09:00:00.000Z");
    expect(
      computeReminderSchedule({ scheduledAt: new Date("2027-01-15T10:00:00.000Z"), now }),
    ).toEqual({
      kind: "SCHEDULED",
      reminderFor: new Date("2027-01-15T09:30:00.000Z"),
    });

    expect(
      computeReminderSchedule({ scheduledAt: new Date("2027-01-15T09:15:00.000Z"), now }),
    ).toEqual({
      kind: "IMMEDIATE",
      reminderFor: now,
    });

    expect(
      computeReminderSchedule({ scheduledAt: new Date("2027-01-15T08:59:00.000Z"), now }),
    ).toEqual({ kind: "PAST" });

    const hPast = makeInMemoryHarness({ scheduledAt: new Date("2027-01-15T08:00:00.000Z") });
    await expect(
      hPast.service.requestConfirmation(
        makeActor("RECRUITER"),
        IV_1,
        { reminderLeadMinutes: 30, tokenTtlHours: 48 },
        "req-past",
        now,
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    const hSoon = makeInMemoryHarness({ scheduledAt: new Date("2027-01-15T09:20:00.000Z") });
    const soon = await hSoon.service.requestConfirmation(
      makeActor("RECRUITER"),
      IV_1,
      { reminderLeadMinutes: 30, tokenTtlHours: 48 },
      "req-soon",
      now,
    );
    expect(soon.reminderKind).toBe("IMMEDIATE");
  });

  it("sweeps reminders idempotently and marks timed-out pending confirmations as NO_RESPONSE", async () => {
    const start = new Date("2027-01-15T08:00:00.000Z");
    const h = makeInMemoryHarness({ scheduledAt: new Date("2027-01-15T10:00:00.000Z") });
    await h.service.requestConfirmation(
      makeActor("RECRUITER"),
      IV_1,
      { reminderLeadMinutes: 30, tokenTtlHours: 48 },
      "req-sw1",
      start,
    );

    const atReminder = new Date("2027-01-15T09:31:00.000Z");
    const run1 = await h.service.runReminderSweep("sweep-1", atReminder);
    expect(run1).toEqual({
      remindersSimulated: 1,
      markedNoResponse: 0,
      skippedPastOrCancelled: 0,
    });

    // Re-running sweep must NOT send duplicate reminders.
    const run2 = await h.service.runReminderSweep("sweep-2", atReminder);
    expect(run2.remindersSimulated).toBe(0);

    // After interview start/expiry passes, transition to NO_RESPONSE & notify recruiter.
    const afterStart = new Date("2027-01-15T10:05:00.000Z");
    const run3 = await h.service.runReminderSweep("sweep-3", afterStart);
    expect(run3.markedNoResponse).toBe(1);
    const all = await h.repository.listByInterview(IV_1);
    expect(all[0]?.confirmationStatus).toBe("NO_RESPONSE");
    expect(h.notificationsList.some((n) => n.severity === "ACTION_REQUIRED")).toBe(true);
    expect(h.emailSendSpy).not.toHaveBeenCalled();
  });

  it("formats timestamps accurately across Asia/Kolkata and DST-observing timezones", () => {
    const utcWinter = new Date("2027-01-15T14:00:00.000Z");
    const utcSummer = new Date("2027-07-15T14:00:00.000Z");
    expect(formatDateInTimezone(utcWinter, "Asia/Kolkata")).toContain("7:30");
    expect(formatDateInTimezone(utcWinter, "America/New_York")).toContain("9:00");
    expect(formatDateInTimezone(utcSummer, "America/New_York")).toContain("10:00");
    expect(computeTokenExpiry({ scheduledAt: utcWinter, now: utcSummer }).getTime()).toBeLessThan(
      utcSummer.getTime(),
    );
  });

  it("verifies token hashes in constant time and enforces public rate limiting", () => {
    const raw = generateConfirmationToken();
    const hash = hashConfirmationToken(raw);
    expect(verifyTokenHashConstantTime(hash, hash)).toBe(true);
    expect(verifyTokenHashConstantTime(hash, "0".repeat(64))).toBe(false);
    expect(verifyTokenHashConstantTime("short", hash)).toBe(false);

    const limiter = createRateLimiter({ maxRequests: 2, windowMs: 1000 });
    expect(limiter.check("ip-1", 100)).toBe(true);
    expect(limiter.check("ip-1", 200)).toBe(true);
    expect(limiter.check("ip-1", 300)).toBe(false);
    expect(limiter.check("ip-1", 1500)).toBe(true);
  });

  it("enforces RBAC across all five roles and cross-account isolation", async () => {
    const now = new Date("2027-01-15T08:00:00.000Z");
    const h = makeInMemoryHarness({ scheduledAt: new Date("2027-01-15T10:00:00.000Z") });

    // Unassigned recruiter -> denied
    await expect(
      h.service.requestConfirmation(
        makeActor("RECRUITER", { userId: RECRUITER_B }),
        IV_1,
        { reminderLeadMinutes: 30, tokenTtlHours: 48 },
        "rbac-1",
        now,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // HR -> denied
    await expect(
      h.service.requestConfirmation(
        makeActor("HR"),
        IV_1,
        { reminderLeadMinutes: 30, tokenTtlHours: 48 },
        "rbac-2",
        now,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // ACCOUNT_TEAM on different account -> denied read & write
    await expect(
      h.service.getConfirmationDetails(
        makeActor("ACCOUNT_TEAM", { managedAccountIds: [ACCOUNT_B] }),
        IV_1,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // ACCOUNT_TEAM on managed account -> read allowed
    const managedRead = await h.service.getConfirmationDetails(
      makeActor("ACCOUNT_TEAM", { managedAccountIds: [ACCOUNT_A] }),
      IV_1,
    );
    expect(managedRead.interview.interviewId).toBe(IV_1);

    // MANAGER and SUPER_ADMIN -> allowed
    const mgr = await h.service.getConfirmationDetails(makeActor("MANAGER"), IV_1);
    expect(mgr.interview.interviewId).toBe(IV_1);
    const admin = await h.service.requestConfirmation(
      makeActor("SUPER_ADMIN"),
      IV_1,
      { reminderLeadMinutes: 30, tokenTtlHours: 48 },
      "rbac-admin",
      now,
    );
    expect(admin.created).toBe(true);
  });

  it("registers the D3 reminder handler as dryRunOnly in D2 automation registry", () => {
    const registry = createPhaseD3AutomationRegistry({
      auditWriter: { write: async () => undefined },
    });
    const handler = registry.get(INTERVIEW_REMINDERS_JOB_KEY);
    expect(handler).toBeDefined();
    expect(handler?.dryRunOnly).toBe(true);
  });

  it("aligns migration 0011 SQL, down migration, and Drizzle journal without DELETE grant", () => {
    const sqlPath = resolve(
      __dirname,
      "../../../db/migrations/0011_phase_d3_interview_confirmations.sql",
    );
    const downPath = resolve(
      __dirname,
      "../../../db/migrations/down/0011_phase_d3_interview_confirmations.down.sql",
    );
    const journalPath = resolve(__dirname, "../../../db/migrations/meta/_journal.json");

    const sql = readFileSync(sqlPath, "utf8");
    const down = readFileSync(downPath, "utf8");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
      entries: Array<{ idx: number; tag: string }>;
    };

    expect(sql).toContain("CLIENT_DEMO");
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "interview_confirmations"');
    expect(sql).toContain("idx_interview_confirmations_one_pending");
    expect(sql).toContain('REVOKE DELETE ON TABLE "interview_confirmations" FROM talenthub_app');
    expect(down).toContain('DROP TABLE IF EXISTS "interview_confirmations"');
    expect(journal.entries.find((e) => e.idx === 11)?.tag).toBe(
      "0011_phase_d3_interview_confirmations",
    );
  });
});

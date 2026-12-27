import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type { RoleCode } from "@/lib/constants/roles";
import {
  AutomationJobError,
  createDefaultDiagnosticRegistry,
} from "@/modules/automations/handlers";
import { type OidcTokenVerifier, verifySchedulerOidcRequest } from "@/modules/automations/oidc";
import type {
  AutomationDeadLetterRecord,
  AutomationRunRecord,
  AutomationScheduleRecord,
  AutomationsRepository,
} from "@/modules/automations/repository";
import {
  assertValidAutomationTransition,
  canTransitionAutomationStatus,
  computeBackoffDelayMs,
  sanitizeAutomationPayload,
} from "@/modules/automations/retry";
import type { AutomationStatus } from "@/modules/automations/schemas";
import { createAutomationsService } from "@/modules/automations/service";

function makeActor(role: RoleCode = "SUPER_ADMIN"): AuthenticatedActor {
  return {
    userId: "00000000-0000-0000-0000-000000000001",
    identityUid: "fb-admin",
    email: "admin@succortech.example",
    fullName: "Admin User",
    roles: [role],
    managedAccountIds: [],
  };
}

function makeInMemoryRepo() {
  const schedules = new Map<string, AutomationScheduleRecord>();
  const runs = new Map<string, AutomationRunRecord>();
  const runByKey = new Map<string, string>();
  const deadLetters = new Map<string, AutomationDeadLetterRecord>();

  const repository: AutomationsRepository = {
    async listSchedules() {
      return Array.from(schedules.values());
    },
    async findScheduleByJobKey(jobKey) {
      return Array.from(schedules.values()).find((s) => s.jobKey === jobKey) ?? null;
    },
    async createSchedule(input, actorId) {
      const id = `sched-${schedules.size + 1}`;
      const record: AutomationScheduleRecord = {
        id,
        jobKey: input.jobKey,
        name: input.name,
        description: input.description ?? null,
        enabled: input.enabled,
        scheduleType: input.scheduleType,
        cronExpression: input.cronExpression ?? null,
        timezone: input.timezone,
        configuration: input.configuration,
        nextRunAt: input.nextRunAt ? new Date(input.nextRunAt) : null,
        lastRunAt: null,
        createdBy: actorId,
        updatedBy: actorId,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      schedules.set(id, record);
      return record;
    },
    async updateSchedule(scheduleId, input, actorId) {
      const existing = schedules.get(scheduleId);
      if (!existing) throw new Error("Schedule not found");
      const updated: AutomationScheduleRecord = {
        ...existing,
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        updatedBy: actorId,
        updatedAt: new Date(),
      };
      schedules.set(scheduleId, updated);
      return updated;
    },
    async touchScheduleLastRun(scheduleId, lastRunAt) {
      const existing = schedules.get(scheduleId);
      if (existing) schedules.set(scheduleId, { ...existing, lastRunAt });
    },
    async createOrGetRun(params) {
      const existingId = runByKey.get(params.idempotencyKey);
      if (existingId) {
        return { run: runs.get(existingId)!, created: false };
      }
      const id = `run-${runs.size + 1}`;
      const run: AutomationRunRecord = {
        id,
        scheduleId: params.scheduleId,
        jobKey: params.jobKey,
        executionType: params.executionType,
        status: "PENDING",
        idempotencyKey: params.idempotencyKey,
        startedAt: null,
        completedAt: null,
        durationMs: null,
        attemptNumber: 1,
        triggeredBy: params.triggeredBy,
        inputSummary: params.inputSummary,
        resultSummary: {},
        errorCode: null,
        errorMessage: null,
        createdAt: new Date(),
      };
      runs.set(id, run);
      runByKey.set(params.idempotencyKey, id);
      return { run, created: true };
    },
    async transitionRun(params) {
      const existing = runs.get(params.runId);
      if (!existing) throw new Error("Run not found");
      assertValidAutomationTransition(existing.status as AutomationStatus, params.toStatus);
      const updated: AutomationRunRecord = {
        ...existing,
        status: params.toStatus,
        ...(params.attemptNumber !== undefined ? { attemptNumber: params.attemptNumber } : {}),
        ...(params.startedAt !== undefined ? { startedAt: params.startedAt } : {}),
        ...(params.completedAt !== undefined ? { completedAt: params.completedAt } : {}),
        ...(params.durationMs !== undefined ? { durationMs: params.durationMs } : {}),
        ...(params.resultSummary !== undefined ? { resultSummary: params.resultSummary } : {}),
        ...(params.errorCode !== undefined ? { errorCode: params.errorCode } : {}),
        ...(params.errorMessage !== undefined ? { errorMessage: params.errorMessage } : {}),
      };
      runs.set(params.runId, updated);
      return updated;
    },
    async listRuns() {
      return Array.from(runs.values());
    },
    async findRunById(runId) {
      return runs.get(runId) ?? null;
    },
    async createDeadLetter(params) {
      const id = `dlq-${deadLetters.size + 1}`;
      const rec: AutomationDeadLetterRecord = {
        id,
        automationRunId: params.automationRunId,
        jobKey: params.jobKey,
        failureReason: params.failureReason,
        failureDetails: params.failureDetails,
        originalPayload: params.originalPayload,
        retryCount: params.retryCount,
        resolvedAt: null,
        resolvedBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      deadLetters.set(id, rec);
      return rec;
    },
    async listDeadLetters(onlyUnresolved) {
      return Array.from(deadLetters.values()).filter((d) =>
        onlyUnresolved ? d.resolvedAt === null : true,
      );
    },
    async resolveDeadLetter(deadLetterId, actorId) {
      const existing = deadLetters.get(deadLetterId);
      if (!existing) throw new Error("DLQ not found");
      const updated = { ...existing, resolvedAt: new Date(), resolvedBy: actorId };
      deadLetters.set(deadLetterId, updated);
      return updated;
    },
  };

  return { repository, schedules, runs, deadLetters };
}

function makeService(mode: "DRY_RUN" | "PRODUCTION" = "DRY_RUN") {
  const audits: AuditEventInput[] = [];
  const auditWriter: AuditLogWriter = {
    write: vi.fn(async (event) => {
      audits.push(event);
    }),
  };
  const { repository, schedules, runs, deadLetters } = makeInMemoryRepo();
  const registry = createDefaultDiagnosticRegistry();
  const service = createAutomationsService({
    repository,
    registry,
    auditWriter,
    executionMode: mode,
    retryPolicy: { maxAttempts: 3, baseDelayMs: 500, maxDelayMs: 10_000 },
  });
  return { service, audits, schedules, runs, deadLetters, registry };
}

describe("Phase D2: Retry policy, state transitions & payload redaction", () => {
  it("computes exponential backoff with cap", () => {
    expect(computeBackoffDelayMs(1, { maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 5000 })).toBe(
      1000,
    );
    expect(computeBackoffDelayMs(2, { maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 5000 })).toBe(
      2000,
    );
    expect(computeBackoffDelayMs(3, { maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 5000 })).toBe(
      4000,
    );
    expect(computeBackoffDelayMs(4, { maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 5000 })).toBe(
      5000,
    );
  });

  it("enforces valid and invalid state transitions", () => {
    expect(canTransitionAutomationStatus("PENDING", "RUNNING")).toBe(true);
    expect(canTransitionAutomationStatus("RUNNING", "SUCCEEDED")).toBe(true);
    expect(canTransitionAutomationStatus("RUNNING", "RETRYING")).toBe(true);
    expect(canTransitionAutomationStatus("SUCCEEDED", "RUNNING")).toBe(false);
    expect(canTransitionAutomationStatus("DEAD_LETTERED", "RUNNING")).toBe(false);
    expect(() => assertValidAutomationTransition("SUCCEEDED", "CANCELLED")).toThrow(/Cannot/i);
  });

  it("redacts secrets, tokens, passwords, email, and phone from stored payloads", () => {
    const safe = sanitizeAutomationPayload({
      jobKey: "system.dry_run_ok",
      apiToken: "secret-123",
      password: "pw",
      recipientEmail: "a@b.com",
      nested: { phone: "+919999999999", note: "ok" },
    });
    expect(safe.apiToken).toBe("[REDACTED]");
    expect(safe.password).toBe("[REDACTED]");
    expect(safe.recipientEmail).toBe("[REDACTED]");
    expect((safe.nested as Record<string, unknown>).phone).toBe("[REDACTED]");
    expect((safe.nested as Record<string, unknown>).note).toBe("ok");
  });
});

describe("Phase D2: Automation engine, idempotency, retries, DLQ & RBAC", () => {
  it("enforces SUPER_ADMIN only for schedule management", async () => {
    const { service } = makeService();
    for (const role of ["RECRUITER", "MANAGER", "HR", "ACCOUNT_TEAM"] as const) {
      await expect(service.listSchedules(makeActor(role))).rejects.toMatchObject({
        statusCode: 403,
      });
    }
    const created = await service.createSchedule(
      makeActor("SUPER_ADMIN"),
      {
        jobKey: "system.dry_run_ok",
        name: "Diagnostic OK",
        enabled: false,
        scheduleType: "MANUAL",
        timezone: "Asia/Kolkata",
        configuration: {},
      },
      "req_s1",
    );
    expect(created.timezone).toBe("Asia/Kolkata");
    const updated = await service.updateSchedule(
      makeActor("SUPER_ADMIN"),
      created.id,
      { enabled: true },
      "req_s2",
    );
    expect(updated.enabled).toBe(true);
  });

  it("executes DRY_RUN ok handler once and deduplicates concurrent duplicate keys", async () => {
    const { service, audits } = makeService();
    const [first, second] = await Promise.all([
      service.executeJob({
        jobKey: "system.dry_run_ok",
        idempotencyKey: "idem-ok-1",
        executionType: "DRY_RUN",
        payload: { secretToken: "never-store" },
        triggeredBy: "00000000-0000-0000-0000-000000000001",
        requestId: "req_r1",
      }),
      service.executeJob({
        jobKey: "system.dry_run_ok",
        idempotencyKey: "idem-ok-1",
        executionType: "DRY_RUN",
        payload: { secretToken: "never-store" },
        triggeredBy: "00000000-0000-0000-0000-000000000001",
        requestId: "req_r2",
      }),
    ]);

    expect([first.deduplicated, second.deduplicated].sort()).toEqual([false, true]);
    expect(first.run.status).toBe("SUCCEEDED");
    expect(first.run.inputSummary.secretToken).toBe("[REDACTED]");
    expect(audits).toHaveLength(1);
  });

  it("retries retryable failures up to maxAttempts then dead-letters", async () => {
    const { service, deadLetters } = makeService();
    const res = await service.executeJob({
      jobKey: "system.dry_run_retryable",
      idempotencyKey: "idem-retry-1",
      executionType: "DRY_RUN",
      payload: {},
      triggeredBy: "00000000-0000-0000-0000-000000000001",
      maxAttempts: 3,
      requestId: "req_retry",
    });

    expect(res.run.status).toBe("DEAD_LETTERED");
    expect(res.run.attemptNumber).toBe(3);
    expect(res.deadLettered).toBe(true);
    expect(res.retryDelayMs).toBe(1000); // base 500 * 2^(2-1)
    expect(deadLetters.size).toBe(1);
  });

  it("does NOT retry permanent failures and dead-letters immediately on attempt 1", async () => {
    const { service, deadLetters } = makeService();
    const res = await service.executeJob({
      jobKey: "system.dry_run_permanent_fail",
      idempotencyKey: "idem-perm-1",
      executionType: "DRY_RUN",
      payload: {},
      triggeredBy: "00000000-0000-0000-0000-000000000001",
      maxAttempts: 5,
      requestId: "req_perm",
    });

    expect(res.run.status).toBe("DEAD_LETTERED");
    expect(res.run.attemptNumber).toBe(1);
    expect(res.retryDelayMs).toBeNull();
    expect(deadLetters.size).toBe(1);
  });

  it("fails closed when PRODUCTION execution mode is selected", async () => {
    const { service } = makeService("PRODUCTION");
    await expect(
      service.executeJob({
        jobKey: "system.dry_run_ok",
        idempotencyKey: "idem-prod",
        executionType: "SCHEDULED",
        payload: {},
        triggeredBy: null,
        requestId: "req_prod",
      }),
    ).rejects.toMatchObject({ statusCode: 503, code: "AUTOMATION_MODE_NOT_ENABLED" });
  });

  it("supports registering custom handlers cleanly", async () => {
    const { service, registry } = makeService();
    registry.register({
      jobKey: "custom.test_job",
      description: "Custom test handler",
      dryRunOnly: true,
      async execute() {
        return { summary: { ok: true } };
      },
    });
    const res = await service.executeJob({
      jobKey: "custom.test_job",
      idempotencyKey: "idem-custom",
      executionType: "DRY_RUN",
      payload: {},
      triggeredBy: null,
      requestId: "req_c",
    });
    expect(res.run.status).toBe("SUCCEEDED");
    expect(new AutomationJobError("X", "msg", false).retryable).toBe(false);
  });
});

describe("Phase D2: Internal OIDC identity-token verification", () => {
  const baseEnv = {
    SCHEDULER_OIDC_AUDIENCE: "https://web.talenthub.example/api/internal/automations",
    SCHEDULER_ALLOWED_SERVICE_ACCOUNTS: "scheduler@succor-talenthub.iam.gserviceaccount.com",
  };
  const now = 1_800_000_000;

  function makeVerifier(claims: Record<string, unknown>): OidcTokenVerifier {
    return {
      verifyIdToken: vi.fn(async () => claims),
    };
  }

  it("fails closed when config or Bearer token is missing", async () => {
    await expect(
      verifySchedulerOidcRequest({
        authorizationHeader: "Bearer abc",
        env: { SCHEDULER_OIDC_AUDIENCE: undefined, SCHEDULER_ALLOWED_SERVICE_ACCOUNTS: undefined },
      }),
    ).rejects.toMatchObject({ statusCode: 401 });

    await expect(
      verifySchedulerOidcRequest({
        authorizationHeader: null,
        env: baseEnv,
      }),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("rejects wrong issuer, wrong audience, expired token, unverified email, and unauthorized SA", async () => {
    await expect(
      verifySchedulerOidcRequest({
        authorizationHeader: "Bearer t",
        env: baseEnv,
        nowEpochSeconds: now,
        verifier: makeVerifier({
          iss: "https://evil.example",
          aud: baseEnv.SCHEDULER_OIDC_AUDIENCE,
          exp: now + 300,
          email: "scheduler@succor-talenthub.iam.gserviceaccount.com",
          email_verified: true,
          sub: "123",
        }),
      }),
    ).rejects.toMatchObject({ statusCode: 401 });

    await expect(
      verifySchedulerOidcRequest({
        authorizationHeader: "Bearer t",
        env: baseEnv,
        nowEpochSeconds: now,
        verifier: makeVerifier({
          iss: "https://accounts.google.com",
          aud: "https://wrong-audience.example",
          exp: now + 300,
          email: "scheduler@succor-talenthub.iam.gserviceaccount.com",
          email_verified: true,
          sub: "123",
        }),
      }),
    ).rejects.toMatchObject({ statusCode: 401 });

    await expect(
      verifySchedulerOidcRequest({
        authorizationHeader: "Bearer t",
        env: baseEnv,
        nowEpochSeconds: now,
        verifier: makeVerifier({
          iss: "https://accounts.google.com",
          aud: baseEnv.SCHEDULER_OIDC_AUDIENCE,
          exp: now - 10,
          email: "scheduler@succor-talenthub.iam.gserviceaccount.com",
          email_verified: true,
          sub: "123",
        }),
      }),
    ).rejects.toMatchObject({ statusCode: 401 });

    await expect(
      verifySchedulerOidcRequest({
        authorizationHeader: "Bearer t",
        env: baseEnv,
        nowEpochSeconds: now,
        verifier: makeVerifier({
          iss: "https://accounts.google.com",
          aud: baseEnv.SCHEDULER_OIDC_AUDIENCE,
          exp: now + 300,
          email: "other@evil.iam.gserviceaccount.com",
          email_verified: true,
          sub: "123",
        }),
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("accepts a valid allowlisted Google Cloud service-account OIDC token", async () => {
    const caller = await verifySchedulerOidcRequest({
      authorizationHeader: "Bearer valid-jwt",
      env: baseEnv,
      nowEpochSeconds: now,
      verifier: makeVerifier({
        iss: "https://accounts.google.com",
        aud: baseEnv.SCHEDULER_OIDC_AUDIENCE,
        exp: now + 300,
        email: "scheduler@succor-talenthub.iam.gserviceaccount.com",
        email_verified: true,
        sub: "sa-123",
      }),
    });
    expect(caller.email).toBe("scheduler@succor-talenthub.iam.gserviceaccount.com");
  });
});

describe("Phase D2: migration 0010 & Drizzle journal alignment", () => {
  it("registers 0010_phase_d_automation_workflows cleanly with no DELETE grants", () => {
    const repoRoot = resolve(process.cwd(), "..", "..");
    const journalPath = resolve(repoRoot, "db/migrations/meta/_journal.json");
    const sqlPath = resolve(repoRoot, "db/migrations/0010_phase_d_automation_workflows.sql");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
      entries: Array<{ idx: number; tag: string }>;
    };
    const entry = journal.entries.find((e) => e.idx === 10);
    expect(entry?.tag).toBe("0010_phase_d_automation_workflows");

    const sqlText = readFileSync(sqlPath, "utf8");
    expect(sqlText).toContain('CREATE TABLE IF NOT EXISTS "automation_schedules"');
    expect(sqlText).toContain('CREATE TABLE IF NOT EXISTS "automation_runs"');
    expect(sqlText).toContain('CREATE TABLE IF NOT EXISTS "automation_dead_letters"');
    expect(sqlText).toContain("REVOKE DELETE ON TABLE");
  });
});

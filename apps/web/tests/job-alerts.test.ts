import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type { RoleCode } from "@/lib/constants/roles";
import { ConflictError, ForbiddenError } from "@/lib/errors";
import { createRuntimeAutomationRegistry } from "@/modules/automations/runtime-registry";
import { INTERVIEW_REMINDERS_JOB_KEY } from "@/modules/interview-confirmations/handler";
import { computeRequirementFingerprint } from "@/modules/job-alerts/fingerprint";
import { createPhaseD6AutomationRegistry, JOB_ALERTS_JOB_KEY } from "@/modules/job-alerts/handler";
import {
  extractRequirementDraft,
  findLikelyDuplicateJobId,
  sanitizeUntrustedRequirementText,
} from "@/modules/job-alerts/intake-extractor";
import type {
  JobAlertRecord,
  JobAlertsRepository,
  JobIntakeRecord,
  JobRequirementVersionRecord,
  OpenJobMatchContext,
} from "@/modules/job-alerts/repository";
import { createJobAlertsService } from "@/modules/job-alerts/service";
import type { JobsRepository, JobSummary } from "@/modules/jobs/repository";
import { createJobsService } from "@/modules/jobs/service";
import type { MatchCandidateInput } from "@/modules/matching/scoring";
import { DryRunEmailTransport } from "@/modules/notifications/email-transport";
import type {
  NotificationRecord,
  NotificationsRepository,
} from "@/modules/notifications/repository";
import { TIMESHEET_REMINDERS_JOB_KEY } from "@/modules/timesheets/handler";
import { VENDOR_PAYMENT_REMINDERS_JOB_KEY } from "@/modules/vendors-payments/handler";

const ACCOUNT_A = "00000000-0000-4000-8000-0000000000aa";
const ACCOUNT_B = "00000000-0000-4000-8000-0000000000bb";
const REC_1 = "00000000-0000-4000-8000-000000000011";
const REC_2 = "00000000-0000-4000-8000-000000000012";
const MGR_1 = "00000000-0000-4000-8000-000000000013";
const HR_1 = "00000000-0000-4000-8000-000000000014";
const ACCT_1 = "00000000-0000-4000-8000-000000000015";
const JOB_1 = "00000000-0000-4000-8000-0000000000j1".replace("j", "0");
const CAND_1 = "00000000-0000-4000-8000-0000000000c1";
const CAND_LOW_EV = "00000000-0000-4000-8000-0000000000c2";

function makeActor(
  role: RoleCode,
  userId: string,
  managedAccountIds: string[] = [],
): AuthenticatedActor {
  return {
    userId,
    identityUid: `fb-${userId}`,
    email: `${role.toLowerCase()}@succortech.example`,
    fullName: `${role} User`,
    roles: [role],
    managedAccountIds,
  };
}

function makeHarness(opts?: {
  assignedRecruiters?: string[];
  includeLowEvidence?: boolean;
  failNextAlertCreate?: () => boolean;
  failNextNotificationCreate?: () => boolean;
  failNextLinkNotification?: () => boolean;
}) {
  const openJobs: OpenJobMatchContext[] = [
    {
      jobId: JOB_1,
      jobCode: "JOB-001",
      accountId: ACCOUNT_A,
      criteria: {
        title: "Senior Data Engineer",
        description: "Build Python and Snowflake ETL pipelines with Airflow.",
        requiredSkills: ["Python", "Snowflake", "Airflow"],
        preferredSkills: ["dbt"],
        minExperienceYears: 5,
        maxExperienceYears: 10,
        workMode: "HYBRID",
        employmentType: "FULL_TIME",
        locationCity: "Hyderabad",
        locationCountry: "India",
      },
      assignedRecruiterUserIds: opts?.assignedRecruiters ?? [REC_1, REC_2],
    },
  ];

  const candidateInputs: MatchCandidateInput[] = [
    {
      candidateId: CAND_1,
      fullName: "Kiran Patel",
      currentTitle: "Senior Data Engineer",
      totalExperienceYears: 7,
      skills: [
        { name: "Python", yearsExperience: 7, source: "MANUAL" },
        { name: "Snowflake", yearsExperience: 4, source: "MANUAL" },
        { name: "Airflow", yearsExperience: 4, source: "MANUAL" },
        { name: "dbt", yearsExperience: 2, source: "MANUAL" },
      ],
      resumeParsedText: null,
      employmentPreferences: ["FULL_TIME"],
      availabilityStatus: "IMMEDIATE",
      availabilityDate: "2027-01-01",
      isBench: true,
      benchStartDate: "2026-12-01",
      locationCity: "Hyderabad",
      locationCountry: "India",
    },
  ];
  if (opts?.includeLowEvidence) {
    candidateInputs.push({
      candidateId: CAND_LOW_EV,
      fullName: "Minimal Profile",
      currentTitle: null,
      totalExperienceYears: null,
      skills: [{ name: "Python", yearsExperience: null, source: "MANUAL" }],
      resumeParsedText: null,
      employmentPreferences: [],
      availabilityStatus: "UNKNOWN",
      availabilityDate: null,
      isBench: false,
      benchStartDate: null,
      locationCity: null,
      locationCountry: null,
    });
  }

  const versions = new Map<string, JobRequirementVersionRecord[]>();
  const evaluatedVersionIds = new Set<string>();
  const evaluationMarkCalls = new Map<string, number>();
  const jobLocks = new Map<string, Promise<void>>();
  const alerts = new Map<string, JobAlertRecord>();
  const alertKeys = new Set<string>();
  const intakes = new Map<string, JobIntakeRecord>();
  const notificationsList: NotificationRecord[] = [];
  const auditEvents: AuditEventInput[] = [];
  let seq = 0;

  async function withJobLock<T>(jobId: string, fn: () => Promise<T>): Promise<T> {
    const prev = jobLocks.get(jobId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    jobLocks.set(
      jobId,
      prev.then(() => next),
    );
    await prev;
    try {
      // Yield microtask to mimic real async DB lock serialization.
      await Promise.resolve();
      return await fn();
    } finally {
      release();
    }
  }

  const repository: JobAlertsRepository = {
    async getPolicy() {
      return {
        minScoreThreshold: 60,
        minCoverageThreshold: 30,
        maxMatchesPerJob: 10,
        notifyUnassignedManager: true,
        timezone: "Asia/Kolkata",
      };
    },
    async listManagerUserIds() {
      return [MGR_1];
    },
    async listOpenJobsForMatching(jobId) {
      return jobId ? openJobs.filter((j) => j.jobId === jobId) : openJobs;
    },
    async listOpenJobFingerprints() {
      return openJobs.map((j) => ({
        id: j.jobId,
        title: j.criteria.title,
        skills: [...j.criteria.requiredSkills, ...j.criteria.preferredSkills],
      }));
    },
    async listCandidateInputs() {
      return candidateInputs;
    },
    async getLatestRequirementVersion(jobId) {
      const list = versions.get(jobId) ?? [];
      return list[list.length - 1] ?? null;
    },
    async ensureRequirementVersionWithLock(params) {
      return withJobLock(params.jobId, async () => {
        const list = versions.get(params.jobId) ?? [];
        const latest = list[list.length - 1] ?? null;
        if (latest && latest.requirementFingerprint === params.requirementFingerprint) {
          return {
            version: latest,
            created: false,
            alreadyEvaluated: evaluatedVersionIds.has(latest.id),
          };
        }
        seq += 1;
        const rec: JobRequirementVersionRecord = {
          id: `ver-${seq}`,
          jobId: params.jobId,
          versionNumber: latest ? latest.versionNumber + 1 : 1,
          requirementFingerprint: params.requirementFingerprint,
          snapshot: params.snapshot,
          changeSummary: params.changeSummary,
          createdBy: params.createdBy,
          createdAt: new Date(),
        };
        list.push(rec);
        versions.set(params.jobId, list);
        return { version: rec, created: true, alreadyEvaluated: false };
      });
    },
    async markVersionEvaluated(params) {
      evaluationMarkCalls.set(
        params.requirementVersionId,
        (evaluationMarkCalls.get(params.requirementVersionId) ?? 0) + 1,
      );
      evaluatedVersionIds.add(params.requirementVersionId);
    },
    async createRequirementVersion(params) {
      seq += 1;
      const rec: JobRequirementVersionRecord = {
        id: `ver-${seq}`,
        ...params,
        createdAt: new Date(),
      };
      const list = versions.get(params.jobId) ?? [];
      list.push(rec);
      versions.set(params.jobId, list);
      return rec;
    },
    async createAlertIdempotent(params) {
      if (opts?.failNextAlertCreate?.()) {
        throw new Error("Simulated transient DB failure after version creation");
      }
      if (alertKeys.has(params.idempotencyKey)) {
        const hit = Array.from(alerts.values()).find(
          (a) => a.idempotencyKey === params.idempotencyKey,
        )!;
        return { alert: hit, created: false };
      }
      seq += 1;
      const id = `00000000-0000-4000-8000-${String(7000 + seq).padStart(12, "0")}`;
      const now = new Date();
      const rec: JobAlertRecord = {
        id,
        jobId: params.jobId,
        jobCode: openJobs.find((j) => j.jobId === params.jobId)?.jobCode ?? null,
        jobTitle: openJobs.find((j) => j.jobId === params.jobId)?.criteria.title ?? null,
        requirementVersionId: params.requirementVersionId,
        candidateId: params.candidateId,
        candidateName:
          candidateInputs.find((c) => c.candidateId === params.candidateId)?.fullName ?? null,
        recipientUserId: params.recipientUserId,
        overallScore: params.overallScore,
        evaluabilityCoverage: params.evaluabilityCoverage,
        confidenceLevel: params.confidenceLevel,
        matchedSkills: params.matchedSkills,
        missingSkills: params.missingSkills,
        explanationSummary: params.explanationSummary,
        status: "SENT_IN_APP",
        dismissReason: null,
        reviewedBy: null,
        reviewedAt: null,
        notificationId: params.notificationId,
        idempotencyKey: params.idempotencyKey,
        createdAt: now,
        updatedAt: now,
      };
      alerts.set(id, rec);
      alertKeys.add(params.idempotencyKey);
      return { alert: rec, created: true };
    },
    async linkAlertNotification(params) {
      if (opts?.failNextLinkNotification?.()) {
        throw new Error("Simulated transient failure linking notification_id");
      }
      const hit = alerts.get(params.alertId);
      if (!hit) throw new Error("Alert not found");
      if (hit.notificationId !== null) return hit;
      const next: JobAlertRecord = {
        ...hit,
        notificationId: params.notificationId,
        updatedAt: new Date(),
      };
      alerts.set(params.alertId, next);
      return next;
    },
    async listAlerts(scope) {
      return Array.from(alerts.values()).filter(
        (a) => !scope.recipientUserId || a.recipientUserId === scope.recipientUserId,
      );
    },
    async findAlertById(id) {
      return alerts.get(id) ?? null;
    },
    async updateAlertReview(params) {
      const hit = alerts.get(params.id);
      if (!hit) throw new Error("not found");
      const next: JobAlertRecord = {
        ...hit,
        status: params.status,
        dismissReason: params.dismissReason,
        reviewedBy: params.reviewerId,
        reviewedAt: params.now,
        updatedAt: params.now,
      };
      alerts.set(params.id, next);
      return next;
    },
    async createIntake(params) {
      if (
        params.sourceMessageId &&
        Array.from(intakes.values()).some((i) => i.sourceMessageId === params.sourceMessageId)
      ) {
        throw new ConflictError("Duplicate sourceMessageId.");
      }
      seq += 1;
      const id = `00000000-0000-4000-8000-${String(8000 + seq).padStart(12, "0")}`;
      const now = new Date();
      const rec: JobIntakeRecord = {
        id,
        ...params,
        status: params.duplicateOfJobId ? "DUPLICATE" : "PENDING_REVIEW",
        reviewNotes: null,
        reviewedBy: null,
        reviewedAt: null,
        createdJobId: null,
        createdAt: now,
        updatedAt: now,
      };
      intakes.set(id, rec);
      return rec;
    },
    async listIntakes(scope) {
      return Array.from(intakes.values()).filter((i) => {
        if (scope.allowedAccountIds) {
          return i.accountId !== null && scope.allowedAccountIds.includes(i.accountId);
        }
        return true;
      });
    },
    async findIntakeById(id) {
      return intakes.get(id) ?? null;
    },
    async resolveIntakeDecision(params) {
      const hit = intakes.get(params.id);
      if (!hit) throw new Error("not found");
      if (hit.status !== "PENDING_REVIEW") throw new ConflictError("Already decided.");
      let createdJobId: string | null = null;
      if (params.decision === "APPROVED" && params.createJobPayload) {
        seq += 1;
        createdJobId = `00000000-0000-4000-8000-${String(9000 + seq).padStart(12, "0")}`;
        openJobs.push({
          jobId: createdJobId,
          jobCode: `JOB-IN-${seq}`,
          accountId: params.createJobPayload.accountId,
          criteria: {
            title: params.createJobPayload.title,
            description: params.createJobPayload.description,
            requiredSkills: params.createJobPayload.skills,
            preferredSkills: [],
            minExperienceYears: params.createJobPayload.minExp,
            maxExperienceYears: params.createJobPayload.maxExp,
            workMode: params.createJobPayload.workMode,
            employmentType: params.createJobPayload.employmentType,
            locationCity: params.createJobPayload.locationCity,
            locationCountry: null,
          },
          assignedRecruiterUserIds: [REC_1],
        });
      }
      const next: JobIntakeRecord = {
        ...hit,
        status: params.decision,
        duplicateOfJobId: params.duplicateOfJobId ?? hit.duplicateOfJobId,
        reviewNotes: params.reviewNotes,
        reviewedBy: params.reviewerId,
        reviewedAt: params.now,
        createdJobId,
        updatedAt: params.now,
      };
      intakes.set(params.id, next);
      return { intake: next, createdJobId };
    },
  };

  const notificationsRepo: NotificationsRepository = {
    async createIdempotent({ input }) {
      if (opts?.failNextNotificationCreate?.()) {
        throw new Error("Simulated transient notification DB failure");
      }
      const dup = notificationsList.find((n) => n.idempotencyKey === input.idempotencyKey);
      if (dup) return { notification: dup, created: false, emailDelivery: null };
      const n: NotificationRecord = {
        id: `n-${notificationsList.length + 1}`,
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
      notificationsList.push(n);
      return { notification: n, created: true, emailDelivery: null };
    },
    async updateDeliveryResult() {
      throw new Error("unused");
    },
    async listForUser() {
      return notificationsList;
    },
    async getUnreadCount() {
      return notificationsList.length;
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
    async write(e) {
      auditEvents.push(e);
    },
  };
  const emailTransport = new DryRunEmailTransport();
  const emailSendSpy = vi.spyOn(emailTransport, "send");

  const service = createJobAlertsService({
    repository,
    auditWriter,
    notificationsDeps: {
      repository: notificationsRepo,
      auditWriter,
      emailTransport,
    },
  });

  return {
    service,
    openJobs,
    versions,
    evaluatedVersionIds,
    evaluationMarkCalls,
    alerts,
    intakes,
    notificationsList,
    auditEvents,
    emailSendSpy,
  };
}

function makeJobSummary(overrides: Partial<JobSummary> = {}): JobSummary {
  const now = new Date();
  return {
    id: JOB_1,
    jobCode: "JOB-001",
    accountId: ACCOUNT_A,
    accountName: "Acme Corp",
    hiringContactId: null,
    title: "Senior Data Engineer",
    description: "Build Python and Snowflake ETL pipelines with Airflow.",
    locationCity: "Hyderabad",
    locationCountry: "India",
    workMode: "HYBRID",
    employmentType: "FULL_TIME",
    minExperienceYears: "5",
    maxExperienceYears: "10",
    openingsCount: 1,
    status: "OPEN",
    priority: "MEDIUM",
    billRateMin: "80",
    billRateMax: "100",
    rateCurrency: "USD",
    targetStartDate: null,
    skills: ["Python", "Snowflake", "Airflow"],
    assignedRecruiters: [{ userId: REC_1, fullName: "Recruiter One", role: "PRIMARY" }],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Phase D6 — Intelligent Job Alerts & Requirement Intake", () => {
  it("computes deterministic requirement fingerprints and ignores cosmetic edits", () => {
    const base = {
      title: "Senior Data Engineer",
      description: "Python and Snowflake ETL",
      requiredSkills: ["Snowflake", "Python"],
      preferredSkills: ["dbt"],
      minExperienceYears: 5,
      maxExperienceYears: 10,
      locationCity: "Hyderabad",
      locationCountry: "India",
      workMode: "HYBRID",
      employmentType: "FULL_TIME",
    };
    const reordered = { ...base, requiredSkills: ["python", " snowflake "] };
    expect(computeRequirementFingerprint(base)).toBe(computeRequirementFingerprint(reordered));

    const changed = { ...base, requiredSkills: ["Python", "BigQuery"] };
    expect(computeRequirementFingerprint(base)).not.toBe(computeRequirementFingerprint(changed));
  });

  it("reuses Phase C scoring, targets multiple assigned recruiters, suppresses unchanged reruns, and keeps DRY_RUN", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const h = makeHarness({ assignedRecruiters: [REC_1, REC_2] });

    const r1 = await h.service.evaluateJobAlerts({ requestId: "ev-1" });
    expect(r1.versionsCreated).toBe(1);
    expect(r1.alertsCreated).toBe(2); // 1 match * 2 assigned recruiters
    expect(r1.unassignedEscalations).toBe(0);

    // Unchanged requirement fingerprint -> skipped completely (zero duplicate alerts/notifications)
    const r2 = await h.service.evaluateJobAlerts({ requestId: "ev-2" });
    expect(r2.versionsCreated).toBe(0);
    expect(r2.alertsCreated).toBe(0);
    expect(r2.skippedUnchanged).toBe(1);

    // Changing skills bumps version and generates fresh alerts
    h.openJobs[0]!.criteria.preferredSkills = ["dbt", "Terraform"];
    const r3 = await h.service.evaluateJobAlerts({ requestId: "ev-3" });
    expect(r3.versionsCreated).toBe(1);
    expect(r3.alertsCreated).toBe(2);

    expect(h.emailSendSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("escalates unassigned OPEN jobs strictly to active MANAGER users", async () => {
    const h = makeHarness({ assignedRecruiters: [] });
    const res = await h.service.evaluateJobAlerts({ requestId: "ev-unassigned" });
    expect(res.alertsCreated).toBe(0);
    expect(res.unassignedEscalations).toBe(1);
    expect(h.notificationsList[0]?.recipientUserId).toBe(MGR_1);
    expect(h.notificationsList[0]?.category).toBe("JOB_ALERT");
    expect(h.notificationsList[0]?.severity).toBe("ACTION_REQUIRED");
  });

  it("sanitizes untrusted pasted text, flags duplicates, and requires human approval before job activation", async () => {
    const cleaned = sanitizeUntrustedRequirementText(
      "Role: Java Developer\n<script>alert('xss')</script><b>Spring Boot</b> 5-8 years\nLocation: Bengaluru",
    );
    expect(cleaned).not.toContain("<script>");
    expect(cleaned).not.toContain("alert(");

    const draft = extractRequirementDraft({
      rawText: "Role: Senior Data Engineer\nPython Snowflake Airflow 5-9 years\nRemote",
    });
    expect(draft.skills).toContain("python");
    expect(draft.skills).toContain("snowflake");
    expect(draft.workMode).toBe("REMOTE");

    expect(
      findLikelyDuplicateJobId({
        title: "Senior Data Engineer",
        skills: ["Python", "Snowflake", "Airflow"],
        activeJobs: [
          { id: JOB_1, title: "Senior Data Engineer", skills: ["Python", "Snowflake", "Airflow"] },
        ],
      }),
    ).toBe(JOB_1);

    const h = makeHarness();
    const mgr = makeActor("MANAGER", MGR_1);

    // Distinct new requirement -> PENDING_REVIEW (does NOT create job yet!)
    const intake = await h.service.submitIntake(
      mgr,
      {
        sourceType: "PASTE",
        accountId: ACCOUNT_A,
        rawText: "Role: Frontend TypeScript Architect\nReact Next.js TypeScript 8-12 years\nHybrid",
      },
      "in-1",
    );
    expect(intake.status).toBe("PENDING_REVIEW");
    expect(h.openJobs).toHaveLength(1);

    // Only human approval creates OPEN job and triggers matching
    const approved = await h.service.decideIntake(
      mgr,
      intake.id,
      { decision: "APPROVED", reviewNotes: "Verified with client" },
      "in-app",
    );
    expect(approved.createdJobId).toBeTruthy();
    expect(h.openJobs).toHaveLength(2);
  });

  it("enforces strict five-role RBAC across job alerts and requirement intakes", async () => {
    const h = makeHarness();
    await h.service.evaluateJobAlerts({ requestId: "rbac-seed" });
    const rec1 = makeActor("RECRUITER", REC_1);
    const rec2 = makeActor("RECRUITER", REC_2);
    const hr = makeActor("HR", HR_1);
    const acct = makeActor("ACCOUNT_TEAM", ACCT_1, [ACCOUNT_A]);
    const mgr = makeActor("MANAGER", MGR_1);

    // HR denied both alerts & intakes
    await expect(h.service.listAlerts(hr)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(h.service.listIntakes(hr)).rejects.toBeInstanceOf(ForbiddenError);

    // ACCOUNT_TEAM denied candidate alerts & intake approval, scoped strictly to managed account A
    await expect(h.service.listAlerts(acct)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      h.service.submitIntake(
        acct,
        { sourceType: "PASTE", accountId: ACCOUNT_B, rawText: "Role: Unauthorized Account Role" },
        "acct-b-deny",
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const acctIntake = await h.service.submitIntake(
      acct,
      {
        sourceType: "PASTE",
        accountId: ACCOUNT_A,
        rawText: "Role: Kotlin Backend Dev\nJava Docker",
      },
      "acct-a-ok",
    );
    expect(acctIntake.accountId).toBe(ACCOUNT_A);
    await expect(
      h.service.decideIntake(acct, acctIntake.id, { decision: "APPROVED" }, "acct-no-approve"),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // RECRUITER sees ONLY own assigned alerts & cannot approve intakes
    const rec1Alerts = await h.service.listAlerts(rec1);
    expect(rec1Alerts.every((a) => a.recipientUserId === REC_1)).toBe(true);
    await expect(
      h.service.reviewAlert(rec2, rec1Alerts[0]!.id, { status: "REVIEWED" }, "cross-rec-deny"),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      h.service.decideIntake(rec1, acctIntake.id, { decision: "APPROVED" }, "rec-no-approve"),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // MANAGER can view all & approve
    expect(await h.service.listAlerts(mgr)).toHaveLength(2);
  });

  it("registers D6 handler as dryRunOnly and aligns migration 0014 SQL, journal idx 14 & grants", () => {
    const registry = createPhaseD6AutomationRegistry({
      auditWriter: { write: async () => undefined },
    });
    expect(registry.get(JOB_ALERTS_JOB_KEY)?.dryRunOnly).toBe(true);

    const sql = readFileSync(
      resolve(__dirname, "../../../db/migrations/0014_phase_d6_job_alerts.sql"),
      "utf8",
    );
    const down = readFileSync(
      resolve(__dirname, "../../../db/migrations/down/0014_phase_d6_job_alerts.down.sql"),
      "utf8",
    );
    const journal = JSON.parse(
      readFileSync(resolve(__dirname, "../../../db/migrations/meta/_journal.json"), "utf8"),
    ) as { entries: Array<{ idx: number; tag: string }> };

    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "job_requirement_versions"');
    expect(sql).toContain(
      'REVOKE UPDATE, DELETE ON TABLE "job_requirement_versions" FROM talenthub_app',
    );
    expect(sql).toContain('REVOKE DELETE ON TABLE "job_requirement_alerts" FROM talenthub_app');
    expect(sql).toContain('REVOKE DELETE ON TABLE "job_requirement_intakes" FROM talenthub_app');
    expect(sql).toContain("job_alert_policy");
    expect(down).toContain('DROP TABLE IF EXISTS "job_requirement_intakes"');
    expect(down).toContain('DROP TABLE IF EXISTS "job_requirement_evaluations"');
    expect(down).toContain("DESTRUCTIVE");
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "job_requirement_evaluations"');
    expect(sql).toContain(
      'REVOKE UPDATE, DELETE ON TABLE "job_requirement_evaluations" FROM talenthub_app',
    );
    expect(journal.entries.find((e) => e.idx === 14)?.tag).toBe("0014_phase_d6_job_alerts");
  });

  it("integrates job lifecycle hooks for OPEN create, DRAFT skip, CLOSED->OPEN reopen, and resilient failure logging", async () => {
    const h = makeHarness({ assignedRecruiters: [REC_1] });
    const mgr = makeActor("MANAGER", MGR_1);
    const jobsStore = new Map<string, JobSummary>();

    const jobsRepo: JobsRepository = {
      async list() {
        return { items: Array.from(jobsStore.values()), nextCursor: null };
      },
      async findById(id) {
        return jobsStore.get(id) ?? null;
      },
      async getActiveAssignedUserIds() {
        return [REC_1];
      },
      async create(input) {
        const job = makeJobSummary({
          id: JOB_1,
          status: input.status ?? "OPEN",
          title: input.title,
          description: input.description,
          skills: input.skills ?? ["Python", "Snowflake", "Airflow"],
          minExperienceYears:
            input.minExperienceYears != null ? String(input.minExperienceYears) : "5",
          maxExperienceYears:
            input.maxExperienceYears != null ? String(input.maxExperienceYears) : "10",
          billRateMin: input.billRateMin != null ? String(input.billRateMin) : null,
          billRateMax: input.billRateMax != null ? String(input.billRateMax) : null,
          priority: input.priority ?? "MEDIUM",
        });
        jobsStore.set(job.id, job);
        return job;
      },
      async update(id, input) {
        const prev = jobsStore.get(id)!;
        const next: JobSummary = {
          ...prev,
          ...input,
          status: input.status ?? prev.status,
          skills: input.skills ?? prev.skills,
          minExperienceYears:
            input.minExperienceYears !== undefined
              ? input.minExperienceYears === null
                ? null
                : String(input.minExperienceYears)
              : prev.minExperienceYears,
          maxExperienceYears:
            input.maxExperienceYears !== undefined
              ? input.maxExperienceYears === null
                ? null
                : String(input.maxExperienceYears)
              : prev.maxExperienceYears,
          billRateMin:
            input.billRateMin !== undefined
              ? input.billRateMin === null
                ? null
                : String(input.billRateMin)
              : prev.billRateMin,
          billRateMax:
            input.billRateMax !== undefined
              ? input.billRateMax === null
                ? null
                : String(input.billRateMax)
              : prev.billRateMax,
          priority: input.priority ?? prev.priority,
        };
        jobsStore.set(id, next);
        // Mirror updated job into alert evaluation context.
        const openIdx = h.openJobs.findIndex((j) => j.jobId === id);
        if (next.status === "OPEN") {
          const ctx: OpenJobMatchContext = {
            jobId: next.id,
            jobCode: next.jobCode,
            accountId: next.accountId,
            criteria: {
              title: next.title,
              description: next.description,
              requiredSkills: next.skills,
              preferredSkills: [],
              minExperienceYears: next.minExperienceYears ? Number(next.minExperienceYears) : null,
              maxExperienceYears: next.maxExperienceYears ? Number(next.maxExperienceYears) : null,
              workMode: next.workMode,
              employmentType: next.employmentType,
              locationCity: next.locationCity,
              locationCountry: next.locationCountry,
            },
            assignedRecruiterUserIds: [REC_1],
          };
          if (openIdx >= 0) h.openJobs[openIdx] = ctx;
          else h.openJobs.push(ctx);
        } else if (openIdx >= 0) {
          h.openJobs.splice(openIdx, 1);
        }
        return next;
      },
      async listAssignments() {
        return [];
      },
      async assignRecruiter() {
        throw new Error("unused");
      },
    };

    const hookCalls: string[] = [];
    const jobsService = createJobsService({
      repository: jobsRepo,
      auditWriter: { write: async () => undefined },
      onRequirementActivatedOrUpdated: async ({ jobId, actorId, requestId }) => {
        hookCalls.push(`${jobId}:${requestId}`);
        await h.service.evaluateJobAlerts({ jobId, actorId, requestId });
      },
    });

    // 0. Creating an OPEN job directly creates v1 and triggers evaluation.
    const hOpen = makeHarness({ assignedRecruiters: [REC_1] });
    const openJobsStore = new Map<string, JobSummary>();
    const openHookCalls: string[] = [];
    const openJobsService = createJobsService({
      repository: {
        ...jobsRepo,
        async create(input) {
          const job = makeJobSummary({
            id: JOB_1,
            status: input.status ?? "OPEN",
            title: input.title,
            description: input.description,
            skills: input.skills ?? ["Python", "Snowflake", "Airflow"],
          });
          openJobsStore.set(job.id, job);
          return job;
        },
      },
      auditWriter: { write: async () => undefined },
      onRequirementActivatedOrUpdated: async ({ jobId, actorId, requestId }) => {
        openHookCalls.push(`${jobId}:${requestId}`);
        await hOpen.service.evaluateJobAlerts({ jobId, actorId, requestId });
      },
    });
    await openJobsService.createJob(
      mgr,
      {
        accountId: ACCOUNT_A,
        title: "Senior Data Engineer",
        description: "Build Python and Snowflake ETL pipelines with Airflow.",
        workMode: "HYBRID",
        employmentType: "FULL_TIME",
        openingsCount: 1,
        priority: "MEDIUM",
        status: "OPEN",
        skills: ["Python", "Snowflake", "Airflow"],
      },
      "req-open-create",
    );
    expect(openHookCalls).toHaveLength(1);
    expect(hOpen.versions.get(JOB_1)).toHaveLength(1);
    expect(hOpen.versions.get(JOB_1)![0]!.versionNumber).toBe(1);

    // 1. Creating a DRAFT job does NOT trigger matching.
    await jobsService.createJob(
      mgr,
      {
        accountId: ACCOUNT_A,
        title: "Senior Data Engineer",
        description: "Build Python and Snowflake ETL pipelines with Airflow.",
        workMode: "HYBRID",
        employmentType: "FULL_TIME",
        openingsCount: 1,
        priority: "MEDIUM",
        status: "DRAFT",
        skills: ["Python", "Snowflake", "Airflow"],
      },
      "req-draft",
    );
    expect(hookCalls).toHaveLength(0);
    expect(h.versions.get(JOB_1) ?? []).toHaveLength(0);

    // 2. Reopening DRAFT/CLOSED -> OPEN creates v1 and triggers evaluation.
    h.openJobs.length = 0;
    await jobsService.updateJob(mgr, JOB_1, { status: "OPEN" }, "req-open");
    expect(hookCalls).toHaveLength(1);
    expect(h.versions.get(JOB_1)).toHaveLength(1);
    expect(h.versions.get(JOB_1)![0]!.versionNumber).toBe(1);
    expect(h.alerts.size).toBe(1);

    // 3. Cosmetic edits (billRate, priority) do NOT create a new version.
    await jobsService.updateJob(
      mgr,
      JOB_1,
      { billRateMin: 110, billRateMax: 130, priority: "HIGH" },
      "req-cosmetic",
    );
    expect(h.versions.get(JOB_1)).toHaveLength(1);
    expect(h.alerts.size).toBe(1);

    // 4. Changing skills creates v2.
    await jobsService.updateJob(
      mgr,
      JOB_1,
      { skills: ["Python", "Snowflake", "Airflow", "dbt"] },
      "req-skills",
    );
    expect(h.versions.get(JOB_1)).toHaveLength(2);
    expect(h.versions.get(JOB_1)![1]!.versionNumber).toBe(2);

    // 5. Closing then reopening to OPEN invokes hook cleanly without duplicating alerts for unchanged fingerprint.
    await jobsService.updateJob(mgr, JOB_1, { status: "CLOSED" }, "req-close");
    const hookCountBeforeReopen = hookCalls.length;
    await jobsService.updateJob(mgr, JOB_1, { status: "OPEN" }, "req-reopen");
    expect(hookCalls.length).toBe(hookCountBeforeReopen + 1);
    expect(h.versions.get(JOB_1)).toHaveLength(2);

    // 6. Hook failure must NOT break job save.
    const failingJobsService = createJobsService({
      repository: jobsRepo,
      auditWriter: { write: async () => undefined },
      onRequirementActivatedOrUpdated: async () => {
        throw new Error("Transient evaluation failure");
      },
    });
    const saved = await failingJobsService.updateJob(
      mgr,
      JOB_1,
      { priority: "URGENT" },
      "req-hook-fail",
    );
    expect(saved.priority).toBe("URGENT");
  });

  it("serializes concurrent evaluations to prevent duplicate version numbers and alerts", async () => {
    const h = makeHarness({ assignedRecruiters: [REC_1, REC_2] });
    await Promise.all([
      h.service.evaluateJobAlerts({ requestId: "conc-1" }),
      h.service.evaluateJobAlerts({ requestId: "conc-2" }),
      h.service.evaluateJobAlerts({ requestId: "conc-3" }),
    ]);

    const jobVersions = h.versions.get(JOB_1) ?? [];
    expect(jobVersions).toHaveLength(1);
    expect(jobVersions[0]!.versionNumber).toBe(1);
    expect(h.alerts.size).toBe(2); // 1 match * 2 recruiters, zero duplicates
    expect(h.notificationsList).toHaveLength(2);
  });

  it("recovers from transient failure after version creation without duplicating alerts or escalations", async () => {
    let shouldFail = true;
    const h = makeHarness({
      assignedRecruiters: [REC_1],
      failNextAlertCreate: () => {
        if (shouldFail) {
          shouldFail = false;
          return true;
        }
        return false;
      },
    });

    await expect(h.service.evaluateJobAlerts({ requestId: "fail-1" })).rejects.toThrow(
      "Simulated transient DB failure",
    );
    // Version exists, but MUST remain unevaluated so retry recovers it!
    const createdVersion = (h.versions.get(JOB_1) ?? [])[0]!;
    expect(createdVersion.versionNumber).toBe(1);
    expect(h.evaluatedVersionIds.has(createdVersion.id)).toBe(false);

    // Retry completes cleanly without creating a second version or duplicate alert.
    const retryRes = await h.service.evaluateJobAlerts({ requestId: "retry-1" });
    expect(retryRes.versionsCreated).toBe(0);
    expect(retryRes.alertsCreated).toBe(1);
    expect(h.evaluatedVersionIds.has(createdVersion.id)).toBe(true);
    expect(h.versions.get(JOB_1)).toHaveLength(1);
    expect(h.alerts.size).toBe(1);

    // Concurrent manager escalation retries must not duplicate escalations.
    const hUnassigned = makeHarness({ assignedRecruiters: [] });
    await Promise.all([
      hUnassigned.service.evaluateJobAlerts({ requestId: "mgr-conc-1" }),
      hUnassigned.service.evaluateJobAlerts({ requestId: "mgr-conc-2" }),
    ]);
    expect(hUnassigned.versions.get(JOB_1)).toHaveLength(1);
    expect(hUnassigned.notificationsList).toHaveLength(1);
  });

  it("exposes D3, D4, D5, and D6 dryRunOnly handlers through the shared runtime registry with zero duplicate keys", () => {
    const registry = createRuntimeAutomationRegistry({
      auditWriter: { write: async () => undefined },
    });
    const list = registry.list();
    const keys = list.map((h) => h.jobKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(registry.get(JOB_ALERTS_JOB_KEY)?.dryRunOnly).toBe(true);
    expect(registry.get(INTERVIEW_REMINDERS_JOB_KEY)?.dryRunOnly).toBe(true);
    expect(registry.get(TIMESHEET_REMINDERS_JOB_KEY)?.dryRunOnly).toBe(true);
    expect(registry.get(VENDOR_PAYMENT_REMINDERS_JOB_KEY)?.dryRunOnly).toBe(true);
  });

  it("recovers partially persisted recruiter alerts (null notificationId) without duplicating alerts or notifications", async () => {
    let failNotif = true;
    const h = makeHarness({
      assignedRecruiters: [REC_1],
      failNextNotificationCreate: () => {
        if (failNotif) {
          failNotif = false;
          return true;
        }
        return false;
      },
    });

    // 1. Alert row inserts, then notification insert fails -> MUST throw and leave version incomplete.
    await expect(h.service.evaluateJobAlerts({ requestId: "partial-1" })).rejects.toThrow(
      "Simulated transient notification DB failure",
    );
    const v1 = (h.versions.get(JOB_1) ?? [])[0]!;
    expect(h.evaluatedVersionIds.has(v1.id)).toBe(false);
    expect(h.alerts.size).toBe(1);
    const partialAlert = Array.from(h.alerts.values())[0]!;
    expect(partialAlert.notificationId).toBeNull();
    expect(h.notificationsList).toHaveLength(0);

    // 2. Retry detects existing alert with null notificationId, creates notification, links it, and completes.
    const retry1 = await h.service.evaluateJobAlerts({ requestId: "partial-retry-1" });
    expect(retry1.versionsCreated).toBe(0);
    expect(retry1.alertsCreated).toBe(0); // Existing alert reused, zero duplicates!
    expect(h.alerts.size).toBe(1);
    expect(h.notificationsList).toHaveLength(1);
    const linkedAlert = h.alerts.get(partialAlert.id)!;
    expect(linkedAlert.notificationId).toBe(h.notificationsList[0]!.id);
    expect(h.evaluatedVersionIds.has(v1.id)).toBe(true);
    expect(h.evaluationMarkCalls.get(v1.id)).toBe(1);

    // 3. Repeated retry is a complete no-op with zero duplicate alerts or notifications.
    const retry2 = await h.service.evaluateJobAlerts({ requestId: "partial-retry-2" });
    expect(retry2.skippedUnchanged).toBe(1);
    expect(h.alerts.size).toBe(1);
    expect(h.notificationsList).toHaveLength(1);
    expect(h.evaluationMarkCalls.get(v1.id)).toBe(1);
  });

  it("recovers existing notification when linking notificationId failed transiently", async () => {
    let failLink = true;
    const h = makeHarness({
      assignedRecruiters: [REC_1],
      failNextLinkNotification: () => {
        if (failLink) {
          failLink = false;
          return true;
        }
        return false;
      },
    });

    await expect(h.service.evaluateJobAlerts({ requestId: "link-fail-1" })).rejects.toThrow(
      "Simulated transient failure linking notification_id",
    );
    const v1 = (h.versions.get(JOB_1) ?? [])[0]!;
    expect(h.evaluatedVersionIds.has(v1.id)).toBe(false);
    expect(h.alerts.size).toBe(1);
    expect(h.notificationsList).toHaveLength(1);
    expect(Array.from(h.alerts.values())[0]!.notificationId).toBeNull();

    // Retry recovers existing notification by idempotency key and links it with zero duplicates.
    await h.service.evaluateJobAlerts({ requestId: "link-retry-1" });
    expect(h.alerts.size).toBe(1);
    expect(h.notificationsList).toHaveLength(1);
    expect(Array.from(h.alerts.values())[0]!.notificationId).toBe(h.notificationsList[0]!.id);
    expect(h.evaluatedVersionIds.has(v1.id)).toBe(true);
  });

  it("keeps unassigned manager escalation retryable when notification persistence fails", async () => {
    let failNotif = true;
    const h = makeHarness({
      assignedRecruiters: [],
      failNextNotificationCreate: () => {
        if (failNotif) {
          failNotif = false;
          return true;
        }
        return false;
      },
    });

    await expect(h.service.evaluateJobAlerts({ requestId: "mgr-fail-1" })).rejects.toThrow(
      "Simulated transient notification DB failure",
    );
    const v1 = (h.versions.get(JOB_1) ?? [])[0]!;
    expect(h.evaluatedVersionIds.has(v1.id)).toBe(false);
    expect(h.notificationsList).toHaveLength(0);

    const retry = await h.service.evaluateJobAlerts({ requestId: "mgr-retry-1" });
    expect(retry.unassignedEscalations).toBe(1);
    expect(h.notificationsList).toHaveLength(1);
    expect(h.notificationsList[0]!.recipientUserId).toBe(MGR_1);
    expect(h.evaluatedVersionIds.has(v1.id)).toBe(true);

    // Subsequent run skips completed version with zero duplicate escalation notifications.
    const retry2 = await h.service.evaluateJobAlerts({ requestId: "mgr-retry-2" });
    expect(retry2.skippedUnchanged).toBe(1);
    expect(h.notificationsList).toHaveLength(1);
  });
});

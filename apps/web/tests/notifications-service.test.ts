import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type { RoleCode } from "@/lib/constants/roles";
import {
  createEmailTransport,
  DryRunEmailTransport,
} from "@/modules/notifications/email-transport";
import type {
  NotificationDeliveryRecord,
  NotificationPreferenceRecord,
  NotificationRecord,
  NotificationsRepository,
} from "@/modules/notifications/repository";
import {
  createNotificationSchema,
  NOTIFICATION_CATEGORIES,
  updateNotificationPreferencesSchema,
} from "@/modules/notifications/schemas";
import { createNotificationsService } from "@/modules/notifications/service";

function makeActor(
  role: RoleCode,
  userId = "00000000-0000-0000-0000-000000000010",
): AuthenticatedActor {
  return {
    userId,
    identityUid: `fb-${userId}`,
    email: `${role.toLowerCase()}@succortech.example`,
    fullName: `${role} User`,
    roles: [role],
    managedAccountIds: [],
  };
}

function makeInMemoryRepo() {
  const notifStore = new Map<string, NotificationRecord>();
  const keyIndex = new Map<string, string>();
  const deliveryStore = new Map<string, NotificationDeliveryRecord>();
  const prefStore = new Map<string, NotificationPreferenceRecord>();

  const repo: NotificationsRepository = {
    async createIdempotent({ input, createInAppDelivery, emailChannel }) {
      const existingId = keyIndex.get(input.idempotencyKey);
      if (existingId) {
        return {
          notification: notifStore.get(existingId)!,
          created: false,
          emailDelivery: null,
        };
      }
      const id = `notif-${notifStore.size + 1}`;
      const record: NotificationRecord = {
        id,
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
        createdAt: new Date("2026-12-27T05:00:00Z"),
        updatedAt: new Date("2026-12-27T05:00:00Z"),
      };
      notifStore.set(id, record);
      keyIndex.set(input.idempotencyKey, id);

      if (createInAppDelivery) {
        const dId = `deliv-inapp-${deliveryStore.size + 1}`;
        deliveryStore.set(dId, {
          id: dId,
          notificationId: id,
          channel: "IN_APP",
          recipientEmail: null,
          providerMessageId: null,
          status: "SENT",
          attempts: 1,
          maxAttempts: 1,
          nextAttemptAt: null,
          lastError: null,
          idempotencyKey: `${input.idempotencyKey}:in_app`,
          sentAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }

      let emailDelivery: NotificationDeliveryRecord | null = null;
      if (emailChannel && input.recipientEmail) {
        const dId = `deliv-email-${deliveryStore.size + 1}`;
        emailDelivery = {
          id: dId,
          notificationId: id,
          channel: emailChannel,
          recipientEmail: input.recipientEmail,
          providerMessageId: null,
          status: "PENDING",
          attempts: 0,
          maxAttempts: 5,
          nextAttemptAt: new Date(),
          lastError: null,
          idempotencyKey: `${input.idempotencyKey}:email`,
          sentAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        deliveryStore.set(dId, emailDelivery);
      }

      return { notification: record, created: true, emailDelivery };
    },
    async updateDeliveryResult({ deliveryId, status, providerMessageId, lastError, sentAt }) {
      const existing = deliveryStore.get(deliveryId);
      if (!existing) throw new Error("Delivery missing");
      const updated: NotificationDeliveryRecord = {
        ...existing,
        status,
        attempts: existing.attempts + 1,
        providerMessageId: providerMessageId ?? null,
        lastError: lastError ?? null,
        sentAt: sentAt ?? null,
        updatedAt: new Date(),
      };
      deliveryStore.set(deliveryId, updated);
      return updated;
    },
    async listForUser(userId, query) {
      return Array.from(notifStore.values())
        .filter((n) => n.recipientUserId === userId)
        .filter((n) =>
          query.includeArchived === "true" ? n.archivedAt !== null : n.archivedAt === null,
        )
        .filter((n) => (query.unreadOnly === "true" ? n.readAt === null : true))
        .filter((n) => (query.category ? n.category === query.category : true));
    },
    async getUnreadCount(userId) {
      return Array.from(notifStore.values()).filter(
        (n) => n.recipientUserId === userId && n.readAt === null && n.archivedAt === null,
      ).length;
    },
    async markRead(userId, notificationId) {
      const n = notifStore.get(notificationId);
      if (!n || n.recipientUserId !== userId) throw new Error("Not found");
      const updated = { ...n, readAt: n.readAt ?? new Date() };
      notifStore.set(notificationId, updated);
      return updated;
    },
    async markAllRead(userId) {
      let count = 0;
      for (const [id, n] of notifStore.entries()) {
        if (n.recipientUserId === userId && n.readAt === null && n.archivedAt === null) {
          notifStore.set(id, { ...n, readAt: new Date() });
          count += 1;
        }
      }
      return count;
    },
    async archive(userId, notificationId) {
      const n = notifStore.get(notificationId);
      if (!n || n.recipientUserId !== userId) throw new Error("Not found");
      const updated = { ...n, archivedAt: new Date() };
      notifStore.set(notificationId, updated);
      return updated;
    },
    async getPreferences(userId) {
      return NOTIFICATION_CATEGORIES.map((category) => {
        const key = `${userId}:${category}`;
        return (
          prefStore.get(key) ?? {
            id: null,
            userId,
            category,
            inAppEnabled: true,
            emailEnabled: true,
            updatedAt: null,
          }
        );
      });
    },
    async upsertPreferences(userId, updates) {
      for (const u of updates) {
        prefStore.set(`${userId}:${u.category}`, {
          id: `pref-${userId}-${u.category}`,
          userId,
          category: u.category,
          inAppEnabled: u.inAppEnabled,
          emailEnabled: u.emailEnabled,
          updatedAt: new Date(),
        });
      }
      return this.getPreferences(userId);
    },
  };

  return { repo, notifStore, deliveryStore };
}

function makeSetup() {
  const audits: AuditEventInput[] = [];
  const auditWriter: AuditLogWriter = {
    write: vi.fn(async (event) => {
      audits.push(event);
    }),
  };
  const { repo, notifStore, deliveryStore } = makeInMemoryRepo();
  const service = createNotificationsService({
    repository: repo,
    auditWriter,
    emailTransport: new DryRunEmailTransport(),
  });
  return { service, audits, notifStore, deliveryStore };
}

describe("Phase D1: Notification Core & DryRunEmailTransport", () => {
  it("creates notifications idempotently with simulated DRY_RUN email and zero outbound HTTP", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { service, audits, deliveryStore } = makeSetup();

    const first = await service.createNotification(
      {
        recipientUserId: "00000000-0000-0000-0000-000000000010",
        recipientEmail: "rec@succortech.example",
        category: "SYSTEM",
        severity: "INFO",
        title: "Welcome to Notification Core",
        body: "Dry-run delivery test.",
        actionUrl: "/notifications",
        idempotencyKey: "sys:welcome:u10",
        sendEmail: true,
      },
      { requestId: "req_n1" },
    );

    expect(first.created).toBe(true);
    expect(first.emailDelivery?.status).toBe("SIMULATED");
    expect(first.emailDelivery?.providerMessageId).toMatch(/^dryrun_/);
    expect(deliveryStore.size).toBe(2); // IN_APP + DRY_RUN
    expect(audits).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Duplicate call with same idempotencyKey is a no-op
    const duplicate = await service.createNotification(
      {
        recipientUserId: "00000000-0000-0000-0000-000000000010",
        recipientEmail: "rec@succortech.example",
        category: "SYSTEM",
        severity: "INFO",
        title: "Welcome to Notification Core",
        body: "Dry-run delivery test.",
        idempotencyKey: "sys:welcome:u10",
        sendEmail: true,
      },
      { requestId: "req_n2" },
    );
    expect(duplicate.created).toBe(false);
    expect(duplicate.notification.id).toBe(first.notification.id);
    expect(deliveryStore.size).toBe(2);
    expect(audits).toHaveLength(1);
    fetchSpy.mockRestore();
  });

  it("fails closed when live email transports (GMAIL / MS_GRAPH) are selected", () => {
    expect(createEmailTransport("DRY_RUN")).toBeInstanceOf(DryRunEmailTransport);
    expect(() => createEmailTransport("GMAIL")).toThrow(/disabled/i);
    expect(() => createEmailTransport("MS_GRAPH")).toThrow(/disabled/i);
  });

  it("enforces self-only access across ALL 5 roles including SUPER_ADMIN", async () => {
    const { service } = makeSetup();
    const otherUserId = "00000000-0000-0000-0000-000000000099";

    for (const role of ["RECRUITER", "MANAGER", "HR", "ACCOUNT_TEAM", "SUPER_ADMIN"] as const) {
      const actor = makeActor(role, "00000000-0000-0000-0000-000000000010");
      // Own inbox allowed
      await expect(service.getOwnUnreadCount(actor)).resolves.toBe(0);
      await expect(service.getOwnPreferences(actor)).resolves.toHaveLength(
        NOTIFICATION_CATEGORIES.length,
      );
      // Cross-user access strictly denied
      await expect(
        service.listOwnNotifications(actor, { limit: 10 }, otherUserId),
      ).rejects.toMatchObject({
        statusCode: 403,
      });
      await expect(service.getOwnUnreadCount(actor, otherUserId)).rejects.toMatchObject({
        statusCode: 403,
      });
      await expect(service.getOwnPreferences(actor, otherUserId)).rejects.toMatchObject({
        statusCode: 403,
      });
    }
  });

  it("supports unread count, mark one read, mark all read, archive, and respects email preferences", async () => {
    const { service, audits } = makeSetup();
    const actor = makeActor("RECRUITER", "00000000-0000-0000-0000-000000000010");

    // Disable email for SYSTEM category
    await service.updateOwnPreferences(
      actor,
      {
        preferences: [{ category: "SYSTEM", inAppEnabled: true, emailEnabled: false }],
      },
      "req_pref",
    );

    const n1 = await service.createNotification(
      {
        recipientUserId: actor.userId,
        recipientEmail: actor.email,
        category: "SYSTEM",
        severity: "INFO",
        title: "Notice 1",
        body: "First notice.",
        idempotencyKey: "k1",
        sendEmail: true,
      },
      { requestId: "req_1" },
    );
    expect(n1.emailDelivery).toBeNull(); // suppressed by user preference!

    await service.createNotification(
      {
        recipientUserId: actor.userId,
        category: "JOB_ALERT",
        severity: "ACTION_REQUIRED",
        title: "Notice 2",
        body: "Second notice.",
        idempotencyKey: "k2",
        sendEmail: false,
      },
      { requestId: "req_2" },
    );

    expect(await service.getOwnUnreadCount(actor)).toBe(2);
    await service.markOwnRead(actor, n1.notification.id);
    expect(await service.getOwnUnreadCount(actor)).toBe(1);

    const readCount = await service.markAllOwnRead(actor, "req_all");
    expect(readCount).toBe(1);
    expect(await service.getOwnUnreadCount(actor)).toBe(0);

    await service.archiveOwn(actor, n1.notification.id, "req_arch");
    const inbox = await service.listOwnNotifications(actor, { limit: 10 });
    const archived = await service.listOwnNotifications(actor, {
      limit: 10,
      includeArchived: "true",
    });
    expect(inbox).toHaveLength(1);
    expect(archived).toHaveLength(1);

    const actions = audits.map((a) => a.action);
    expect(actions).toContain("NOTIFICATION_PREFERENCES_UPDATED");
    expect(actions).toContain("NOTIFICATION_READ_ALL");
    expect(actions).toContain("NOTIFICATION_ARCHIVED");
  });

  it("rejects unsafe actionUrl values and invalid preference payloads", () => {
    for (const badUrl of ["https://evil.example", "//evil.example/path", "javascript:alert(1)"]) {
      expect(
        createNotificationSchema.safeParse({
          recipientUserId: "00000000-0000-0000-0000-000000000010",
          category: "SYSTEM",
          title: "Bad",
          body: "Bad URL",
          actionUrl: badUrl,
          idempotencyKey: "bad-url-key",
        }).success,
      ).toBe(false);
    }
    expect(updateNotificationPreferencesSchema.safeParse({ preferences: [] }).success).toBe(false);
  });

  it("registers migration 0009_phase_d_notifications_core cleanly in _journal.json", () => {
    const repoRoot = resolve(process.cwd(), "..", "..");
    const journalPath = resolve(repoRoot, "db/migrations/meta/_journal.json");
    const sqlPath = resolve(repoRoot, "db/migrations/0009_phase_d_notifications_core.sql");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
      entries: Array<{ idx: number; tag: string }>;
    };
    const entry = journal.entries.find((e) => e.idx === 9);
    expect(entry?.tag).toBe("0009_phase_d_notifications_core");

    const sqlText = readFileSync(sqlPath, "utf8");
    expect(sqlText).toContain('CREATE TABLE IF NOT EXISTS "notifications"');
    expect(sqlText).toContain('CREATE TABLE IF NOT EXISTS "notification_deliveries"');
    expect(sqlText).toContain('CREATE TABLE IF NOT EXISTS "notification_preferences"');
    expect(sqlText).toContain('CREATE TABLE IF NOT EXISTS "organization_settings"');
    expect(sqlText).toContain("Asia/Kolkata");
  });
});

import "server-only";

import { and, desc, eq, isNotNull, isNull, type SQL, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { notificationDeliveries, notificationPreferences, notifications } from "@/lib/db/schema";
import { NotFoundError } from "@/lib/errors";
import {
  type CreateNotificationInput,
  type DeliveryStatus,
  type ListNotificationsQuery,
  NOTIFICATION_CATEGORIES,
  type NotificationCategory,
  type NotificationChannel,
  type NotificationSeverity,
} from "@/modules/notifications/schemas";

export interface NotificationRecord {
  id: string;
  recipientUserId: string;
  category: NotificationCategory;
  severity: NotificationSeverity;
  title: string;
  body: string;
  entityType: string | null;
  entityId: string | null;
  actionUrl: string | null;
  idempotencyKey: string;
  readAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NotificationDeliveryRecord {
  id: string;
  notificationId: string;
  channel: NotificationChannel;
  recipientEmail: string | null;
  providerMessageId: string | null;
  status: DeliveryStatus;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: Date | null;
  lastError: string | null;
  idempotencyKey: string;
  sentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NotificationPreferenceRecord {
  id: string | null;
  userId: string;
  category: NotificationCategory;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  updatedAt: Date | null;
}

export interface NotificationsRepository {
  createIdempotent(params: {
    input: CreateNotificationInput;
    createInAppDelivery: boolean;
    emailChannel: NotificationChannel | null;
  }): Promise<{
    notification: NotificationRecord;
    created: boolean;
    emailDelivery: NotificationDeliveryRecord | null;
  }>;
  updateDeliveryResult(params: {
    deliveryId: string;
    status: DeliveryStatus;
    providerMessageId?: string | null;
    lastError?: string | null;
    sentAt?: Date | null;
  }): Promise<NotificationDeliveryRecord>;
  listForUser(userId: string, query: ListNotificationsQuery): Promise<NotificationRecord[]>;
  getUnreadCount(userId: string): Promise<number>;
  markRead(userId: string, notificationId: string): Promise<NotificationRecord>;
  markAllRead(userId: string): Promise<number>;
  archive(userId: string, notificationId: string): Promise<NotificationRecord>;
  getPreferences(userId: string): Promise<NotificationPreferenceRecord[]>;
  upsertPreferences(
    userId: string,
    updates: Array<{
      category: NotificationCategory;
      inAppEnabled: boolean;
      emailEnabled: boolean;
    }>,
  ): Promise<NotificationPreferenceRecord[]>;
}

function mapNotification(row: typeof notifications.$inferSelect): NotificationRecord {
  return {
    ...row,
    category: row.category as NotificationCategory,
    severity: row.severity as NotificationSeverity,
  };
}

function mapDelivery(row: typeof notificationDeliveries.$inferSelect): NotificationDeliveryRecord {
  return {
    ...row,
    channel: row.channel as NotificationChannel,
    status: row.status as DeliveryStatus,
  };
}

export function createDrizzleNotificationsRepository(): NotificationsRepository {
  return {
    async createIdempotent({ input, createInAppDelivery, emailChannel }) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(notifications)
          .values({
            recipientUserId: input.recipientUserId,
            category: input.category,
            severity: input.severity,
            title: input.title,
            body: input.body,
            entityType: input.entityType ?? null,
            entityId: input.entityId ?? null,
            actionUrl: input.actionUrl ?? null,
            idempotencyKey: input.idempotencyKey,
          })
          .onConflictDoNothing({ target: notifications.idempotencyKey })
          .returning();

        if (!inserted) {
          const [existing] = await tx
            .select()
            .from(notifications)
            .where(eq(notifications.idempotencyKey, input.idempotencyKey))
            .limit(1);
          if (!existing) throw new Error("Failed to resolve idempotent notification.");
          return {
            notification: mapNotification(existing),
            created: false,
            emailDelivery: null,
          };
        }

        if (createInAppDelivery) {
          await tx
            .insert(notificationDeliveries)
            .values({
              notificationId: inserted.id,
              channel: "IN_APP",
              status: "SENT",
              attempts: 1,
              maxAttempts: 1,
              idempotencyKey: `${input.idempotencyKey}:in_app`,
              sentAt: new Date(),
            })
            .onConflictDoNothing({ target: notificationDeliveries.idempotencyKey });
        }

        let emailDelivery: NotificationDeliveryRecord | null = null;
        if (emailChannel && input.recipientEmail) {
          const [deliv] = await tx
            .insert(notificationDeliveries)
            .values({
              notificationId: inserted.id,
              channel: emailChannel,
              recipientEmail: input.recipientEmail,
              status: "PENDING",
              attempts: 0,
              maxAttempts: 5,
              nextAttemptAt: new Date(),
              idempotencyKey: `${input.idempotencyKey}:email`,
            })
            .onConflictDoNothing({ target: notificationDeliveries.idempotencyKey })
            .returning();
          if (deliv) emailDelivery = mapDelivery(deliv);
        }

        return {
          notification: mapNotification(inserted),
          created: true,
          emailDelivery,
        };
      });
    },

    async updateDeliveryResult({ deliveryId, status, providerMessageId, lastError, sentAt }) {
      const db = getDb();
      const [updated] = await db
        .update(notificationDeliveries)
        .set({
          status,
          attempts: sql`LEAST(${notificationDeliveries.attempts} + 1, ${notificationDeliveries.maxAttempts})`,
          providerMessageId: providerMessageId ?? null,
          lastError: lastError ?? null,
          sentAt: sentAt ?? null,
          updatedAt: new Date(),
        })
        .where(eq(notificationDeliveries.id, deliveryId))
        .returning();
      if (!updated) throw new NotFoundError("Notification delivery record not found.");
      return mapDelivery(updated);
    },

    async listForUser(userId, query) {
      const db = getDb();
      const conditions: SQL[] = [eq(notifications.recipientUserId, userId)];
      if (query.includeArchived === "true") {
        conditions.push(isNotNull(notifications.archivedAt));
      } else {
        conditions.push(isNull(notifications.archivedAt));
      }
      if (query.unreadOnly === "true") {
        conditions.push(isNull(notifications.readAt));
      }
      if (query.category) {
        conditions.push(eq(notifications.category, query.category));
      }

      const rows = await db
        .select()
        .from(notifications)
        .where(and(...conditions))
        .orderBy(desc(notifications.createdAt))
        .limit(query.limit);
      return rows.map(mapNotification);
    },

    async getUnreadCount(userId) {
      const db = getDb();
      const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(notifications)
        .where(
          and(
            eq(notifications.recipientUserId, userId),
            isNull(notifications.readAt),
            isNull(notifications.archivedAt),
          ),
        );
      return row?.count ?? 0;
    },

    async markRead(userId, notificationId) {
      const db = getDb();
      const [existing] = await db
        .select()
        .from(notifications)
        .where(and(eq(notifications.id, notificationId), eq(notifications.recipientUserId, userId)))
        .limit(1);
      if (!existing) throw new NotFoundError("Notification not found.");
      if (existing.readAt) return mapNotification(existing);

      const [updated] = await db
        .update(notifications)
        .set({ readAt: new Date(), updatedAt: new Date() })
        .where(and(eq(notifications.id, notificationId), eq(notifications.recipientUserId, userId)))
        .returning();
      if (!updated) throw new NotFoundError("Notification not found.");
      return mapNotification(updated);
    },

    async markAllRead(userId) {
      const db = getDb();
      const updated = await db
        .update(notifications)
        .set({ readAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(notifications.recipientUserId, userId),
            isNull(notifications.readAt),
            isNull(notifications.archivedAt),
          ),
        )
        .returning({ id: notifications.id });
      return updated.length;
    },

    async archive(userId, notificationId) {
      const db = getDb();
      const [updated] = await db
        .update(notifications)
        .set({ archivedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(notifications.id, notificationId), eq(notifications.recipientUserId, userId)))
        .returning();
      if (!updated) throw new NotFoundError("Notification not found.");
      return mapNotification(updated);
    },

    async getPreferences(userId) {
      const db = getDb();
      const rows = await db
        .select()
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, userId));
      const map = new Map(rows.map((r) => [r.category, r]));

      return NOTIFICATION_CATEGORIES.map((category) => {
        const existing = map.get(category);
        return {
          id: existing?.id ?? null,
          userId,
          category,
          inAppEnabled: existing?.inAppEnabled ?? true,
          emailEnabled: existing?.emailEnabled ?? true,
          updatedAt: existing?.updatedAt ?? null,
        };
      });
    },

    async upsertPreferences(userId, updates) {
      const db = getDb();
      await db.transaction(async (tx) => {
        for (const item of updates) {
          await tx
            .insert(notificationPreferences)
            .values({
              userId,
              category: item.category,
              inAppEnabled: item.inAppEnabled,
              emailEnabled: item.emailEnabled,
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [notificationPreferences.userId, notificationPreferences.category],
              set: {
                inAppEnabled: item.inAppEnabled,
                emailEnabled: item.emailEnabled,
                updatedAt: new Date(),
              },
            });
        }
      });
      return this.getPreferences(userId);
    },
  };
}

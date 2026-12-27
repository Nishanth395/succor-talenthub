import "server-only";

import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import type { RoleCode } from "@/lib/constants/roles";
import type { EmailTransport } from "@/modules/notifications/email-transport";
import type {
  NotificationDeliveryRecord,
  NotificationPreferenceRecord,
  NotificationRecord,
  NotificationsRepository,
} from "@/modules/notifications/repository";
import type {
  CreateNotificationInput,
  ListNotificationsQuery,
  UpdateNotificationPreferencesInput,
} from "@/modules/notifications/schemas";

export interface NotificationsServiceDeps {
  repository: NotificationsRepository;
  auditWriter: AuditLogWriter;
  emailTransport: EmailTransport;
}

/**
 * Centralized Notification Core Service.
 *
 * Security & Reliability:
 * - Every user-facing method enforces `notifications:self` with `ownerUserId = actor.userId`.
 * - Clients can never supply or impersonate another user's `recipientUserId`.
 * - Duplicate notifications/deliveries are prevented via PostgreSQL UNIQUE `idempotency_key`.
 * - Email delivery runs strictly through `EmailTransport` (`DryRunEmailTransport` by default).
 */
export function createNotificationsService(deps: NotificationsServiceDeps) {
  function assertSelf(actor: AuthenticatedActor, ownerUserId: string = actor.userId): void {
    assertAuthorized(actor, "notifications:self", { ownerUserId });
  }

  return {
    /**
     * System/internal helper to create an idempotent notification & optional dry-run delivery.
     * Respects recipient per-category preferences.
     */
    async createNotification(
      input: CreateNotificationInput,
      context: { actorId?: string | null; actorRole?: RoleCode | null; requestId: string },
    ): Promise<{
      notification: NotificationRecord;
      created: boolean;
      emailDelivery: NotificationDeliveryRecord | null;
    }> {
      const prefs = await deps.repository.getPreferences(input.recipientUserId);
      const catPref = prefs.find((p) => p.category === input.category);
      const inAppEnabled = catPref?.inAppEnabled ?? true;
      const emailEnabled = (catPref?.emailEnabled ?? true) && input.sendEmail;

      const result = await deps.repository.createIdempotent({
        input,
        createInAppDelivery: inAppEnabled,
        emailChannel: emailEnabled && input.recipientEmail ? deps.emailTransport.channel : null,
      });

      let finalEmailDelivery = result.emailDelivery;
      if (result.created && result.emailDelivery && input.recipientEmail) {
        try {
          const sent = await deps.emailTransport.send({
            deliveryId: result.emailDelivery.id,
            toEmail: input.recipientEmail,
            subject: input.title,
            bodyText: input.body,
            idempotencyKey: result.emailDelivery.idempotencyKey,
          });
          finalEmailDelivery = await deps.repository.updateDeliveryResult({
            deliveryId: result.emailDelivery.id,
            status: sent.status,
            providerMessageId: sent.providerMessageId,
            sentAt: sent.sentAt,
          });
        } catch (err) {
          finalEmailDelivery = await deps.repository.updateDeliveryResult({
            deliveryId: result.emailDelivery.id,
            status: "FAILED",
            lastError: err instanceof Error ? err.message.slice(0, 500) : "Email transport error.",
          });
        }
      }

      if (result.created) {
        await deps.auditWriter.write({
          actorId: context.actorId ?? null,
          actorRole: context.actorRole ?? null,
          action: "NOTIFICATION_CREATED",
          entityType: "notification",
          entityId: result.notification.id,
          requestId: context.requestId,
          changes: {
            recipientUserId: input.recipientUserId,
            category: input.category,
            severity: input.severity,
            emailMode: deps.emailTransport.mode,
            emailStatus: finalEmailDelivery?.status ?? "SKIPPED",
          },
        });
      }

      return {
        notification: result.notification,
        created: result.created,
        emailDelivery: finalEmailDelivery,
      };
    },

    async listOwnNotifications(
      actor: AuthenticatedActor,
      query: ListNotificationsQuery,
      targetUserId?: string,
    ): Promise<NotificationRecord[]> {
      const ownerId = targetUserId ?? actor.userId;
      assertSelf(actor, ownerId);
      return deps.repository.listForUser(ownerId, query);
    },

    async getOwnUnreadCount(actor: AuthenticatedActor, targetUserId?: string): Promise<number> {
      const ownerId = targetUserId ?? actor.userId;
      assertSelf(actor, ownerId);
      return deps.repository.getUnreadCount(ownerId);
    },

    async markOwnRead(
      actor: AuthenticatedActor,
      notificationId: string,
    ): Promise<NotificationRecord> {
      assertSelf(actor);
      return deps.repository.markRead(actor.userId, notificationId);
    },

    async markAllOwnRead(actor: AuthenticatedActor, requestId: string): Promise<number> {
      assertSelf(actor);
      const count = await deps.repository.markAllRead(actor.userId);
      if (count > 0) {
        await deps.auditWriter.write({
          actorId: actor.userId,
          actorRole: actor.roles[0] ?? null,
          action: "NOTIFICATION_READ_ALL",
          entityType: "notification",
          requestId,
          changes: { count },
        });
      }
      return count;
    },

    async archiveOwn(
      actor: AuthenticatedActor,
      notificationId: string,
      requestId: string,
    ): Promise<NotificationRecord> {
      assertSelf(actor);
      const archived = await deps.repository.archive(actor.userId, notificationId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "NOTIFICATION_ARCHIVED",
        entityType: "notification",
        entityId: archived.id,
        requestId,
      });
      return archived;
    },

    async getOwnPreferences(
      actor: AuthenticatedActor,
      targetUserId?: string,
    ): Promise<NotificationPreferenceRecord[]> {
      const ownerId = targetUserId ?? actor.userId;
      assertSelf(actor, ownerId);
      return deps.repository.getPreferences(ownerId);
    },

    async updateOwnPreferences(
      actor: AuthenticatedActor,
      input: UpdateNotificationPreferencesInput,
      requestId: string,
    ): Promise<NotificationPreferenceRecord[]> {
      assertSelf(actor);
      const updated = await deps.repository.upsertPreferences(actor.userId, input.preferences);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "NOTIFICATION_PREFERENCES_UPDATED",
        entityType: "notification_preference",
        entityId: actor.userId,
        requestId,
        changes: {
          categories: input.preferences.map((p) => p.category),
        },
      });
      return updated;
    },
  };
}

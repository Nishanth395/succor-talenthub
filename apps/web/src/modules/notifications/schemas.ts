import { z } from "zod";

export const NOTIFICATION_CATEGORIES = [
  "DEMO_REMINDER",
  "TIMESHEET",
  "VENDOR_PAYMENT",
  "JOB_ALERT",
  "SYSTEM",
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_SEVERITIES = ["INFO", "ACTION_REQUIRED", "WARNING", "URGENT"] as const;
export type NotificationSeverity = (typeof NOTIFICATION_SEVERITIES)[number];

export const NOTIFICATION_CHANNELS = ["IN_APP", "DRY_RUN", "EMAIL_GMAIL", "EMAIL_M365"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const DELIVERY_STATUSES = [
  "PENDING",
  "SIMULATED",
  "SENT",
  "RETRYING",
  "FAILED",
  "CANCELLED",
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const EMAIL_DELIVERY_MODES = ["DRY_RUN", "GMAIL", "MS_GRAPH"] as const;
export type EmailDeliveryMode = (typeof EMAIL_DELIVERY_MODES)[number];

/** Safe internal-only relative URLs prevent open-redirect & javascript: XSS links. */
export const safeActionUrlSchema = z
  .string()
  .trim()
  .max(300)
  .refine(
    (val) => val.startsWith("/") && !val.startsWith("//"),
    "actionUrl must be a safe internal relative path starting with '/'.",
  );

export const createNotificationSchema = z
  .object({
    recipientUserId: z.string().uuid(),
    recipientEmail: z.string().trim().email().max(254).optional(),
    category: z.enum(NOTIFICATION_CATEGORIES),
    severity: z.enum(NOTIFICATION_SEVERITIES).default("INFO"),
    title: z.string().trim().min(1).max(160),
    body: z.string().trim().min(1).max(2000),
    entityType: z.string().trim().max(80).optional(),
    entityId: z.string().trim().max(120).optional(),
    actionUrl: safeActionUrlSchema.optional(),
    idempotencyKey: z.string().trim().min(3).max(200),
    sendEmail: z.boolean().default(false),
  })
  .strict();

export const listNotificationsQuerySchema = z.object({
  unreadOnly: z.enum(["true", "false"]).optional(),
  includeArchived: z.enum(["true", "false"]).optional(),
  category: z.enum(NOTIFICATION_CATEGORIES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const updateNotificationPreferencesSchema = z
  .object({
    preferences: z
      .array(
        z
          .object({
            category: z.enum(NOTIFICATION_CATEGORIES),
            inAppEnabled: z.boolean(),
            emailEnabled: z.boolean(),
          })
          .strict(),
      )
      .min(1)
      .max(NOTIFICATION_CATEGORIES.length),
  })
  .strict();

export type CreateNotificationInput = z.infer<typeof createNotificationSchema>;
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;
export type UpdateNotificationPreferencesInput = z.infer<
  typeof updateNotificationPreferencesSchema
>;

export const NOTIFICATION_CATEGORY_LABELS: Readonly<Record<NotificationCategory, string>> = {
  DEMO_REMINDER: "Demo & Interview Reminders",
  TIMESHEET: "Timesheet Reminders",
  VENDOR_PAYMENT: "Vendor Payment Alerts",
  JOB_ALERT: "Job Requirement Alerts",
  SYSTEM: "System Announcements",
};

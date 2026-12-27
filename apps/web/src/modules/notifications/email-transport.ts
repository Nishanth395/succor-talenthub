import "server-only";

import { AppError } from "@/lib/errors";
import type { EmailDeliveryMode, NotificationChannel } from "@/modules/notifications/schemas";

export interface EmailSendRequest {
  deliveryId: string;
  toEmail: string;
  subject: string;
  bodyText: string;
  idempotencyKey: string;
}

export interface EmailSendResult {
  channel: NotificationChannel;
  status: "SIMULATED" | "SENT";
  providerMessageId: string;
  sentAt: Date;
}

/**
 * Provider-agnostic outbound email adapter interface.
 * Future Gmail (`gmail.send`) and Microsoft Graph (`Mail.Send`) adapters implement
 * this contract without changing notification or workflow code.
 */
export interface EmailTransport {
  readonly mode: EmailDeliveryMode;
  readonly channel: NotificationChannel;
  send(request: EmailSendRequest): Promise<EmailSendResult>;
}

/**
 * Safe development/default transport: ZERO outbound HTTP requests, ZERO real emails.
 * Records deterministic simulated results for auditability and testing.
 */
export class DryRunEmailTransport implements EmailTransport {
  public readonly mode: EmailDeliveryMode = "DRY_RUN";
  public readonly channel: NotificationChannel = "DRY_RUN";

  async send(request: EmailSendRequest): Promise<EmailSendResult> {
    return {
      channel: this.channel,
      status: "SIMULATED",
      providerMessageId: `dryrun_${request.deliveryId}`,
      sentAt: new Date(),
    };
  }
}

/**
 * Factory selecting email transport from validated `EMAIL_DELIVERY_MODE`.
 * Fails closed for live providers (`GMAIL`, `MS_GRAPH`) until explicitly implemented
 * and authorized with Cloud KMS + send-scoped OAuth credentials.
 */
export function createEmailTransport(mode: EmailDeliveryMode = "DRY_RUN"): EmailTransport {
  if (mode === "DRY_RUN") {
    return new DryRunEmailTransport();
  }
  throw new AppError(
    "EMAIL_TRANSPORT_NOT_ENABLED",
    `Email transport "${mode}" is disabled. Keep EMAIL_DELIVERY_MODE=DRY_RUN until live sending is explicitly implemented and approved.`,
    503,
  );
}

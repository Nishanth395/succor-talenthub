import "server-only";

import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import {
  createDrizzleNotificationsRepository,
  createEmailTransport,
} from "@/modules/notifications";
import { createDrizzleVendorsPaymentsRepository } from "@/modules/vendors-payments/repository";
import { createVendorsPaymentsService } from "@/modules/vendors-payments/service";

export function buildVendorsPaymentsService() {
  const env = getServerEnv();
  const auditWriter = createDrizzleAuditLogWriter();
  return createVendorsPaymentsService({
    repository: createDrizzleVendorsPaymentsRepository(),
    auditWriter,
    notificationsDeps: {
      repository: createDrizzleNotificationsRepository(),
      auditWriter,
      emailTransport: createEmailTransport(env.EMAIL_DELIVERY_MODE),
    },
  });
}

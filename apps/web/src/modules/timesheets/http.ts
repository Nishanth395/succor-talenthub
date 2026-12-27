import "server-only";

import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import {
  createDrizzleNotificationsRepository,
  createEmailTransport,
} from "@/modules/notifications";
import { createDrizzleTimesheetsRepository } from "@/modules/timesheets/repository";
import { createTimesheetsService } from "@/modules/timesheets/service";

export function buildTimesheetsService() {
  const env = getServerEnv();
  const auditWriter = createDrizzleAuditLogWriter();
  return createTimesheetsService({
    repository: createDrizzleTimesheetsRepository(),
    auditWriter,
    notificationsDeps: {
      repository: createDrizzleNotificationsRepository(),
      auditWriter,
      emailTransport: createEmailTransport(env.EMAIL_DELIVERY_MODE),
    },
  });
}

import "server-only";

import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { createDrizzleJobAlertsRepository } from "@/modules/job-alerts/repository";
import { createJobAlertsService } from "@/modules/job-alerts/service";
import {
  createDrizzleNotificationsRepository,
  createEmailTransport,
} from "@/modules/notifications";

export function buildJobAlertsService() {
  const env = getServerEnv();
  const auditWriter = createDrizzleAuditLogWriter();
  return createJobAlertsService({
    repository: createDrizzleJobAlertsRepository(),
    auditWriter,
    notificationsDeps: {
      repository: createDrizzleNotificationsRepository(),
      auditWriter,
      emailTransport: createEmailTransport(env.EMAIL_DELIVERY_MODE),
    },
  });
}

import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { buildJobAlertsService } from "@/modules/job-alerts/http";
import {
  createDrizzleJobsRepository,
  createJobSchema,
  createJobsService,
  listJobsQuerySchema,
} from "@/modules/jobs";

export const dynamic = "force-dynamic";

function buildService() {
  return createJobsService({
    repository: createDrizzleJobsRepository(),
    auditWriter: createDrizzleAuditLogWriter(),
    onRequirementActivatedOrUpdated: async ({ jobId, actorId, requestId }) => {
      await buildJobAlertsService().evaluateJobAlerts({
        jobId,
        actorId,
        requestId,
      });
    },
  });
}

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const url = new URL(request.url);
    const parsed = listJobsQuerySchema.safeParse({
      q: url.searchParams.get("q") ?? undefined,
      accountId: url.searchParams.get("accountId") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
    });
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid query parameters.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const result = await buildService().listJobs(actor, parsed.data);
    return NextResponse.json(
      {
        data: result.items,
        pagination: {
          mode: "cursor",
          limit: parsed.data.limit,
          nextCursor: result.nextCursor,
          hasMore: result.nextCursor !== null,
        },
        meta: { requestId },
      },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Jobs GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = createJobSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "One or more fields failed validation.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const created = await buildService().createJob(actor, parsed.data, requestId);
    return NextResponse.json(
      { data: created, meta: { requestId } },
      { status: 201, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Jobs POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

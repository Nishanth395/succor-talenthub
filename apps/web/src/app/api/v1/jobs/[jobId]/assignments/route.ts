import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  assignRecruiterSchema,
  createDrizzleJobsRepository,
  createJobsService,
} from "@/modules/jobs";

export const dynamic = "force-dynamic";

const jobIdSchema = z.string().uuid();

function buildService() {
  return createJobsService({
    repository: createDrizzleJobsRepository(),
    auditWriter: createDrizzleAuditLogWriter(),
  });
}

export async function GET(request: Request, context: { params: Promise<{ jobId: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { jobId } = await context.params;
    const id = jobIdSchema.safeParse(jobId);
    if (!id.success) throw new ValidationError("Invalid jobId parameter.");

    const assignments = await buildService().listAssignments(actor, id.data);
    return NextResponse.json(
      { data: assignments, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Job assignments GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(request: Request, context: { params: Promise<{ jobId: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { jobId } = await context.params;
    const id = jobIdSchema.safeParse(jobId);
    if (!id.success) throw new ValidationError("Invalid jobId parameter.");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = assignRecruiterSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid assignment payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const saved = await buildService().assignRecruiter(actor, id.data, parsed.data, requestId);
    return NextResponse.json(
      { data: saved, meta: { requestId } },
      { status: 201, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Job assignments POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

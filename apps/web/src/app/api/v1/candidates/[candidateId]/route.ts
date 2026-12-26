import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createCandidatesService,
  createDrizzleCandidatesRepository,
  updateCandidateSchema,
} from "@/modules/candidates";
import { createDrizzlePipelineRepository } from "@/modules/pipeline";

export const dynamic = "force-dynamic";

const candidateIdSchema = z.string().uuid();

function buildService() {
  return createCandidatesService({
    repository: createDrizzleCandidatesRepository(),
    auditWriter: createDrizzleAuditLogWriter(),
  });
}

export async function GET(request: Request, context: { params: Promise<{ candidateId: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { candidateId } = await context.params;
    const id = candidateIdSchema.safeParse(candidateId);
    if (!id.success) throw new ValidationError("Invalid candidateId parameter.");

    const submittedToAccountIds =
      await createDrizzlePipelineRepository().getSubmittedAccountIdsForCandidate(id.data);
    const candidate = await buildService().getCandidate(actor, id.data, submittedToAccountIds);
    return NextResponse.json(
      { data: candidate, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Candidate GET failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ candidateId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { candidateId } = await context.params;
    const id = candidateIdSchema.safeParse(candidateId);
    if (!id.success) throw new ValidationError("Invalid candidateId parameter.");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = updateCandidateSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "One or more fields failed validation.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const updated = await buildService().updateCandidate(actor, id.data, parsed.data, requestId);
    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ candidateId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { candidateId } = await context.params;
    const id = candidateIdSchema.safeParse(candidateId);
    if (!id.success) throw new ValidationError("Invalid candidateId parameter.");

    await buildService().archiveCandidate(actor, id.data, requestId);
    return new NextResponse(null, { status: 204, headers: { "X-Request-Id": requestId } });
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

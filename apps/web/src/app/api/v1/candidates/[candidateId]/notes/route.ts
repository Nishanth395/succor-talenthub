import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import {
  createCandidateNoteSchema,
  createCandidatesService,
  createDrizzleCandidatesRepository,
} from "@/modules/candidates";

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

    const notes = await buildService().listNotes(actor, id.data);
    return NextResponse.json(
      { data: notes, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(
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
    const parsed = createCandidateNoteSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "One or more fields failed validation.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const note = await buildService().addNote(actor, id.data, parsed.data, requestId);
    return NextResponse.json(
      { data: note, meta: { requestId } },
      { status: 201, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

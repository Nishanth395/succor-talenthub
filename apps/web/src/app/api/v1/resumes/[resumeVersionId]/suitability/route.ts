import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { getGcsStorageClient, resolvePrivateResumesBucket } from "@/lib/storage/gcs";
import {
  createDrizzleResumesRepository,
  createResumesService,
  updateResumeSuitabilitySchema,
} from "@/modules/resumes";

export const dynamic = "force-dynamic";

const resumeVersionIdSchema = z.string().uuid();

export async function PATCH(
  request: Request,
  context: { params: Promise<{ resumeVersionId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { resumeVersionId } = await context.params;
    const id = resumeVersionIdSchema.safeParse(resumeVersionId);
    if (!id.success) {
      throw new ValidationError("Invalid resumeVersionId parameter.");
    }

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = updateResumeSuitabilitySchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "One or more fields failed validation.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const env = getServerEnv();
    const service = createResumesService({
      repository: createDrizzleResumesRepository(),
      storageClient: getGcsStorageClient({ env }),
      auditWriter: createDrizzleAuditLogWriter(),
      bucketName: resolvePrivateResumesBucket(env),
      signedUrlTtlSeconds: env.GCS_SIGNED_URL_TTL_SECONDS,
    });

    const updated = await service.updateSuitability(actor, id.data, parsed.data, requestId);
    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Resume suitability PATCH failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

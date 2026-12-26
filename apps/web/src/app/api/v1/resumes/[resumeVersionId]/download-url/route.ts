import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { getGcsStorageClient, resolvePrivateResumesBucket } from "@/lib/storage/gcs";
import { createDrizzlePipelineRepository } from "@/modules/pipeline";
import { createDrizzleResumesRepository, createResumesService } from "@/modules/resumes";

export const dynamic = "force-dynamic";

const resumeVersionIdSchema = z.string().uuid();

export async function POST(
  request: Request,
  context: { params: Promise<{ resumeVersionId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { resumeVersionId } = await context.params;
    const id = resumeVersionIdSchema.safeParse(resumeVersionId);
    if (!id.success) throw new ValidationError("Invalid resumeVersionId parameter.");

    const resumesRepo = createDrizzleResumesRepository();
    const existingResume = await resumesRepo.findById(id.data);
    const submittedToAccountIds = existingResume?.candidateId
      ? await createDrizzlePipelineRepository().getSubmittedAccountIdsForCandidate(
          existingResume.candidateId,
        )
      : [];

    const env = getServerEnv();
    const service = createResumesService({
      repository: resumesRepo,
      storageClient: getGcsStorageClient({ env }),
      auditWriter: createDrizzleAuditLogWriter(),
      bucketName: resolvePrivateResumesBucket(env),
      signedUrlTtlSeconds: env.GCS_SIGNED_URL_TTL_SECONDS,
    });

    const result = await service.getDownloadUrl(actor, id.data, requestId, submittedToAccountIds);
    return NextResponse.json(
      { data: result, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Resume download-url failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

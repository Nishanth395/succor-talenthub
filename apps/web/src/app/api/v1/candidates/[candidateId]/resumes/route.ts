import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { getGcsStorageClient, resolvePrivateResumesBucket } from "@/lib/storage/gcs";
import { createDrizzlePipelineRepository } from "@/modules/pipeline";
import { createDrizzleResumesRepository, createResumesService } from "@/modules/resumes";

export const dynamic = "force-dynamic";

const candidateIdSchema = z.string().uuid();

export async function GET(request: Request, context: { params: Promise<{ candidateId: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { candidateId } = await context.params;
    const id = candidateIdSchema.safeParse(candidateId);
    if (!id.success) throw new ValidationError("Invalid candidateId parameter.");

    const env = getServerEnv();
    const service = createResumesService({
      repository: createDrizzleResumesRepository(),
      storageClient: getGcsStorageClient({ env }),
      auditWriter: createDrizzleAuditLogWriter(),
      bucketName: resolvePrivateResumesBucket(env),
      signedUrlTtlSeconds: env.GCS_SIGNED_URL_TTL_SECONDS,
    });

    const submittedToAccountIds =
      await createDrizzlePipelineRepository().getSubmittedAccountIdsForCandidate(id.data);
    const versions = await service.listCandidateResumes(actor, id.data, submittedToAccountIds);
    return NextResponse.json(
      { data: versions, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

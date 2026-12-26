import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { getGcsStorageClient, resolvePrivateResumesBucket } from "@/lib/storage/gcs";
import {
  createDrizzleResumesRepository,
  createResumesService,
  resumeUploadIntentSchema,
} from "@/modules/resumes";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = resumeUploadIntentSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid resume upload request.",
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

    const intent = await service.initiateUpload(actor, parsed.data, requestId);
    return NextResponse.json(
      { data: intent, meta: { requestId } },
      { status: 201, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Resume upload-intent failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { assertAuthorized } from "@/lib/auth/authorize";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getServerEnv } from "@/lib/env";
import {
  getOrCreateRequestId,
  NotFoundError,
  toErrorEnvelope,
  ValidationError,
} from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  getGcsStorageClient,
  MAX_RESUME_SIZE_BYTES,
  resolvePrivateResumesBucket,
  sanitizeFilename,
} from "@/lib/storage/gcs";
import { createDrizzleVendorsPaymentsRepository } from "@/modules/vendors-payments";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();
const uploadIntentSchema = z
  .object({
    filename: z.string().trim().min(1).max(180),
    mimeType: z.enum(["application/pdf", "image/png", "image/jpeg"]),
  })
  .strict();

/**
 * Private GCS signed upload/download URLs for invoice documents.
 * Never exposes public URLs or logs signed URLs.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    assertAuthorized(actor, "finance:read");
    const { id } = await context.params;
    const parsedId = idSchema.safeParse(id);
    if (!parsedId.success) throw new ValidationError("Invalid invoice id parameter.");

    const inv = await createDrizzleVendorsPaymentsRepository().findInvoiceById(parsedId.data);
    if (!inv || !inv.documentStorageKey) {
      throw new NotFoundError("No invoice document uploaded.");
    }

    const env = getServerEnv();
    const bucket = resolvePrivateResumesBucket(env);
    const client = getGcsStorageClient({ env });
    const signedUrl = await client.getSignedDownloadUrl({
      bucket,
      objectKey: inv.documentStorageKey,
      downloadFilename: inv.documentFilename ?? "invoice.pdf",
      ttlSeconds: env.GCS_SIGNED_URL_TTL_SECONDS,
    });
    return NextResponse.json(
      {
        data: { signedUrl, expiresInSeconds: env.GCS_SIGNED_URL_TTL_SECONDS },
        meta: { requestId },
      },
      { headers: { "X-Request-Id": requestId, "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Invoice document download URL failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    assertAuthorized(actor, "finance:write");
    const { id } = await context.params;
    const parsedId = idSchema.safeParse(id);
    if (!parsedId.success) throw new ValidationError("Invalid invoice id parameter.");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = uploadIntentSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError("Invalid invoice upload intent.");
    }

    const repo = createDrizzleVendorsPaymentsRepository();
    const inv = await repo.findInvoiceById(parsedId.data);
    if (!inv) throw new NotFoundError("Invoice not found.");

    const safeName = sanitizeFilename(parsed.data.filename);
    const ext =
      parsed.data.mimeType === "application/pdf"
        ? "pdf"
        : parsed.data.mimeType === "image/png"
          ? "png"
          : "jpg";
    const now = new Date();
    const storageKey = `invoices/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${inv.id}.${ext}`;

    const env = getServerEnv();
    const bucket = resolvePrivateResumesBucket(env);
    const client = getGcsStorageClient({ env });
    const uploadUrl = await client.getSignedUploadUrl({
      bucket,
      objectKey: storageKey,
      contentType: parsed.data.mimeType,
      maxBytes: MAX_RESUME_SIZE_BYTES,
      ttlSeconds: env.GCS_SIGNED_URL_TTL_SECONDS,
    });

    await repo.attachInvoiceDocument({
      id: inv.id,
      storageKey,
      filename: safeName,
      mimeType: parsed.data.mimeType,
      sha256: null,
      actorId: actor.userId,
    });

    return NextResponse.json(
      {
        data: { uploadUrl, storageKey, expiresInSeconds: env.GCS_SIGNED_URL_TTL_SECONDS },
        meta: { requestId },
      },
      { headers: { "X-Request-Id": requestId, "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Invoice document upload intent failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

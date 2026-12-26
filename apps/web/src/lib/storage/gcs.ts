import "server-only";

import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { getServerEnv, type ServerEnv } from "@/lib/env";
import { AppError, ValidationError } from "@/lib/errors";

export const ALLOWED_RESUME_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;

export type ResumeMimeType = (typeof ALLOWED_RESUME_MIME_TYPES)[number];

export const MAX_RESUME_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const MIME_TO_EXT: Record<ResumeMimeType, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};

export function isAllowedResumeMimeType(value: string): value is ResumeMimeType {
  return (ALLOWED_RESUME_MIME_TYPES as readonly string[]).includes(value);
}

/**
 * Strips path separators, traversal sequences, quotes, and control characters
 * so filenames are safe for display and Content-Disposition headers.
 * Never used as a GCS object path.
 */
export function sanitizeFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? "resume";
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f"'<>:|?*]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "resume";
  }
  return cleaned;
}

/**
 * Generates an immutable, non-guessable private storage key.
 */
export function buildResumeStorageKey(
  resumeVersionId: string,
  mimeType: ResumeMimeType,
  now = new Date(),
): string {
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const ext = MIME_TO_EXT[mimeType];
  return `resumes/${year}/${month}/${resumeVersionId}.${ext}`;
}

/**
 * Validates file magic bytes post-upload to reject spoofed extensions/MIME types.
 * - PDF starts with `%PDF-` (0x25 0x50 0x44 0x46 0x2D)
 * - DOCX (OOXML zip container) starts with `PK\x03\x04` (0x50 0x4B 0x03 0x04)
 */
export function matchesResumeMagicBytes(bytes: Uint8Array, mimeType: ResumeMimeType): boolean {
  if (bytes.length < 5) {
    return false;
  }
  if (mimeType === "application/pdf") {
    return (
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d
    );
  }
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

export function computeSha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function validateResumeUploadConstraints(input: {
  filename: string;
  mimeType: string;
  fileSizeBytes: number;
}): { safeFilename: string; mimeType: ResumeMimeType; fileSizeBytes: number } {
  if (!isAllowedResumeMimeType(input.mimeType)) {
    throw new AppError(
      "RESUME_TYPE_UNSUPPORTED",
      "Only PDF and DOCX resume files are supported.",
      415,
    );
  }
  if (!Number.isInteger(input.fileSizeBytes) || input.fileSizeBytes <= 0) {
    throw new ValidationError("File size must be a positive integer.");
  }
  if (input.fileSizeBytes > MAX_RESUME_SIZE_BYTES) {
    throw new AppError(
      "RESUME_TOO_LARGE",
      `Resume file size exceeds the ${MAX_RESUME_SIZE_BYTES / (1024 * 1024)} MB limit.`,
      413,
    );
  }
  return {
    safeFilename: sanitizeFilename(input.filename),
    mimeType: input.mimeType,
    fileSizeBytes: input.fileSizeBytes,
  };
}

export interface InspectedStorageObject {
  exists: boolean;
  sizeBytes: number;
  contentType: string;
  /** Full bytes or leading header read for magic-byte & SHA-256 verification. */
  bytes: Uint8Array;
}

export interface StorageSignerClient {
  getSignedUploadUrl(params: {
    bucket: string;
    objectKey: string;
    contentType: string;
    maxBytes: number;
    ttlSeconds: number;
  }): Promise<string>;
  getSignedDownloadUrl(params: {
    bucket: string;
    objectKey: string;
    downloadFilename: string;
    ttlSeconds: number;
  }): Promise<string>;
  inspectObject(params: { bucket: string; objectKey: string }): Promise<InspectedStorageObject>;
}

interface GcsFileLike {
  getSignedUrl(config: Record<string, unknown>): Promise<[string]>;
  exists(): Promise<[boolean]>;
  getMetadata(): Promise<[{ size?: string | number; contentType?: string }]>;
  download(): Promise<[Buffer]>;
}

interface GcsBucketLike {
  file(name: string): GcsFileLike;
}

interface GcsStorageLike {
  bucket(name: string): GcsBucketLike;
}

interface GcsStorageCtor {
  new (options?: { projectId?: string; authClient?: unknown }): GcsStorageLike;
}

interface GoogleAuthLike {
  getClient(): Promise<unknown>;
}

interface GoogleAuthCtor {
  new (options?: { scopes?: string[] }): GoogleAuthLike;
}

interface ImpersonatedCtor {
  new (options: {
    sourceClient: unknown;
    targetPrincipal: string;
    targetScopes: string[];
    delegates: string[];
  }): unknown;
}

const runtimeRequire = createRequire(import.meta.url);
let cachedGcsClient: StorageSignerClient | null = null;
let cachedGcsClientKey: string | null = null;

function loadOfficialGcsClient(
  projectId?: string,
  signerServiceAccount?: string,
): StorageSignerClient {
  const cacheKey = `${projectId ?? ""}|${signerServiceAccount ?? ""}`;
  if (cachedGcsClient && cachedGcsClientKey === cacheKey) {
    return cachedGcsClient;
  }

  let Storage: GcsStorageCtor;
  try {
    const mod = runtimeRequire("@google-cloud/storage") as { Storage: GcsStorageCtor };
    Storage = mod.Storage;
  } catch {
    throw new AppError(
      "GCS_SDK_MISSING",
      "Official @google-cloud/storage SDK is not installed. Run `npm install --workspace=@succor-talenthub/web @google-cloud/storage`.",
      500,
    );
  }

  let storagePromise: Promise<GcsStorageLike> | null = null;
  function getStorage(): Promise<GcsStorageLike> {
    if (storagePromise) return storagePromise;
    storagePromise = (async () => {
      if (!signerServiceAccount) {
        return new Storage(projectId ? { projectId } : undefined);
      }
      const { GoogleAuth, Impersonated } = runtimeRequire("google-auth-library") as {
        GoogleAuth: GoogleAuthCtor;
        Impersonated: ImpersonatedCtor;
      };
      const sourceAuth = new GoogleAuth({
        scopes: ["https://www.googleapis.com/auth/cloud-platform"],
      });
      const sourceClient = await sourceAuth.getClient();
      const impersonatedClient = new Impersonated({
        sourceClient,
        targetPrincipal: signerServiceAccount,
        targetScopes: ["https://www.googleapis.com/auth/devstorage.read_write"],
        delegates: [],
      });
      return new Storage({
        ...(projectId ? { projectId } : {}),
        authClient: impersonatedClient,
      });
    })().catch((err) => {
      storagePromise = null;
      throw err;
    });
    return storagePromise;
  }

  function mapSigningError(err: unknown): never {
    const errObj = err as { name?: string; message?: string } | null;
    const msg = errObj?.message ?? "";
    if (errObj?.name === "SigningError" || msg.includes("Cannot sign data without")) {
      throw new AppError(
        "GCS_SIGNING_CREDENTIALS_MISSING",
        "Cloud Storage V4 URL signing requires service-account credentials or GCS_SIGNER_SERVICE_ACCOUNT (IAM signBlob impersonation).",
        500,
      );
    }
    throw err;
  }

  cachedGcsClientKey = cacheKey;
  cachedGcsClient = {
    async getSignedUploadUrl({ bucket, objectKey, contentType, maxBytes, ttlSeconds }) {
      const expires = Date.now() + ttlSeconds * 1000;
      try {
        const storage = await getStorage();
        const [url] = await storage
          .bucket(bucket)
          .file(objectKey)
          .getSignedUrl({
            version: "v4",
            action: "write",
            expires,
            contentType,
            extensionHeaders: {
              "x-goog-content-length-range": `1,${maxBytes}`,
            },
          });
        return url;
      } catch (err) {
        mapSigningError(err);
      }
    },
    async getSignedDownloadUrl({ bucket, objectKey, downloadFilename, ttlSeconds }) {
      const expires = Date.now() + ttlSeconds * 1000;
      const safeName = sanitizeFilename(downloadFilename).replace(/"/g, "");
      try {
        const storage = await getStorage();
        const [url] = await storage
          .bucket(bucket)
          .file(objectKey)
          .getSignedUrl({
            version: "v4",
            action: "read",
            expires,
            responseDisposition: `attachment; filename="${safeName}"`,
          });
        return url;
      } catch (err) {
        mapSigningError(err);
      }
    },
    async inspectObject({ bucket, objectKey }) {
      const storage = await getStorage();
      const file = storage.bucket(bucket).file(objectKey);
      const [exists] = await file.exists();
      if (!exists) {
        return { exists: false, sizeBytes: 0, contentType: "", bytes: new Uint8Array(0) };
      }
      const [metadata] = await file.getMetadata();
      const sizeBytes = Number(metadata.size ?? 0);
      if (sizeBytes > MAX_RESUME_SIZE_BYTES) {
        return {
          exists: true,
          sizeBytes,
          contentType: String(metadata.contentType ?? ""),
          bytes: new Uint8Array(0),
        };
      }
      const [buffer] = await file.download();
      return {
        exists: true,
        sizeBytes,
        contentType: String(metadata.contentType ?? ""),
        bytes: new Uint8Array(buffer),
      };
    },
  };
  return cachedGcsClient;
}

export function resetGcsClientCache(): void {
  cachedGcsClient = null;
  cachedGcsClientKey = null;
}

export function resolvePrivateResumesBucket(env: ServerEnv = getServerEnv()): string {
  const bucket = env.GCS_RESUMES_BUCKET?.trim();
  if (!bucket || bucket.toUpperCase().includes("CHANGE_ME")) {
    throw new AppError(
      "GCS_CONFIG_MISSING",
      "Private resume storage bucket (GCS_RESUMES_BUCKET) is not configured.",
      500,
    );
  }
  return bucket;
}

export function getGcsStorageClient(options?: {
  env?: ServerEnv;
  client?: StorageSignerClient;
}): StorageSignerClient {
  if (options?.client) {
    return options.client;
  }
  const env = options?.env ?? getServerEnv();
  return loadOfficialGcsClient(env.GCP_PROJECT_ID, env.GCS_SIGNER_SERVICE_ACCOUNT);
}

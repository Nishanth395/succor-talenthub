import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  buildResumeStorageKey,
  computeSha256Hex,
  matchesResumeMagicBytes,
  MAX_RESUME_SIZE_BYTES,
  resolvePrivateResumesBucket,
  sanitizeFilename,
  validateResumeUploadConstraints,
} from "@/lib/storage/gcs";
import { parseServerEnv } from "@/lib/env";

describe("GCS private storage utilities", () => {
  it("sanitizes path traversal, quotes, and control characters", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename('C:\\fakepath\\resume "final"\n.pdf')).toBe("resume _final__.pdf");
    expect(sanitizeFilename("..")).toBe("resume");
    expect(sanitizeFilename("   ")).toBe("resume");
  });

  it("generates immutable non-guessable UUID storage keys", () => {
    const key = buildResumeStorageKey(
      "b6d9f1a0-2c34-4f88-9d21-1f8e7c5a3b12",
      "application/pdf",
      new Date("2026-12-26T00:00:00Z"),
    );
    expect(key).toBe("resumes/2026/12/b6d9f1a0-2c34-4f88-9d21-1f8e7c5a3b12.pdf");

    const docxKey = buildResumeStorageKey(
      "b6d9f1a0-2c34-4f88-9d21-1f8e7c5a3b12",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      new Date("2026-12-26T00:00:00Z"),
    );
    expect(docxKey).toMatch(/\.docx$/);
  });

  it("validates PDF and DOCX magic bytes and rejects spoofed binaries", () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const docxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    const exeBytes = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    const htmlBytes = new TextEncoder().encode("<html><script>alert(1)</script></html>");

    expect(matchesResumeMagicBytes(pdfBytes, "application/pdf")).toBe(true);
    expect(
      matchesResumeMagicBytes(
        docxBytes,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ).toBe(true);
    expect(matchesResumeMagicBytes(exeBytes, "application/pdf")).toBe(false);
    expect(matchesResumeMagicBytes(htmlBytes, "application/pdf")).toBe(false);
    expect(
      matchesResumeMagicBytes(
        pdfBytes,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ).toBe(false);
  });

  it("computes stable lowercase SHA-256 hex digest", () => {
    const hash = computeSha256Hex(new TextEncoder().encode("succor-talenthub"));
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("enforces MIME allowlist and 10 MB size limit", () => {
    expect(() =>
      validateResumeUploadConstraints({
        filename: "malware.exe",
        mimeType: "application/x-msdownload",
        fileSizeBytes: 1000,
      }),
    ).toThrow(/PDF and DOCX/);

    expect(() =>
      validateResumeUploadConstraints({
        filename: "huge.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: MAX_RESUME_SIZE_BYTES + 1,
      }),
    ).toThrow(/limit/);
  });

  it("fails closed when GCS_RESUMES_BUCKET is missing or placeholder", () => {
    expect(() => resolvePrivateResumesBucket(parseServerEnv({}))).toThrow(/not configured/);
    expect(() =>
      resolvePrivateResumesBucket(parseServerEnv({ GCS_RESUMES_BUCKET: "CHANGE_ME_BUCKET" })),
    ).toThrow(/not configured/);
    expect(
      resolvePrivateResumesBucket(
        parseServerEnv({ GCS_RESUMES_BUCKET: "succor-talenthub-resumes-private" }),
      ),
    ).toBe("succor-talenthub-resumes-private");
  });
});

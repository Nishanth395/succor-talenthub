import { describe, expect, it } from "vitest";
import { parseServerEnv } from "@/lib/env";

const VALID_PROD_ENV = {
  APP_ENV: "production",
  APP_BASE_URL: "https://talenthub.succortech.example",
  DATABASE_URL: "postgresql://talenthub_app:real-secret@10.0.0.5:5432/talenthub",
  GCP_PROJECT_ID: "succor-talenthub-prod",
  GCS_RESUMES_BUCKET: "succor-talenthub-resumes-prod",
  IDENTITY_PLATFORM_ISSUER: "https://securetoken.google.com/succor-talenthub-prod",
  IDENTITY_PLATFORM_AUDIENCE: "succor-talenthub-prod",
  AI_SERVICE_URL: "https://talenthub-ai-prod.run.app",
  AI_SERVICE_AUDIENCE: "https://talenthub-ai-prod.run.app",
  AI_SERVICE_AUTH_REQUIRED: "true",
};

describe("parseServerEnv", () => {
  it("applies safe defaults when optional variables are omitted in local mode", () => {
    const env = parseServerEnv({});
    expect(env.GCP_REGION).toBe("asia-south1");
    expect(env.GCS_SIGNED_URL_TTL_SECONDS).toBe(300);
    expect(env.DATABASE_POOL_MAX).toBe(10);
    expect(env.AI_SERVICE_AUTH_REQUIRED).toBe(true);
    expect(env.LOG_LEVEL).toBe("info");
  });

  it("normalizes uppercase and mixed-case LOG_LEVEL values", () => {
    expect(parseServerEnv({ LOG_LEVEL: "WARN" }).LOG_LEVEL).toBe("warn");
    expect(parseServerEnv({ LOG_LEVEL: "Debug" }).LOG_LEVEL).toBe("debug");
  });

  it("accepts valid PostgreSQL TCP and Cloud SQL Unix socket URIs", () => {
    const tcp = parseServerEnv({
      DATABASE_URL: "postgresql://talenthub_app:secret@127.0.0.1:5432/talenthub",
    });
    expect(tcp.DATABASE_URL).toContain("postgresql://");

    const socket = parseServerEnv({
      DB_TARGET: "cloudsql_dev",
      DATABASE_URL:
        "postgresql://talenthub_app:real-secret@/talenthub?host=/cloudsql/succor-dev:asia-south1:talenthub-pg",
    });
    expect(socket.DB_TARGET).toBe("cloudsql_dev");
    expect(socket.DATABASE_URL).toContain("/cloudsql/");
  });

  it("rejects empty-host PostgreSQL URI without /cloudsql/ socket host", () => {
    expect(() =>
      parseServerEnv({ DATABASE_URL: "postgresql://talenthub_app:secret@/talenthub" }),
    ).toThrow(/DATABASE_URL/);
  });

  it("requires non-placeholder DATABASE_URL when DB_TARGET is cloudsql_dev", () => {
    expect(() => parseServerEnv({ DB_TARGET: "cloudsql_dev" })).toThrow(/DATABASE_URL/);
    expect(() =>
      parseServerEnv({
        DB_TARGET: "cloudsql_dev",
        DATABASE_URL: "postgresql://u:CHANGE_ME@10.0.0.2:5432/talenthub",
      }),
    ).toThrow(/DATABASE_URL/);
  });

  it("rejects non-PostgreSQL DATABASE_URL values", () => {
    expect(() => parseServerEnv({ DATABASE_URL: "mysql://root@localhost/db" })).toThrow(
      /DATABASE_URL/,
    );
  });

  it("rejects out-of-range signed URL TTL values", () => {
    expect(() => parseServerEnv({ GCS_SIGNED_URL_TTL_SECONDS: "10" })).toThrow();
    expect(() => parseServerEnv({ GCS_SIGNED_URL_TTL_SECONDS: "99999" })).toThrow();
  });

  it("rejects malformed AI_SERVICE_URL", () => {
    expect(() => parseServerEnv({ AI_SERVICE_URL: "not-a-url" })).toThrow();
  });

  it("accepts complete valid production configuration", () => {
    const env = parseServerEnv(VALID_PROD_ENV);
    expect(env.APP_ENV).toBe("production");
    expect(env.AI_SERVICE_URL).toBe("https://talenthub-ai-prod.run.app");
  });

  it.each([
    ["missing DATABASE_URL", { DATABASE_URL: undefined }],
    ["placeholder DATABASE_URL", { DATABASE_URL: "postgresql://u:CHANGE_ME@10.0.0.5:5432/db" }],
    ["missing GCP_PROJECT_ID", { GCP_PROJECT_ID: undefined }],
    ["placeholder GCP_PROJECT_ID", { GCP_PROJECT_ID: "your-gcp-project-id" }],
    ["missing GCS_RESUMES_BUCKET", { GCS_RESUMES_BUCKET: undefined }],
    ["missing IDENTITY_PLATFORM_ISSUER", { IDENTITY_PLATFORM_ISSUER: undefined }],
    ["missing IDENTITY_PLATFORM_AUDIENCE", { IDENTITY_PLATFORM_AUDIENCE: undefined }],
    ["disabled AI_SERVICE_AUTH_REQUIRED", { AI_SERVICE_AUTH_REQUIRED: "false" }],
    ["localhost AI_SERVICE_URL", { AI_SERVICE_URL: "http://localhost:8000" }],
    ["non-HTTPS AI_SERVICE_URL", { AI_SERVICE_URL: "http://talenthub-ai-prod.run.app" }],
    ["localhost AI_SERVICE_AUDIENCE", { AI_SERVICE_AUDIENCE: "https://localhost:8000" }],
    ["localhost APP_BASE_URL", { APP_BASE_URL: "http://localhost:3000" }],
  ])("fails fast in production on %s", (_label, override) => {
    expect(() => parseServerEnv({ ...VALID_PROD_ENV, ...override })).toThrow(
      /Invalid server environment configuration/,
    );
  });
});

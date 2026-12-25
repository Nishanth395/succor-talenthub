import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { buildPoolConfig, checkDatabaseHealth } from "@/lib/db";
import { parseServerEnv } from "@/lib/env";

describe("Cloud SQL pool configuration", () => {
  it("throws when DATABASE_URL is missing", () => {
    const env = parseServerEnv({ APP_ENV: "local", DB_TARGET: "local" });
    expect(() => buildPoolConfig(env)).toThrow(/DATABASE_URL is not configured/);
  });

  it("enforces TLS for non-local Cloud SQL TCP connections", () => {
    const env = parseServerEnv({
      APP_ENV: "development",
      DB_TARGET: "cloudsql_dev",
      DATABASE_URL: "postgresql://talenthub_app:real-secret@10.12.0.5:5432/talenthub_dev",
      DATABASE_POOL_MAX: "8",
    });

    const config = buildPoolConfig(env);
    expect(config.max).toBe(8);
    expect(config.min).toBe(0);
    expect(config.connectionTimeoutMillis).toBe(5_000);
    expect(config.statement_timeout).toBe(15_000);
    expect(config.idle_in_transaction_session_timeout).toBe(10_000);
    expect(config.application_name).toBe("talenthub-web");
    expect(config.ssl).toEqual({ rejectUnauthorized: true });
  });

  it("omits TCP SSL override for Cloud Run /cloudsql/ Unix socket URIs", () => {
    const env = parseServerEnv({
      APP_ENV: "production",
      APP_BASE_URL: "https://talenthub.succortech.example",
      DB_TARGET: "production",
      DATABASE_URL:
        "postgresql://talenthub_app:real-secret@/talenthub_dev?host=/cloudsql/succor-dev:asia-south1:succor-talenthub-dev",
      GCP_PROJECT_ID: "succor-dev",
      GCS_RESUMES_BUCKET: "succor-resumes-private",
      FIREBASE_PROJECT_ID: "succor-dev",
      IDENTITY_PLATFORM_ISSUER: "https://securetoken.google.com/succor-dev",
      IDENTITY_PLATFORM_AUDIENCE: "succor-dev",
      AI_SERVICE_URL: "https://talenthub-ai.run.app",
      AI_SERVICE_AUDIENCE: "https://talenthub-ai.run.app",
    });

    const config = buildPoolConfig(env);
    expect(config.ssl).toBeUndefined();
    expect(config.connectionString).toContain("/cloudsql/");
  });

  it("disables SSL override only for plain local TCP connections without sslmode=require", () => {
    const localEnv = parseServerEnv({
      APP_ENV: "local",
      DB_TARGET: "local",
      DATABASE_URL: "postgresql://talenthub_app:local@127.0.0.1:5433/talenthub_dev",
    });
    expect(buildPoolConfig(localEnv).ssl).toBeUndefined();

    const localTlsEnv = parseServerEnv({
      APP_ENV: "local",
      DB_TARGET: "local",
      DATABASE_URL: "postgresql://talenthub_app:local@127.0.0.1:5433/talenthub_dev?sslmode=require",
    });
    expect(buildPoolConfig(localTlsEnv).ssl).toEqual({ rejectUnauthorized: true });
  });
});

describe("checkDatabaseHealth failure handling", () => {
  it("reports healthy latency on successful SELECT 1", async () => {
    const fakePool = { query: vi.fn(async () => ({ rows: [{ "?column?": 1 }] })) };
    const result = await checkDatabaseHealth({ pool: fakePool, target: "cloudsql_dev" });

    expect(result.connected).toBe(true);
    expect(result.target).toBe("cloudsql_dev");
    expect(typeof result.latencyMs).toBe("number");
  });

  it("returns safe error codes without leaking connection strings or credentials", async () => {
    const connErr = Object.assign(
      new Error("connect ECONNREFUSED postgresql://talenthub_app:TOP_SECRET@10.0.0.5:5432/db"),
      { code: "ECONNREFUSED" },
    );
    const fakePool = {
      query: vi.fn(async () => {
        throw connErr;
      }),
    };
    const result = await checkDatabaseHealth({ pool: fakePool, target: "cloudsql_dev" });

    expect(result).toEqual({
      connected: false,
      target: "cloudsql_dev",
      errorCode: "ECONNREFUSED",
    });
    expect(JSON.stringify(result)).not.toContain("TOP_SECRET");
  });

  it("maps unknown errors to generic DB_UNAVAILABLE", async () => {
    const fakePool = {
      query: vi.fn(async () => {
        throw new Error("internal secret detail");
      }),
    };
    const result = await checkDatabaseHealth({ pool: fakePool, target: "local" });
    expect(result).toEqual({
      connected: false,
      target: "local",
      errorCode: "DB_UNAVAILABLE",
    });
  });
});

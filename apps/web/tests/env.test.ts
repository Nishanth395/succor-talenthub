import { describe, expect, it } from "vitest";
import { parseServerEnv } from "@/lib/env";

describe("parseServerEnv", () => {
  it("applies safe defaults when optional variables are omitted", () => {
    const env = parseServerEnv({});
    expect(env.GCP_REGION).toBe("asia-south1");
    expect(env.GCS_SIGNED_URL_TTL_SECONDS).toBe(300);
    expect(env.DATABASE_POOL_MAX).toBe(10);
    expect(env.AI_SERVICE_AUTH_REQUIRED).toBe(true);
  });

  it("accepts valid PostgreSQL connection strings", () => {
    const env = parseServerEnv({
      DATABASE_URL: "postgresql://talenthub_app:secret@127.0.0.1:5432/talenthub",
    });
    expect(env.DATABASE_URL).toContain("postgresql://");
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
});

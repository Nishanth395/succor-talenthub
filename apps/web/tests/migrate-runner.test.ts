import { describe, expect, it } from "vitest";
import {
  applyMigrations,
  assertMigrationRoleAllowed,
  assertRollbackTestAllowed,
  buildMigrationClientConfig,
  MIGRATION_LOCK_KEY,
  resolveMigrationDatabaseUrl,
  sha256,
  validateDatabaseUrl,
  verifyRollbackCycle,
} from "../../../db/scripts/migrate-lib.mjs";

interface RecordedQuery {
  sql: string;
  params?: unknown[];
}

function createFakeClient(initialApplied: Array<{ filename: string; checksum: string }> = []) {
  const queries: RecordedQuery[] = [];
  const applied = new Map(
    initialApplied.map((row) => [
      row.filename,
      { ...row, applied_at: new Date("2026-12-25T00:00:00Z") },
    ]),
  );
  let snapshot = new Map(applied);
  let failOnSqlSubstring: string | null = null;

  const client = {
    queries,
    applied,
    setFailOn(substring: string | null) {
      failOnSqlSubstring = substring;
    },
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql: sql.trim(), params });
      if (failOnSqlSubstring && sql.includes(failOnSqlSubstring)) {
        throw new Error(`Simulated DB error on: ${failOnSqlSubstring}`);
      }
      if (sql.includes("SELECT filename, checksum")) {
        return { rows: Array.from(applied.values()) };
      }
      if (sql.trim() === "BEGIN") {
        snapshot = new Map(applied);
        return { rows: [] };
      }
      if (sql.trim() === "ROLLBACK") {
        applied.clear();
        for (const [k, v] of snapshot.entries()) applied.set(k, v);
        return { rows: [] };
      }
      if (sql.includes("INSERT INTO schema_migrations")) {
        applied.set(String(params?.[0]), {
          filename: String(params?.[0]),
          checksum: String(params?.[1]),
          applied_at: new Date(),
        });
        return { rows: [] };
      }
      if (sql.includes("DELETE FROM schema_migrations")) {
        applied.delete(String(params?.[0]));
        return { rows: [] };
      }
      return { rows: [] };
    },
  };

  return client;
}

describe("migration runner configuration & security", () => {
  it("accepts TCP and /cloudsql/ Unix socket URIs and rejects invalid ones", () => {
    expect(
      validateDatabaseUrl("postgresql://talenthub_migrator:pw@127.0.0.1:5433/talenthub_dev"),
    ).toContain("127.0.0.1:5433");
    expect(
      validateDatabaseUrl(
        "postgresql://talenthub_migrator:pw@/talenthub_dev?host=/cloudsql/p:asia-south1:succor-talenthub-dev",
      ),
    ).toContain("/cloudsql/");
    expect(() => validateDatabaseUrl("postgresql://u:pw@/talenthub_dev")).toThrow(/Unix socket/);
    expect(() => validateDatabaseUrl("mysql://u:pw@host/db")).toThrow(/protocol/);
    expect(() => validateDatabaseUrl("")).toThrow(/required/);
  });

  it("prefers MIGRATION_DATABASE_URL over DATABASE_URL", () => {
    const resolved = resolveMigrationDatabaseUrl({
      DATABASE_URL: "postgresql://talenthub_app:pw@127.0.0.1:5433/talenthub_dev",
      MIGRATION_DATABASE_URL: "postgresql://talenthub_migrator:pw@127.0.0.1:5433/talenthub_dev",
    });
    expect(resolved.source).toBe("MIGRATION_DATABASE_URL");
    expect(resolved.url).toContain("talenthub_migrator");
  });

  it("blocks runtime user talenthub_app from running migrations on managed environments", () => {
    const appUrl =
      "postgresql://talenthub_app:pw@/talenthub_dev?host=/cloudsql/p:asia-south1:succor-talenthub-dev";
    expect(() =>
      assertMigrationRoleAllowed(appUrl, { DB_TARGET: "cloudsql_dev", APP_ENV: "development" }),
    ).toThrow(/talenthub_app/);

    const migratorUrl =
      "postgresql://talenthub_migrator:pw@/talenthub_dev?host=/cloudsql/p:asia-south1:succor-talenthub-dev";
    expect(
      assertMigrationRoleAllowed(migratorUrl, {
        DB_TARGET: "cloudsql_dev",
        APP_ENV: "development",
      }),
    ).toBe("talenthub_migrator");
  });

  it("blocks rollback-test on cloudsql_dev, staging, and production", () => {
    expect(() => assertRollbackTestAllowed({ DB_TARGET: "cloudsql_dev" })).toThrow();
    expect(() => assertRollbackTestAllowed({ APP_ENV: "staging" })).toThrow();
    expect(() => assertRollbackTestAllowed({ APP_ENV: "production" })).toThrow();
    expect(() => assertRollbackTestAllowed({ NODE_ENV: "production" })).toThrow();
    expect(() =>
      assertRollbackTestAllowed({ DB_TARGET: "local", APP_ENV: "local", NODE_ENV: "test" }),
    ).not.toThrow();
  });

  it("enforces TLS for non-local TCP migration configs and safe timeouts", () => {
    const cfg = buildMigrationClientConfig(
      "postgresql://talenthub_migrator:pw@10.0.0.5:5432/talenthub_dev",
      { DB_TARGET: "cloudsql_dev" },
    );
    expect(cfg.ssl).toEqual({ rejectUnauthorized: true });
    expect(cfg.statement_timeout).toBe(60_000);
    expect(cfg.lock_timeout).toBe(10_000);
    expect(cfg.connectionTimeoutMillis).toBe(10_000);
    expect(cfg.application_name).toBe("talenthub-migrator");
  });
});

describe("migration advisory locking, idempotency, drift & rollback", () => {
  it("acquires advisory lock before applying, records metadata, and releases lock", async () => {
    const client = createFakeClient();
    const res = await applyMigrations(
      client,
      [{ filename: "0000_init.sql", sql: "CREATE TABLE t1 (id int);" }],
      { appliedBy: "talenthub_migrator", dbTarget: "cloudsql_dev" },
    );

    expect(res.appliedCount).toBe(1);
    const sqls = client.queries.map((q) => q.sql);
    expect(sqls[0]).toContain("pg_advisory_lock");
    expect(client.queries[0]?.params).toEqual([MIGRATION_LOCK_KEY]);
    expect(sqls.at(-1)).toContain("pg_advisory_unlock");
    expect(sqls).toContain("COMMIT");
    expect(client.applied.has("0000_init.sql")).toBe(true);
  });

  it("skips already-applied migrations with matching checksums (idempotent)", async () => {
    const sql = "CREATE TABLE t1 (id int);";
    const client = createFakeClient([{ filename: "0000_init.sql", checksum: sha256(sql) }]);

    const res = await applyMigrations(client, [{ filename: "0000_init.sql", sql }]);
    expect(res.appliedCount).toBe(0);
    expect(client.queries.some((q) => q.sql === "BEGIN")).toBe(false);
  });

  it("fails on checksum drift and still releases the advisory lock", async () => {
    const client = createFakeClient([{ filename: "0000_init.sql", checksum: "0".repeat(64) }]);

    await expect(
      applyMigrations(client, [{ filename: "0000_init.sql", sql: "ALTER TABLE t1;" }]),
    ).rejects.toThrow(/Checksum mismatch/);
    expect(client.queries.at(-1)?.sql).toContain("pg_advisory_unlock");
  });

  it("rolls back transaction and releases advisory lock when SQL fails", async () => {
    const client = createFakeClient();
    client.setFailOn("BROKEN SQL");

    await expect(
      applyMigrations(client, [{ filename: "0001_bad.sql", sql: "BROKEN SQL;" }]),
    ).rejects.toThrow(/Simulated DB error/);
    expect(client.queries.some((q) => q.sql === "ROLLBACK")).toBe(true);
    expect(client.queries.at(-1)?.sql).toContain("pg_advisory_unlock");
    expect(client.applied.has("0001_bad.sql")).toBe(false);
  });

  it("verifies apply -> rollback -> reapply inside a rolled-back transaction leaving DB unchanged", async () => {
    const client = createFakeClient();
    const res = await verifyRollbackCycle(
      client,
      {
        filename: "0001_test.sql",
        upSql: "CREATE TABLE test_tbl (id int);",
        downSql: "DROP TABLE test_tbl;",
        downName: "0001_test.down.sql",
      },
      { env: { DB_TARGET: "local", APP_ENV: "local", NODE_ENV: "test" } },
    );

    expect(res).toEqual({ alreadyApplied: false, verified: true });
    expect(client.applied.has("0001_test.sql")).toBe(false);
    expect(client.queries.some((q) => q.sql === "ROLLBACK")).toBe(true);
    expect(client.queries.at(-1)?.sql).toContain("pg_advisory_unlock");
  });

  it("verifies rollback -> reapply when migration is already applied and preserves row", async () => {
    const upSql = "CREATE TABLE test_tbl (id int);";
    const client = createFakeClient([{ filename: "0001_test.sql", checksum: sha256(upSql) }]);

    const res = await verifyRollbackCycle(
      client,
      {
        filename: "0001_test.sql",
        upSql,
        downSql: "DROP TABLE test_tbl;",
        downName: "0001_test.down.sql",
      },
      { env: { DB_TARGET: "local", APP_ENV: "local", NODE_ENV: "test" } },
    );

    expect(res).toEqual({ alreadyApplied: true, verified: true });
    expect(client.applied.has("0001_test.sql")).toBe(true);
  });
});

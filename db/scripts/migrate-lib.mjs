/**
 * Pure, testable core helpers for the Succor TalentHub SQL migration runner.
 *
 * Kept separate from CLI entrypoint (`migrate.mjs`) so validation, advisory locking,
 * checksum verification, idempotency, and rollback behavior can be unit-tested
 * without connecting to any local or remote database.
 */

import { createHash } from "node:crypto";

// Fixed 64-bit advisory lock key reserved for Succor TalentHub migrations.
export const MIGRATION_LOCK_KEY = "73920184629104521";

export function sha256(content) {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/**
 * Validates both standard TCP PostgreSQL URIs and Cloud SQL Unix socket URIs
 * (`postgresql://user:pass@/talenthub_dev?host=/cloudsql/project:asia-south1:succor-talenthub-dev`).
 */
export function validateDatabaseUrl(url, varName = "DATABASE_URL") {
  if (!url || !url.trim()) {
    throw new Error(
      `${varName} is required. Export MIGRATION_DATABASE_URL (preferred) or DATABASE_URL before running migrations.`,
    );
  }
  const trimmed = url.trim();
  const isSocketStyle =
    (trimmed.startsWith("postgres://") || trimmed.startsWith("postgresql://")) &&
    trimmed.includes("@/");
  let parsed;
  try {
    // WHATWG URL rejects empty authority (`@/`); normalize strictly for syntax parsing.
    parsed = new URL(isSocketStyle ? trimmed.replace("@/", "@localhost/") : trimmed);
  } catch {
    throw new Error(`${varName} is not a valid URL.`);
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(
      `Invalid ${varName} protocol '${parsed.protocol}'. Expected 'postgres:' or 'postgresql:'.`,
    );
  }
  if (isSocketStyle) {
    const socketHost = parsed.searchParams.get("host");
    if (!socketHost || !socketHost.startsWith("/cloudsql/")) {
      throw new Error(
        `${varName} with empty host must include a Cloud SQL Unix socket '?host=/cloudsql/...' parameter.`,
      );
    }
  } else if (!parsed.hostname) {
    throw new Error(`${varName} must include a hostname.`);
  }
  return trimmed;
}

/**
 * Prefers dedicated `MIGRATION_DATABASE_URL` (`talenthub_migrator`) over runtime `DATABASE_URL`.
 */
export function resolveMigrationDatabaseUrl(env = process.env) {
  if (env.MIGRATION_DATABASE_URL && env.MIGRATION_DATABASE_URL.trim()) {
    return {
      url: validateDatabaseUrl(env.MIGRATION_DATABASE_URL, "MIGRATION_DATABASE_URL"),
      source: "MIGRATION_DATABASE_URL",
    };
  }
  return {
    url: validateDatabaseUrl(env.DATABASE_URL, "DATABASE_URL"),
    source: "DATABASE_URL",
  };
}

/**
 * Extracts DB username safely (never returns password).
 */
export function extractDatabaseUser(url) {
  const isSocketStyle = url.includes("@/");
  const parsed = new URL(isSocketStyle ? url.replace("@/", "@localhost/") : url);
  return decodeURIComponent(parsed.username || "unknown");
}

/**
 * Rejects running schema migrations as the least-privilege runtime `talenthub_app` user
 * in managed environments (`cloudsql_dev`, `staging`, `production`).
 */
export function assertMigrationRoleAllowed(url, env = process.env) {
  const dbTarget = env.DB_TARGET ?? "local";
  const appEnv = env.APP_ENV ?? "local";
  const isManaged =
    ["cloudsql_dev", "staging", "production"].includes(dbTarget) ||
    ["staging", "production"].includes(appEnv);
  const dbUser = extractDatabaseUser(url);
  if (isManaged && dbUser === "talenthub_app") {
    throw new Error(
      "Refusing to run migrations as least-privilege runtime user 'talenthub_app'. Use MIGRATION_DATABASE_URL with 'talenthub_migrator'.",
    );
  }
  return dbUser;
}

export function assertRollbackTestAllowed(env = process.env) {
  const blockedEnv = ["staging", "production"].includes(env.APP_ENV ?? "");
  const blockedNodeEnv = env.NODE_ENV === "production";
  const blockedDbTarget = ["cloudsql_dev", "staging", "production"].includes(env.DB_TARGET ?? "");
  if (blockedEnv || blockedNodeEnv || blockedDbTarget) {
    throw new Error(
      "rollback-test is forbidden against cloudsql_dev, staging, or production databases. Use an isolated local DB.",
    );
  }
}

export function buildMigrationClientConfig(url, env = process.env) {
  const dbTarget = env.DB_TARGET ?? "local";
  const isUnixSocket = url.includes("host=/cloudsql/");
  const requiresTls = !isUnixSocket && (dbTarget !== "local" || url.includes("sslmode=require"));

  return {
    connectionString: url,
    connectionTimeoutMillis: 10_000,
    query_timeout: 60_000,
    statement_timeout: 60_000,
    lock_timeout: 10_000,
    application_name: "talenthub-migrator",
    ...(requiresTls ? { ssl: { rejectUnauthorized: true } } : {}),
  };
}

export async function ensureTrackingTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      checksum CHAR(64) NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  // Additive, backward-compatible audit metadata columns.
  await client.query(`
    ALTER TABLE schema_migrations
      ADD COLUMN IF NOT EXISTS applied_by TEXT,
      ADD COLUMN IF NOT EXISTS db_target TEXT,
      ADD COLUMN IF NOT EXISTS execution_ms INTEGER;
  `);
}

export async function withAdvisoryLock(client, fn) {
  await client.query("SELECT pg_advisory_lock($1::bigint)", [MIGRATION_LOCK_KEY]);
  try {
    return await fn();
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock($1::bigint)", [MIGRATION_LOCK_KEY]);
    } catch {
      // Connection teardown automatically releases session-level advisory locks.
    }
  }
}

export async function applyMigrations(client, migrations, options = {}) {
  const appliedBy = options.appliedBy ?? "unknown";
  const dbTarget = options.dbTarget ?? "local";
  const log = options.log ?? (() => undefined);

  return withAdvisoryLock(client, async () => {
    await ensureTrackingTable(client);
    const { rows } = await client.query(
      "SELECT filename, checksum, applied_at FROM schema_migrations ORDER BY filename ASC",
    );
    const applied = new Map(rows.map((r) => [r.filename, r]));
    let count = 0;

    for (const { filename, sql } of migrations) {
      const checksum = sha256(sql);
      const existing = applied.get(filename);

      if (existing) {
        if (existing.checksum !== checksum) {
          throw new Error(
            `Checksum mismatch for already-applied migration '${filename}'. Create a new forward migration instead.`,
          );
        }
        continue;
      }

      const start = Date.now();
      await client.query("BEGIN");
      try {
        await client.query(sql);
        const executionMs = Date.now() - start;
        await client.query(
          "INSERT INTO schema_migrations (filename, checksum, applied_by, db_target, execution_ms) VALUES ($1, $2, $3, $4, $5)",
          [filename, checksum, appliedBy, dbTarget, executionMs],
        );
        await client.query("COMMIT");
        log(`Applied: ${filename} (${executionMs}ms, by=${appliedBy}, target=${dbTarget})`);
        count += 1;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }

    log(count === 0 ? "No pending migrations." : `Applied ${count} migration(s).`);
    return { appliedCount: count };
  });
}

export async function verifyRollbackCycle(client, targetMigration, options = {}) {
  assertRollbackTestAllowed(options.env);
  const log = options.log ?? (() => undefined);

  return withAdvisoryLock(client, async () => {
    await ensureTrackingTable(client);
    const { rows } = await client.query(
      "SELECT filename, checksum FROM schema_migrations ORDER BY filename ASC",
    );
    const applied = new Map(rows.map((r) => [r.filename, r]));
    const { filename, upSql, downSql, downName } = targetMigration;
    const checksum = sha256(upSql);
    const alreadyApplied = applied.has(filename);

    if (alreadyApplied && applied.get(filename).checksum !== checksum) {
      throw new Error(
        `Checksum mismatch for already-applied migration '${filename}'. Resolve drift before testing rollback.`,
      );
    }

    await client.query("BEGIN");
    try {
      if (!alreadyApplied) {
        await client.query(upSql);
        await client.query("INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)", [
          filename,
          checksum,
        ]);
      }

      await client.query(downSql);
      await client.query("DELETE FROM schema_migrations WHERE filename = $1", [filename]);

      await client.query(upSql);
      await client.query("INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)", [
        filename,
        checksum,
      ]);

      await client.query("ROLLBACK");
      log(
        `Verified: ${filename} passed ${alreadyApplied ? "rollback -> reapply" : "apply -> rollback -> reapply"} cleanly via ${downName}.`,
      );
      return { alreadyApplied, verified: true };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  });
}

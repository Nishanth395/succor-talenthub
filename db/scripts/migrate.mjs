#!/usr/bin/env node
/**
 * Standalone SQL Migration Runner for Succor TalentHub.
 *
 * Rules:
 * - Never imported or executed automatically during Next.js app startup.
 * - Acquires a PostgreSQL advisory lock to prevent concurrent migration races.
 * - Tracks applied migrations and SHA-256 checksums in `schema_migrations`.
 * - Wraps each migration in a database transaction.
 * - Supports `status`, `up`, and `rollback-test` (dev-only).
 *
 * Uses `pg` resolved from apps/web workspace dependencies.
 */

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(__dirname, "..", "migrations");
const downDir = path.join(migrationsDir, "down");

// Fixed 64-bit advisory lock key reserved for Succor TalentHub migrations.
const MIGRATION_LOCK_KEY = "73920184629104521";

const require = createRequire(path.join(__dirname, "..", "..", "apps", "web", "package.json"));

function loadPg() {
  try {
    return require("pg");
  } catch {
    throw new Error("Could not load 'pg'. Run `npm install` from the repository root first.");
  }
}

function sha256(content) {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function validateDatabaseUrl(url) {
  if (!url || !url.trim()) {
    throw new Error(
      "DATABASE_URL is required. Copy .env.example and export DATABASE_URL before running migrations.",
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
    throw new Error("DATABASE_URL is not a valid URL.");
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(
      `Invalid DATABASE_URL protocol '${parsed.protocol}'. Expected 'postgres:' or 'postgresql:'.`,
    );
  }
  if (isSocketStyle) {
    const socketHost = parsed.searchParams.get("host");
    if (!socketHost || !socketHost.startsWith("/cloudsql/")) {
      throw new Error(
        "DATABASE_URL with empty host must include a Cloud SQL Unix socket '?host=/cloudsql/...' parameter.",
      );
    }
  } else if (!parsed.hostname) {
    throw new Error("DATABASE_URL must include a hostname.");
  }
  return trimmed;
}

async function listMigrationFiles() {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

async function ensureTrackingTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      checksum CHAR(64) NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}

async function getAppliedMigrations(client) {
  const { rows } = await client.query(
    "SELECT filename, checksum, applied_at FROM schema_migrations ORDER BY filename ASC",
  );
  return new Map(rows.map((r) => [r.filename, r]));
}

async function withAdvisoryLock(client, fn) {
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

async function runStatus(client) {
  await ensureTrackingTable(client);
  const files = await listMigrationFiles();
  const applied = await getAppliedMigrations(client);

  console.log("Migration status:");
  for (const file of files) {
    const content = await readFile(path.join(migrationsDir, file), "utf8");
    const checksum = sha256(content);
    const record = applied.get(file);
    if (!record) {
      console.log(`  [PENDING]  ${file}`);
    } else if (record.checksum !== checksum) {
      console.log(`  [DRIFT!]   ${file} (checksum mismatch — do not edit applied migrations)`);
    } else {
      console.log(`  [APPLIED]  ${file} (${new Date(record.applied_at).toISOString()})`);
    }
  }
}

async function runUp(client) {
  await withAdvisoryLock(client, async () => {
    await ensureTrackingTable(client);
    const files = await listMigrationFiles();
    const applied = await getAppliedMigrations(client);
    let count = 0;

    for (const file of files) {
      const sql = await readFile(path.join(migrationsDir, file), "utf8");
      const checksum = sha256(sql);
      const existing = applied.get(file);

      if (existing) {
        if (existing.checksum !== checksum) {
          throw new Error(
            `Checksum mismatch for already-applied migration '${file}'. Create a new forward migration instead.`,
          );
        }
        continue;
      }

      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)", [
          file,
          checksum,
        ]);
        await client.query("COMMIT");
        console.log(`Applied: ${file}`);
        count += 1;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }

    console.log(count === 0 ? "No pending migrations." : `Applied ${count} migration(s).`);
  });
}

function assertRollbackTestAllowed() {
  const blockedEnv = ["staging", "production"].includes(process.env.APP_ENV ?? "");
  const blockedNodeEnv = process.env.NODE_ENV === "production";
  const blockedDbTarget = ["cloudsql_dev", "staging", "production"].includes(
    process.env.DB_TARGET ?? "",
  );
  if (blockedEnv || blockedNodeEnv || blockedDbTarget) {
    throw new Error(
      "rollback-test is forbidden against cloudsql_dev, staging, or production databases. Use an isolated local DB.",
    );
  }
}

async function runRollbackTest(client) {
  assertRollbackTestAllowed();

  await withAdvisoryLock(client, async () => {
    await ensureTrackingTable(client);
    const files = await listMigrationFiles();
    if (files.length === 0) {
      console.log("No migrations found.");
      return;
    }

    const target = files[files.length - 1];
    const applied = await getAppliedMigrations(client);
    const alreadyApplied = applied.has(target);
    const upSql = await readFile(path.join(migrationsDir, target), "utf8");
    const checksum = sha256(upSql);
    const downName = target.replace(/\.sql$/, ".down.sql");
    const downSql = await readFile(path.join(downDir, downName), "utf8");

    if (alreadyApplied && applied.get(target).checksum !== checksum) {
      throw new Error(
        `Checksum mismatch for already-applied migration '${target}'. Resolve drift before testing rollback.`,
      );
    }

    console.log(
      `Testing ${alreadyApplied ? "rollback -> reapply" : "apply -> rollback -> reapply"} for ${target} (database will remain unchanged)...`,
    );

    await client.query("BEGIN");
    try {
      // 1. Apply (skip only if already applied in DB; otherwise verify initial apply)
      if (!alreadyApplied) {
        await client.query(upSql);
        await client.query("INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)", [
          target,
          checksum,
        ]);
      }

      // 2. Rollback
      await client.query(downSql);
      await client.query("DELETE FROM schema_migrations WHERE filename = $1", [target]);

      // 3. Reapply
      await client.query(upSql);
      await client.query("INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)", [
        target,
        checksum,
      ]);

      // Always roll back the outer transaction so DB state is unchanged.
      await client.query("ROLLBACK");
      console.log(
        `Verified: ${target} passed ${alreadyApplied ? "rollback -> reapply" : "apply -> rollback -> reapply"} cleanly via ${downName}.`,
      );
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  });
}

async function main() {
  const command = process.argv[2] ?? "status";
  if (!["status", "up", "rollback-test"].includes(command)) {
    throw new Error(`Unknown command '${command}'. Use: status | up | rollback-test`);
  }

  const databaseUrl = validateDatabaseUrl(process.env.DATABASE_URL);
  if (command === "rollback-test") {
    assertRollbackTestAllowed();
  }
  const { Client } = loadPg();
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    if (command === "status") await runStatus(client);
    if (command === "up") await runUp(client);
    if (command === "rollback-test") await runRollbackTest(client);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(`[migrate] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

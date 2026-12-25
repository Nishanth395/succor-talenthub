#!/usr/bin/env node
/**
 * Standalone SQL Migration Runner for Succor TalentHub.
 *
 * Rules:
 * - Never imported or executed automatically during Next.js app startup.
 * - Prefers dedicated `MIGRATION_DATABASE_URL` (`talenthub_migrator`).
 * - Blocks runtime user `talenthub_app` from running migrations in managed environments.
 * - Acquires a PostgreSQL advisory lock on the SAME single session as DDL operations.
 * - Tracks applied migrations, SHA-256 checksums, actor, target, and timing in `schema_migrations`.
 * - Wraps each migration in a database transaction.
 * - Supports `status`, `up`, and `rollback-test` (isolated local DB only).
 */

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import {
  applyMigrations,
  assertMigrationRoleAllowed,
  assertRollbackTestAllowed,
  buildMigrationClientConfig,
  ensureTrackingTable,
  resolveMigrationDatabaseUrl,
  sha256,
  verifyRollbackCycle,
} from "./migrate-lib.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(__dirname, "..", "migrations");
const downDir = path.join(migrationsDir, "down");

const require = createRequire(path.join(__dirname, "..", "..", "apps", "web", "package.json"));

function loadPg() {
  try {
    return require("pg");
  } catch {
    throw new Error("Could not load 'pg'. Run `npm install` from the repository root first.");
  }
}

async function listMigrationFiles() {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

async function runStatus(client) {
  await ensureTrackingTable(client);
  const files = await listMigrationFiles();
  const { rows } = await client.query(
    "SELECT filename, checksum, applied_at, applied_by, db_target FROM schema_migrations ORDER BY filename ASC",
  );
  const applied = new Map(rows.map((r) => [r.filename, r]));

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
      const meta = record.applied_by ? `, by=${record.applied_by}` : "";
      console.log(`  [APPLIED]  ${file} (${new Date(record.applied_at).toISOString()}${meta})`);
    }
  }
}

async function main() {
  const command = process.argv[2] ?? "status";
  if (!["status", "up", "rollback-test"].includes(command)) {
    throw new Error(`Unknown command '${command}'. Use: status | up | rollback-test`);
  }

  const { url: databaseUrl, source } = resolveMigrationDatabaseUrl(process.env);
  const dbTarget = process.env.DB_TARGET ?? "local";
  const dbUser = assertMigrationRoleAllowed(databaseUrl, process.env);

  if (command === "rollback-test") {
    assertRollbackTestAllowed(process.env);
  }

  if (command === "up" && source === "DATABASE_URL" && dbTarget !== "local") {
    console.warn(
      "[migrate] Warning: using DATABASE_URL instead of dedicated MIGRATION_DATABASE_URL.",
    );
  }

  const { Client } = loadPg();
  const client = new Client(buildMigrationClientConfig(databaseUrl, process.env));
  await client.connect();
  try {
    if (command === "status") {
      await runStatus(client);
    } else if (command === "up") {
      const files = await listMigrationFiles();
      const migrations = await Promise.all(
        files.map(async (filename) => ({
          filename,
          sql: await readFile(path.join(migrationsDir, filename), "utf8"),
        })),
      );
      await applyMigrations(client, migrations, {
        appliedBy: process.env.MIGRATION_ACTOR || dbUser,
        dbTarget,
        log: (msg) => console.log(msg),
      });
    } else if (command === "rollback-test") {
      const files = await listMigrationFiles();
      if (files.length === 0) {
        console.log("No migrations found.");
        return;
      }
      const filename = files[files.length - 1];
      const downName = filename.replace(/\.sql$/, ".down.sql");
      const [upSql, downSql] = await Promise.all([
        readFile(path.join(migrationsDir, filename), "utf8"),
        readFile(path.join(downDir, downName), "utf8"),
      ]);
      await verifyRollbackCycle(
        client,
        { filename, upSql, downSql, downName },
        { env: process.env, log: (msg) => console.log(msg) },
      );
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(`[migrate] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

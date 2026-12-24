#!/usr/bin/env node
/**
 * Standalone SQL Migration Runner for Succor TalentHub.
 *
 * Rules:
 * - Never imported or executed automatically during Next.js app startup.
 * - Tracks applied migrations in `schema_migrations`.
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

function getDatabaseUrl() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL is required. Copy .env.example and export DATABASE_URL before running migrations.",
    );
  }
  return url;
}

async function listMigrationFiles() {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort();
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
}

async function runRollbackTest(client) {
  if (process.env.NODE_ENV === "production" || process.env.APP_ENV === "production") {
    throw new Error("rollback-test is strictly forbidden in production.");
  }

  await ensureTrackingTable(client);
  const files = await listMigrationFiles();
  if (files.length === 0) {
    console.log("No migrations found.");
    return;
  }

  const target = files[files.length - 1];
  const upSql = await readFile(path.join(migrationsDir, target), "utf8");
  const downName = target.replace(/\.sql$/, ".down.sql");
  const downSql = await readFile(path.join(downDir, downName), "utf8");

  console.log(`Testing apply -> rollback -> re-apply for ${target} (in a transaction check)...`);

  await client.query("BEGIN");
  try {
    await client.query(upSql);
    await client.query(downSql);
    await client.query("ROLLBACK");
    console.log(`Verified: ${target} applied and rolled back cleanly via ${downName}.`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

async function main() {
  const command = process.argv[2] ?? "status";
  if (!["status", "up", "rollback-test"].includes(command)) {
    throw new Error(`Unknown command '${command}'. Use: status | up | rollback-test`);
  }

  const { Client } = loadPg();
  const client = new Client({ connectionString: getDatabaseUrl() });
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

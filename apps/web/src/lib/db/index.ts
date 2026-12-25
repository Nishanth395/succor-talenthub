import "server-only";

import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getServerEnv } from "@/lib/env";
import * as schema from "@/lib/db/schema";

/**
 * Lazy PostgreSQL connection pool singleton for Cloud SQL (PostgreSQL 16 + pgvector).
 *
 * IMPORTANT: Never execute schema migrations automatically during app startup.
 * Migrations run explicitly via `npm run db:migrate` (db/scripts/migrate.mjs).
 */
type TalentHubDb = NodePgDatabase<typeof schema>;

let poolInstance: Pool | null = null;
let dbInstance: TalentHubDb | null = null;

export function getPool(): Pool {
  if (!poolInstance) {
    const env = getServerEnv();
    if (!env.DATABASE_URL) {
      throw new Error("DATABASE_URL is not configured.");
    }
    const isUnixSocket = env.DATABASE_URL.includes("host=/cloudsql/");
    const requiresTls =
      !isUnixSocket && (env.DB_TARGET !== "local" || env.DATABASE_URL.includes("sslmode=require"));

    poolInstance = new Pool({
      connectionString: env.DATABASE_URL,
      max: env.DATABASE_POOL_MAX,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      ...(requiresTls ? { ssl: { rejectUnauthorized: true } } : {}),
    });
  }
  return poolInstance;
}

export function getDb(): TalentHubDb {
  if (!dbInstance) {
    dbInstance = drizzle(getPool(), { schema });
  }
  return dbInstance;
}

export interface DatabaseHealth {
  connected: boolean;
  latencyMs?: number;
  errorCode?: string;
}

export async function checkDatabaseHealth(): Promise<DatabaseHealth> {
  const start = Date.now();
  try {
    const pool = getPool();
    await pool.query("SELECT 1");
    return {
      connected: true,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: unknown }).code)
        : "DB_UNAVAILABLE";
    return {
      connected: false,
      errorCode: code,
    };
  }
}

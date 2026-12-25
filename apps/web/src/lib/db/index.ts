import "server-only";

import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";
import * as schema from "@/lib/db/schema";
import { getServerEnv, type ServerEnv } from "@/lib/env";
import { logger } from "@/lib/logger";

/**
 * Lazy PostgreSQL connection pool singleton for Cloud SQL (PostgreSQL 16 + pgvector).
 *
 * IMPORTANT:
 * - Never execute schema migrations automatically during app startup.
 * - Migrations run explicitly via `npm run db:migrate` using `talenthub_migrator`.
 * - Runtime app connects using least-privilege `talenthub_app` (no DDL rights).
 */
type TalentHubDb = NodePgDatabase<typeof schema>;

let poolInstance: Pool | null = null;
let dbInstance: TalentHubDb | null = null;

export function buildPoolConfig(env: ServerEnv): PoolConfig {
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured.");
  }

  const isUnixSocket = env.DATABASE_URL.includes("host=/cloudsql/");
  const requiresTls =
    !isUnixSocket && (env.DB_TARGET !== "local" || env.DATABASE_URL.includes("sslmode=require"));

  return {
    connectionString: env.DATABASE_URL,
    max: env.DATABASE_POOL_MAX,
    min: 0,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    query_timeout: 15_000,
    statement_timeout: 15_000,
    idle_in_transaction_session_timeout: 10_000,
    application_name: "talenthub-web",
    ...(requiresTls ? { ssl: { rejectUnauthorized: true } } : {}),
  };
}

export function getPool(): Pool {
  if (!poolInstance) {
    const config = buildPoolConfig(getServerEnv());
    poolInstance = new Pool(config);
    // Prevent idle backend disconnects (e.g., Cloud SQL failover/restart) from crashing Node.
    poolInstance.on("error", (err) => {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code?: unknown }).code)
          : "POOL_ERROR";
      logger.error("Unexpected idle PostgreSQL pool error", { errorCode: code });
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

export async function closePool(): Promise<void> {
  if (poolInstance) {
    const toClose = poolInstance;
    poolInstance = null;
    dbInstance = null;
    await toClose.end();
  }
}

export interface DatabaseHealth {
  connected: boolean;
  target: ServerEnv["DB_TARGET"];
  latencyMs?: number;
  errorCode?: string;
}

const SAFE_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "ECONNRESET",
  "57P01",
  "53300",
  "28P01",
  "08001",
  "08006",
]);

function toSafeErrorCode(err: unknown): string {
  if (err instanceof Error && err.message.includes("not configured")) {
    return "DB_CONFIG_MISSING";
  }
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = String((err as { code?: unknown }).code);
    if (SAFE_ERROR_CODES.has(code)) {
      return code;
    }
  }
  return "DB_UNAVAILABLE";
}

export async function checkDatabaseHealth(options?: {
  pool?: { query: (sql: string) => Promise<unknown> };
  target?: ServerEnv["DB_TARGET"];
}): Promise<DatabaseHealth> {
  const start = Date.now();
  const target = options?.target ?? getServerEnv().DB_TARGET;
  try {
    const pool = options?.pool ?? getPool();
    await pool.query("SELECT 1");
    return {
      connected: true,
      target,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      connected: false,
      target,
      errorCode: toSafeErrorCode(err),
    };
  }
}

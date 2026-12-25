export const MIGRATION_LOCK_KEY: string;

export interface MigrationClientLike {
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export interface MigrationEntry {
  filename: string;
  sql: string;
}

export interface RollbackTarget {
  filename: string;
  upSql: string;
  downSql: string;
  downName: string;
}

export function sha256(content: string): string;
export function validateDatabaseUrl(url: string | undefined, varName?: string): string;
export function resolveMigrationDatabaseUrl(env?: Record<string, string | undefined>): {
  url: string;
  source: "MIGRATION_DATABASE_URL" | "DATABASE_URL";
};
export function extractDatabaseUser(url: string): string;
export function assertMigrationRoleAllowed(
  url: string,
  env?: Record<string, string | undefined>,
): string;
export function assertRollbackTestAllowed(env?: Record<string, string | undefined>): void;
export function buildMigrationClientConfig(
  url: string,
  env?: Record<string, string | undefined>,
): {
  connectionString: string;
  connectionTimeoutMillis: number;
  query_timeout: number;
  statement_timeout: number;
  lock_timeout: number;
  application_name: string;
  ssl?: { rejectUnauthorized: boolean };
};
export function ensureTrackingTable(client: MigrationClientLike): Promise<void>;
export function withAdvisoryLock<T>(client: MigrationClientLike, fn: () => Promise<T>): Promise<T>;
export function applyMigrations(
  client: MigrationClientLike,
  migrations: MigrationEntry[],
  options?: {
    appliedBy?: string;
    dbTarget?: string;
    log?: (message: string) => void;
  },
): Promise<{ appliedCount: number }>;
export function verifyRollbackCycle(
  client: MigrationClientLike,
  targetMigration: RollbackTarget,
  options?: {
    env?: Record<string, string | undefined>;
    log?: (message: string) => void;
  },
): Promise<{ alreadyApplied: boolean; verified: boolean }>;

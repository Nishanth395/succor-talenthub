import { z } from "zod";

/**
 * Runtime-validated server environment variables.
 * Never import this module from Client Components (enforced via `server-only` in callers).
 */
const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_ENV: z.enum(["local", "development", "staging", "production"]).default("local"),
  APP_BASE_URL: z.string().url().default("http://localhost:3000"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  GCP_PROJECT_ID: z.string().min(1).optional(),
  GCP_REGION: z.string().min(1).default("asia-south1"),
  GCS_RESUMES_BUCKET: z.string().min(1).optional(),
  GCS_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(300),

  DATABASE_URL: z
    .string()
    .min(1)
    .refine(
      (val) => val.startsWith("postgres://") || val.startsWith("postgresql://"),
      "DATABASE_URL must be a valid PostgreSQL connection string.",
    )
    .optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),

  IDENTITY_PLATFORM_ISSUER: z.string().url().optional(),
  IDENTITY_PLATFORM_AUDIENCE: z.string().min(1).optional(),

  AI_SERVICE_URL: z.string().url().default("http://localhost:8000"),
  AI_SERVICE_AUDIENCE: z.string().url().default("http://localhost:8000"),
  AI_SERVICE_AUTH_REQUIRED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid server environment configuration: ${formatted}`);
  }
  return result.data;
}

let cachedEnv: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (!cachedEnv) {
    cachedEnv = parseServerEnv(process.env);
  }
  return cachedEnv;
}

export function resetServerEnvCache(): void {
  cachedEnv = null;
}

/**
 * Validated public client configuration.
 * Only non-secret `NEXT_PUBLIC_*` values belong here.
 */
const publicEnvSchema = z.object({
  NEXT_PUBLIC_IDENTITY_PLATFORM_API_KEY: z.string().optional(),
  NEXT_PUBLIC_IDENTITY_PLATFORM_AUTH_DOMAIN: z.string().optional(),
  NEXT_PUBLIC_IDENTITY_PLATFORM_PROJECT_ID: z.string().optional(),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;

export function getPublicEnv(): PublicEnv {
  return publicEnvSchema.parse({
    NEXT_PUBLIC_IDENTITY_PLATFORM_API_KEY: process.env.NEXT_PUBLIC_IDENTITY_PLATFORM_API_KEY,
    NEXT_PUBLIC_IDENTITY_PLATFORM_AUTH_DOMAIN:
      process.env.NEXT_PUBLIC_IDENTITY_PLATFORM_AUTH_DOMAIN,
    NEXT_PUBLIC_IDENTITY_PLATFORM_PROJECT_ID: process.env.NEXT_PUBLIC_IDENTITY_PLATFORM_PROJECT_ID,
  });
}

import { z } from "zod";

const PLACEHOLDER_MARKERS = ["CHANGE_ME", "YOUR-GCP-PROJECT-ID", "LOCAL_DEV_ONLY"];
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1"]);

function containsPlaceholder(value: string): boolean {
  const upper = value.toUpperCase();
  return PLACEHOLDER_MARKERS.some((marker) => upper.includes(marker));
}

function isLocalUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return true;
  }
}

/**
 * Runtime-validated server environment variables.
 * Never import this module from Client Components (enforced via `server-only` in callers).
 */
const serverEnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_ENV: z.enum(["local", "development", "staging", "production"]).default("local"),
    APP_BASE_URL: z.string().url().default("http://localhost:3000"),
    LOG_LEVEL: z
      .string()
      .default("INFO")
      .transform((v) => v.trim().toLowerCase())
      .pipe(z.enum(["debug", "info", "warn", "error"])),

    GCP_PROJECT_ID: z.string().min(1).optional(),
    GCP_REGION: z.string().min(1).default("asia-south1"),
    GCS_RESUMES_BUCKET: z.string().min(1).optional(),
    GCS_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(300),

    DATABASE_URL: z
      .string()
      .min(1)
      .refine((val) => {
        try {
          const parsed = new URL(val);
          return parsed.protocol === "postgres:" || parsed.protocol === "postgresql:";
        } catch {
          return false;
        }
      }, "DATABASE_URL must be a valid PostgreSQL connection string.")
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
  })
  .superRefine((env, ctx) => {
    if (env.APP_ENV !== "staging" && env.APP_ENV !== "production") {
      return;
    }

    const addIssue = (path: string, message: string) => {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    };

    if (!env.DATABASE_URL || containsPlaceholder(env.DATABASE_URL)) {
      addIssue("DATABASE_URL", "Required without placeholder values in staging/production.");
    }
    if (!env.GCP_PROJECT_ID || containsPlaceholder(env.GCP_PROJECT_ID)) {
      addIssue("GCP_PROJECT_ID", "Required without placeholder values in staging/production.");
    }
    if (!env.GCS_RESUMES_BUCKET || containsPlaceholder(env.GCS_RESUMES_BUCKET)) {
      addIssue(
        "GCS_RESUMES_BUCKET",
        "Required without placeholder values in staging/production.",
      );
    }
    if (!env.IDENTITY_PLATFORM_ISSUER || containsPlaceholder(env.IDENTITY_PLATFORM_ISSUER)) {
      addIssue("IDENTITY_PLATFORM_ISSUER", "Required in staging/production.");
    }
    if (!env.IDENTITY_PLATFORM_AUDIENCE || containsPlaceholder(env.IDENTITY_PLATFORM_AUDIENCE)) {
      addIssue("IDENTITY_PLATFORM_AUDIENCE", "Required in staging/production.");
    }
    if (!env.AI_SERVICE_AUTH_REQUIRED) {
      addIssue("AI_SERVICE_AUTH_REQUIRED", "Must be true in staging/production.");
    }
    if (isLocalUrl(env.AI_SERVICE_URL) || !env.AI_SERVICE_URL.startsWith("https://")) {
      addIssue("AI_SERVICE_URL", "Must be a non-localhost HTTPS URL in staging/production.");
    }
    if (isLocalUrl(env.AI_SERVICE_AUDIENCE) || !env.AI_SERVICE_AUDIENCE.startsWith("https://")) {
      addIssue(
        "AI_SERVICE_AUDIENCE",
        "Must be a non-localhost HTTPS URL in staging/production.",
      );
    }
    if (isLocalUrl(env.APP_BASE_URL) || !env.APP_BASE_URL.startsWith("https://")) {
      addIssue("APP_BASE_URL", "Must be a non-localhost HTTPS URL in staging/production.");
    }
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

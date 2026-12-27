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
 * Validates standard PostgreSQL TCP URIs as well as Cloud SQL Unix socket URIs
 * (e.g., `postgresql://user:pass@/talenthub?host=/cloudsql/project:asia-south1:instance`).
 */
export function isValidPostgresUrl(value: string): boolean {
  const trimmed = value.trim();
  const isSocketStyle =
    (trimmed.startsWith("postgres://") || trimmed.startsWith("postgresql://")) &&
    trimmed.includes("@/");
  try {
    // WHATWG URL rejects empty authority (`@/`); normalize strictly for syntax parsing.
    const parsed = new URL(isSocketStyle ? trimmed.replace("@/", "@localhost/") : trimmed);
    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
      return false;
    }
    if (isSocketStyle) {
      const socketHost = parsed.searchParams.get("host");
      return Boolean(socketHost && socketHost.startsWith("/cloudsql/"));
    }
    return parsed.hostname.length > 0;
  } catch {
    return false;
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
    DB_TARGET: z.enum(["local", "cloudsql_dev", "staging", "production"]).default("local"),
    APP_BASE_URL: z.string().url().default("http://localhost:3000"),
    LOG_LEVEL: z
      .string()
      .default("INFO")
      .transform((v) => v.trim().toLowerCase())
      .pipe(z.enum(["debug", "info", "warn", "error"])),

    GCP_PROJECT_ID: z.string().min(1).optional(),
    GCP_REGION: z.string().min(1).default("asia-south1"),
    GCS_RESUMES_BUCKET: z.string().min(1).optional(),
    GCS_SIGNER_SERVICE_ACCOUNT: z.string().email().optional(),
    GCS_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(300),

    DATABASE_URL: z
      .string()
      .min(1)
      .refine(
        isValidPostgresUrl,
        "DATABASE_URL must be a valid PostgreSQL TCP or /cloudsql/ Unix socket URI.",
      )
      .optional(),
    CLOUD_SQL_INSTANCE_CONNECTION_NAME: z.string().min(1).optional(),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),

    // Firebase Authentication (identity only; no Firestore)
    FIREBASE_PROJECT_ID: z.string().min(1).optional(),
    FIREBASE_AUTH_EMULATOR_HOST: z.string().min(1).optional(),
    FIREBASE_SESSION_COOKIE_NAME: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{3,64}$/, "Cookie name must be alphanumeric with _ or -.")
      .default("talenthub_session"),
    FIREBASE_SESSION_MAX_AGE_SECONDS: z.coerce.number().int().min(300).max(1209600).default(43200),
    // Legacy Identity Platform aliases retained for smooth transition during Phase 2.
    IDENTITY_PLATFORM_ISSUER: z.string().url().optional(),
    IDENTITY_PLATFORM_AUDIENCE: z.string().min(1).optional(),

    AI_SERVICE_URL: z.string().url().default("http://localhost:8000"),
    AI_SERVICE_AUDIENCE: z.string().url().default("http://localhost:8000"),
    AI_SERVICE_AUTH_REQUIRED: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),

    // Phase 8: Optional OAuth email integrations (fail closed when unconfigured)
    GOOGLE_OAUTH_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_OAUTH_REDIRECT_URI: z.string().url().optional(),
    MS_GRAPH_CLIENT_ID: z.string().min(1).optional(),
    MS_GRAPH_TENANT_ID: z.string().min(1).optional(),
    MS_GRAPH_REDIRECT_URI: z.string().url().optional(),
    OAUTH_STATE_SECRET: z.string().min(32).optional(),
    KMS_TOKEN_KEY_NAME: z.string().min(1).optional(),

    // Phase D1: Notification delivery transport (strictly DRY_RUN until live adapters are approved)
    EMAIL_DELIVERY_MODE: z.enum(["DRY_RUN", "GMAIL", "MS_GRAPH"]).default("DRY_RUN"),

    // Phase D2: Shared automation engine & internal OIDC scheduler auth (fail closed)
    AUTOMATION_EXECUTION_MODE: z.enum(["DRY_RUN", "PRODUCTION"]).default("DRY_RUN"),
    SCHEDULER_OIDC_AUDIENCE: z.string().url().optional(),
    SCHEDULER_ALLOWED_SERVICE_ACCOUNTS: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    const addIssue = (path: string, message: string) => {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    };

    if (env.DB_TARGET === "cloudsql_dev") {
      if (!env.DATABASE_URL || containsPlaceholder(env.DATABASE_URL)) {
        addIssue(
          "DATABASE_URL",
          "Required without placeholder values when DB_TARGET is cloudsql_dev.",
        );
      }
    }

    if (env.APP_ENV !== "staging" && env.APP_ENV !== "production") {
      return;
    }

    if (!env.DATABASE_URL || containsPlaceholder(env.DATABASE_URL)) {
      addIssue("DATABASE_URL", "Required without placeholder values in staging/production.");
    }
    if (!env.GCP_PROJECT_ID || containsPlaceholder(env.GCP_PROJECT_ID)) {
      addIssue("GCP_PROJECT_ID", "Required without placeholder values in staging/production.");
    }
    if (!env.GCS_RESUMES_BUCKET || containsPlaceholder(env.GCS_RESUMES_BUCKET)) {
      addIssue("GCS_RESUMES_BUCKET", "Required without placeholder values in staging/production.");
    }

    const effectiveFirebaseProject = env.FIREBASE_PROJECT_ID ?? env.IDENTITY_PLATFORM_AUDIENCE;
    if (!effectiveFirebaseProject || containsPlaceholder(effectiveFirebaseProject)) {
      addIssue("FIREBASE_PROJECT_ID", "Required without placeholder values in staging/production.");
    }
    if (env.FIREBASE_AUTH_EMULATOR_HOST) {
      addIssue(
        "FIREBASE_AUTH_EMULATOR_HOST",
        "Firebase Auth emulator must never be enabled in staging/production.",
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
      addIssue("AI_SERVICE_AUDIENCE", "Must be a non-localhost HTTPS URL in staging/production.");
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

export function getFirebaseProjectId(env: ServerEnv): string | null {
  const candidate = env.FIREBASE_PROJECT_ID ?? env.IDENTITY_PLATFORM_AUDIENCE;
  if (!candidate || containsPlaceholder(candidate)) {
    return null;
  }
  return candidate.trim();
}

/**
 * Validated public Firebase client configuration.
 * Only non-secret `NEXT_PUBLIC_*` values belong here. Never expose Admin credentials.
 */
const publicFirebaseEnvSchema = z.object({
  apiKey: z.string().min(1),
  authDomain: z.string().min(1),
  projectId: z.string().min(1),
});

export type PublicFirebaseConfig = z.infer<typeof publicFirebaseEnvSchema>;

export function getPublicFirebaseConfig(
  source: Record<string, string | undefined> = {
    NEXT_PUBLIC_FIREBASE_API_KEY: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    NEXT_PUBLIC_IDENTITY_PLATFORM_API_KEY: process.env.NEXT_PUBLIC_IDENTITY_PLATFORM_API_KEY,
    NEXT_PUBLIC_IDENTITY_PLATFORM_AUTH_DOMAIN:
      process.env.NEXT_PUBLIC_IDENTITY_PLATFORM_AUTH_DOMAIN,
    NEXT_PUBLIC_IDENTITY_PLATFORM_PROJECT_ID: process.env.NEXT_PUBLIC_IDENTITY_PLATFORM_PROJECT_ID,
  },
): PublicFirebaseConfig {
  const apiKey =
    source.NEXT_PUBLIC_FIREBASE_API_KEY ?? source.NEXT_PUBLIC_IDENTITY_PLATFORM_API_KEY;
  const authDomain =
    source.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? source.NEXT_PUBLIC_IDENTITY_PLATFORM_AUTH_DOMAIN;
  const projectId =
    source.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? source.NEXT_PUBLIC_IDENTITY_PLATFORM_PROJECT_ID;

  const parsed = publicFirebaseEnvSchema.safeParse({ apiKey, authDomain, projectId });
  if (!parsed.success) {
    throw new Error(
      "Firebase client configuration is missing. Set NEXT_PUBLIC_FIREBASE_API_KEY, NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN, and NEXT_PUBLIC_FIREBASE_PROJECT_ID.",
    );
  }
  if (
    containsPlaceholder(parsed.data.apiKey) ||
    containsPlaceholder(parsed.data.authDomain) ||
    containsPlaceholder(parsed.data.projectId)
  ) {
    throw new Error("Firebase client configuration contains placeholder values.");
  }
  return parsed.data;
}

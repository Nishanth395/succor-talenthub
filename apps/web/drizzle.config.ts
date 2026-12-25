import { defineConfig } from "drizzle-kit";

const databaseUrl = process.env.DATABASE_URL?.trim();

// Require explicit PostgreSQL URL when a DB-connecting command is invoked.
// Never pass an empty string fallback into dbCredentials.
const isDbConnectingCommand = process.argv.some((arg) =>
  ["push", "introspect", "pull", "migrate", "studio"].includes(arg),
);

function isValidPostgresUrl(value: string | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  const isSocketStyle =
    (trimmed.startsWith("postgres://") || trimmed.startsWith("postgresql://")) &&
    trimmed.includes("@/");
  try {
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

if (isDbConnectingCommand) {
  if (!isValidPostgresUrl(databaseUrl)) {
    throw new Error(
      "A valid PostgreSQL TCP or /cloudsql/ Unix socket DATABASE_URL is required for this Drizzle Kit command.",
    );
  }
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/lib/db/schema.ts",
  out: "../../db/migrations",
  strict: true,
  verbose: true,
  ...(databaseUrl ? { dbCredentials: { url: databaseUrl } } : {}),
});

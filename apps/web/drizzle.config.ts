import { defineConfig } from "drizzle-kit";

const databaseUrl = process.env.DATABASE_URL?.trim();

// Require explicit PostgreSQL URL when a DB-connecting command is invoked.
// Never pass an empty string fallback into dbCredentials.
const isDbConnectingCommand = process.argv.some((arg) =>
  ["push", "introspect", "pull", "migrate", "studio"].includes(arg),
);

if (isDbConnectingCommand) {
  if (
    !databaseUrl ||
    (!databaseUrl.startsWith("postgres://") && !databaseUrl.startsWith("postgresql://"))
  ) {
    throw new Error(
      "A valid PostgreSQL DATABASE_URL (postgres:// or postgresql://) is required for this Drizzle Kit command.",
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

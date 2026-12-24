# Database Migrations (`db/migrations/`)

Single source of truth for the Succor TalentHub PostgreSQL 16 + `pgvector` schema.

## Policy

1. Define schema changes in Drizzle (`apps/web/src/lib/db/schema.ts`).
2. Generate SQL with `npm run db:generate` (Drizzle Kit outputs versioned `.sql` files here).
3. Manually review every generated SQL file before committing.
4. Provide a paired rollback script in `db/migrations/down/<same_name>.down.sql` for development verification.
5. Never edit an already-applied migration — write a new compensating migration.
6. Never run production migrations during application startup. Execute `npm run db:migrate` as an explicit CI/CD step (e.g., Cloud Run Job) before rolling out traffic.

## Commands

```bash
# Generate Drizzle migration SQL from schema.ts
npm run db:generate

# Check Drizzle schema consistency
npm run db:check

# Inspect applied vs pending migrations
npm run db:status

# Apply pending migrations explicitly
npm run db:migrate

# Verify the latest migration applies and rolls back safely (DEV ONLY)
npm run db:rollback:test
```

import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Phase 1 baseline Drizzle schema.
 *
 * Only the minimal smoke-check table is defined here to keep Drizzle Kit
 * wired and verifiable before Phase 2 introduces identity, RBAC, audit,
 * and recruitment domain tables.
 */
export const phase1SmokeCheck = pgTable("_phase1_smoke_check", {
  id: uuid("id").defaultRandom().primaryKey(),
  checkName: text("check_name").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

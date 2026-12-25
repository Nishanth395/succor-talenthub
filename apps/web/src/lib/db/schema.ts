import {
  boolean,
  index,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  smallserial,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Phase 1 baseline smoke-check table (preserved unchanged).
 */
export const phase1SmokeCheck = pgTable("_phase1_smoke_check", {
  id: uuid("id").defaultRandom().primaryKey(),
  checkName: text("check_name").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Canonical RBAC role reference table (5 approved roles).
 * PostgreSQL is the sole authoritative source for roles & permissions.
 */
export const roles = pgTable("roles", {
  id: smallserial("id").primaryKey(),
  code: text("code").notNull().unique(),
  displayName: text("display_name").notNull(),
  description: text("description"),
});

/**
 * Internal application users resolved from Firebase Authentication UIDs.
 * Firebase Auth is identity-only; roles and account status live strictly here.
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    identityUid: text("identity_uid").notNull().unique(),
    email: text("email").notNull().unique(),
    fullName: text("full_name").notNull(),
    department: text("department"),
    isActive: boolean("is_active").default(true).notNull(),
    emailVerified: boolean("email_verified").default(false).notNull(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [index("idx_users_identity_uid").on(table.identityUid)],
);

/**
 * Authoritative role assignments for internal users.
 */
export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    roleId: smallint("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "restrict" }),
    assignedBy: uuid("assigned_by").references(() => users.id, { onDelete: "set null" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.roleId] })],
);

/**
 * Append-only audit log for security-relevant and privileged operations.
 * In Cloud SQL, `talenthub_app` receives INSERT + SELECT only (no UPDATE/DELETE).
 */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).defaultNow().notNull(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    requestId: text("request_id").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    changes: jsonb("changes").$type<Record<string, unknown>>(),
  },
  (table) => [
    index("idx_audit_logs_entity").on(table.entityType, table.entityId, table.occurredAt),
    index("idx_audit_logs_actor").on(table.actorId, table.occurredAt),
    index("idx_audit_logs_occurred_at").on(table.occurredAt),
  ],
);

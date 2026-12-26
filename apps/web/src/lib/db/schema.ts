import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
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

/**
 * Shared candidate database accessible to all authorized recruiters.
 * Account Team visibility is restricted to candidates submitted to managed accounts.
 * HR has no access to this table.
 */
export const candidates = pgTable(
  "candidates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fullName: text("full_name").notNull(),
    primaryEmail: text("primary_email"),
    phoneE164: text("phone_e164"),
    locationCity: text("location_city"),
    locationCountry: text("location_country"),
    currentTitle: text("current_title"),
    currentCompany: text("current_company"),
    totalExperienceYears: numeric("total_experience_years", { precision: 4, scale: 1 }),
    noticePeriodDays: integer("notice_period_days"),
    expectedCompensation: numeric("expected_compensation", { precision: 12, scale: 2 }),
    compensationCurrency: text("compensation_currency"),
    workAuthorization: text("work_authorization"),
    linkedinUrl: text("linkedin_url"),
    status: text("status").default("ACTIVE").notNull(),
    currentResumeVersionId: uuid("current_resume_version_id"),
    mergedIntoCandidateId: uuid("merged_into_candidate_id"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [index("idx_candidates_status_updated").on(table.status, table.updatedAt)],
);

export const skills = pgTable("skills", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  category: text("category"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const candidateSkills = pgTable(
  "candidate_skills",
  {
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidates.id, { onDelete: "cascade" }),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "restrict" }),
    yearsExperience: numeric("years_experience", { precision: 4, scale: 1 }),
    source: text("source").default("RECRUITER_ADDED").notNull(),
    confidence: numeric("confidence", { precision: 3, scale: 2 }),
  },
  (table) => [primaryKey({ columns: [table.candidateId, table.skillId] })],
);

export const candidateNotes = pgTable(
  "candidate_notes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidates.id, { onDelete: "cascade" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    visibility: text("visibility").default("TEAM").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_candidate_notes_candidate_created").on(table.candidateId, table.createdAt),
  ],
);

/**
 * Immutable resume version history with permanent uploader attribution.
 * Uploading a new resume never overwrites an existing object or row.
 */
export const resumeVersions = pgTable(
  "resume_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    candidateId: uuid("candidate_id").references(() => candidates.id, { onDelete: "restrict" }),
    versionNumber: integer("version_number").notNull(),
    storageBucket: text("storage_bucket").notNull(),
    storageObjectKey: text("storage_object_key").notNull().unique(),
    originalFilename: text("original_filename").notNull(),
    mimeType: text("mime_type").notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }).notNull(),
    sha256Hash: text("sha256_hash"),
    sourceChannel: text("source_channel").default("WEB_UPLOAD").notNull(),
    sourceReferenceId: text("source_reference_id"),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).defaultNow().notNull(),
    parseStatus: text("parse_status").default("PENDING_UPLOAD").notNull(),
    parseError: text("parse_error"),
    parsedText: text("parsed_text"),
    parsedProfile: jsonb("parsed_profile").$type<Record<string, unknown>>(),
    parserVersion: text("parser_version"),
    parsedAt: timestamp("parsed_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_resume_versions_uploaded_by").on(table.uploadedBy, table.uploadedAt),
    index("idx_resume_versions_sha256").on(table.sha256Hash),
  ],
);

export const resumeEvents = pgTable(
  "resume_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    resumeVersionId: uuid("resume_version_id")
      .notNull()
      .references(() => resumeVersions.id, { onDelete: "restrict" }),
    eventType: text("event_type").notNull(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_resume_events_version_created").on(table.resumeVersionId, table.createdAt),
  ],
);

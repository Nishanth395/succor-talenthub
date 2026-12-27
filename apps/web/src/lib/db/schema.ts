import {
  bigint,
  boolean,
  char,
  customType,
  date,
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

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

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
    employmentPreferences: text("employment_preferences").array().default([]).notNull(),
    availabilityDate: date("availability_date"),
    availabilityStatus: text("availability_status").default("UNKNOWN").notNull(),
    isBench: boolean("is_bench").default(false).notNull(),
    benchStartDate: date("bench_start_date"),
    benchNotes: text("bench_notes"),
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
    suitabilityStatus: text("suitability_status").default("UNREVIEWED").notNull(),
    suitabilityReason: text("suitability_reason"),
    suitabilityReviewedBy: uuid("suitability_reviewed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    suitabilityReviewedAt: timestamp("suitability_reviewed_at", { withTimezone: true }),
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

/**
 * Phase 5: Client Accounts, Jobs & Recruitment Pipeline
 */

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountCode: text("account_code").notNull().unique(),
    name: text("name").notNull(),
    industry: text("industry"),
    website: text("website"),
    status: text("status").default("ACTIVE").notNull(),
    primaryOwnerId: uuid("primary_owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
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
  (table) => [index("idx_accounts_status_updated").on(table.status, table.updatedAt)],
);

export const accountContacts = pgTable(
  "account_contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    fullName: text("full_name").notNull(),
    email: text("email"),
    phoneE164: text("phone_e164"),
    title: text("title"),
    isPrimary: boolean("is_primary").default(false).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_account_contacts_account").on(table.accountId)],
);

/**
 * Authoritative account scoping for ACCOUNT_TEAM users.
 * Commercial terms require explicit per-account boolean flags (default false).
 */
export const accountTeamMemberships = pgTable(
  "account_team_memberships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    membershipRole: text("membership_role").default("ACCOUNT_MANAGER").notNull(),
    canViewCommercial: boolean("can_view_commercial").default(false).notNull(),
    canEditCommercial: boolean("can_edit_commercial").default(false).notNull(),
    assignedBy: uuid("assigned_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).defaultNow().notNull(),
    endedBy: uuid("ended_by").references(() => users.id, { onDelete: "set null" }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_account_team_memberships_user").on(table.userId),
    index("idx_account_team_memberships_account").on(table.accountId),
  ],
);

/**
 * Separated sensitive commercial terms table (prevents accidental column leakage).
 */
export const accountCommercialTerms = pgTable(
  "account_commercial_terms",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    currency: char("currency", { length: 3 }).notNull(),
    defaultBillRateMin: numeric("default_bill_rate_min", { precision: 12, scale: 2 }),
    defaultBillRateMax: numeric("default_bill_rate_max", { precision: 12, scale: 2 }),
    paymentTermsDays: integer("payment_terms_days"),
    markupPercent: numeric("markup_percent", { precision: 5, scale: 2 }),
    contractReference: text("contract_reference"),
    effectiveFrom: date("effective_from").notNull(),
    effectiveTo: date("effective_to"),
    notes: text("notes"),
    isActive: boolean("is_active").default(true).notNull(),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_account_commercial_terms_account").on(
      table.accountId,
      table.isActive,
      table.effectiveFrom,
    ),
  ],
);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobCode: text("job_code").notNull().unique(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    hiringContactId: uuid("hiring_contact_id").references(() => accountContacts.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    description: text("description").notNull(),
    locationCity: text("location_city"),
    locationCountry: text("location_country"),
    workMode: text("work_mode").default("HYBRID").notNull(),
    employmentType: text("employment_type").default("FULL_TIME").notNull(),
    openingsCount: integer("openings_count").default(1).notNull(),
    minExperienceYears: numeric("min_experience_years", { precision: 4, scale: 1 }),
    maxExperienceYears: numeric("max_experience_years", { precision: 4, scale: 1 }),
    billRateMin: numeric("bill_rate_min", { precision: 12, scale: 2 }),
    billRateMax: numeric("bill_rate_max", { precision: 12, scale: 2 }),
    rateCurrency: char("rate_currency", { length: 3 }),
    priority: text("priority").default("MEDIUM").notNull(),
    status: text("status").default("OPEN").notNull(),
    targetStartDate: date("target_start_date"),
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
  (table) => [
    index("idx_jobs_account_status").on(table.accountId, table.status),
    index("idx_jobs_status_updated").on(table.status, table.updatedAt),
  ],
);

export const jobSkills = pgTable(
  "job_skills",
  {
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "restrict" }),
    isRequired: boolean("is_required").default(true).notNull(),
    minYears: numeric("min_years", { precision: 4, scale: 1 }),
    priorityWeight: smallint("priority_weight").default(1).notNull(),
  },
  (table) => [primaryKey({ columns: [table.jobId, table.skillId] })],
);

export const jobAssignments = pgTable(
  "job_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    assignmentRole: text("assignment_role").default("PRIMARY").notNull(),
    assignedBy: uuid("assigned_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).defaultNow().notNull(),
    unassignedBy: uuid("unassigned_by").references(() => users.id, { onDelete: "set null" }),
    unassignedAt: timestamp("unassigned_at", { withTimezone: true }),
    reason: text("reason"),
  },
  (table) => [
    index("idx_job_assignments_user").on(table.userId, table.unassignedAt),
    index("idx_job_assignments_job").on(table.jobId),
  ],
);

export const pipelineStages = pgTable("pipeline_stages", {
  id: smallserial("id").primaryKey(),
  code: text("code").notNull().unique(),
  displayName: text("display_name").notNull(),
  sortOrder: smallint("sort_order").notNull(),
  isTerminal: boolean("is_terminal").default(false).notNull(),
  isActiveSubmission: boolean("is_active_submission").default(true).notNull(),
});

export const submissions = pgTable(
  "submissions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "restrict" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidates.id, { onDelete: "restrict" }),
    resumeVersionId: uuid("resume_version_id")
      .notNull()
      .references(() => resumeVersions.id, { onDelete: "restrict" }),
    submittedBy: uuid("submitted_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    stageCode: text("stage_code")
      .notNull()
      .references(() => pipelineStages.code, { onDelete: "restrict" }),
    submissionNotes: text("submission_notes"),
    clientFeedback: text("client_feedback"),
    rejectionReason: text("rejection_reason"),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_submissions_job_stage").on(table.jobId, table.stageCode, table.updatedAt),
    index("idx_submissions_candidate").on(table.candidateId, table.createdAt),
    index("idx_submissions_submitted_by").on(table.submittedBy, table.createdAt),
  ],
);

/**
 * Append-only stage & submission history.
 * In Cloud SQL, `talenthub_app` receives INSERT + SELECT only (no UPDATE/DELETE).
 */
export const pipelineEvents = pgTable(
  "pipeline_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "restrict" }),
    fromStageCode: text("from_stage_code").references(() => pipelineStages.code, {
      onDelete: "restrict",
    }),
    toStageCode: text("to_stage_code")
      .notNull()
      .references(() => pipelineStages.code, { onDelete: "restrict" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    reason: text("reason"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_pipeline_events_submission").on(table.submissionId, table.createdAt)],
);

export const interviews = pgTable(
  "interviews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "restrict" }),
    roundNumber: integer("round_number").notNull(),
    interviewType: text("interview_type").notNull(),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    interviewerInfo: jsonb("interviewer_info")
      .$type<Array<Record<string, unknown>>>()
      .default([])
      .notNull(),
    locationOrMeetingUrl: text("location_or_meeting_url"),
    calendarEventRef: text("calendar_event_ref"),
    outcome: text("outcome").default("PENDING").notNull(),
    feedback: text("feedback"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_interviews_submission").on(table.submissionId, table.scheduledAt)],
);

/**
 * Phase 6: AI Resume Parse Reviews & Durable Processing Job Ledger.
 * Note: `candidate_embeddings` and `job_embeddings` carry pgvector `vector(768)`
 * columns managed via reviewed SQL migration 0004 and parameterized raw SQL.
 */
export const resumeParseReviews = pgTable(
  "resume_parse_reviews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    resumeVersionId: uuid("resume_version_id")
      .notNull()
      .unique()
      .references(() => resumeVersions.id, { onDelete: "cascade" }),
    candidateId: uuid("candidate_id").references(() => candidates.id, { onDelete: "set null" }),
    reviewStatus: text("review_status").default("PENDING_REVIEW").notNull(),
    suggestedProfile: jsonb("suggested_profile").$type<Record<string, unknown>>().notNull(),
    modelProvider: text("model_provider").notNull(),
    modelName: text("model_name").notNull(),
    appliedFields: jsonb("applied_fields").$type<string[]>().default([]).notNull(),
    reviewerNotes: text("reviewer_notes"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_resume_parse_reviews_status").on(table.reviewStatus, table.createdAt)],
);

export const aiProcessingJobs = pgTable(
  "ai_processing_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    resumeVersionId: uuid("resume_version_id").references(() => resumeVersions.id, {
      onDelete: "cascade",
    }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "cascade" }),
    jobType: text("job_type").notNull(),
    status: text("status").default("QUEUED").notNull(),
    cloudTaskName: text("cloud_task_name"),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    attempts: integer("attempts").default(0).notNull(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_ai_processing_jobs_status").on(table.status, table.createdAt)],
);

/**
 * Phase 7: HR & Workforce Management (strictly scoped to HR and SUPER_ADMIN).
 */
export const offers = pgTable(
  "offers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    submissionId: uuid("submission_id")
      .notNull()
      .unique()
      .references(() => submissions.id, { onDelete: "restrict" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidates.id, { onDelete: "restrict" }),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "restrict" }),
    currency: char("currency", { length: 3 }).default("INR").notNull(),
    baseCompensation: numeric("base_compensation", { precision: 12, scale: 2 }),
    compensationDetails: jsonb("compensation_details")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    startDate: date("start_date"),
    status: text("status").default("DRAFT").notNull(),
    notes: text("notes"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_offers_status_updated").on(table.status, table.updatedAt)],
);

export const onboardingRecords = pgTable(
  "onboarding_records",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    offerId: uuid("offer_id")
      .notNull()
      .unique()
      .references(() => offers.id, { onDelete: "restrict" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidates.id, { onDelete: "restrict" }),
    employeeCode: text("employee_code").unique(),
    hrOwnerId: uuid("hr_owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    checklist: jsonb("checklist")
      .$type<Array<{ item: string; completed: boolean }>>()
      .default([])
      .notNull(),
    status: text("status").default("PRE_BOARDING").notNull(),
    joinedAt: date("joined_at"),
    notes: text("notes"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_onboarding_status_updated").on(table.status, table.updatedAt)],
);

/**
 * Phase 8: Google Workspace & Microsoft 365 OAuth Email Integrations.
 * Tokens are stored exclusively as encrypted `bytea` blobs (never plaintext).
 */
export const oauthConnections = pgTable(
  "oauth_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    provider: text("provider").notNull(),
    providerEmail: text("provider_email").notNull(),
    scopes: text("scopes").array().default([]).notNull(),
    encryptedAccessToken: bytea("encrypted_access_token").notNull(),
    encryptedRefreshToken: bytea("encrypted_refresh_token").notNull(),
    kmsKeyVersion: text("kms_key_version").notNull(),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }).notNull(),
    syncCursor: text("sync_cursor"),
    syncStatus: text("sync_status").default("ACTIVE").notNull(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_oauth_connections_user").on(table.userId, table.syncStatus)],
);

export const emailMessages = pgTable(
  "email_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    oauthConnectionId: uuid("oauth_connection_id")
      .notNull()
      .references(() => oauthConnections.id, { onDelete: "cascade" }),
    providerMessageId: text("provider_message_id").notNull(),
    threadId: text("thread_id"),
    direction: text("direction").default("INBOUND").notNull(),
    fromAddress: text("from_address").notNull(),
    toAddresses: text("to_addresses").array().default([]).notNull(),
    subject: text("subject"),
    hasAttachments: boolean("has_attachments").default(false).notNull(),
    ingestedResumeVersionId: uuid("ingested_resume_version_id").references(
      () => resumeVersions.id,
      { onDelete: "set null" },
    ),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_email_messages_connection_received").on(table.oauthConnectionId, table.receivedAt),
  ],
);

/**
 * Phase C: Human review ledger over deterministic + AI-assisted match recommendations.
 * Never duplicates candidates or triggers automated rejections.
 */
export const candidateMatchReviews = pgTable(
  "candidate_match_reviews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidates.id, { onDelete: "restrict" }),
    resumeVersionId: uuid("resume_version_id").references(() => resumeVersions.id, {
      onDelete: "set null",
    }),
    overallScore: numeric("overall_score", { precision: 5, scale: 2 }),
    evaluabilityCoverage: numeric("evaluability_coverage", { precision: 5, scale: 2 })
      .default("0")
      .notNull(),
    scoringWeights: jsonb("scoring_weights").$type<Record<string, number>>().default({}).notNull(),
    scoreBreakdown: jsonb("score_breakdown").$type<Record<string, unknown>>().default({}).notNull(),
    reviewStatus: text("review_status").default("PENDING_REVIEW").notNull(),
    reviewerNotes: text("reviewer_notes"),
    explanationSource: text("explanation_source").default("DETERMINISTIC").notNull(),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_candidate_match_reviews_job_cand").on(
      table.jobId,
      table.candidateId,
      table.createdAt,
    ),
    index("idx_candidate_match_reviews_status").on(table.reviewStatus, table.createdAt),
    index("idx_candidate_match_reviews_candidate").on(table.candidateId, table.createdAt),
  ],
);

/**
 * Phase D1: Notification Core (in-app inbox, delivery ledger, preferences, org settings).
 * Email delivery runs strictly in DRY_RUN mode during Phase D1.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    recipientUserId: uuid("recipient_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    severity: text("severity").default("INFO").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    actionUrl: text("action_url"),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    readAt: timestamp("read_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_notifications_recipient_created").on(table.recipientUserId, table.createdAt),
    index("idx_notifications_category_created").on(table.category, table.createdAt),
  ],
);

export const notificationDeliveries = pgTable(
  "notification_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    notificationId: uuid("notification_id")
      .notNull()
      .references(() => notifications.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    recipientEmail: text("recipient_email"),
    providerMessageId: text("provider_message_id"),
    status: text("status").default("PENDING").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    maxAttempts: integer("max_attempts").default(5).notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    lastError: text("last_error"),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_notification_deliveries_notification").on(table.notificationId, table.createdAt),
    index("idx_notification_deliveries_status_retry").on(table.status, table.nextAttemptAt),
  ],
);

export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    inAppEnabled: boolean("in_app_enabled").default(true).notNull(),
    emailEnabled: boolean("email_enabled").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_notification_preferences_user").on(table.userId)],
);

export const organizationSettings = pgTable("organization_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Phase D2: Shared Automation Engine (schedules, runs, dead-letter queue).
 * Runtime DB role receives SELECT, INSERT, UPDATE only (no DELETE).
 */
export const automationSchedules = pgTable(
  "automation_schedules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobKey: text("job_key").notNull().unique(),
    name: text("name").notNull(),
    description: text("description"),
    enabled: boolean("enabled").default(false).notNull(),
    scheduleType: text("schedule_type").default("CRON").notNull(),
    cronExpression: text("cron_expression"),
    timezone: text("timezone").default("Asia/Kolkata").notNull(),
    configuration: jsonb("configuration").$type<Record<string, unknown>>().default({}).notNull(),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_automation_schedules_enabled_next").on(table.enabled, table.nextRunAt)],
);

export const automationRuns = pgTable(
  "automation_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    scheduleId: uuid("schedule_id").references(() => automationSchedules.id, {
      onDelete: "set null",
    }),
    jobKey: text("job_key").notNull(),
    executionType: text("execution_type").default("DRY_RUN").notNull(),
    status: text("status").default("PENDING").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    attemptNumber: integer("attempt_number").default(1).notNull(),
    triggeredBy: uuid("triggered_by").references(() => users.id, { onDelete: "set null" }),
    inputSummary: jsonb("input_summary").$type<Record<string, unknown>>().default({}).notNull(),
    resultSummary: jsonb("result_summary").$type<Record<string, unknown>>().default({}).notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_automation_runs_job_status").on(table.jobKey, table.status, table.createdAt),
    index("idx_automation_runs_schedule_created").on(table.scheduleId, table.createdAt),
    index("idx_automation_runs_created_at").on(table.createdAt),
  ],
);

export const automationDeadLetters = pgTable(
  "automation_dead_letters",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    automationRunId: uuid("automation_run_id")
      .notNull()
      .unique()
      .references(() => automationRuns.id, { onDelete: "restrict" }),
    jobKey: text("job_key").notNull(),
    failureReason: text("failure_reason").notNull(),
    failureDetails: jsonb("failure_details").$type<Record<string, unknown>>().default({}).notNull(),
    originalPayload: jsonb("original_payload")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    retryCount: integer("retry_count").default(0).notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_automation_dead_letters_unresolved").on(table.resolvedAt, table.createdAt),
    index("idx_automation_dead_letters_job_created").on(table.jobKey, table.createdAt),
  ],
);

/**
 * Phase D3: Demo & Interview confirmation workflow with single-use SHA-256 token hashes.
 * Runtime role receives SELECT, INSERT, UPDATE only (no DELETE) to preserve history.
 */
export const interviewConfirmations = pgTable(
  "interview_confirmations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    interviewId: uuid("interview_id")
      .notNull()
      .references(() => interviews.id, { onDelete: "restrict" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidates.id, { onDelete: "restrict" }),
    recruiterUserId: uuid("recruiter_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    confirmationStatus: text("confirmation_status").default("PENDING").notNull(),
    confirmationTokenHash: text("confirmation_token_hash").notNull().unique(),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }).notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    reminderScheduledFor: timestamp("reminder_scheduled_for", { withTimezone: true }),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    responseSource: text("response_source"),
    declineReason: text("decline_reason"),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_interview_confirmations_interview_created").on(table.interviewId, table.createdAt),
    index("idx_interview_confirmations_candidate_created").on(table.candidateId, table.createdAt),
  ],
);

/**
 * Phase D4: Weekly Timesheet Management, Review Ledger, Reminders & Escalations.
 * Reuses `candidates`, `submissions` (as client assignments), `accounts`, `users`, and `automation_runs`.
 */
export const timesheets = pgTable(
  "timesheets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidates.id, { onDelete: "restrict" }),
    assignmentId: uuid("assignment_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "restrict" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    expectedWeeklyHours: numeric("expected_weekly_hours", { precision: 5, scale: 2 })
      .default("40.00")
      .notNull(),
    workingDays: text("working_days")
      .array()
      .default(["MON", "TUE", "WED", "THU", "FRI"])
      .notNull(),
    totalHours: numeric("total_hours", { precision: 5, scale: 2 }).default("0.00").notNull(),
    status: text("status").default("DRAFT").notNull(),
    submissionTokenHash: text("submission_token_hash").unique(),
    submissionTokenExpiresAt: timestamp("submission_token_expires_at", { withTimezone: true }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    submittedBy: uuid("submitted_by").references(() => users.id, { onDelete: "set null" }),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    notes: text("notes"),
    isOverdue: boolean("is_overdue").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_timesheets_account_period").on(table.accountId, table.periodStart),
    index("idx_timesheets_status_period").on(table.status, table.periodStart),
    index("idx_timesheets_assignment_period").on(table.assignmentId, table.periodStart),
  ],
);

export const timesheetEntries = pgTable(
  "timesheet_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    timesheetId: uuid("timesheet_id")
      .notNull()
      .references(() => timesheets.id, { onDelete: "cascade" }),
    entryDate: date("entry_date").notNull(),
    entryType: text("entry_type").default("WORK").notNull(),
    hours: numeric("hours", { precision: 4, scale: 2 }).default("0.00").notNull(),
    description: text("description"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_timesheet_entries_timesheet_date").on(table.timesheetId, table.entryDate)],
);

export const timesheetReviews = pgTable(
  "timesheet_reviews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    timesheetId: uuid("timesheet_id")
      .notNull()
      .references(() => timesheets.id, { onDelete: "restrict" }),
    reviewerUserId: uuid("reviewer_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    comments: text("comments"),
    previousStatus: text("previous_status").notNull(),
    newStatus: text("new_status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_timesheet_reviews_timesheet_created").on(table.timesheetId, table.createdAt),
  ],
);

export const timesheetReminderEvents = pgTable(
  "timesheet_reminder_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    timesheetId: uuid("timesheet_id").references(() => timesheets.id, { onDelete: "set null" }),
    assignmentId: uuid("assignment_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "restrict" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidates.id, { onDelete: "restrict" }),
    periodStart: date("period_start").notNull(),
    reminderType: text("reminder_type").notNull(),
    recipientType: text("recipient_type").notNull(),
    recipientReference: text("recipient_reference").notNull(),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    deliveryStatus: text("delivery_status").default("PENDING").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    automationRunId: uuid("automation_run_id").references(() => automationRuns.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_timesheet_reminders_assignment_period").on(table.assignmentId, table.periodStart),
    index("idx_timesheet_reminders_status_scheduled").on(table.deliveryStatus, table.scheduledAt),
  ],
);

/**
 * Phase D5: Vendor & Payment Management (HR & SUPER_ADMIN authorized; zero float arithmetic).
 */
export const vendors = pgTable(
  "vendors",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    vendorCode: text("vendor_code").notNull().unique(),
    legalName: text("legal_name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    vendorType: text("vendor_type").default("STAFFING").notNull(),
    classification: text("classification"),
    primaryContactName: text("primary_contact_name"),
    primaryContactEmail: text("primary_contact_email"),
    primaryContactPhone: text("primary_contact_phone"),
    addressLine1: text("address_line1"),
    city: text("city"),
    state: text("state"),
    postalCode: text("postal_code"),
    country: text("country").default("India"),
    taxIdValue: text("tax_id_value"),
    taxIdNormalized: text("tax_id_normalized"),
    taxIdLast4: text("tax_id_last4"),
    status: text("status").default("ACTIVE").notNull(),
    defaultPaymentTermsType: text("default_payment_terms_type").default("NET_30").notNull(),
    defaultPaymentTermsDays: integer("default_payment_terms_days").default(30).notNull(),
    defaultDueDateBasis: text("default_due_date_basis").default("INVOICE_DATE").notNull(),
    defaultCurrency: char("default_currency", { length: 3 }).default("INR").notNull(),
    agreementStartDate: date("agreement_start_date"),
    agreementEndDate: date("agreement_end_date"),
    notes: text("notes"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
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
  (table) => [index("idx_vendors_status_updated").on(table.status, table.updatedAt)],
);

export const vendorAgreements = pgTable(
  "vendor_agreements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    vendorId: uuid("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "restrict" }),
    agreementReference: text("agreement_reference").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    paymentTermsType: text("payment_terms_type").default("NET_30").notNull(),
    paymentTermsDays: integer("payment_terms_days").default(30).notNull(),
    dueDateBasis: text("due_date_basis").default("INVOICE_DATE").notNull(),
    currency: char("currency", { length: 3 }).default("INR").notNull(),
    status: text("status").default("ACTIVE").notNull(),
    renewalReminderSentAt: timestamp("renewal_reminder_sent_at", { withTimezone: true }),
    documentStorageKey: text("document_storage_key"),
    documentFilename: text("document_filename"),
    documentSha256: text("document_sha256"),
    notes: text("notes"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_vendor_agreements_vendor_status").on(table.vendorId, table.status, table.endDate),
  ],
);

export const vendorInvoices = pgTable(
  "vendor_invoices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    vendorId: uuid("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "restrict" }),
    invoiceNumber: text("invoice_number").notNull(),
    normalizedInvoiceNumber: text("normalized_invoice_number").notNull(),
    invoiceDate: date("invoice_date").notNull(),
    receivedDate: date("received_date").notNull(),
    dueDate: date("due_date").notNull(),
    subtotalAmount: numeric("subtotal_amount", { precision: 14, scale: 2 }).notNull(),
    taxAmount: numeric("tax_amount", { precision: 14, scale: 2 }).default("0.00").notNull(),
    totalAmount: numeric("total_amount", { precision: 14, scale: 2 }).notNull(),
    currency: char("currency", { length: 3 }).default("INR").notNull(),
    accountId: uuid("account_id").references(() => accounts.id, { onDelete: "restrict" }),
    assignmentId: uuid("assignment_id").references(() => submissions.id, { onDelete: "restrict" }),
    timesheetId: uuid("timesheet_id").references(() => timesheets.id, { onDelete: "restrict" }),
    documentStorageKey: text("document_storage_key"),
    documentFilename: text("document_filename"),
    documentMimeType: text("document_mime_type"),
    documentSha256: text("document_sha256"),
    approvalStatus: text("approval_status").default("PENDING").notNull(),
    paymentStatus: text("payment_status").default("UNPAID").notNull(),
    comments: text("comments"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_vendor_invoices_vendor_due").on(table.vendorId, table.dueDate),
    index("idx_vendor_invoices_approval_status").on(table.approvalStatus, table.paymentStatus),
  ],
);

export const vendorPayments = pgTable(
  "vendor_payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    paymentReference: text("payment_reference").notNull().unique(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    vendorId: uuid("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "restrict" }),
    candidateId: uuid("candidate_id").references(() => candidates.id, { onDelete: "restrict" }),
    accountId: uuid("account_id").references(() => accounts.id, { onDelete: "restrict" }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "restrict" }),
    assignmentId: uuid("assignment_id").references(() => submissions.id, { onDelete: "restrict" }),
    invoiceId: uuid("invoice_id").references(() => vendorInvoices.id, { onDelete: "restrict" }),
    agreementId: uuid("agreement_id").references(() => vendorAgreements.id, {
      onDelete: "restrict",
    }),
    timesheetId: uuid("timesheet_id").references(() => timesheets.id, { onDelete: "restrict" }),
    description: text("description").notNull(),
    servicePeriodStart: date("service_period_start"),
    servicePeriodEnd: date("service_period_end"),
    subtotalAmount: numeric("subtotal_amount", { precision: 14, scale: 2 }).notNull(),
    taxAmount: numeric("tax_amount", { precision: 14, scale: 2 }).default("0.00").notNull(),
    totalAmount: numeric("total_amount", { precision: 14, scale: 2 }).notNull(),
    amountPaid: numeric("amount_paid", { precision: 14, scale: 2 }).default("0.00").notNull(),
    currency: char("currency", { length: 3 }).default("INR").notNull(),
    termsSnapshotType: text("terms_snapshot_type").notNull(),
    termsSnapshotDays: integer("terms_snapshot_days").notNull(),
    termsSnapshotBasis: text("terms_snapshot_basis").notNull(),
    dueDate: date("due_date").notNull(),
    dueDateOverrideReason: text("due_date_override_reason"),
    dueDateOverriddenBy: uuid("due_date_overridden_by").references(() => users.id, {
      onDelete: "set null",
    }),
    dueDateOverriddenAt: timestamp("due_date_overridden_at", { withTimezone: true }),
    status: text("status").default("DRAFT").notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    notes: text("notes"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_vendor_payments_vendor_status").on(table.vendorId, table.status, table.dueDate),
    index("idx_vendor_payments_due_status").on(table.dueDate, table.status),
    index("idx_vendor_payments_account_status").on(table.accountId, table.status),
  ],
);

export const vendorPaymentTransactions = pgTable(
  "vendor_payment_transactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => vendorPayments.id, { onDelete: "restrict" }),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    currency: char("currency", { length: 3 }).default("INR").notNull(),
    paymentDate: date("payment_date").notNull(),
    transactionReference: text("transaction_reference").notNull(),
    notes: text("notes"),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_vendor_payment_tx_payment_date").on(table.paymentId, table.paymentDate)],
);

export const vendorPaymentEvents = pgTable(
  "vendor_payment_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => vendorPayments.id, { onDelete: "restrict" }),
    eventType: text("event_type").notNull(),
    reminderOffsetDays: integer("reminder_offset_days"),
    recipientType: text("recipient_type"),
    recipientUserId: uuid("recipient_user_id").references(() => users.id, { onDelete: "set null" }),
    messageSummary: text("message_summary").notNull(),
    acknowledgedBy: uuid("acknowledged_by").references(() => users.id, { onDelete: "set null" }),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    automationRunId: uuid("automation_run_id").references(() => automationRuns.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_vendor_payment_events_payment_created").on(table.paymentId, table.createdAt),
    index("idx_vendor_payment_events_type_created").on(table.eventType, table.createdAt),
  ],
);

/**
 * Phase D6: Intelligent Job Alerts & Human-Reviewed Requirement Intake.
 */
export const jobRequirementVersions = pgTable(
  "job_requirement_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "restrict" }),
    versionNumber: integer("version_number").notNull(),
    requirementFingerprint: text("requirement_fingerprint").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    changeSummary: text("change_summary"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_job_req_versions_job_fp").on(table.jobId, table.requirementFingerprint)],
);

export const jobRequirementEvaluations = pgTable(
  "job_requirement_evaluations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "restrict" }),
    requirementVersionId: uuid("requirement_version_id")
      .notNull()
      .unique()
      .references(() => jobRequirementVersions.id, { onDelete: "restrict" }),
    status: text("status").default("COMPLETED").notNull(),
    alertsCreated: integer("alerts_created").default(0).notNull(),
    unassignedEscalations: integer("unassigned_escalations").default(0).notNull(),
    automationRunId: uuid("automation_run_id").references(() => automationRuns.id, {
      onDelete: "set null",
    }),
    evaluatedAt: timestamp("evaluated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_job_req_evals_job_evaluated").on(table.jobId, table.evaluatedAt)],
);

export const jobRequirementAlerts = pgTable(
  "job_requirement_alerts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "restrict" }),
    requirementVersionId: uuid("requirement_version_id")
      .notNull()
      .references(() => jobRequirementVersions.id, { onDelete: "restrict" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidates.id, { onDelete: "restrict" }),
    recipientUserId: uuid("recipient_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    overallScore: numeric("overall_score", { precision: 5, scale: 2 }).notNull(),
    evaluabilityCoverage: numeric("evaluability_coverage", { precision: 5, scale: 2 }).notNull(),
    confidenceLevel: text("confidence_level").notNull(),
    matchedSkills: text("matched_skills").array().default([]).notNull(),
    missingSkills: text("missing_skills").array().default([]).notNull(),
    explanationSummary: text("explanation_summary").notNull(),
    status: text("status").default("SENT_IN_APP").notNull(),
    dismissReason: text("dismiss_reason"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    notificationId: uuid("notification_id").references(() => notifications.id, {
      onDelete: "set null",
    }),
    automationRunId: uuid("automation_run_id").references(() => automationRuns.id, {
      onDelete: "set null",
    }),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_job_req_alerts_recipient_status").on(
      table.recipientUserId,
      table.status,
      table.createdAt,
    ),
    index("idx_job_req_alerts_job_version").on(table.jobId, table.requirementVersionId),
  ],
);

export const jobRequirementIntakes = pgTable(
  "job_requirement_intakes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceType: text("source_type").notNull(),
    sourceMessageId: text("source_message_id").unique(),
    senderEmail: text("sender_email"),
    accountId: uuid("account_id").references(() => accounts.id, { onDelete: "restrict" }),
    rawText: text("raw_text").notNull(),
    extractedTitle: text("extracted_title").notNull(),
    extractedSkills: text("extracted_skills").array().default([]).notNull(),
    extractedLocation: text("extracted_location"),
    extractedMinExp: numeric("extracted_min_exp", { precision: 4, scale: 1 }),
    extractedMaxExp: numeric("extracted_max_exp", { precision: 4, scale: 1 }),
    extractedWorkMode: text("extracted_work_mode"),
    extractedEmploymentType: text("extracted_employment_type"),
    intakeFingerprint: text("intake_fingerprint").notNull(),
    duplicateOfJobId: uuid("duplicate_of_job_id").references(() => jobs.id, {
      onDelete: "set null",
    }),
    status: text("status").default("PENDING_REVIEW").notNull(),
    reviewNotes: text("review_notes"),
    submittedBy: uuid("submitted_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdJobId: uuid("created_job_id").references(() => jobs.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_job_req_intakes_status_created").on(table.status, table.createdAt),
    index("idx_job_req_intakes_account_status").on(table.accountId, table.status),
    index("idx_job_req_intakes_fingerprint").on(table.intakeFingerprint),
  ],
);

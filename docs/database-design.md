# Database Design Documentation — Succor TalentHub

## 1. Engine & Extension Strategy

- **Database:** Google Cloud SQL for PostgreSQL 16 (region **`asia-south1`**; development target identifier **`cloudsql_dev`**). **No Firestore** is used.
- **Source of Truth:** PostgreSQL is the sole authoritative store for internal users, roles, permissions, candidate records, resume attribution, audit logs, and all business data. Firebase Authentication provides identity (`identity_uid`) only.
- **Extensions (pre-installed by admin/`cloudsqlsuperuser` on managed Cloud SQL):**
  - `pgcrypto` — `gen_random_uuid()` for UUID primary keys.
  - `vector` (`pgvector`) — vector columns and HNSW similarity indexes for semantic search.
  - `citext` — case-insensitive exact lookups on emails and normalized identifiers.
  - `pg_trgm` — fast partial/fuzzy text matching for candidate names, skills, and job titles.
- **ORM & Migrations:** **Drizzle ORM** + **Drizzle Kit** generating reviewed, version-controlled SQL migrations in `db/migrations/`.
- **Single Source of Truth:** All schema changes live as versioned SQL migrations in `db/migrations/`. Every generated SQL file must be reviewed before committing. No runtime auto-sync or automatic production schema migrations during application startup.
- **Timestamps:** All timestamps use `TIMESTAMPTZ` in UTC.
- **Soft Deletes:** Core business entities (`candidates`, `jobs`, `accounts`, `users`) use `deleted_at TIMESTAMPTZ NULL` rather than hard deletes to preserve auditability and pipeline history. Permanent deletion requires elevated permissions and audit logging.

---

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    users ||--o{ user_roles : has
    roles ||--o{ user_roles : assigned_to
    users ||--o{ oauth_connections : owns
    users ||--o{ resume_versions : uploads
    users ||--o{ audit_logs : performs

    candidates ||--o{ resume_versions : has_versions
    candidates ||--o{ candidate_skills : tagged_with
    skills ||--o{ candidate_skills : referenced_by
    candidates ||--o{ candidate_notes : has_notes
    candidates ||--o{ submissions : submitted_in
    resume_versions ||--o| candidate_embeddings : embedded_as
    resume_versions ||--o{ resume_events : logs

    accounts ||--o{ account_contacts : has_contacts
    accounts ||--o{ jobs : opens
    jobs ||--o{ job_assignments : assigned_to
    users ||--o{ job_assignments : works_on
    jobs ||--o{ submissions : receives
    jobs ||--o| job_embeddings : embedded_as

    submissions ||--o{ interviews : schedules
    submissions ||--o| offers : results_in
    offers ||--o| onboarding_records : initiates

    email_messages }o--o| resume_versions : ingests
    oauth_connections ||--o{ email_messages : syncs
```

---

## 3. Core Table Specifications

### 3.1 Identity & RBAC

#### `users`
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `UUID` | PK, default `gen_random_uuid()` |
| `identity_uid` | `TEXT` | UNIQUE NOT NULL — Firebase Authentication UID (identity only; no Firestore profile) |
| `email` | `CITEXT` | UNIQUE NOT NULL |
| `full_name` | `TEXT` | NOT NULL |
| `department` | `TEXT` | NULL |
| `is_active` | `BOOLEAN` | NOT NULL default `true` |
| `last_login_at` | `TIMESTAMPTZ` | NULL |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | NOT NULL default `now()` |
| `deleted_at` | `TIMESTAMPTZ` | NULL |

#### `roles`
Seeded reference table with the 5 canonical roles:
- `RECRUITER`
- `MANAGER`
- `HR`
- `ACCOUNT_TEAM`
- `SUPER_ADMIN`

Columns: `id` (`SMALLSERIAL` PK), `code` (`TEXT` UNIQUE NOT NULL), `display_name` (`TEXT` NOT NULL), `description` (`TEXT`).

#### `user_roles`
Allows clean auditing and future multi-role flexibility if needed (default policy: 1 primary active role per user, enforced by service layer if desired).
- `user_id` (`UUID` FK -> `users.id`)
- `role_id` (`SMALLINT` FK -> `roles.id`)
- `assigned_by` (`UUID` FK -> `users.id`)
- `assigned_at` (`TIMESTAMPTZ` NOT NULL default `now()`)
- PK: `(user_id, role_id)`

---

### 3.2 Shared Candidate Database

#### `candidates`
Accessible to all authorized recruiters (shared talent pool).
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `UUID` | PK |
| `full_name` | `TEXT` | NOT NULL |
| `primary_email` | `CITEXT` | NULL, partial UNIQUE index `WHERE primary_email IS NOT NULL AND deleted_at IS NULL` |
| `phone_e164` | `TEXT` | NULL, indexed for duplicate detection |
| `location_city` / `location_country` | `TEXT` | NULL |
| `current_title` | `TEXT` | NULL |
| `current_company` | `TEXT` | NULL |
| `total_experience_years` | `NUMERIC(4,1)` | NULL, CHECK `>= 0` |
| `notice_period_days` | `INTEGER` | NULL, CHECK `>= 0` |
| `expected_compensation` | `NUMERIC(12,2)` | NULL (restricted by RBAC in API responses) |
| `compensation_currency` | `CHAR(3)` | NULL (e.g., `INR`, `USD`) |
| `work_authorization` | `TEXT` | NULL |
| `linkedin_url` | `TEXT` | NULL |
| `status` | `TEXT` | NOT NULL default `'ACTIVE'` (`ACTIVE`, `DO_NOT_CONTACT`, `PLACED`, `ARCHIVED`) |
| `current_resume_version_id` | `UUID` | NULL FK -> `resume_versions.id` (latest active resume) |
| `created_by` | `UUID` | NOT NULL FK -> `users.id` |
| `updated_by` | `UUID` | NOT NULL FK -> `users.id` |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | NOT NULL default `now()` |
| `deleted_at` | `TIMESTAMPTZ` | NULL |

#### `skills` & `candidate_skills`
- `skills`: `id` (`UUID` PK), `name` (`CITEXT` UNIQUE NOT NULL), `category` (`TEXT` NULL).
- `candidate_skills`: `candidate_id` FK, `skill_id` FK, `years_experience` (`NUMERIC(4,1)` NULL), `source` (`TEXT`: `PARSED`, `RECRUITER_ADDED`), `confidence` (`NUMERIC(3,2)` NULL). PK: `(candidate_id, skill_id)`.

#### `candidate_notes`
- `id` (`UUID` PK), `candidate_id` FK, `author_id` FK -> `users.id`, `visibility` (`TEXT`: `TEAM`, `HR_ONLY`, `MANAGER_ONLY`), `body` (`TEXT` NOT NULL), `created_at`, `updated_at`.

---

### 3.3 Resume Attribution, Storage & Version History

#### `resume_versions`
**Append-only version history.** Never overwrite an uploaded resume file.
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `UUID` | PK |
| `candidate_id` | `UUID` | NULL initially until linked/created during parse, FK -> `candidates.id` |
| `version_number` | `INTEGER` | NOT NULL, UNIQUE per `(candidate_id, version_number)` when `candidate_id IS NOT NULL` |
| `storage_bucket` | `TEXT` | NOT NULL |
| `storage_object_key` | `TEXT` | UNIQUE NOT NULL (e.g., `resumes/{year}/{month}/{uuid}.pdf`) |
| `original_filename` | `TEXT` | NOT NULL (sanitized for display; never used as storage path) |
| `mime_type` | `TEXT` | NOT NULL (`application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`) |
| `file_size_bytes` | `BIGINT` | NOT NULL, CHECK `> 0 AND <= 10485760` (10 MB default cap) |
| `sha256_hash` | `CHAR(64)` | NULL until upload completes; indexed for exact duplicate detection |
| `source_channel` | `TEXT` | NOT NULL (`WEB_UPLOAD`, `EMAIL_GMAIL`, `EMAIL_M365`, `BULK_IMPORT`) |
| `source_reference_id` | `TEXT` | NULL (e.g., `email_messages.id` or import batch ID) |
| `uploaded_by` | `UUID` | NOT NULL FK -> `users.id` (attribution) |
| `uploaded_at` | `TIMESTAMPTZ` | NOT NULL default `now()` |
| `parse_status` | `TEXT` | NOT NULL (`PENDING_UPLOAD`, `UPLOADED`, `PARSING`, `PROCESSED`, `FAILED`) |
| `parse_error` | `TEXT` | NULL (sanitized error code/message) |
| `parsed_text` | `TEXT` | NULL (extracted plain text for search/audit) |
| `parsed_profile` | `JSONB` | NULL (structured extraction: summary, skills, experience, education; **assistive only, requires human review**) |
| `parser_version` | `TEXT` | NULL (tracks AI model/prompt version for re-indexing) |
| `parsed_at` | `TIMESTAMPTZ` | NULL |

#### `resume_events`
Tracks every lifecycle action on a resume version for complete upload/access history.
- `id` (`UUID` PK)
- `resume_version_id` (`UUID` NOT NULL FK -> `resume_versions.id`)
- `event_type` (`TEXT` NOT NULL: `UPLOAD_INITIATED`, `UPLOAD_COMPLETED`, `PARSE_STARTED`, `PARSE_SUCCEEDED`, `PARSE_FAILED`, `LINKED_TO_CANDIDATE`, `DOWNLOAD_URL_ISSUED`, `MARKED_CURRENT`, `DUPLICATE_DETECTED`)
- `actor_id` (`UUID` NULL FK -> `users.id`; NULL for system/AI worker)
- `metadata` (`JSONB` NOT NULL default `'{}'`)
- `created_at` (`TIMESTAMPTZ` NOT NULL default `now()`)

---

### 3.4 Semantic Search (`pgvector`)

#### `candidate_embeddings`
Separated from `candidates` so wide vector blobs don't slow down standard list queries.
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `resume_version_id` | `UUID` | PK, FK -> `resume_versions.id` ON DELETE CASCADE |
| `candidate_id` | `UUID` | NOT NULL FK -> `candidates.id` |
| `provider` | `TEXT` | NOT NULL (e.g., `vertex_ai`) |
| `model_name` | `TEXT` | NOT NULL (configured via env; never hardcoded) |
| `embedding_dimensions` | `INTEGER` | NOT NULL (matches configured model output) |
| `embedding` | `vector(768)` | NOT NULL (default dimension; configurable via migration when model changes) |
| `content_hash` | `CHAR(64)` | NOT NULL (avoids recomputing identical embeddings) |
| `created_at` | `TIMESTAMPTZ` | NOT NULL default `now()` |

#### `job_embeddings`
- `job_id` (`UUID` PK, FK -> `jobs.id` ON DELETE CASCADE)
- `model_name` (`TEXT` NOT NULL)
- `embedding` (`vector(768)` NOT NULL)
- `content_hash` (`CHAR(64)` NOT NULL)
- `updated_at` (`TIMESTAMPTZ` NOT NULL default `now()`)

**Vector Indexing:**
```sql
CREATE INDEX idx_candidate_embeddings_hnsw
  ON candidate_embeddings
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

CREATE INDEX idx_job_embeddings_hnsw
  ON job_embeddings
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);
```
> Dimension note: if the selected embedding model changes (e.g., 768 -> 1536), perform a blue/green column migration (`embedding_v2`) and backfill via Cloud Tasks before dropping the old column.

---

### 3.5 Client Accounts, Jobs & Recruitment Pipeline

#### `accounts` & `account_contacts`
- `accounts`: `id`, `name`, `industry`, `website`, `status` (`ACTIVE`, `PROSPECT`, `INACTIVE`), `owner_id` FK -> `users.id`, `commercial_terms` (`JSONB` — Account Team / Super Admin scoped), `created_at`, `updated_at`, `deleted_at`.
- `account_contacts`: `id`, `account_id` FK, `full_name`, `email` (`CITEXT`), `phone`, `title`, `is_primary`, `created_at`.

#### `jobs`
- `id` (`UUID` PK)
- `job_code` (`TEXT` UNIQUE NOT NULL, e.g., `STS-2026-0042`)
- `account_id` (`UUID` FK -> `accounts.id`)
- `title` (`TEXT` NOT NULL)
- `description` (`TEXT` NOT NULL)
- `required_skills` (`TEXT[]` NOT NULL default `'{}'`)
- `min_experience_years` / `max_experience_years` (`NUMERIC(4,1)`)
- `location` (`TEXT`), `work_mode` (`TEXT`: `ONSITE`, `HYBRID`, `REMOTE`)
- `openings_count` (`INTEGER` NOT NULL default `1`)
- `bill_rate_min` / `bill_rate_max` (`NUMERIC(12,2)` — RBAC restricted)
- `currency` (`CHAR(3)`)
- `priority` (`TEXT`: `LOW`, `MEDIUM`, `HIGH`, `URGENT`)
- `status` (`TEXT`: `DRAFT`, `OPEN`, `ON_HOLD`, `FILLED`, `CLOSED`, `CANCELLED`)
- `created_by` / `updated_by` (`UUID` FK -> `users.id`)
- `created_at`, `updated_at`, `deleted_at`

#### `job_assignments`
- `(job_id, user_id)` PK, `assignment_role` (`PRIMARY`, `SUPPORT`), `assigned_by`, `assigned_at`.

#### `submissions` (Candidate ↔ Job Pipeline)
- `id` (`UUID` PK)
- `job_id` (`UUID` NOT NULL FK -> `jobs.id`)
- `candidate_id` (`UUID` NOT NULL FK -> `candidates.id`)
- `resume_version_id` (`UUID` NOT NULL FK -> `resume_versions.id` — exact snapshot submitted!)
- `submitted_by` (`UUID` NOT NULL FK -> `users.id`)
- `stage` (`TEXT` NOT NULL: `SOURCED`, `SCREENING`, `SUBMITTED_TO_CLIENT`, `INTERVIEW`, `OFFER`, `HIRED`, `REJECTED`, `WITHDRAWN`)
- `ai_match_score` (`NUMERIC(5,2)` NULL, `0.00–100.00`)
- `ai_match_summary` (`JSONB` NULL)
- `rejection_reason` (`TEXT` NULL)
- `UNIQUE (job_id, candidate_id)` (prevents duplicate submissions to same requisition)
- `created_at`, `updated_at`

#### `interviews`
- `id`, `submission_id` FK, `round_number`, `interview_type` (`PHONE`, `VIDEO`, `ONSITE`, `TECHNICAL`), `scheduled_at` (`TIMESTAMPTZ`), `duration_minutes`, `interviewer_info` (`JSONB`), `calendar_event_ref` (`TEXT`), `outcome` (`PENDING`, `PASS`, `FAIL`, `NO_SHOW`, `CANCELLED`), `feedback` (`TEXT`), `created_by`, `created_at`, `updated_at`.

---

### 3.6 HR & Workforce Management

#### `offers`
- `id`, `submission_id` (UNIQUE FK -> `submissions.id`), `candidate_id` FK, `job_id` FK, `compensation_details` (`JSONB` — HR/Super Admin scoped), `start_date` (`DATE`), `status` (`DRAFT`, `PENDING_APPROVAL`, `EXTENDED`, `ACCEPTED`, `DECLINED`, `WITHDRAWN`, `EXPIRED`), `created_by`, `approved_by`, `created_at`, `updated_at`.

#### `onboarding_records`
- `id`, `offer_id` (UNIQUE FK -> `offers.id`), `candidate_id` FK, `employee_code` (`TEXT` UNIQUE NULL), `hr_owner_id` FK -> `users.id`, `checklist` (`JSONB`), `status` (`PRE_BOARDING`, `IN_PROGRESS`, `COMPLETED`, `NO_SHOW`), `joined_at` (`DATE` NULL), `created_at`, `updated_at`.

---

### 3.7 Email Integrations (Google Workspace & Microsoft 365)

#### `oauth_connections`
- `id` (`UUID` PK)
- `user_id` (`UUID` NOT NULL FK -> `users.id`)
- `provider` (`TEXT` NOT NULL: `GOOGLE_WORKSPACE`, `MICROSOFT_365`)
- `provider_email` (`CITEXT` NOT NULL)
- `scopes` (`TEXT[]` NOT NULL)
- `encrypted_access_token` (`BYTEA` NOT NULL — Cloud KMS encrypted)
- `encrypted_refresh_token` (`BYTEA` NOT NULL — Cloud KMS encrypted)
- `kms_key_version` (`TEXT` NOT NULL)
- `token_expires_at` (`TIMESTAMPTZ` NOT NULL)
- `sync_cursor` (`TEXT` NULL — Gmail `historyId` or MS Graph `deltaLink`)
- `sync_status` (`TEXT` NOT NULL: `ACTIVE`, `REAUTH_REQUIRED`, `PAUSED`, `ERROR`)
- `last_synced_at` (`TIMESTAMPTZ` NULL)
- `UNIQUE (user_id, provider, provider_email)`

#### `email_messages`
- `id` (`UUID` PK)
- `oauth_connection_id` (`UUID` NOT NULL FK -> `oauth_connections.id`)
- `provider_message_id` (`TEXT` NOT NULL)
- `thread_id` (`TEXT` NULL)
- `direction` (`TEXT`: `INBOUND`, `OUTBOUND`)
- `from_address` (`CITEXT`), `to_addresses` (`TEXT[]`), `subject` (`TEXT`)
- `has_attachments` (`BOOLEAN` NOT NULL default `false`)
- `ingested_resume_version_id` (`UUID` NULL FK -> `resume_versions.id`)
- `received_at` (`TIMESTAMPTZ` NOT NULL)
- `UNIQUE (oauth_connection_id, provider_message_id)` (idempotency key for sync workers)

---

### 3.8 Append-Only Audit Log

#### `audit_logs`
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `UUID` | PK |
| `occurred_at` | `TIMESTAMPTZ` | NOT NULL default `now()` |
| `actor_id` | `UUID` | NULL FK -> `users.id` (NULL for system/scheduler actions) |
| `actor_role` | `TEXT` | NULL (snapshot of role at time of action) |
| `action` | `TEXT` | NOT NULL (e.g., `CANDIDATE_CREATED`, `RESUME_DOWNLOADED`, `USER_ROLE_CHANGED`) |
| `entity_type` | `TEXT` | NOT NULL (e.g., `candidate`, `resume_version`, `job`, `user`, `offer`) |
| `entity_id` | `UUID` | NULL |
| `request_id` | `TEXT` | NOT NULL (correlates with Cloud Logging trace) |
| `ip_address` | `INET` | NULL |
| `user_agent` | `TEXT` | NULL |
| `changes` | `JSONB` | NULL (redacted before/after diff — **never** include secrets, tokens, or raw resume bytes) |

**Immutability:** Application runtime DB role receives `INSERT, SELECT` on `audit_logs` only — `UPDATE` and `DELETE` are revoked at the PostgreSQL privilege level. Consider monthly range partitioning by `occurred_at` when volume grows.

---

## 4. Key Indexing Strategy

- `candidates`: trigram GIN on `full_name`, partial unique on `primary_email`, B-tree on `(status, updated_at DESC) WHERE deleted_at IS NULL`, B-tree on `phone_e164`.
- `resume_versions`: B-tree on `(candidate_id, version_number DESC)`, B-tree on `uploaded_by, uploaded_at DESC`, B-tree on `sha256_hash`, B-tree on `parse_status` (partial index for pending/failed rows).
- `candidate_embeddings` / `job_embeddings`: HNSW cosine index (`vector_cosine_ops`).
- `submissions`: B-tree on `(job_id, stage)`, B-tree on `(candidate_id, created_at DESC)`.
- `audit_logs`: B-tree on `(entity_type, entity_id, occurred_at DESC)`, B-tree on `(actor_id, occurred_at DESC)`, B-tree on `occurred_at DESC`.
- `email_messages`: unique `(oauth_connection_id, provider_message_id)`, B-tree on `received_at DESC`.

---

## 5. Migration Rules

1. Every schema change is defined in Drizzle schema and generated into `db/migrations/` via Drizzle Kit (baseline journal `meta/_journal.json` v7 + `meta/0000_snapshot.json` for `0000_phase1_smoke.sql`), then manually reviewed before commit.
2. Never edit an already-applied migration; create a compensating forward migration instead.
3. For every migration, document or test a safe rollback strategy (e.g., `db/migrations/down/` or verified compensating SQL) in an **isolated local** development DB before `cloudsql_dev`, staging, or production.
4. Destructive changes (dropping/renaming columns) follow **expand-and-contract**: add new column -> backfill -> deploy code -> drop old column in a subsequent migration.
5. Migrations run via `db/scripts/migrate.mjs` using a dedicated **`talenthub_migrator`** role (with session-level `pg_advisory_lock` over a direct connection / Auth Proxy, never transaction-mode PgBouncer) **before** rolling out new traffic — never inside Next.js app startup.
6. Seed files in `db/seeds/` are strictly for reference tables (`roles`) vs local/dev sample data (`dev-only/` subfolder) so mock data never enters production.
7. Backup, PITR, and disaster recovery procedures are documented in [operations-and-deployment.md](operations-and-deployment.md).

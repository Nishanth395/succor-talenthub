# Local Development Guide — Succor TalentHub

## Prerequisites

- Node.js >= 22 (detected: `v24.14.0`) & npm >= 10 (detected: `11.9.0`)
- Python >= 3.13 (detected: `3.13.5`)
- Docker Desktop (for local PostgreSQL 16 + `pgvector`)

---

## 1. Environment Configuration

Copy the template file and populate local-only values (never commit `.env*` files):

```bash
cp .env.example apps/web/.env.local
cp .env.example services/ai/.env
```

Key configuration notes:
- **Approved architecture:** Firebase Auth (identity only) + Cloud SQL PostgreSQL 16 (`asia-south1`, dev target `cloudsql_dev`) + private Cloud Storage. **No Firestore.**
- Current Phase 1 `.env.example` / `env.ts` still use `IDENTITY_PLATFORM_*` variable names; Phase 2 will align them with Firebase Auth naming (`NEXT_PUBLIC_FIREBASE_*`, `FIREBASE_PROJECT_ID`) and add `DB_TARGET=cloudsql_dev` + Unix socket URI support. See [operations-and-deployment.md](operations-and-deployment.md) for the full env/secrets matrix.
- `LOG_LEVEL` accepts case-insensitive values (`INFO` / `info`, `DEBUG` / `debug`, etc.).
- `AI_LLM_MODEL` defaults to `gemini-3.8-flash` (proposed; verify availability, billing, quotas, and data residency in `asia-south1`).
- `AI_EMBEDDING_MODEL` has no hardcoded default — set explicitly after verification.
- `AI_ALLOWED_INVOKERS` MUST list authorized service account emails whenever OIDC auth is enabled (empty allowlist fails closed).
- `AI_ALLOW_DOCUMENT_PROCESSING` stays `false` until compliance checks are signed off.

---

## 2. Install Dependencies

```bash
# Monorepo root (installs apps/web + Prettier tooling and generates package-lock.json)
npm install
# Commit the generated package-lock.json — Docker builds and CI require it for `npm ci`.

# FastAPI AI service (recommended inside a virtualenv)
cd services/ai
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -e ".[dev]"
```

---

## 3. Database Connection: Local Offline vs Managed `cloudsql_dev` (`asia-south1`)

- **Approved development database target:** managed Cloud SQL PostgreSQL 16 (`cloudsql_dev`, `asia-south1`) accessed locally via **Cloud SQL Auth Proxy** (`cloud-sql-proxy <PROJECT>:asia-south1:<INSTANCE> --port 5432`).
- **Do not** run `npm run db:rollback:test` on shared `cloudsql_dev`, `staging`, or `production` databases — run rollback tests only against an isolated local Docker database (`docker compose up -d postgres`).
- See [operations-and-deployment.md](operations-and-deployment.md) for `talenthub_migrator` vs `talenthub_app` roles, pre-installed extensions, backups, and recovery procedures.

### Local Isolated Postgres (Offline Testing Only)

```bash
# Start local Postgres 16 with pgvector on 127.0.0.1:5432
docker compose up -d postgres

# Export DATABASE_URL in your shell (PowerShell example)
$env:DATABASE_URL="postgresql://talenthub_app:local_dev_only_change_me@127.0.0.1:5432/talenthub"

# Verify Drizzle journal & baseline snapshot consistency
npm run db:check

# Verify apply -> rollback -> reapply inside a rolled-back transaction (DB unchanged)
npm run db:rollback:test

# Apply pending migrations explicitly (protected by PostgreSQL advisory lock)
npm run db:migrate
npm run db:status

# Verify rollback -> reapply when the migration is already applied
npm run db:rollback:test
```

See [db/migrations/README.md](../db/migrations/README.md) for custom SQL migration workflow (`drizzle-kit generate --custom`).

---

## 4. Run Services

```bash
# Next.js modular monolith (http://localhost:3000)
npm run dev
# Health: http://localhost:3000/api/healthz
# DB Readiness: http://localhost:3000/api/healthz?check=db

# FastAPI AI service (http://localhost:8000)
cd services/ai
uvicorn app.main:app --reload --port 8000
# Health: http://localhost:8000/healthz
```

---

## 5. Quality Checks & Tests

```bash
# Individual suites (same commands CI runs)
npm run check:web   # format:check + lint + typecheck + test + build
npm run check:ai    # ruff check + ruff format --check + mypy (strict) + pytest

# Full repository verification
npm run check:all
```

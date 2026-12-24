# Local Development Guide — Succor TalentHub

## Prerequisites

- Node.js >= 22 (detected: `v24.14.0`) & npm >= 10 (detected: `11.9.0`)
- Python >= 3.11 (detected: `3.13.5`)
- Docker Desktop (for local PostgreSQL 16 + `pgvector`)

---

## 1. Environment Configuration

Copy the template file and populate local-only values (never commit `.env*` files):

```bash
cp .env.example apps/web/.env.local
cp .env.example services/ai/.env
```

Key AI configuration notes:
- `AI_LLM_MODEL` defaults to `gemini-3.8-flash` (proposed; verify availability, billing, quotas, and data residency in `asia-south1`).
- `AI_EMBEDDING_MODEL` has no hardcoded default — set explicitly after verification.
- `AI_ALLOW_DOCUMENT_PROCESSING` stays `false` until compliance checks are signed off.

---

## 2. Install Dependencies

```bash
# Monorepo root (installs apps/web + Prettier tooling)
npm install

# FastAPI AI service (recommended inside a virtualenv)
cd services/ai
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -e ".[dev]"
```

---

## 3. Local PostgreSQL 16 + `pgvector`

```bash
# Start local Postgres 16 with pgvector on 127.0.0.1:5432
docker compose up -d postgres

# Export DATABASE_URL in your shell (PowerShell example)
$env:DATABASE_URL="postgresql://talenthub_app:local_dev_only_change_me@127.0.0.1:5432/talenthub"

# Verify migration apply & rollback safety (dev-only)
npm run db:rollback:test

# Apply pending migrations explicitly
npm run db:migrate
npm run db:status
```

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
# Web checks
npm run format:check
npm run lint
npm run typecheck
npm run test
npm run build

# AI service checks
npm run ai:lint
npm run ai:format:check
npm run ai:typecheck
npm run ai:test
```

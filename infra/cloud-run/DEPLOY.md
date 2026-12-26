# Succor TalentHub — Phase 9 Production Deployment Runbook (`asia-south1`)

> **Important:** Do **not** provision or deploy paid cloud resources without explicit approval.
> All runtime secrets live in **Secret Manager** — never commit credentials or `.env.local`.

## 1. Rotate Database Passwords & Store in Secret Manager
Rotate `postgres`, `talenthub_migrator`, and `talenthub_app` to unique 20+ character random passwords, then store the Cloud SQL Unix socket URLs in Secret Manager:

```bash
gcloud services enable \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  cloudbuild.googleapis.com \
  secretmanager.googleapis.com \
  cloudtasks.googleapis.com \
  cloudscheduler.googleapis.com \
  iamcredentials.googleapis.com \
  --project=succor-talenthub

# Store runtime URL (least-privilege talenthub_app)
printf '%s' 'postgresql://talenthub_app:<NEW_APP_PASSWORD>@/talenthub_dev?host=/cloudsql/succor-talenthub:asia-south1:succor-talenthub-dev' \
  | gcloud secrets create talenthub-dev-database-url --data-file=- --project=succor-talenthub
```

## 2. Artifact Registry & Least-Privilege Service Accounts
```bash
gcloud artifacts repositories create talenthub \
  --repository-format=docker \
  --location=asia-south1 \
  --project=succor-talenthub

gcloud iam service-accounts create talenthub-web --display-name="TalentHub Web Runtime" --project=succor-talenthub
gcloud iam service-accounts create talenthub-ai --display-name="TalentHub AI Runtime" --project=succor-talenthub

# Cloud SQL Client
for SA in talenthub-web talenthub-ai; do
  gcloud projects add-iam-policy-binding succor-talenthub \
    --member="serviceAccount:${SA}@succor-talenthub.iam.gserviceaccount.com" \
    --role="roles/cloudsql.client"
done

# Secret Manager access (runtime DB URL only)
for SA in talenthub-web talenthub-ai; do
  gcloud secrets add-iam-policy-binding talenthub-dev-database-url \
    --member="serviceAccount:${SA}@succor-talenthub.iam.gserviceaccount.com" \
    --role="roles/secretmanager.secretAccessor" \
    --project=succor-talenthub
done

# Allow talenthub-web to sign private GCS V4 URLs via keyless IAM signBlob
gcloud iam service-accounts add-iam-policy-binding \
  talenthub-storage-signer@succor-talenthub.iam.gserviceaccount.com \
  --member="serviceAccount:talenthub-web@succor-talenthub.iam.gserviceaccount.com" \
  --role="roles/iam.serviceAccountTokenCreator" \
  --project=succor-talenthub
```

## 3. Cloud Tasks Queue (Background Processing)
```bash
gcloud tasks queues create resume-processing-queue \
  --location=asia-south1 \
  --max-attempts=5 \
  --min-backoff=10s \
  --max-backoff=300s \
  --project=succor-talenthub
```

## 4. Build Images with Cloud Build
```bash
gcloud builds submit \
  --config=cloudbuild.yaml \
  --project=succor-talenthub \
  --substitutions="_NEXT_PUBLIC_FIREBASE_API_KEY=<KEY>,_NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=<SENDER>,_NEXT_PUBLIC_FIREBASE_APP_ID=<APP_ID>"
```

## 5. Deploy Services to Cloud Run
Deploy `talenthub-ai` **privately** first (`--no-allow-unauthenticated`), then grant `talenthub-web` `roles/run.invoker`, then deploy `talenthub-web`:

```bash
gcloud run services replace infra/cloud-run/service-ai.yaml --region=asia-south1 --project=succor-talenthub
gcloud run services add-iam-policy-binding talenthub-ai \
  --region=asia-south1 \
  --member="serviceAccount:talenthub-web@succor-talenthub.iam.gserviceaccount.com" \
  --role="roles/run.invoker" \
  --project=succor-talenthub

gcloud run services replace infra/cloud-run/service-web.yaml --region=asia-south1 --project=succor-talenthub
```

## 6. Post-Deploy Origins & Launch Checklist
- Add the live `talenthub-web` Cloud Run URL to **Firebase Authentication → Settings → Authorized domains**.
- Add the live `talenthub-web` origin to the private GCS bucket CORS policy (`PUT`, `Content-Type`, `x-goog-content-length-range`).
- Verify `GET <WEB_URL>/api/healthz?check=db` returns `200`.
- Verify `GET <AI_URL>/v1/meta/providers` rejects unauthenticated requests (`401`/`403`).
- Verify `audit_logs` and `pipeline_events` reject `UPDATE`/`DELETE` from `talenthub_app`.
- Confirm Cloud SQL automated daily backups & PITR are enabled.
- Keep `AI_ALLOW_DOCUMENT_PROCESSING=false` until Vertex AI regional availability, quotas, billing, and data residency in `asia-south1` are formally approved.

# AUPV Production Rollout, Recovery, and Storage Architecture Guide

> **IMPORTANT OPERATIONAL SAFETY NOTICE**  
> This document specifies deployment, operational verification, and emergency recovery procedures for the AUPV platform.  
> **Never connect to, query, or modify production databases without explicit operator authorization.**  
> **Never run destructive commands, downgrade migrations in-place, or expose private storage buckets.**

---

## 1. Core Safety Principles & Zero-Publicity Invariant

1. **The Zero-Publicity Invariant:**  
   Under **NO** circumstances may the `videos` storage bucket ever be toggled to `public = true`, nor may any broad public-read policy (`USING (bucket_id = 'videos')`) ever be restored in production.  
   - Private videos must fail closed: if signed URL generation fails or permissions cannot be verified, the media player must deny playback. It must **never** fail open to public accessibility.
   - Any recovery, rollback, or repair procedure that attempts to make the bucket public is strictly prohibited.

2. **Forward-Only Database Changes:**  
   Production database migrations are forward-only. If a schema bug, function defect, or policy error is discovered, deploy a targeted forward-only migration (e.g. `CREATE OR REPLACE FUNCTION`, `DROP POLICY ... CREATE POLICY`) rather than executing reverse SQL drops that could discard live user data.

3. **Application Decoupling:**  
   Database migrations (002–017) are backward-compatible with legacy public URLs. If an application defect occurs post-release, roll back the frontend SPA deployment (via hosting git commit redeploy) without reverting the database schema.

---

## 2. Preflight Inventory & Target Database Audit

Before applying any schema changes or deploying services, an authorized operator must execute the read-only inventory audit script:
- **Script Path:** `supabase/preflight_inventory.sql`
- **Execution Mode:** Encapsulated in `BEGIN READ ONLY; ... ROLLBACK;`. 100% non-destructive.

### Key Audit Metrics & Gate Criteria

| Preflight Metric | Target Safe Value | Risk If Violated |
|---|---|---|
| `has_migrations_table` | `t` (or `f` if fresh) | If `f`, migration table will be created by Supabase CLI. |
| `applied_migration_count` | Expected baseline | Determines starting migration file (e.g. 001 vs 002 vs 017). |
| `is_public` (videos bucket) | `f` (or `t` if pre-005) | Migration 005 will set `public = false`. Frontend must support signed URLs. |
| `ambiguous_url_count` | `0` | Ambiguous URLs (with `%`, `?`, `#`, `\`, dot segments) will cause locks and exceptions during storage cleanup. |
| `private_blocking_migration_005` | `0` | **Hard Blocker:** Migration 005 will immediately abort with `RAISE EXCEPTION` if any private video lacks an owned `storage:videos/<user_id>/` path. |
| **Section 6 Blocker Rows** | **0 rows** | Any row returned must be resolved prior to applying Migration 005. |

---

## 3. Verified Backup & Recovery Procedures (Supabase CLI v3.2.0)

Local CLI verification confirmed that `.aupv-local/supabase` is running **Supabase CLI version 3.2.0**.

### Backup Commands (Verified against CLI v3.2.0)

> [!NOTE]
> In Supabase CLI v3.2.0, the target remote database flag is `--remote=<ref|branch|url>` (or bare `--remote` when linked via `supabase link`). The legacy `--project-ref` flag has been superseded.

```bash
# 1. Export schema snapshot (excludes internal platform schemas)
supabase db dump --remote=<PROJECT_REF> -f aupv_prod_backup_schema.sql

# 2. Export full data snapshot (roles, public tables, auth, storage metadata)
# Note: uses --data-only, which includes replica identity replication directives
supabase db dump --remote=<PROJECT_REF> --data-only -f aupv_prod_backup_data.sql

# 3. Export database roles and grants
supabase db dump --remote=<PROJECT_REF> --role-only -f aupv_prod_backup_roles.sql
```

### Physical Storage Object Backup (S3 / API)

Because Migration 005 privatizes the `videos` bucket and Migration 012 manages deletion through database queues, synchronize physical binary objects to cold backup before starting:

```bash
# Using AWS CLI with Supabase S3 Protocol Access Keys
# Keys located in: Supabase Dashboard -> Project Settings -> Storage -> S3 Access Keys
aws s3 sync s3://videos ./storage_backup_videos \
  --endpoint-url https://<PROJECT_REF>.supabase.co/storage/v1/s3 \
  --region <PROJECT_REGION>

aws s3 sync s3://avatars ./storage_backup_avatars \
  --endpoint-url https://<PROJECT_REF>.supabase.co/storage/v1/s3 \
  --region <PROJECT_REGION>
```

### Restoration Protocol (No `supabase db restore`)

> [!WARNING]
> Supabase CLI v3.2.0 **does not have a `db restore` command**. Database restorations must be conducted via direct `psql` connection or the Supabase Dashboard.

1. **Data Restoration via `psql`:**  
   Data dumps generated with `--data-only` begin with `SET session_replication_role = replica;` to disable trigger execution during insertion. This requires connecting directly to the database port (`5432`), not the transaction pooler (`6543`):
   ```bash
   psql "postgresql://postgres:[PASSWORD]@db.[PROJECT_REF].supabase.co:5432/postgres" \
     -X -v ON_ERROR_STOP=1 -f aupv_prod_backup_data.sql
   ```

2. **Point-in-Time Recovery (PITR):**  
   For production disaster recovery, use Supabase Point-in-Time Recovery (PITR) in the Supabase Dashboard: **Database** → **Backups** → **Point in time**. Restore to a *new* cloned instance, verify table and storage integrity, and redirect application traffic.

---

## 4. Secure Forward-Only Rollback & Recovery Architecture

If a critical incident or blocking defect is encountered during or after rollout:

```mermaid
flowchart TD
    Incident["Production Incident Detected"] --> Identify{"Defect Type"}
    Identify -->|Frontend Regression| RollbackFE["Roll Back Frontend Deployment (Git redeploy)"]
    Identify -->|Schema/Trigger Defect| ForwardPatch["Deploy Forward-Only Migration Patch"]
    Identify -->|Storage Deletion Issue| PauseWorker["Pause Storage Cleanup Worker"]
    Identify -->|Catastrophic Data Loss| RestorePITR["Restore to New Staging Clone via PITR"]
    RollbackFE --> Verify["Verify Video Privacy Preserved"]
    ForwardPatch --> Verify
    PauseWorker --> Verify
    RestorePITR --> Verify
```

### Emergency Scenarios & Action Plans

1. **Scenario A: Frontend Broken, Database Migrations Complete**  
   - **Action:** Re-deploy previous stable frontend build on Vercel / Netlify / Cloudflare Pages.
   - **Reason:** Migrations 002–017 are backward-compatible with legacy public URLs and older API clients.
   - **Database Action:** None required. Do not revert database migrations.

2. **Scenario B: Storage Cleanup Worker Deleting Erroneous Objects**  
   - **Action:** Immediately pause the cleanup scheduler / worker.
   - **Emergency Database Action:**
     ```sql
     -- Pause all in-flight and pending cleanup jobs safely
     UPDATE public.aupv_storage_cleanup_jobs 
     SET status = 'pending', claimed_at = NULL 
     WHERE status = 'processing';
     ```
   - **Investigation:** Inspect `aupv_storage_cleanup_jobs` and `aupv_storage_cleanup_history`. Physical objects can be restored from the S3 cold backup.

3. **Scenario C: Private Video Playback Failures (403 / Expiry)**  
   - **Prohibited Action:** DO NOT run `UPDATE storage.buckets SET public = true`.
   - **Action:** Check Supabase Auth token expiration and verify that the user's session is valid. Ensure `storageVideoPath` accurately parses the storage identifier. If an RLS policy defect exists, deploy a forward migration modifying only the `storage.objects` SELECT policy:
     ```sql
     -- Forward patch only: ensures authenticated owners and authorized viewers can read
     CREATE OR REPLACE POLICY "videos_select_policy_patch" ON storage.objects
     FOR SELECT TO anon, authenticated
     USING (
       bucket_id = 'videos' AND (
         -- Allow authenticated owner
         (storage.foldername(name))[1] = auth.uid()::text
         -- Or video is public/unlisted
         OR EXISTS (
           SELECT 1 FROM public.videos v
           WHERE v.video_url = 'storage:videos/' || storage.objects.name
             AND v.visibility IN ('public', 'unlisted')
         )
       )
     );
     ```

---

## 5. Storage Cleanup Edge Function Scheduler Architecture

### Verification of Actual Supabase Configuration
Inspection of `supabase/config.toml` confirms:
```toml
[functions.video-storage-cleanup]
verify_jwt = true
```
- **CLI Limitation:** Supabase CLI and hosted Supabase Edge Functions **do not support native function scheduling directives in `config.toml`**.
- **Edge Function Implementation (`video-storage-cleanup/index.ts`):**
  - Requires HTTP `POST`.
  - Requires `Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>`.
  - Claims and processes batches of up to 20 jobs from `aupv_storage_cleanup_jobs`.
  - Calls `aupv_claim_storage_cleanup`, removes objects via Storage API, and calls `aupv_finish_storage_cleanup`.

### Supported Deployment & Scheduling Options

#### Option A: Supabase Vault (`vault.decrypted_secrets`) + `pg_net` + `pg_cron` (Database-Level)
*Best for self-contained Supabase infrastructure without external workers.*

1. **Store Secrets in Supabase Vault:**  
   In Supabase Dashboard → **Project Settings** → **Vault**, create:
   - `storage_cleanup_key`: Value of `SUPABASE_SERVICE_ROLE_KEY`.
   - `edge_functions_url`: `https://<PROJECT_REF>.supabase.co/functions/v1`.

2. **Create Secure Invoker Function in PostgreSQL:**
   ```sql
   CREATE OR REPLACE FUNCTION public.aupv_invoke_storage_cleanup()
   RETURNS void
   LANGUAGE plpgsql
   SECURITY DEFINER
   SET search_path = extensions, vault, public
   AS $$
   DECLARE
     v_secret text;
     v_url text;
   BEGIN
     SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'storage_cleanup_key' LIMIT 1;
     SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'edge_functions_url' LIMIT 1;
     
     IF v_secret IS NULL OR v_url IS NULL THEN
       RAISE WARNING 'AUPV: Storage cleanup secrets not configured in Vault';
       RETURN;
     END IF;

     PERFORM net.http_post(
       url := v_url || '/video-storage-cleanup',
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'Authorization', 'Bearer ' || v_secret
       ),
       body := '{}'::jsonb
     );
   END;
   $$;
   REVOKE ALL ON FUNCTION public.aupv_invoke_storage_cleanup() FROM PUBLIC, anon, authenticated;
   ```

3. **Schedule Cron Job via `pg_cron`:**
   ```sql
   -- Schedule every 10 minutes
   SELECT cron.schedule('aupv-storage-cleanup-cron', '*/10 * * * *', 'SELECT public.aupv_invoke_storage_cleanup();');
   ```

#### Option B: External Cron Worker (GitHub Actions / Cloudflare Worker / AWS Lambda)
*Recommended for enterprise reliability and independent alerting.*

Configure a recurring workflow (e.g. GitHub Action scheduled every 10 minutes):
```yaml
name: AUPV Storage Cleanup Worker
on:
  schedule:
    - cron: '*/10 * * * *'
  workflow_dispatch:

jobs:
  cleanup:
    runs-on: ubuntu-latest
    steps:
      - name: Trigger Cleanup
        run: |
          curl -s -X POST https://${{ secrets.SUPABASE_PROJECT_REF }}.supabase.co/functions/v1/video-storage-cleanup \
            -H "Authorization: Bearer ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}" \
            -H "Content-Type: application/json" \
            -d '{}'
```

---

## 6. Migration 001–017 Compatibility & Risk Analysis

| Migration | Primary Action | Production Compatibility Risk & Resolution |
|---|---|---|
| **001** `aupv_schema.sql` | Core schema, initial buckets (`videos`, `avatars` public). | Base migration. Uses `IF NOT EXISTS` on relations. |
| **002** `aupv_security_fixes.sql` | RLS hardening, `visibility`, `tags`, `search_vector`, `notifications`, `watch_history`, `video_reports`, `view_events`. | Requires `pgcrypto`. Trigger `sync_boost_count` maintains counters. Safe forward-additive. |
| **003** `aupv_hardening.sql` | Introduces `public.aupv_is_admin()` and trigger `aupv_guard_profile_role`. | Blocks API callers from setting `role = 'admin'` or `'moderator'`. Admin bootstrap must be done via SQL. |
| **004** `aupv_view_overload.sql` | Adds 2-argument `increment_view_count(uuid, text)`. | Fully backward-compatible overload. |
| **005** `aupv_private_storage.sql` | **CRITICAL:** `storage.buckets SET public = false WHERE id = 'videos'`. Restricts `storage.objects` SELECT. Adds trigger `aupv_guard_private_video`. | **Risk:** Aborts if any private video lacks an owned `storage:videos/<user_id>/` path. Preflight SQL verifies 0 blocking rows. Frontend `SecureVideo` signed URLs must be deployed. |
| **006** `aupv_video_related_privacy.sql` | Comments, boosts, downvotes, and collection items hidden for private videos from non-owners. | Enforces relational privacy. Safe. |
| **007** `aupv_pgcrypto_search_path.sql` | Explicit `extensions` search path on `pgcrypto` functions. | Hardens against search_path injection. Safe. |
| **008** `aupv_profile_relationships.sql` | Computed profile relationships for PostgREST embedding. | Requires `NOTIFY pgrst, 'reload schema';` post-migration. |
| **009** `aupv_collection_relationship.sql` | Computed collection relationships for PostgREST embedding. | Requires `NOTIFY pgrst, 'reload schema';` post-migration. |
| **010** `aupv_view_privacy.sql` | View counts on private videos restricted strictly to owners. | Fully backward-compatible. |
| **011** `aupv_public_schema_privileges.sql` | Revokes schema `CREATE` on `public` from `PUBLIC`, `anon`, and `authenticated`. | Superuser and service_role retain privileges. Safe. |
| **012** `aupv_storage_cleanup.sql` | **CRITICAL:** Creates `aupv_storage_cleanup_jobs`. Drops direct `videos_owner_delete` policy on storage objects. | **Risk:** Direct client Storage deletions cease to function; deletes must use the queue. Edge Function must be deployed. |
| **013** `aupv_view_integrity.sql` | Authenticated-only view counting (`auth.uid()`). 60 views/hour/user quota. Anonymous calls are no-ops. | Protects view count integrity against bot manipulation. |
| **014** `aupv_admin_dashboard.sql` | Moderation holds, `aupv_audit_logs`, admin RPCs (`aupv_moderate_video`, `aupv_admin_set_role`). | Adds `profiles.role`. Requires bootstrapped admin to access `/admin`. |
| **015** `aupv_storage_cleanup_tombstones.sql` | Adds `aupv_storage_cleanup_history` tombstone table. Guards against re-attaching deleted paths. | Preflight SQL checks for ambiguous legacy URLs. |
| **016** `aupv_admin_reconcile.sql` | RPC `aupv_admin_reconcile_storage_object` for orphan object cleanup. | Operator/admin-only utility. |
| **017** `aupv_moderation_view_race.sql` | Corrects row lock sequencing in `increment_view_count` to eliminate deadlocks. | Final concurrency fix. Fully verified. |

---

## 7. URL Handling, Object References, Admin Bootstrapping & SMTP Readiness

### 1. Legacy Public Video URLs & Frontend Resolution
- **Legacy URL Format:** `https://<PROJECT_URL>/storage/v1/object/public/videos/<user_id>/<filename>.mp4`
- **Modern Identifier Format:** `storage:videos/<user_id>/<filename>.mp4`
- **Frontend Resolution (`src/lib/videoStorage.ts`):**
  The `storageVideoPath(src)` utility extracts the relative object path from either format.
- **Signed URL Playback (`src/components/SecureVideo.tsx`):**
  `SecureVideo` generates 5-minute signed URLs (`URL_LIFETIME_SECONDS = 300`) and automatically renews them at 4 minutes (`RENEW_AFTER_MS = 240_000`) without interrupting playback. If authorization fails or access is revoked, it clears playback and displays an "unavailable" state.

### 2. Storage Object References & Queue Enqueue
- When a video is deleted via `StudioPage.tsx`, the row is removed from `public.videos`.
- Database trigger `aupv_cleanup_enqueue` intercepts the deletion and safely enqueues the object path in `aupv_storage_cleanup_jobs` **only if** the path matches `storage:videos/<user_id>/`.
- Arbitrary legacy URLs and external URLs are not enqueued, preventing accidental deletion of external or unverified media.

### 3. Production Admin Bootstrapping
- Because `aupv_guard_profile_role` prevents self-promotion via API calls, the initial administrator cannot be assigned through the web UI.
- **Procedure:**
  1. The administrator registers an account through the production signup page (`/auth`).
  2. The database operator runs the following in the Supabase SQL Editor:
     ```sql
     UPDATE public.profiles 
     SET role = 'admin' 
     WHERE id = '<ADMIN_USER_AUTH_UUID>';
     ```
  3. The administrator refreshes their session; `/admin` becomes accessible.
  4. Subsequent role assignments can be performed through the Admin UI using `aupv_admin_set_role`.

### 4. Custom SMTP Provider Readiness
- **Current Limitation:** Supabase Auth defaults to an internal email service capped at **30 emails per hour**, which sends from generic domains often categorized as spam.
- **Production Requirement:** Before public launch, custom SMTP must be configured:
  1. Navigate to: **Authentication** → **Email Templates** & **SMTP Settings**.
  2. Enter credentials for a verified production SMTP provider (AWS SES, Resend, SendGrid, or Postmark).
  3. Verify SPF, DKIM, and DMARC DNS records for the sending domain.

---

## 8. Deployment Checklist & Approval Gates

```
[ ] GATE 1: PREFLIGHT AUDIT
    [ ] Run `supabase/preflight_inventory.sql` in SQL Editor.
    [ ] Verify `ambiguous_url_count = 0`.
    [ ] Verify `private_blocking_migration_005 = 0` (Section 6 returns 0 rows).
    [ ] Checkpoint: Operator Approval to proceed to backup.

[ ] GATE 2: DATA & OBJECT BACKUP
    [ ] Run `supabase db dump --remote=<ref> --data-only -f prod_backup.sql`.
    [ ] Sync `videos` and `avatars` bucket objects to cold backup via S3 API.
    [ ] Checkpoint: Verify backup file sizes > 0.

[ ] GATE 3: STORAGE CLEANUP WORKER DEPLOYMENT
    [ ] Deploy Edge Function: `supabase functions deploy video-storage-cleanup`.
    [ ] Configure Vault secrets (`storage_cleanup_key`, `edge_functions_url`) or external worker.
    [ ] Checkpoint: Test invocation with empty payload `{}` returns HTTP 200 `{ "completed": 0 }`.

[ ] GATE 4: DATABASE MIGRATION ROLLOUT
    [ ] Apply migrations sequentially or via `supabase db push --remote=<ref>`.
    [ ] Run `NOTIFY pgrst, 'reload schema';`.
    [ ] Checkpoint: Preflight SQL verifies `applied_migration_count = 17`.

[ ] GATE 5: ADMIN BOOTSTRAP
    [ ] Admin user registers via production `/auth`.
    [ ] Operator runs `UPDATE public.profiles SET role = 'admin' WHERE id = '<UUID>';`.
    [ ] Checkpoint: Admin verifies access to `/admin` dashboard.

[ ] GATE 6: FRONTEND SPA DEPLOYMENT
    [ ] Configure production hosting environment variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
    [ ] Deploy production build (`npm run build`).
    [ ] Checkpoint: Smoke test video upload, playback, and signed URL renewal.

[ ] GATE 7: SMTP & DOMAIN ACTIVATION
    [ ] Configure custom SMTP provider in Supabase Dashboard.
    [ ] Test user registration and password reset delivery.
    [ ] Point production DNS domain to hosting platform.
```

---

## 9. Remaining Launch Blockers

The following items are the remaining real-world blockers before public launch:

1. **Operator Preflight Execution in Production (Blocker #1):**  
   The read-only audit script (`supabase/preflight_inventory.sql`) must be executed against the actual production database to confirm starting migration version and ensure 0 blocker rows.
2. **SMTP Configuration (Blocker #2):**  
   Custom SMTP credentials must be input into the Supabase Dashboard to prevent the 30 emails/hr rate cap from blocking new user registrations.
3. **Storage Cleanup Scheduler Activation (Blocker #3):**  
   Because `supabase/config.toml` lacks native function scheduling, the operator must set up Option A (Vault + `pg_cron`) or Option B (GitHub Actions / Cloudflare Worker) to prevent deleted videos from accumulating in storage.
4. **Super-Admin Bootstrap Execution (Blocker #4):**  
   The designated initial administrator account must be created and upgraded to `admin` via direct SQL.
5. **Hosting Provider Production Environment Variables (Blocker #5):**  
   `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` must be bound to the production hosting project, and Supabase Auth Site URL / Redirect URLs updated to match the production domain.

# AUPV Production Deployment Runbook

**System Metadata:**
- **Production Website:** `https://aupv-video-platform.nitishkrishna58.workers.dev/#/`
- **Production Supabase Project:** `rjxaxnfxgmvmlqjaxalw` (`https://rjxaxnfxgmvmlqjaxalw.supabase.co`)
- **Protected Development Project:** `sqxzvusombevckglzgks`
- **Current Production Git Commit:** `f6deb1f`
- **Current Reported Cloudflare Worker Deployment ID:** `9883a082-7090-4559-be9f-4a6b65223108`
- **Lead Deployment Engineer:** Antigravity AI Assistant
- **Document Version:** 2.0 (Includes Native PG 17 Backup, Migration 018 & 019, and Vault JWT Requirements)

---

## 1. Executive Summary & Change Scope

This runbook guides the safe, non-destructive production deployment of the **AUPV Upload, Playback, Security & Cleanup Enhancements**:
1. **Migration 018 (`production_schema_018.sql`):** Automatic thumbnail cleanup parity, moderation parity for storage objects, cross-owner protection, mixed-visibility reference protection, normalized storage URL helpers, and race-safe pausable orphan storage cleanup (`is_paused = true` by default).
2. **Migration 019 (`production_schema_019.sql`):** Bucket upload limits (`videos`: 50 MB + video MIME allowlist; `avatars`: 5 MB + `image/jpeg`, `image/png`, `image/webp`), `%`-encoding storage upload rejection, and database-level `aupv_guard_safe_media_urls` trigger blocking `javascript:`/`data:`/`vbscript:` and control-character URLs.
3. **Frontend Hardening & Performance:** Batch `watchLater` lookup cache (eliminates Feed N+1 queries), safe malformed search hash decoding (`parseHash`), resilient signed media playback, and client MIME/size/duplicate upload guards.

> [!NOTE]
> Verify `npm run typecheck`, `npm run lint`, `npx vitest run`, and `npm run build` in the final consolidated check before deploying. The genuine production dump (`AUPV_BACKUP_BEFORE_018/live_prod_17_before_018.dump`, `370,898` B, `690` TOC lines, SHA-256 `A984683EF0EFDA04233FF6B0AF0DB4D36E7CE694443980C6564AAB6D97DB6005`) was restored into an isolated PostgreSQL `17.12` instance (`pg_restore --no-owner` exit `0`), passing `preflight_inventory.sql`, Migration `018` (`15/15`), Migration `019` (`9/9`), trigger/RLS enforcement, and idempotency; rollback and recovery were also verified against a local PG `17.12` dump/restore cycle.

---

## 2. Pre-Installation Verification & Native PG 17 Backup (Read-Only)

Production native backup has been captured in `AUPV_BACKUP_BEFORE_018/` for project `rjxaxnfxgmvmlqjaxalw` (if refreshing before a later window, re-run interactively):

1. Run the interactive script from a local PowerShell terminal (reads DB password securely in memory without logging or saving):
   ```powershell
   powershell -ExecutionPolicy Bypass -File AUPV_BACKUP_BEFORE_018\run_interactive_pg_dump.ps1
   ```
   This connects over Session Pooler (`aws-1-ap-northeast-1.pooler.supabase.com:5432`, `sslmode=require`, strict `default_transaction_read_only=on`), saves `AUPV_BACKUP_BEFORE_018\live_prod_17_before_018.dump`, `live_prod_17_before_018.toc.txt`, `schema\live_prod_17_before_018.sql`, `schema\live_prod_17_roles.sql`, `preflight_live_results.txt`, and `backup_checksums.sha256`.
2. Verify all backup integrity & recovery limitations: Free-plan `--no-role-passwords` omits role passwords, and Supabase system extensions (`supautils`, `safeupdate`) / project API secrets (JWT secret, storage S3 keys, Vault) must be reconfigured via Supabase Dashboard on a brand-new project; pair database dumps with `live_auth_backup.json` and downloaded Storage objects (`AUPV_BACKUP_BEFORE_018/storage/videos/`).

### A. Verify Existing Production Assets
Execute [supabase/preflight_inventory.sql](file:///d:/project-bolt-sb1-v1j2zfvc/project/supabase/preflight_inventory.sql) or the quick check below in **Supabase Dashboard -> SQL Editor**:

```sql
SELECT
  (SELECT count(*) = 2 FROM public.videos) AS two_existing_videos_present,
  (SELECT count(*) = 1 FROM public.profiles) AS admin_profile_present,
  (SELECT count(*) = 17 FROM supabase_migrations.schema_migrations) AS migrations_001_to_017_present,
  (SELECT count(*) = 1 FROM storage.buckets WHERE id = 'videos' AND public = false) AS bucket_is_private;
```

*Expected Result: All 4 expressions return `true`.*

Current verified production assets:
1. Video `042e13a6-a94c-4e1c-a0ab-0867575ca30d`: `"AUPV_upload_test"`, Owner `4c6000f5...`, `visibility: public`.
2. Video `705cb2a9-7035-43d9-a23f-66c44903ae28`: `"AUPV_audio_video_test"`, Owner `4c6000f5...`, `visibility: public`.
3. Profile `4c6000f5-6bdf-4e55-8c01-d1bbb53cd162`: Display Name `"New user"`, Role `"admin"`.

---

## 3. Step-by-Step Manual SQL Installation (Migrations 018 & 019)

Apply BOTH standalone atomic installers in order inside **Supabase Dashboard -> SQL Editor** (`rjxaxnfxgmvmlqjaxalw`):

1. **Install Migration 018:** Paste [supabase/production_schema_018.sql](file:///d:/project-bolt-sb1-v1j2zfvc/project/supabase/production_schema_018.sql) -> **Run**. Verify `Success. No rows returned`.
2. **Verify Migration 018:** Run [supabase/verify_production_018.sql](file:///d:/project-bolt-sb1-v1j2zfvc/project/supabase/verify_production_018.sql) -> Confirm all **15** columns return `t` (especially `cleanup_initially_paused = t`).
3. **Install Migration 019:** Paste [supabase/production_schema_019.sql](file:///d:/project-bolt-sb1-v1j2zfvc/project/supabase/production_schema_019.sql) -> **Run**. Verify `Success. No rows returned`.
4. **Verify Migration 019:** Run [supabase/verify_production_019.sql](file:///d:/project-bolt-sb1-v1j2zfvc/project/supabase/verify_production_019.sql) -> Confirm all **9** columns return `t` (`videos_bucket_limits_configured = t`, `avatars_bucket_limits_configured = t`, `safe_media_url_trigger_present = t`, `cleanup_still_paused = t`).

*Safety Guarantee:* Both installers run inside `BEGIN ... COMMIT;` and gate on prior migrations/tables, rolling back completely if any check fails.

---

## 4. Verification Criteria Checklist (018 + 019)

### Migration 018 (`verify_production_018.sql` — 15 checks)
- [ ] `migration_history_complete`: `true` (all 18 migrations recorded)
- [ ] `bucket_videos_is_private`: `true` (`storage.buckets` private)
- [ ] `storage_select_policy_normalized`: `true` (`videos_visible_read` covers normalized paths & `auth.uid()`)
- [ ] `storage_moderation_policy_restrictive`: `true` (`videos_moderation_storage` active)
- [ ] `storage_client_delete_disabled`: `true` (worker-only storage deletion)
- [ ] `url_normalization_function_verified`: `true` (`aupv_storage_object_path` helper active)
- [ ] `video_triggers_present`: `true` (4 triggers present on `public.videos`)
- [ ] `video_triggers_pg_trigger`: `true` (verified via `pg_trigger`)
- [ ] `security_definer_functions_verified`: `true` (all 8 guard/orphan/pause functions secure)
- [ ] `worker_claim_permissions_secure`: `true` (claim & finish restricted to `service_role`)
- [ ] `pause_resume_permissions_secure`: `true` (`aupv_pause_cleanup` & `aupv_resume_cleanup` secured)
- [ ] `cleanup_initially_paused`: `true` (pause killswitch initialized to `true` to block physical deletions)
- [ ] `cleanup_queue_tables_isolated`: `true` (public access revoked)
- [ ] `production_videos_preserved`: `true` (2 existing videos intact)
- [ ] `production_profiles_preserved`: `true` (admin account intact)

### Migration 019 (`verify_production_019.sql` — 9 checks)
- [ ] `migration_history_019_complete`: `true` (all 19 migrations `001`–`019` recorded)
- [ ] `videos_bucket_limits_configured`: `true` (`videos` bucket private, `52428800` B limit, video + image allowlist)
- [ ] `avatars_bucket_limits_configured`: `true` (`avatars` bucket `5242880` B limit, JPEG/PNG/WebP allowlist)
- [ ] `videos_upload_policy_hardened`: `true` (`videos_auth_upload` blocks `%`, `\`, `..` and enforces `auth.uid()`)
- [ ] `avatars_upload_policy_hardened`: `true` (`avatars_auth_upload` blocks `%`, `\`, `..` and enforces `auth.uid()`)
- [ ] `safe_media_url_trigger_present`: `true` (`aupv_guard_safe_media_urls` active on `public.videos`)
- [ ] `cleanup_still_paused`: `true` (`aupv_storage_cleanup_controls.is_paused = true`)
- [ ] `production_videos_preserved`: `true` (2 existing videos intact)
- [ ] `production_profiles_preserved`: `true` (admin account intact)

---

## 5. Edge Function Deployment

The storage cleanup worker runs in Supabase Edge Runtime:
- Local source: `supabase/functions/video-storage-cleanup/index.ts`
- Live endpoint: `https://rjxaxnfxgmvmlqjaxalw.supabase.co/functions/v1/video-storage-cleanup`

### Deployment Command
Run from terminal in the project directory:

```bash
# Deploy video-storage-cleanup Edge Function
npx supabase functions deploy video-storage-cleanup --project-ref rjxaxnfxgmvmlqjaxalw
```

### Required Edge Function Secrets
Ensure the function has access to the standard service role key:
```bash
# Verify environment secrets on remote project
npx supabase secrets list --project-ref rjxaxnfxgmvmlqjaxalw
```
*(Supabase Edge Functions automatically inject `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` by default).*

---

## 6. Secure Scheduler Configuration (Supabase Cron & Vault)

To enable automatic physical cleanup every 10 minutes without embedding credentials in code or Git:

> [!IMPORTANT]
> Because `supabase/config.toml` sets `verify_jwt = true` for `video-storage-cleanup`, the Vault secret `service_role_key` **MUST** be the **legacy JWT `service_role` key** (`eyJ...`) from **Project Settings -> API Keys -> Legacy API Keys**, NOT a new `sb_secret_...` key (which would fail Edge Gateway JWT validation with `401 Invalid JWT` and fail the Edge Function's exact `SUPABASE_SERVICE_ROLE_KEY` bearer check).

1. In **Supabase Dashboard -> Project Settings -> API Keys (Legacy)**: Copy your legacy JWT `service_role` key.
2. In **Supabase SQL Editor**, store the key in Supabase Vault (`pg_cron` checks `is_paused = true` first and skips invocation while paused):
   ```sql
   CREATE EXTENSION IF NOT EXISTS supabase_vault;

   SELECT vault.create_secret(
     '<PASTE_LEGACY_JWT_SERVICE_ROLE_KEY_HERE>',
     'service_role_key',
     'Legacy JWT service_role key used by pg_cron to invoke Edge Functions'
   );
   ```
3. Open [supabase/schedule_storage_cleanup.sql](file:///d:/project-bolt-sb1-v1j2zfvc/project/supabase/schedule_storage_cleanup.sql), paste into SQL Editor, and execute.
4. Verify the scheduled job:
   ```sql
   SELECT jobid, jobname, schedule, active FROM cron.job WHERE jobname = 'aupv-video-storage-cleanup';
   ```

---

## 7. Operational Controls: Queue Inspection & Pause Killswitch

### A. Immediate Emergency Pause Killswitch
To freeze physical storage deletions without altering cron jobs or redeploying code:

```sql
-- Instant database-level pause
SELECT public.aupv_pause_cleanup('Operator investigation in progress');
```
*Effect:* `aupv_claim_storage_cleanup()` returns `false` immediately for all workers; cron job logs a notice and skips invocation. Zero physical files are deleted.

### B. Resume Cleanup
```sql
SELECT public.aupv_resume_cleanup();
```

### C. Inspect Pending Cleanup Queue (Read-Only)
```sql
-- 1. Check queue summary
SELECT status, count(*) AS jobs, min(created_at) AS oldest, max(created_at) AS newest
FROM public.aupv_storage_cleanup_jobs
GROUP BY status;

-- 2. Inspect individual pending items
SELECT object_name, status, created_at, claimed_at
FROM public.aupv_storage_cleanup_jobs
ORDER BY created_at ASC
LIMIT 50;

-- 3. Check physical cleanup history
SELECT object_name, deleted_at
FROM public.aupv_storage_cleanup_history
ORDER BY deleted_at DESC
LIMIT 50;
```

---

## 8. Specific Git Staging & Deployment Commands

> [!CAUTION]
> **Strict Rule:** NEVER run `git add .`. Stage only the explicit files listed below.

### Staging Command
```bash
# Stage only verified implementation, migration, config, and test files (never stage .env* or backups)
git add \
  .gitignore \
  eslint.config.js \
  package.json \
  package-lock.json \
  src/App.tsx \
  src/components/CompactVideoCard.tsx \
  src/components/Header.tsx \
  src/components/SecureThumbnail.tsx \
  src/components/SecureVideo.tsx \
  src/components/VideoCard.tsx \
  src/lib/router.ts \
  src/lib/ui.tsx \
  src/lib/videoMetadata.ts \
  src/lib/videoStorage.ts \
  src/lib/videoUpload.ts \
  src/lib/watchLater.ts \
  src/lib/watchProgress.ts \
  src/pages/AlertsPage.tsx \
  src/pages/CollectionsPage.tsx \
  src/pages/CreatorPage.tsx \
  src/pages/FeedPage.tsx \
  src/pages/HistoryPage.tsx \
  src/pages/QuickClipsPage.tsx \
  src/pages/SearchPage.tsx \
  src/pages/StudioPage.tsx \
  src/pages/UploadPage.tsx \
  src/pages/WatchPage.tsx \
  src/test/advancedUpload.test.tsx \
  src/test/backupRecoveryValidation.test.ts \
  src/test/migration019Security.test.ts \
  src/test/newFeatures.test.tsx \
  src/test/playbackAndPerformance.test.tsx \
  src/test/realPostgresMigration018.test.ts \
  src/test/secureVideo.test.tsx \
  src/test/thumbnailCleanup.test.ts \
  src/test/uploadPage.test.tsx \
  src/test/videoMetadata.test.ts \
  src/test/watchPageFollow.test.tsx \
  supabase/preflight_inventory.sql \
  supabase/migrations/20261124140000_aupv_thumbnail_cleanup_and_access.sql \
  supabase/migrations/20261204150000_aupv_storage_limits_and_security.sql \
  supabase/production_schema_018.sql \
  supabase/production_schema_019.sql \
  supabase/verify_production_018.sql \
  supabase/verify_production_019.sql \
  supabase/schedule_storage_cleanup.sql \
  supabase/tests/local/migration_018_test.sql \
  AUPV_FINAL_DEPLOYMENT_RUNBOOK.md
```

### Commit & Push Commands
```bash
# Commit
git commit -m "feat: upload/playback hardening, watchLater batch cache, and migrations 018-019"

# Push to GitHub
git push origin main
```

### Cloudflare Deployment Command
```bash
# Build production bundle (uses .env.production) and deploy to Cloudflare Workers (wrangler.json)
npm run build
npx wrangler deploy
```

### Follow-Up Security Hardening Rollout (Migration 020 + Cloudflare `_headers` + `CreatorPage`)

1. **Stage, Commit & Push Follow-Up Security Fixes:**
   ```bash
   git add \
     public/_headers \
     src/pages/CreatorPage.tsx \
     src/test/migration019Security.test.ts \
     src/test/securityHardening.test.tsx \
     supabase/migrations/20261205120000_aupv_security_hardening_grants.sql \
     supabase/production_schema_020.sql \
     supabase/verify_production_020.sql \
     AUPV_FINAL_DEPLOYMENT_RUNBOOK.md
   git commit -m "security: enforce Cloudflare CSP/headers, CreatorPage column scoping, and Migration 020 role/RPC grants"
   git push origin main
   ```

2. **Build & Deploy Cloudflare Worker (Applies `dist/_headers`):**
   ```bash
   npm run build
   npx wrangler deploy
   curl.exe -sI https://aupv-video-platform.nitishkrishna58.workers.dev/
   ```
   Verify response includes `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `Strict-Transport-Security`.

3. **Apply & Verify Migration `020` (`rjxaxnfxgmvmlqjaxalw`):**
   ```bash
   npx --yes supabase db query --remote=rjxaxnfxgmvmlqjaxalw --yes -f supabase/production_schema_020.sql
   npx --yes supabase db query --remote=rjxaxnfxgmvmlqjaxalw --read-only --output-format json -f supabase/verify_production_020.sql
   ```
   Confirm all **11** columns in `verify_production_020.sql` return `true` (and `cleanup_still_paused: true`).

4. **Migration `020` Rollback SQL (If Needed):**
   ```sql
   BEGIN;
   GRANT SELECT ON public.profiles TO anon;
   GRANT EXECUTE ON FUNCTION public.aupv_cancel_upload(text) TO anon;
   GRANT EXECUTE ON FUNCTION public.aupv_is_staff() TO anon;
   GRANT EXECUTE ON FUNCTION public.increment_view_count(uuid) TO anon;
   GRANT EXECUTE ON FUNCTION public.increment_view_count(uuid, text) TO anon;
   DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261205120000';
   NOTIFY pgrst, 'reload schema';
   COMMIT;
   ```

---

## 9. Rollback & Disaster Recovery Procedures

### Level 1: Instant Cloudflare Client Rollback
If a frontend regression or build issue occurs:
```bash
# List recent deployments and roll back Cloudflare Worker to the previous known good deployment ID
npx wrangler deployments list
npx wrangler rollback 9883a082-7090-4559-be9f-4a6b65223108
```

### Level 2: Git Rollback
```bash
git revert HEAD --no-edit
git push origin main
```

### Level 3: Database Rollback (Migrations 019 & 018)
Execute in **Supabase SQL Editor** (or restore `AUPV_BACKUP_BEFORE_018/live_prod_17_before_018.dump` with `pg_restore --no-owner`):
```sql
BEGIN;
-- 1. Revert Migration 019
DROP TRIGGER IF EXISTS aupv_guard_safe_media_urls ON public.videos;
DROP FUNCTION IF EXISTS public.aupv_guard_safe_media_urls();
UPDATE storage.buckets SET file_size_limit = NULL, allowed_mime_types = NULL WHERE id IN ('videos', 'avatars');
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261204150000';

-- 2. Revert Migration 018 tracking & objects
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261124140000';
DROP TRIGGER IF EXISTS aupv_guard_private_video ON public.videos;
DROP TRIGGER IF EXISTS aupv_guard_moderated_video ON public.videos;
DROP TRIGGER IF EXISTS aupv_cleanup_reference_guard ON public.videos;
DROP TRIGGER IF EXISTS aupv_cleanup_enqueue ON public.videos;
DROP FUNCTION IF EXISTS public.aupv_cancel_upload(text);
DROP FUNCTION IF EXISTS public.aupv_reconcile_storage_orphans(interval);
DROP FUNCTION IF EXISTS public.aupv_claim_storage_cleanup(text);
DROP TABLE IF EXISTS public.aupv_storage_cleanup_controls;

-- 3. Re-apply Migration 016 / 017 triggers & storage policies from:
--    supabase/migrations/20261121200000_aupv_admin_reconcile.sql
--    supabase/migrations/20261121210000_aupv_moderation_view_race.sql

NOTIFY pgrst, 'reload schema';
COMMIT;
```

---

## 10. Hosted Supabase Live Verification Plan

Once deployment is approved and executed, run live verification in the browser:

| Test ID | Test Scenario | Execution Steps | Expected Outcome | Live Status |
| :--- | :--- | :--- | :--- | :---: |
| **LIVE-01** | Feed & Home Navigation | Navigate to live website `#/` & `#/search/%` | 2 baseline videos display cleanly across desktop/tablet/mobile (`0` overflow); `#/search/%` renders without `URI malformed` | **Verified locally on `dist/` & read-only Feed on Live** |
| **LIVE-02** | Baseline Playback | Open `"AUPV_upload_test"` | Signed URL (`storage/v1/object/sign/videos/...`) streams (`readyState = 4`); play/pause/seek/mute controls work | **Verified Read-Only on Live & `dist/`** |
| **LIVE-03** | Authenticated Upload | Log in as Creator -> Upload MP4 | Video duration extracted accurately; canvas thumbnail generated; published to Feed | **Awaiting Test Account** |
| **LIVE-04** | Private Thumbnail Isolation | Upload private video with thumbnail | Storage RLS blocks unauthenticated/viewer access; owner can view via signed URL | **Awaiting Test Account** |
| **LIVE-05** | Deletion & Cleanup Queue | Delete uploaded test video from Studio | Video and thumbnail enqueued in `aupv_storage_cleanup_jobs`; removed upon worker run | **Awaiting Test Account** |
| **LIVE-06** | Abandoned Upload Cancellation | Upload file, abort publish | `aupv_cancel_upload` cleanly queues orphaned file without leaking into database | **Awaiting Test Account** |

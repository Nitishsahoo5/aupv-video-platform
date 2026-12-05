-- ============================================================================
-- AUPV PRODUCTION SCHEMA 019 POST-INSTALLATION VERIFICATION SCRIPT
-- Target Database: rjxaxnfxgmvmlqjaxalw (Production Supabase PostgreSQL)
-- 100% Read-Only: Every column must evaluate to TRUE.
-- ============================================================================

SELECT
  -- 1. All 19 Migrations Recorded (001-019)
  (SELECT count(*) = 19 FROM supabase_migrations.schema_migrations
   WHERE version IN (
     '20261121050724', '20261121060000', '20261121070000', '20261121080000',
     '20261121090000', '20261121100000', '20261121110000', '20261121120000',
     '20261121130000', '20261121140000', '20261121150000', '20261121160000',
     '20261121170000', '20261121180000', '20261121190000', '20261121200000',
     '20261121210000', '20261124140000', '20261204150000'
   )) AS migration_history_019_complete,

  -- 2. Bucket Quotas & MIME Types Configured
  (SELECT count(*) = 1 FROM storage.buckets
   WHERE id = 'videos' AND public = false AND file_size_limit = 52428800
     AND allowed_mime_types @> ARRAY['video/mp4', 'video/webm', 'video/quicktime', 'image/jpeg']) AS videos_bucket_limits_configured,

  (SELECT count(*) = 1 FROM storage.buckets
   WHERE id = 'avatars' AND file_size_limit = 5242880
     AND allowed_mime_types @> ARRAY['image/jpeg', 'image/png', 'image/webp']) AS avatars_bucket_limits_configured,

  -- 3. Upload Policies Hardened Against Traversal / Percent-Encoding
  (SELECT count(*) = 1 FROM pg_policies
   WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'videos_auth_upload'
     AND with_check LIKE '%auth.uid%' AND with_check LIKE '%chr(92)%') AS videos_upload_policy_hardened,

  (SELECT count(*) = 1 FROM pg_policies
   WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'avatars_auth_upload'
     AND with_check LIKE '%auth.uid%' AND with_check LIKE '%chr(92)%') AS avatars_upload_policy_hardened,

  -- 4. Media URL Scheme Guard Trigger Present
  (SELECT count(*) = 1 FROM pg_trigger
   WHERE tgrelid = 'public.videos'::regclass
     AND tgname = 'aupv_guard_safe_media_urls'
     AND NOT tgisinternal) AS safe_media_url_trigger_present,

  -- 5. Cleanup Remains Paused
  (SELECT is_paused FROM public.aupv_storage_cleanup_controls WHERE singleton_id = 1) AS cleanup_still_paused,

  -- 6. Production Data Integrity Preserved
  (SELECT count(*) = 2 FROM public.videos) AS production_videos_preserved,
  (SELECT count(*) = 1 FROM public.profiles) AS production_profiles_preserved;

-- ============================================================================
-- AUPV PRODUCTION SCHEMA 018 POST-INSTALLATION VERIFICATION SCRIPT
-- Target Database: rjxaxnfxgmvmlqjaxalw (Production Supabase PostgreSQL)
-- 100% Read-Only: Checks migration history, triggers, RLS, moderation, cleanup
-- permissions, initial paused state, URL normalization, and existing production assets.
--
-- Expected Result: EVERY COLUMN MUST RETURN TRUE.
-- ============================================================================

SELECT
  -- 1. Migration History: All 18 migrations recorded sequentially
  (SELECT count(*) = 18 FROM supabase_migrations.schema_migrations
   WHERE version IN (
     '20261121050724', '20261121060000', '20261121070000', '20261121080000',
     '20261121090000', '20261121100000', '20261121110000', '20261121120000',
     '20261121130000', '20261121140000', '20261121150000', '20261121160000',
     '20261121170000', '20261121180000', '20261121190000', '20261121200000',
     '20261121210000', '20261124140000'
   )) AS migration_history_complete,

  -- 2. Storage Bucket Privacy: 'videos' bucket is private
  (SELECT count(*) = 1 FROM storage.buckets
   WHERE id = 'videos' AND public = false) AS bucket_videos_is_private,

  -- 3. Storage SELECT Policy: videos_visible_read uses aupv_storage_object_path and auth.uid()
  (SELECT count(*) = 1 FROM pg_policies 
   WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'videos_visible_read'
     AND qual LIKE '%aupv_storage_object_path%'
     AND qual LIKE '%auth.uid%') AS storage_select_policy_normalized,

  -- 4. Storage Moderation Policy: videos_moderation_storage is RESTRICTIVE
  (SELECT count(*) = 1 FROM pg_policies
   WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'videos_moderation_storage'
     AND permissive = 'RESTRICTIVE') AS storage_moderation_policy_restrictive,

  -- 5. Storage DELETE Policy: Client owner delete is disabled (worker-only deletion)
  (NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'videos_owner_delete'
  )) AS storage_client_delete_disabled,

  -- 6. URL Normalization Helper Function Exists
  (SELECT count(*) = 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'aupv_storage_object_path') AS url_normalization_function_verified,

  -- 7. Public.videos Triggers Present (COUNT(DISTINCT) handles multi-event triggers accurately)
  (SELECT count(DISTINCT trigger_name) = 4 FROM information_schema.triggers
   WHERE event_object_schema = 'public' AND event_object_table = 'videos'
     AND trigger_name IN (
       'aupv_guard_private_video',
       'aupv_guard_moderated_video',
       'aupv_cleanup_reference_guard',
       'aupv_cleanup_enqueue'
     )) AS video_triggers_present,

  -- 7b. Equivalent pg_trigger Check on public.videos
  (SELECT count(*) = 4 FROM pg_trigger
   WHERE tgrelid = 'public.videos'::regclass
     AND tgname IN (
       'aupv_guard_private_video',
       'aupv_guard_moderated_video',
       'aupv_cleanup_reference_guard',
       'aupv_cleanup_enqueue'
     )
     AND NOT tgisinternal) AS video_triggers_pg_trigger,

  -- 8. Functions Security Definer Validation
  (SELECT count(*) = 8 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' 
     AND p.proname IN (
       'aupv_guard_private_video',
       'aupv_guard_moderated_video',
       'aupv_cleanup_reference_guard',
       'aupv_cleanup_enqueue',
       'aupv_cancel_upload',
       'aupv_reconcile_storage_orphans',
       'aupv_pause_cleanup',
       'aupv_resume_cleanup'
     )
     AND p.prosecdef = true) AS security_definer_functions_verified,

  -- 9. Cleanup Worker Permissions: Claim & Finish restricted to service_role
  (SELECT has_function_privilege('service_role', 'public.aupv_claim_storage_cleanup(text)', 'execute')
      AND NOT has_function_privilege('anon', 'public.aupv_claim_storage_cleanup(text)', 'execute')
      AND NOT has_function_privilege('authenticated', 'public.aupv_claim_storage_cleanup(text)', 'execute')
      AND has_function_privilege('service_role', 'public.aupv_finish_storage_cleanup(text)', 'execute')
      AND NOT has_function_privilege('anon', 'public.aupv_finish_storage_cleanup(text)', 'execute')
      AND NOT has_function_privilege('authenticated', 'public.aupv_finish_storage_cleanup(text)', 'execute')
  ) AS worker_claim_permissions_secure,

  -- 10. Pause & Resume Functions Permissions: Callable by staff / authenticated
  (SELECT has_function_privilege('authenticated', 'public.aupv_pause_cleanup(text)', 'execute')
      AND has_function_privilege('authenticated', 'public.aupv_resume_cleanup()', 'execute')
      AND NOT has_function_privilege('anon', 'public.aupv_pause_cleanup(text)', 'execute')
      AND NOT has_function_privilege('anon', 'public.aupv_resume_cleanup()', 'execute')
  ) AS pause_resume_permissions_secure,

  -- 11. Initial Storage Cleanup State: Strictly PAUSED
  (SELECT is_paused FROM public.aupv_storage_cleanup_controls WHERE singleton_id = 1) AS cleanup_initially_paused,

  -- 12. Cleanup Tables Access Control: Revoked from anon and authenticated
  (NOT has_table_privilege('anon', 'public.aupv_storage_cleanup_jobs', 'select')
   AND NOT has_table_privilege('authenticated', 'public.aupv_storage_cleanup_jobs', 'select')
   AND has_table_privilege('service_role', 'public.aupv_storage_cleanup_jobs', 'select')
   AND NOT has_table_privilege('anon', 'public.aupv_storage_cleanup_history', 'select')
   AND NOT has_table_privilege('authenticated', 'public.aupv_storage_cleanup_history', 'select')
   AND has_table_privilege('service_role', 'public.aupv_storage_cleanup_history', 'select')
  ) AS cleanup_queue_tables_isolated,

  -- 13. Production Data Integrity: Existing videos and profiles preserved
  (SELECT count(*) = 2 FROM public.videos) AS production_videos_preserved,
  (SELECT count(*) = 1 FROM public.profiles) AS production_profiles_preserved;

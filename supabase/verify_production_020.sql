-- ============================================================================
-- AUPV PRODUCTION SCHEMA 020 POST-INSTALLATION VERIFICATION SCRIPT
-- Target Database: rjxaxnfxgmvmlqjaxalw (Production Supabase PostgreSQL)
-- 100% Read-Only: Every column must evaluate to TRUE.
-- ============================================================================

SELECT
  -- 1. All 20 Migrations Recorded (001-020)
  (SELECT count(*) = 20 FROM supabase_migrations.schema_migrations
   WHERE version IN (
     '20261121050724', '20261121060000', '20261121070000', '20261121080000',
     '20261121090000', '20261121100000', '20261121110000', '20261121120000',
     '20261121130000', '20261121140000', '20261121150000', '20261121160000',
     '20261121170000', '20261121180000', '20261121190000', '20261121200000',
     '20261121210000', '20261124140000', '20261204150000', '20261205120000'
   )) AS migration_history_020_complete,

  -- 2. Unauthenticated anon cannot read public.profiles table-wide or role column
  (NOT has_table_privilege('anon', 'public.profiles', 'SELECT')) AS anon_table_select_revoked,
  (NOT has_column_privilege('anon', 'public.profiles', 'role', 'SELECT')) AS anon_role_column_denied,

  -- 3. Unauthenticated anon can still read safe public profile columns
  (has_column_privilege('anon', 'public.profiles', 'id', 'SELECT')
   AND has_column_privilege('anon', 'public.profiles', 'display_name', 'SELECT')
   AND has_column_privilege('anon', 'public.profiles', 'bio', 'SELECT')
   AND has_column_privilege('anon', 'public.profiles', 'avatar_url', 'SELECT')
   AND has_column_privilege('anon', 'public.profiles', 'created_at', 'SELECT')) AS anon_public_profile_columns_allowed,

  -- 4. Authenticated users retain own-profile role read for header UI
  (has_column_privilege('authenticated', 'public.profiles', 'role', 'SELECT')) AS auth_profile_role_preserved,

  -- 5. Anon EXECUTE revoked on authenticated-only RPCs
  (NOT has_function_privilege('anon', 'public.aupv_cancel_upload(text)', 'EXECUTE')
   AND has_function_privilege('authenticated', 'public.aupv_cancel_upload(text)', 'EXECUTE')) AS cancel_upload_anon_revoked,

  (NOT has_function_privilege('anon', 'public.aupv_is_staff()', 'EXECUTE')
   AND has_function_privilege('authenticated', 'public.aupv_is_staff()', 'EXECUTE')) AS is_staff_anon_revoked,

  (NOT has_function_privilege('anon', 'public.increment_view_count(uuid)', 'EXECUTE')
   AND NOT has_function_privilege('anon', 'public.increment_view_count(uuid, text)', 'EXECUTE')
   AND has_function_privilege('authenticated', 'public.increment_view_count(uuid)', 'EXECUTE')
   AND has_function_privilege('authenticated', 'public.increment_view_count(uuid, text)', 'EXECUTE')) AS increment_view_count_anon_revoked,

  -- 6. Storage cleanup remains strictly paused
  (SELECT is_paused FROM public.aupv_storage_cleanup_controls WHERE singleton_id = 1) AS cleanup_still_paused,

  -- 7. Production data intact
  (SELECT count(*) = 2 FROM public.videos) AS production_videos_preserved,
  (SELECT count(*) = 1 FROM public.profiles) AS production_profiles_preserved;

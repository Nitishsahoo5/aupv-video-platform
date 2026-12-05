-- ============================================================================
-- AUPV PRODUCTION PREFLIGHT READ-ONLY INVENTORY AUDIT
-- File: supabase/preflight_inventory.sql
-- Safe for execution on live or legacy databases (PostgreSQL / Supabase)
-- 100% Read-Only: Encapsulated in a BEGIN READ ONLY transaction with ROLLBACK.
-- Compatible with completely fresh databases (0 migrations) up to Migration 017+.
-- ============================================================================

BEGIN READ ONLY;

-- ----------------------------------------------------------------------------
-- SECTION 1: RECORDED SUPABASE MIGRATIONS
-- Checks if supabase_migrations.schema_migrations exists without compile errors.
-- ----------------------------------------------------------------------------
SELECT 
  to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS has_migrations_table,
  CASE 
    WHEN to_regclass('supabase_migrations.schema_migrations') IS NOT NULL 
    THEN cardinality(xpath('/table/row/version/text()', query_to_xml('SELECT version FROM supabase_migrations.schema_migrations', true, false, '')))
    ELSE 0
  END AS applied_migration_count,
  CASE 
    WHEN to_regclass('supabase_migrations.schema_migrations') IS NOT NULL 
    THEN array_to_string(xpath('/table/row/version/text()', query_to_xml('SELECT version FROM supabase_migrations.schema_migrations ORDER BY version', true, false, '')), ', ')
    ELSE 'supabase_migrations.schema_migrations table does not exist (0 migrations applied)'
  END AS applied_versions;

-- ----------------------------------------------------------------------------
-- SECTION 2: STORAGE BUCKET VISIBILITY & OBJECT COUNTS
-- Inventories bucket public status and stored object counts safely.
-- ----------------------------------------------------------------------------
SELECT 
  (xpath('/row/bucket_id/text()', r))[1]::text AS bucket_id,
  (xpath('/row/bucket_name/text()', r))[1]::text AS bucket_name,
  ((xpath('/row/is_public/text()', r))[1]::text)::boolean AS is_public,
  coalesce(((xpath('/row/object_count/text()', r))[1]::text)::bigint, 0) AS object_count
FROM (
  SELECT unnest(xpath('/table/row', s_xml.xml)) AS r
  FROM (
    SELECT CASE 
      WHEN to_regclass('storage.buckets') IS NOT NULL 
      THEN query_to_xml($$
        SELECT 
          b.id AS bucket_id,
          b.name AS bucket_name,
          b.public AS is_public,
          count(o.id) AS object_count
        FROM storage.buckets b
        LEFT JOIN storage.objects o ON o.bucket_id = b.id
        WHERE b.id IN ('videos', 'avatars')
        GROUP BY b.id, b.name, b.public
        ORDER BY b.id
      $$, true, false, '')
      ELSE NULL
    END AS xml
  ) s_xml
  WHERE s_xml.xml IS NOT NULL
) sub;

-- ----------------------------------------------------------------------------
-- SECTION 3: CORE APPLICATION TABLES INVENTORY
-- Identifies which AUPV tables exist in public schema and their column counts.
-- ----------------------------------------------------------------------------
SELECT 
  t.table_name,
  CASE 
    WHEN t.table_name IN ('profiles', 'videos', 'boosts', 'downvotes', 'comments', 'follows', 'collections', 'collection_items') THEN 'Migration 001 (Core)'
    WHEN t.table_name IN ('notifications', 'watch_history', 'video_reports', 'view_events') THEN 'Migration 002 (Hardening/Features)'
    WHEN t.table_name = 'aupv_storage_cleanup_jobs' THEN 'Migration 012 (Storage Cleanup Queue)'
    WHEN t.table_name = 'video_view_rate_limits' THEN 'Migration 013 (View Rate Limits)'
    WHEN t.table_name IN ('aupv_admin_audit', 'aupv_video_moderation') THEN 'Migration 014 (Admin Audit & Moderation)'
    WHEN t.table_name = 'aupv_storage_cleanup_history' THEN 'Migration 015 (Storage Tombstones)'
    WHEN t.table_name = 'aupv_storage_cleanup_controls' THEN 'Migration 018 (Cleanup Pause Controls)'
    ELSE 'Other'
  END AS introduced_in,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = t.table_name) AS column_count
FROM information_schema.tables t
WHERE t.table_schema = 'public'
  AND t.table_name IN (
    'profiles', 'videos', 'boosts', 'downvotes', 'comments', 'follows',
    'collections', 'collection_items', 'notifications', 'watch_history',
    'video_reports', 'view_events', 'video_view_rate_limits',
    'aupv_admin_audit', 'aupv_video_moderation',
    'aupv_storage_cleanup_jobs', 'aupv_storage_cleanup_history', 'aupv_storage_cleanup_controls'
  )
ORDER BY t.table_name;

-- ----------------------------------------------------------------------------
-- SECTION 4: USER PROFILE ROLES AUDIT
-- Safely queries roles even if public.profiles or profiles.role does not exist.
-- ----------------------------------------------------------------------------
SELECT 
  to_regclass('public.profiles') IS NOT NULL AS has_profiles_table,
  (SELECT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'role'
  )) AS has_role_column,
  CASE 
    WHEN to_regclass('public.profiles') IS NOT NULL 
    THEN coalesce((xpath('/table/row/total/text()', p_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS total_profiles,
  CASE 
    WHEN to_regclass('public.profiles') IS NOT NULL 
    THEN coalesce((xpath('/table/row/admins/text()', p_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS admin_count,
  CASE 
    WHEN to_regclass('public.profiles') IS NOT NULL 
    THEN coalesce((xpath('/table/row/moderators/text()', p_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS moderator_count,
  CASE 
    WHEN to_regclass('public.profiles') IS NOT NULL 
    THEN coalesce((xpath('/table/row/users/text()', p_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS user_count,
  CASE 
    WHEN to_regclass('public.profiles') IS NOT NULL 
    THEN coalesce((xpath('/table/row/unassigned/text()', p_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS unassigned_or_legacy_role_count
FROM (
  SELECT CASE 
    WHEN to_regclass('public.profiles') IS NOT NULL 
    THEN query_to_xml($$
      SELECT 
        count(*) AS total,
        count(*) FILTER (WHERE to_jsonb(p) ->> 'role' = 'admin') AS admins,
        count(*) FILTER (WHERE to_jsonb(p) ->> 'role' = 'moderator') AS moderators,
        count(*) FILTER (WHERE to_jsonb(p) ->> 'role' = 'user') AS users,
        count(*) FILTER (WHERE (to_jsonb(p) ->> 'role') IS NULL) AS unassigned
      FROM public.profiles p
    $$, true, false, '')
    ELSE NULL
  END AS xml
) p_xml;

-- ----------------------------------------------------------------------------
-- SECTION 5: VIDEOS TABLE SCHEMA & CONTENT AUDIT
-- Safely queries videos even if public.videos does not exist.
-- ----------------------------------------------------------------------------
SELECT 
  to_regclass('public.videos') IS NOT NULL AS has_videos_table,
  (SELECT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'videos' AND column_name = 'visibility'
  )) AS has_visibility_column,
  CASE 
    WHEN to_regclass('public.videos') IS NOT NULL 
    THEN coalesce((xpath('/table/row/total/text()', v_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS total_videos,
  CASE 
    WHEN to_regclass('public.videos') IS NOT NULL 
    THEN coalesce((xpath('/table/row/pub/text()', v_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS public_visibility_count,
  CASE 
    WHEN to_regclass('public.videos') IS NOT NULL 
    THEN coalesce((xpath('/table/row/unl/text()', v_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS unlisted_visibility_count,
  CASE 
    WHEN to_regclass('public.videos') IS NOT NULL 
    THEN coalesce((xpath('/table/row/priv/text()', v_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS private_visibility_count,
  CASE 
    WHEN to_regclass('public.videos') IS NOT NULL 
    THEN coalesce((xpath('/table/row/novis/text()', v_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS null_or_unversioned_visibility_count,
  CASE 
    WHEN to_regclass('public.videos') IS NOT NULL 
    THEN coalesce((xpath('/table/row/sid/text()', v_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS storage_identifier_count,
  CASE 
    WHEN to_regclass('public.videos') IS NOT NULL 
    THEN coalesce((xpath('/table/row/leg/text()', v_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS legacy_public_url_count,
  CASE 
    WHEN to_regclass('public.videos') IS NOT NULL 
    THEN coalesce((xpath('/table/row/ext/text()', v_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS external_url_count,
  CASE 
    WHEN to_regclass('public.videos') IS NOT NULL 
    THEN coalesce((xpath('/table/row/amb/text()', v_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS ambiguous_url_count,
  CASE 
    WHEN to_regclass('public.videos') IS NOT NULL 
    THEN coalesce((xpath('/table/row/m005_block/text()', v_xml.xml))[1]::text::bigint, 0)
    ELSE 0
  END AS private_blocking_migration_005
FROM (
  SELECT CASE 
    WHEN to_regclass('public.videos') IS NOT NULL 
    THEN query_to_xml($$
      SELECT 
        count(*) AS total,
        count(*) FILTER (WHERE to_jsonb(v) ->> 'visibility' = 'public') AS pub,
        count(*) FILTER (WHERE to_jsonb(v) ->> 'visibility' = 'unlisted') AS unl,
        count(*) FILTER (WHERE to_jsonb(v) ->> 'visibility' = 'private') AS priv,
        count(*) FILTER (WHERE (to_jsonb(v) ->> 'visibility') IS NULL) AS novis,
        count(*) FILTER (WHERE v.video_url LIKE 'storage:videos/%') AS sid,
        count(*) FILTER (WHERE position('/storage/v1/object/public/videos/' IN v.video_url) > 0) AS leg,
        count(*) FILTER (WHERE v.video_url NOT LIKE 'storage:videos/%' AND position('/storage/v1/object/public/videos/' IN v.video_url) = 0) AS ext,
        count(*) FILTER (WHERE 
          (position('/storage/v1/object/public/videos/' IN v.video_url) > 0 AND (
            position('%' IN split_part(v.video_url, '/storage/v1/object/public/videos/', 2)) > 0 
            OR position('?' IN split_part(v.video_url, '/storage/v1/object/public/videos/', 2)) > 0 
            OR position('#' IN split_part(v.video_url, '/storage/v1/object/public/videos/', 2)) > 0
          ))
          OR (v.video_url ~* '^https?://' AND (
            position(chr(92) IN v.video_url) > 0 
            OR v.video_url ~ '(^|/)\.\.?(/|$)'
          ))
        ) AS amb,
        count(*) FILTER (WHERE 
          to_jsonb(v) ->> 'visibility' = 'private' 
          AND left(v.video_url, length('storage:videos/' || v.user_id::text || '/')) <> 'storage:videos/' || v.user_id::text || '/'
        ) AS m005_block
      FROM public.videos v
    $$, true, false, '')
    ELSE NULL
  END AS xml
) v_xml;

-- ----------------------------------------------------------------------------
-- SECTION 6: MIGRATION 005 CRITICAL BLOCKER ROWS
-- Returns specific video rows that would cause Migration 005 to abort.
-- Returns 0 rows if public.videos does not exist or has no blocking rows.
-- ----------------------------------------------------------------------------
SELECT 
  (xpath('/row/id/text()', r))[1]::text AS video_id,
  (xpath('/row/user_id/text()', r))[1]::text AS user_id,
  (xpath('/row/visibility/text()', r))[1]::text AS visibility,
  (xpath('/row/truncated_url/text()', r))[1]::text AS truncated_url,
  (xpath('/row/blocker_reason/text()', r))[1]::text AS blocker_reason
FROM (
  SELECT unnest(xpath('/table/row', b_xml.xml)) AS r
  FROM (
    SELECT CASE 
      WHEN to_regclass('public.videos') IS NOT NULL 
      THEN query_to_xml($$
        SELECT 
          v.id::text,
          v.user_id::text,
          coalesce(to_jsonb(v) ->> 'visibility', 'null') AS visibility,
          left(v.video_url, 35) || '...' AS truncated_url,
          CASE 
            WHEN v.video_url LIKE 'storage:videos/%' THEN 'Storage identifier has mismatched user_id prefix'
            WHEN position('/storage/v1/object/public/videos/' IN v.video_url) > 0 THEN 'Legacy public URL marked private'
            ELSE 'External URL marked private'
          END AS blocker_reason
        FROM public.videos v
        WHERE to_jsonb(v) ->> 'visibility' = 'private'
          AND left(v.video_url, length('storage:videos/' || v.user_id::text || '/')) <> 'storage:videos/' || v.user_id::text || '/'
      $$, true, false, '')
      ELSE NULL
    END AS xml
  ) b_xml
  WHERE b_xml.xml IS NOT NULL
) sub;

ROLLBACK;

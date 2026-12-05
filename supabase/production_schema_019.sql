-- ============================================================================
-- AUPV PRODUCTION SCHEMA 019 STANDALONE ATOMIC INSTALLER
-- Target Database: rjxaxnfxgmvmlqjaxalw (Production Supabase PostgreSQL)
-- Migration ID: 20261204150000_aupv_storage_limits_and_security
--
-- Features:
-- 1. Atomic Transaction: Wrapped entirely in BEGIN ... COMMIT.
-- 2. Prerequisite Enforcement: Verifies Migration 018 (20261124140000) is recorded.
-- 3. Bucket Quotas & MIME Allowlists: Enforces 50MB limit & strict MIME types on
--    'videos' bucket, and 5MB limit & image MIME types on 'avatars' bucket.
-- 4. Upload Policy Hardening: Blocks path traversal, backslashes, and percent-encoding.
-- 5. Media URL Scheme Guard: Rejects javascript:, data:, file:, control chars, etc.
-- 6. PostgREST Reload: Dispatches NOTIFY pgrst, 'reload schema'.
-- ============================================================================

BEGIN;

-- ============================================================================
-- STEP 1: PREREQUISITE VALIDATION (Requires Migration 018 Installed First)
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM supabase_migrations.schema_migrations
    WHERE version = '20261124140000'
  ) THEN
    RAISE EXCEPTION 'Prerequisite failed: Migration 018 (20261124140000) must be applied before Migration 019'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'videos') THEN
    RAISE EXCEPTION 'Prerequisite failed: videos storage bucket does not exist' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'avatars') THEN
    RAISE EXCEPTION 'Prerequisite failed: avatars storage bucket does not exist' USING ERRCODE = 'P0002';
  END IF;
END $$;

-- ============================================================================
-- STEP 2: STORAGE BUCKET SIZE LIMITS & MIME ALLOWLISTS
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'storage' AND table_name = 'buckets' AND column_name = 'file_size_limit'
  ) THEN
    UPDATE storage.buckets
    SET file_size_limit = 52428800,
        allowed_mime_types = ARRAY[
          'video/mp4',
          'video/webm',
          'video/quicktime',
          'image/jpeg',
          'image/png',
          'image/webp'
        ]
    WHERE id = 'videos';

    UPDATE storage.buckets
    SET file_size_limit = 5242880,
        allowed_mime_types = ARRAY[
          'image/jpeg',
          'image/png',
          'image/webp'
        ]
    WHERE id = 'avatars';
  END IF;
END $$;

-- ============================================================================
-- STEP 3: HARDEN STORAGE UPLOAD RLS POLICIES
-- ============================================================================
DROP POLICY IF EXISTS "videos_auth_upload" ON storage.objects;
CREATE POLICY "videos_auth_upload" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'videos'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND name !~ '(^|/)\.\.?(/|$)'
    AND position(chr(92) in name) = 0
    AND position('%' in name) = 0
  );

DROP POLICY IF EXISTS "avatars_auth_upload" ON storage.objects;
CREATE POLICY "avatars_auth_upload" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND name !~ '(^|/)\.\.?(/|$)'
    AND position(chr(92) in name) = 0
    AND position('%' in name) = 0
  );

-- ============================================================================
-- STEP 4: SAFE MEDIA URL SCHEME TRIGGER GUARD
-- ============================================================================
CREATE OR REPLACE FUNCTION public.aupv_guard_safe_media_urls()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_video text;
  v_thumb text;
BEGIN
  v_video := btrim(COALESCE(NEW.video_url, ''));
  IF v_video = ''
     OR (
       left(v_video, 15) <> 'storage:videos/'
       AND v_video !~* '^https?://'
     )
     OR NEW.video_url ~ '[\x00-\x1F\x7F]' THEN
    RAISE EXCEPTION 'Invalid video_url scheme' USING ERRCODE = '23514';
  END IF;

  IF NEW.thumbnail_url IS NOT NULL AND btrim(NEW.thumbnail_url) <> '' THEN
    v_thumb := btrim(NEW.thumbnail_url);
    IF (left(v_thumb, 15) <> 'storage:videos/' AND v_thumb !~* '^https?://')
       OR NEW.thumbnail_url ~ '[\x00-\x1F\x7F]' THEN
      RAISE EXCEPTION 'Invalid thumbnail_url scheme' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.aupv_guard_safe_media_urls() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS aupv_guard_safe_media_urls ON public.videos;
CREATE TRIGGER aupv_guard_safe_media_urls
  BEFORE INSERT OR UPDATE OF video_url, thumbnail_url ON public.videos
  FOR EACH ROW EXECUTE FUNCTION public.aupv_guard_safe_media_urls();

-- ============================================================================
-- STEP 5: RECORD MIGRATION 019 & RELOAD POSTGREST
-- ============================================================================
INSERT INTO supabase_migrations.schema_migrations (version, name)
VALUES ('20261204150000', 'aupv_storage_limits_and_security')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

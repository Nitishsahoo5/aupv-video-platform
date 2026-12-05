-- ============================================================================
-- AUPV Migration 019: Storage Bucket Limits, MIME Restrictions & URL Safety
-- Forward-only migration (do not modify production without explicit approval).
-- ============================================================================
BEGIN;

-- 1. Enforce bucket-level file size limits and MIME allowlists when columns exist
--    (standard Supabase storage.buckets includes file_size_limit and allowed_mime_types).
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

-- 2. Harden upload policies against path traversal, percent-encoding, and ambiguous object names.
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

-- 3. Reject unsafe URL schemes (e.g. javascript:, data:, file:) and leading/trailing whitespace abuse in videos table.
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

INSERT INTO supabase_migrations.schema_migrations (version, name)
VALUES ('20261204150000', 'aupv_storage_limits_and_security')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

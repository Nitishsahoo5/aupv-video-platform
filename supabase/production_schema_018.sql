-- ============================================================================
-- AUPV PRODUCTION SCHEMA 018 STANDALONE ATOMIC INSTALLER
-- Target Database: rjxaxnfxgmvmlqjaxalw (Production Supabase PostgreSQL)
-- Migration ID: 20261124140000_aupv_thumbnail_cleanup_and_access
--
-- Features:
-- 1. Atomic Transaction: Wrapped entirely in BEGIN ... COMMIT.
-- 2. Prerequisite Enforcement: Verifies Migrations 001-017 and required tables exist.
-- 3. Storage Controls: Initial state is strictly PAUSED (is_paused = true).
-- 4. Normalization: aupv_storage_object_path unifies canonical & legacy storage references.
-- 5. Storage RLS: Extends videos_visible_read to thumbnail_url using normalized paths.
-- 6. Moderation Parity: Holds thumbnails of moderated videos; blocks modifying thumbnails.
-- 7. Concurrency & Cross-Owner Guard: Advisory locking on object paths serializes concurrent
--    visibility updates and prevents cross-owner and mixed-visibility leaks.
-- 8. Safe Cleanup Pipeline: Deduplicates enqueueing; protects referenced objects from claim.
-- 9. Safe Orphan Management: aupv_cancel_upload and aupv_reconcile_storage_orphans verify
--    normalized references before enqueueing.
-- 10. PostgREST Reload: Dispatches NOTIFY pgrst, 'reload schema'.
-- ============================================================================

BEGIN;

-- ============================================================================
-- STEP 1: PREREQUISITE VALIDATION (Fail-Safe Gate)
-- ============================================================================
DO $$
DECLARE
  v_missing_tables text[];
  v_missing_migrations text[];
  v_expected_migrations text[] := ARRAY[
    '20261121050724', '20261121060000', '20261121070000', '20261121080000',
    '20261121090000', '20261121100000', '20261121110000', '20261121120000',
    '20261121130000', '20261121140000', '20261121150000', '20261121160000',
    '20261121170000', '20261121180000', '20261121190000', '20261121200000',
    '20261121210000'
  ];
  v_mig text;
BEGIN
  -- Verify schema_migrations table exists
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables 
    WHERE table_schema = 'supabase_migrations' AND table_name = 'schema_migrations'
  ) THEN
    RAISE EXCEPTION 'Prerequisite failed: supabase_migrations.schema_migrations does not exist'
      USING ERRCODE = 'P0002';
  END IF;

  -- Verify all previous migrations (001 through 017) are recorded
  FOREACH v_mig IN ARRAY v_expected_migrations LOOP
    IF NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = v_mig) THEN
      v_missing_migrations := array_append(v_missing_migrations, v_mig);
    END IF;
  END LOOP;

  IF array_length(v_missing_migrations, 1) > 0 THEN
    RAISE EXCEPTION 'Prerequisite failed: Missing required migrations: %', array_to_string(v_missing_migrations, ', ')
      USING ERRCODE = 'P0002';
  END IF;

  -- Verify core production tables exist
  SELECT array_agg(t) INTO v_missing_tables
  FROM unnest(ARRAY[
    'videos', 'profiles', 'aupv_video_moderation', 
    'aupv_storage_cleanup_jobs', 'aupv_storage_cleanup_history'
  ]) t
  WHERE NOT EXISTS (
    SELECT 1 FROM information_schema.tables 
    WHERE table_schema = 'public' AND table_name = t
  );

  IF array_length(v_missing_tables, 1) > 0 THEN
    RAISE EXCEPTION 'Prerequisite failed: Missing required public tables: %', array_to_string(v_missing_tables, ', ')
      USING ERRCODE = 'P0002';
  END IF;

  -- Verify storage schema and buckets exist
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
    RAISE EXCEPTION 'Prerequisite failed: storage.objects table does not exist' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'videos') THEN
    RAISE EXCEPTION 'Prerequisite failed: videos storage bucket does not exist' USING ERRCODE = 'P0002';
  END IF;
END $$;

-- ============================================================================
-- STEP 2: STORAGE URL NORMALIZATION HELPER FUNCTION
-- ============================================================================
CREATE OR REPLACE FUNCTION public.aupv_storage_object_path(p_url text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN p_url IS NULL OR p_url = '' THEN NULL
    WHEN left(p_url, 15) = 'storage:videos/' THEN substr(p_url, 16)
    WHEN position('/storage/v1/object/public/videos/' in p_url) > 0 THEN
      split_part(split_part(split_part(p_url, '/storage/v1/object/public/videos/', 2), '?', 1), '#', 1)
    WHEN position('/storage/v1/object/sign/videos/' in p_url) > 0 THEN
      split_part(split_part(split_part(p_url, '/storage/v1/object/sign/videos/', 2), '?', 1), '#', 1)
    WHEN position('/storage/v1/object/authenticated/videos/' in p_url) > 0 THEN
      split_part(split_part(split_part(p_url, '/storage/v1/object/authenticated/videos/', 2), '?', 1), '#', 1)
    ELSE NULL
  END;
$$;
REVOKE ALL ON FUNCTION public.aupv_storage_object_path(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aupv_storage_object_path(text) TO anon, authenticated, service_role;

-- ============================================================================
-- STEP 3: STORAGE CLEANUP CONTROLS (INITIAL STATE STRICTLY PAUSED)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.aupv_storage_cleanup_controls (
  singleton_id integer PRIMARY KEY DEFAULT 1 CHECK (singleton_id = 1),
  is_paused boolean NOT NULL DEFAULT true,
  paused_reason text DEFAULT 'Initial pre-approval hold',
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.aupv_storage_cleanup_controls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aupv_storage_cleanup_controls FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.aupv_storage_cleanup_controls TO service_role;

-- Strictly initialize or enforce paused state on install
INSERT INTO public.aupv_storage_cleanup_controls (singleton_id, is_paused, paused_reason)
VALUES (1, true, 'Initial pre-approval hold')
ON CONFLICT (singleton_id) DO UPDATE SET is_paused = true, paused_reason = 'Initial pre-approval hold';

CREATE OR REPLACE FUNCTION public.aupv_pause_cleanup(p_reason text DEFAULT 'Operator hold')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_setting('role', true) = 'authenticated' AND NOT public.aupv_is_staff() THEN
    RAISE EXCEPTION 'Staff role required to pause storage cleanup' USING ERRCODE = '42501';
  END IF;
  UPDATE public.aupv_storage_cleanup_controls
  SET is_paused = true, paused_reason = p_reason, updated_at = now()
  WHERE singleton_id = 1;
END $$;
REVOKE ALL ON FUNCTION public.aupv_pause_cleanup(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aupv_pause_cleanup(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.aupv_resume_cleanup()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_setting('role', true) = 'authenticated' AND NOT public.aupv_is_staff() THEN
    RAISE EXCEPTION 'Staff role required to resume storage cleanup' USING ERRCODE = '42501';
  END IF;
  UPDATE public.aupv_storage_cleanup_controls
  SET is_paused = false, paused_reason = '', updated_at = now()
  WHERE singleton_id = 1;
END $$;
REVOKE ALL ON FUNCTION public.aupv_resume_cleanup() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aupv_resume_cleanup() TO authenticated, service_role;

-- ============================================================================
-- STEP 4: STORAGE BUCKET PRIVACY & NORMALIZED RLS POLICIES
-- ============================================================================
UPDATE storage.buckets SET public = false WHERE id = 'videos';
DROP POLICY IF EXISTS videos_owner_delete ON storage.objects;

DROP POLICY IF EXISTS videos_visible_read ON storage.objects;
CREATE POLICY videos_visible_read ON storage.objects FOR SELECT TO anon, authenticated
USING (bucket_id = 'videos' AND EXISTS (
  SELECT 1 FROM public.videos v
  WHERE split_part(storage.objects.name, '/', 1) = v.user_id::text
    AND (storage.objects.name = public.aupv_storage_object_path(v.video_url)
      OR storage.objects.name = public.aupv_storage_object_path(v.thumbnail_url))
    AND (v.visibility IN ('public', 'unlisted') OR v.user_id = (SELECT auth.uid()))
));

-- ============================================================================
-- STEP 5: MODERATION PARITY FOR THUMBNAIL STORAGE OBJECTS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.aupv_storage_not_held(p_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.aupv_is_staff() OR NOT EXISTS (
    SELECT 1 FROM public.aupv_video_moderation m JOIN public.videos v ON v.id = m.video_id
    WHERE split_part(p_name, '/', 1) = v.user_id::text
      AND (p_name = public.aupv_storage_object_path(v.video_url)
        OR p_name = public.aupv_storage_object_path(v.thumbnail_url))
  );
$$;
REVOKE ALL ON FUNCTION public.aupv_storage_not_held(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aupv_storage_not_held(text) TO anon, authenticated;

DROP POLICY IF EXISTS videos_moderation_storage ON storage.objects;
CREATE POLICY videos_moderation_storage ON storage.objects AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (bucket_id <> 'videos' OR public.aupv_storage_not_held(name));

CREATE OR REPLACE FUNCTION public.aupv_guard_moderated_video() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_setting('role', true) = 'authenticated' AND NOT public.aupv_is_staff()
     AND EXISTS (SELECT 1 FROM public.aupv_video_moderation WHERE video_id = OLD.id)
     AND (TG_OP = 'DELETE'
       OR public.aupv_storage_object_path(NEW.video_url) IS DISTINCT FROM public.aupv_storage_object_path(OLD.video_url)
       OR public.aupv_storage_object_path(NEW.thumbnail_url) IS DISTINCT FROM public.aupv_storage_object_path(OLD.thumbnail_url)
       OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    RAISE EXCEPTION 'A moderated video cannot be deleted or moved while on hold' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.aupv_guard_moderated_video() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS aupv_guard_moderated_video ON public.videos;
CREATE TRIGGER aupv_guard_moderated_video BEFORE DELETE OR UPDATE OF video_url, thumbnail_url, user_id ON public.videos
  FOR EACH ROW EXECUTE FUNCTION public.aupv_guard_moderated_video();

-- ============================================================================
-- STEP 6: CONCURRENT VISIBILITY & CROSS-OWNER REFERENCE GUARD
-- ============================================================================
CREATE OR REPLACE FUNCTION public.aupv_guard_private_video()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_video_path text;
  v_thumb_path text;
BEGIN
  v_video_path := public.aupv_storage_object_path(NEW.video_url);
  v_thumb_path := public.aupv_storage_object_path(NEW.thumbnail_url);

  -- 1. Cross-owner protection: Storage references must belong to NEW.user_id
  IF v_video_path IS NOT NULL AND split_part(v_video_path, '/', 1) <> NEW.user_id::text THEN
    RAISE EXCEPTION 'Video storage reference must belong to the video creator' USING ERRCODE = '23514';
  END IF;

  IF v_thumb_path IS NOT NULL AND split_part(v_thumb_path, '/', 1) <> NEW.user_id::text THEN
    RAISE EXCEPTION 'Thumbnail storage reference must belong to the video creator' USING ERRCODE = '23514';
  END IF;

  -- 2. Concurrency Serialization: Acquire per-object locks in canonical order
  -- This blocks concurrent transactions attempting to interleave visibility
  -- changes on the same storage assets until this transaction commits.
  IF v_video_path IS NOT NULL AND v_thumb_path IS NOT NULL THEN
    IF v_video_path < v_thumb_path THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || v_video_path, 0));
      PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || v_thumb_path, 0));
    ELSE
      PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || v_thumb_path, 0));
      IF v_video_path <> v_thumb_path THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || v_video_path, 0));
      END IF;
    END IF;
  ELSIF v_video_path IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || v_video_path, 0));
  ELSIF v_thumb_path IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || v_thumb_path, 0));
  END IF;

  -- 3. Visibility constraints
  IF NEW.visibility = 'private' THEN
    IF v_video_path IS NULL THEN
      RAISE EXCEPTION 'Private videos require an owned storage object' USING ERRCODE = '23514';
    END IF;
    IF NEW.thumbnail_url IS NOT NULL AND NEW.thumbnail_url <> '' AND v_thumb_path IS NULL THEN
      RAISE EXCEPTION 'Private video thumbnails require an owned storage object' USING ERRCODE = '23514';
    END IF;

    -- Mixed-visibility protection: Private videos cannot share storage with public/unlisted videos
    IF EXISTS (
      SELECT 1 FROM public.videos
      WHERE id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
        AND visibility IN ('public', 'unlisted')
        AND (
          (v_video_path IS NOT NULL AND (
            public.aupv_storage_object_path(video_url) = v_video_path
            OR public.aupv_storage_object_path(thumbnail_url) = v_video_path
          ))
          OR
          (v_thumb_path IS NOT NULL AND (
            public.aupv_storage_object_path(video_url) = v_thumb_path
            OR public.aupv_storage_object_path(thumbnail_url) = v_thumb_path
          ))
        )
    ) THEN
      RAISE EXCEPTION 'A private video cannot share storage objects with a public or unlisted video' USING ERRCODE = '23514';
    END IF;
  ELSE
    -- Non-private video: Cannot share storage with any private video
    IF EXISTS (
      SELECT 1 FROM public.videos
      WHERE id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
        AND visibility = 'private'
        AND (
          (v_video_path IS NOT NULL AND (
            public.aupv_storage_object_path(video_url) = v_video_path
            OR public.aupv_storage_object_path(thumbnail_url) = v_video_path
          ))
          OR
          (v_thumb_path IS NOT NULL AND (
            public.aupv_storage_object_path(video_url) = v_thumb_path
            OR public.aupv_storage_object_path(thumbnail_url) = v_thumb_path
          ))
        )
    ) THEN
      RAISE EXCEPTION 'A public or unlisted video cannot share storage objects with a private video' USING ERRCODE = '23514';
    END IF;
  END IF;

  -- 4. Moderation hold protection: Cannot reference storage asset of a video currently on hold
  IF EXISTS (
    SELECT 1 FROM public.aupv_video_moderation m
    JOIN public.videos v ON v.id = m.video_id
    WHERE v.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND (
        (v_video_path IS NOT NULL AND (
          public.aupv_storage_object_path(v.video_url) = v_video_path
          OR public.aupv_storage_object_path(v.thumbnail_url) = v_video_path
        ))
        OR
        (v_thumb_path IS NOT NULL AND (
          public.aupv_storage_object_path(v.video_url) = v_thumb_path
          OR public.aupv_storage_object_path(v.thumbnail_url) = v_thumb_path
        ))
      )
  ) THEN
    RAISE EXCEPTION 'Cannot reference storage asset held under moderation on another video' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.aupv_guard_private_video() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS aupv_guard_private_video ON public.videos;
CREATE TRIGGER aupv_guard_private_video BEFORE INSERT OR UPDATE OF visibility, video_url, thumbnail_url, user_id ON public.videos
FOR EACH ROW EXECUTE FUNCTION public.aupv_guard_private_video();

-- ============================================================================
-- STEP 7: REFERENCE GUARD AGAINST PENDING CLEANUP / TOMBSTONED OBJECTS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.aupv_cleanup_reference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  p text;
  thumb text;
  video_legacy boolean := false;
  video_ambiguous boolean := false;
  thumb_legacy boolean := false;
  thumb_ambiguous boolean := false;
BEGIN
  IF TG_OP = 'UPDATE'
     AND public.aupv_storage_object_path(NEW.video_url) IS NOT DISTINCT FROM public.aupv_storage_object_path(OLD.video_url)
     AND public.aupv_storage_object_path(NEW.thumbnail_url) IS NOT DISTINCT FROM public.aupv_storage_object_path(OLD.thumbnail_url) THEN
    RETURN NEW;
  END IF;

  p := public.aupv_storage_object_path(NEW.video_url);
  thumb := public.aupv_storage_object_path(NEW.thumbnail_url);

  IF TG_OP = 'INSERT' OR p IS DISTINCT FROM public.aupv_storage_object_path(OLD.video_url) THEN
    IF NEW.video_url IS NOT NULL THEN
      video_legacy := position('/storage/v1/object/public/videos/' in NEW.video_url) > 0;
      video_ambiguous := (NEW.video_url ~* '^https?://' AND
        (position(chr(92) in NEW.video_url) > 0 OR NEW.video_url ~ '(^|/)\.\.?(/|$)'))
        OR (video_legacy AND (position('%' in NEW.video_url) > 0 OR position('?' in NEW.video_url) > 0 OR position('#' in NEW.video_url) > 0));

      IF video_legacy OR video_ambiguous THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('aupv:legacy-video-references', 0));
        IF video_ambiguous AND (EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs)
                OR EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_history)) THEN
          RAISE EXCEPTION 'Ambiguous legacy references must be converted before cleanup' USING ERRCODE = '23514';
        END IF;
      END IF;
    END IF;

    IF p IS NOT NULL AND p <> '' THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p, 0));
      IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = p) THEN
        RAISE EXCEPTION 'Video object is pending cleanup' USING ERRCODE = '23514';
      END IF;
      IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_history WHERE object_name = p)
         AND NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'videos' AND name = p) THEN
        RAISE EXCEPTION 'Video object no longer exists' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'INSERT' OR thumb IS DISTINCT FROM public.aupv_storage_object_path(OLD.thumbnail_url) THEN
    IF NEW.thumbnail_url IS NOT NULL THEN
      thumb_legacy := position('/storage/v1/object/public/videos/' in NEW.thumbnail_url) > 0;
      thumb_ambiguous := (NEW.thumbnail_url ~* '^https?://' AND
        (position(chr(92) in NEW.thumbnail_url) > 0 OR NEW.thumbnail_url ~ '(^|/)\.\.?(/|$)'))
        OR (thumb_legacy AND (position('%' in NEW.thumbnail_url) > 0 OR position('?' in NEW.thumbnail_url) > 0 OR position('#' in NEW.thumbnail_url) > 0));

      IF thumb_legacy OR thumb_ambiguous THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('aupv:legacy-video-references', 0));
        IF thumb_ambiguous AND (EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs)
                OR EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_history)) THEN
          RAISE EXCEPTION 'Ambiguous legacy thumbnail references must be converted before cleanup' USING ERRCODE = '23514';
        END IF;
      END IF;
    END IF;

    IF thumb IS NOT NULL AND thumb <> '' THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || thumb, 0));
      IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = thumb) THEN
        RAISE EXCEPTION 'Thumbnail object is pending cleanup' USING ERRCODE = '23514';
      END IF;
      IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_history WHERE object_name = thumb)
         AND NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'videos' AND name = thumb) THEN
        RAISE EXCEPTION 'Thumbnail object no longer exists' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.aupv_cleanup_reference_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS aupv_cleanup_reference_guard ON public.videos;
CREATE TRIGGER aupv_cleanup_reference_guard BEFORE INSERT OR UPDATE OF video_url, thumbnail_url ON public.videos
FOR EACH ROW EXECUTE FUNCTION public.aupv_cleanup_reference_guard();

-- ============================================================================
-- STEP 8: CLEANUP ENQUEUE TRIGGER (NORMALIZED DEDUPLICATION)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.aupv_cleanup_enqueue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_old_video_path text;
  v_new_video_path text;
  v_old_thumb_path text;
  v_new_thumb_path text;
BEGIN
  v_old_video_path := public.aupv_storage_object_path(OLD.video_url);
  v_old_thumb_path := public.aupv_storage_object_path(OLD.thumbnail_url);

  IF TG_OP = 'UPDATE' THEN
    v_new_video_path := public.aupv_storage_object_path(NEW.video_url);
    v_new_thumb_path := public.aupv_storage_object_path(NEW.thumbnail_url);
    IF v_old_video_path IS NOT DISTINCT FROM v_new_video_path
       AND v_old_thumb_path IS NOT DISTINCT FROM v_new_thumb_path THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Do not queue old video file if URL contains ambiguous characters or percent encoding
  IF OLD.video_url IS NOT NULL AND (
    position('%' in OLD.video_url) > 0 OR position(chr(92) in OLD.video_url) > 0 OR OLD.video_url ~ '(^|/)\.\.?(/|$)'
  ) THEN
    v_old_video_path := NULL;
  END IF;

  -- Do not queue old thumbnail file if URL contains ambiguous characters or percent encoding
  IF OLD.thumbnail_url IS NOT NULL AND (
    position('%' in OLD.thumbnail_url) > 0 OR position(chr(92) in OLD.thumbnail_url) > 0 OR OLD.thumbnail_url ~ '(^|/)\.\.?(/|$)'
  ) THEN
    v_old_thumb_path := NULL;
  END IF;

  -- Queue old video file if owned and removed
  IF (TG_OP = 'DELETE' OR v_old_video_path IS DISTINCT FROM v_new_video_path)
     AND v_old_video_path IS NOT NULL
     AND split_part(v_old_video_path, '/', 1) = OLD.user_id::text THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || v_old_video_path, 0));
    INSERT INTO public.aupv_storage_cleanup_jobs(object_name) VALUES (v_old_video_path) ON CONFLICT DO NOTHING;
  END IF;

  -- Queue old thumbnail file if owned and removed
  IF (TG_OP = 'DELETE' OR v_old_thumb_path IS DISTINCT FROM v_new_thumb_path)
     AND v_old_thumb_path IS NOT NULL
     AND split_part(v_old_thumb_path, '/', 1) = OLD.user_id::text THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || v_old_thumb_path, 0));
    INSERT INTO public.aupv_storage_cleanup_jobs(object_name) VALUES (v_old_thumb_path) ON CONFLICT DO NOTHING;
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
REVOKE ALL ON FUNCTION public.aupv_cleanup_enqueue() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS aupv_cleanup_enqueue ON public.videos;
CREATE TRIGGER aupv_cleanup_enqueue AFTER DELETE OR UPDATE OF video_url, thumbnail_url ON public.videos
FOR EACH ROW EXECUTE FUNCTION public.aupv_cleanup_enqueue();

-- ============================================================================
-- STEP 9: WORKER CLAIM FUNCTION (RESPECTS PAUSE STATE & RE-CHECKS ALL REFERENCES)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.aupv_claim_storage_cleanup(p_name text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- Strict Check: If cleanup is paused, immediately return false without modifying state
  IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_controls WHERE is_paused = true) THEN
    RETURN false;
  END IF;

  -- Reject ambiguous or percent-encoded object names
  IF p_name IS NULL OR position('%' in p_name) > 0 OR position(chr(92) in p_name) > 0 OR p_name ~ '(^|/)\.\.?(/|$)' THEN
    RETURN false;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:legacy-video-references', 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p_name, 0));

  IF NOT EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name AND status = 'pending') THEN
    RETURN false;
  END IF;

  -- Block cleanup if legacy reference targets are unresolvable in video_url or thumbnail_url
  IF EXISTS (SELECT 1 FROM public.videos WHERE
      (position('/storage/v1/object/public/videos/' in video_url) > 0 AND
        (position('%' in video_url) > 0 OR position('?' in video_url) > 0 OR position('#' in video_url) > 0))
      OR (video_url ~* '^https?://' AND (position(chr(92) in video_url) > 0 OR video_url ~ '(^|/)\.\.?(/|$)'))
      OR (position('/storage/v1/object/public/videos/' in thumbnail_url) > 0 AND
        (position('%' in thumbnail_url) > 0 OR position('?' in thumbnail_url) > 0 OR position('#' in thumbnail_url) > 0))
      OR (thumbnail_url ~* '^https?://' AND (position(chr(92) in thumbnail_url) > 0 OR thumbnail_url ~ '(^|/)\.\.?(/|$)'))) THEN
    RETURN false;
  END IF;

  -- Re-check under lock: If any video still references this object (canonical, normalized, or legacy), discard job and protect file
  IF EXISTS (SELECT 1 FROM public.videos WHERE
      public.aupv_storage_object_path(video_url) = p_name
      OR public.aupv_storage_object_path(thumbnail_url) = p_name
      OR video_url = 'storage:videos/' || p_name
      OR thumbnail_url = 'storage:videos/' || p_name
      OR right(video_url, length('/storage/v1/object/public/videos/' || p_name)) = '/storage/v1/object/public/videos/' || p_name
      OR right(thumbnail_url, length('/storage/v1/object/public/videos/' || p_name)) = '/storage/v1/object/public/videos/' || p_name) THEN
    DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name;
    RETURN false;
  END IF;

  UPDATE public.aupv_storage_cleanup_jobs SET status = 'processing', claimed_at = now() WHERE object_name = p_name;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.aupv_claim_storage_cleanup(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aupv_claim_storage_cleanup(text) TO service_role;

-- ============================================================================
-- STEP 10: SAFE ORPHAN MANAGEMENT FUNCTIONS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.aupv_cancel_upload(p_object_name text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_clean_path text;
BEGIN
  IF v_user_id IS NULL THEN RETURN false; END IF;

  -- Reject ambiguous or percent-encoded object names
  IF p_object_name IS NULL OR p_object_name = ''
     OR position('%' in p_object_name) > 0
     OR position(chr(92) in p_object_name) > 0
     OR p_object_name ~ '(^|/)\.\.?(/|$)' THEN
    RETURN false;
  END IF;

  v_clean_path := public.aupv_storage_object_path(p_object_name);
  IF v_clean_path IS NULL THEN v_clean_path := p_object_name; END IF;

  -- Must belong to calling user
  IF split_part(v_clean_path, '/', 1) <> v_user_id::text THEN
    RETURN false;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || v_clean_path, 0));

  -- Must NOT be referenced by any existing video (checked across normalized URLs and legacy patterns)
  IF EXISTS (
    SELECT 1 FROM public.videos
    WHERE public.aupv_storage_object_path(video_url) = v_clean_path
       OR public.aupv_storage_object_path(thumbnail_url) = v_clean_path
       OR video_url = 'storage:videos/' || v_clean_path
       OR thumbnail_url = 'storage:videos/' || v_clean_path
       OR right(video_url, length('/storage/v1/object/public/videos/' || v_clean_path)) = '/storage/v1/object/public/videos/' || v_clean_path
       OR right(thumbnail_url, length('/storage/v1/object/public/videos/' || v_clean_path)) = '/storage/v1/object/public/videos/' || v_clean_path
  ) THEN
    RETURN false;
  END IF;

  INSERT INTO public.aupv_storage_cleanup_jobs (object_name)
  VALUES (v_clean_path)
  ON CONFLICT DO NOTHING;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.aupv_cancel_upload(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aupv_cancel_upload(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.aupv_reconcile_storage_orphans(p_older_than interval DEFAULT interval '2 hours')
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_count integer := 0;
  r record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:legacy-video-references', 0));

  -- 1. If ANY video has an ambiguous or percent-encoded legacy reference in video_url or thumbnail_url,
  -- abort reconciliation immediately to prevent accidental deletion of referenced objects.
  IF EXISTS (
    SELECT 1 FROM public.videos
    WHERE (
      (position('/storage/v1/object/public/videos/' in video_url) > 0 AND
        (position('%' in video_url) > 0 OR position('?' in video_url) > 0 OR position('#' in video_url) > 0))
      OR (video_url ~* '^https?://' AND (position(chr(92) in video_url) > 0 OR video_url ~ '(^|/)\.\.?(/|$)'))
      OR (position('/storage/v1/object/public/videos/' in thumbnail_url) > 0 AND
        (position('%' in thumbnail_url) > 0 OR position('?' in thumbnail_url) > 0 OR position('#' in thumbnail_url) > 0))
      OR (thumbnail_url ~* '^https?://' AND (position(chr(92) in thumbnail_url) > 0 OR thumbnail_url ~ '(^|/)\.\.?(/|$)'))
    )
  ) THEN
    RETURN 0;
  END IF;

  FOR r IN
    SELECT o.name FROM storage.objects o
    WHERE o.bucket_id = 'videos'
      AND o.created_at < now() - p_older_than
      AND NOT EXISTS (
        SELECT 1 FROM public.videos v
        WHERE split_part(o.name, '/', 1) = v.user_id::text
          AND (public.aupv_storage_object_path(v.video_url) = o.name
            OR public.aupv_storage_object_path(v.thumbnail_url) = o.name)
      )
      AND NOT EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = o.name)
      AND NOT EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_history WHERE object_name = o.name)
    LIMIT 100
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || r.name, 0));

    -- Recheck all video and thumbnail references after acquiring the object advisory lock
    IF NOT EXISTS (
      SELECT 1 FROM public.videos v
      WHERE public.aupv_storage_object_path(v.video_url) = r.name
         OR public.aupv_storage_object_path(v.thumbnail_url) = r.name
         OR v.video_url = 'storage:videos/' || r.name
         OR v.thumbnail_url = 'storage:videos/' || r.name
         OR right(v.video_url, length('/storage/v1/object/public/videos/' || r.name)) = '/storage/v1/object/public/videos/' || r.name
         OR right(v.thumbnail_url, length('/storage/v1/object/public/videos/' || r.name)) = '/storage/v1/object/public/videos/' || r.name
    ) AND NOT EXISTS (
      SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = r.name
    ) AND NOT EXISTS (
      SELECT 1 FROM public.aupv_storage_cleanup_history WHERE object_name = r.name
    ) THEN
      INSERT INTO public.aupv_storage_cleanup_jobs (object_name)
      VALUES (r.name)
      ON CONFLICT DO NOTHING;
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION public.aupv_reconcile_storage_orphans(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aupv_reconcile_storage_orphans(interval) TO service_role;

-- ============================================================================
-- STEP 11: RECORD MIGRATION 018 ONLY AFTER ALL STATEMENTS SUCCEED
-- ============================================================================
INSERT INTO supabase_migrations.schema_migrations (version, name)
VALUES ('20261124140000', 'aupv_thumbnail_cleanup_and_access')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

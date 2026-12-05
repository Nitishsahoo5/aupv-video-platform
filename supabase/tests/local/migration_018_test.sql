-- ============================================================================
-- AUPV MIGRATION 018 ISOLATED REGRESSION TEST
-- File: supabase/tests/local/migration_018_test.sql
-- Runs against aupv_test_isolated.
-- 100% self-contained; all test operations are rolled back at the end.
-- ============================================================================

\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF current_database() <> 'aupv_test_isolated' THEN
    RAISE EXCEPTION 'Test requires an isolated test database (aupv_test_isolated)';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users WHERE id = '10000000-0000-0000-0000-000000000098') THEN
    RAISE EXCEPTION 'Test fixture already exists';
  END IF;
END $$;

-- 1. Create test user accounts
INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data, is_super_admin, encrypted_password, email_confirmed_at, aud, role)
VALUES
  ('10000000-0000-0000-0000-000000000098', 'owner@aupv.test', '{}', '{}', false, 'x', now(), 'authenticated', 'authenticated'),
  ('10000000-0000-0000-0000-000000000099', 'viewer@aupv.test', '{}', '{}', false, 'x', now(), 'authenticated', 'authenticated');

-- 2. Verify videos_visible_read on storage.objects
INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
VALUES
  ('a0000000-0000-0000-0000-000000000091', '10000000-0000-0000-0000-000000000098', 'public-video',
   'storage:videos/10000000-0000-0000-0000-000000000098/pub.mp4',
   'storage:videos/10000000-0000-0000-0000-000000000098/pub-thumb.jpg', 'public'),
  ('a0000000-0000-0000-0000-000000000092', '10000000-0000-0000-0000-000000000098', 'private-video',
   'storage:videos/10000000-0000-0000-0000-000000000098/priv.mp4',
   'storage:videos/10000000-0000-0000-0000-000000000098/priv-thumb.jpg', 'private');

INSERT INTO storage.objects (bucket_id, name)
VALUES
  ('videos', '10000000-0000-0000-0000-000000000098/pub.mp4'),
  ('videos', '10000000-0000-0000-0000-000000000098/pub-thumb.jpg'),
  ('videos', '10000000-0000-0000-0000-000000000098/priv.mp4'),
  ('videos', '10000000-0000-0000-0000-000000000098/priv-thumb.jpg');

-- Check public thumbnail readability (anon context)
SET LOCAL ROLE anon;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE name = '10000000-0000-0000-0000-000000000098/pub-thumb.jpg') THEN
    RAISE EXCEPTION 'Public thumbnail not readable by anon';
  END IF;
  IF EXISTS (SELECT 1 FROM storage.objects WHERE name = '10000000-0000-0000-0000-000000000098/priv-thumb.jpg') THEN
    RAISE EXCEPTION 'Private thumbnail leaked to anon';
  END IF;
  RAISE NOTICE 'PASS Section 1: Public thumbnail readable, private thumbnail protected from anon';
END $$;
RESET ROLE;

-- 3. Verify private thumbnail ownership guard
DO $$ BEGIN
  BEGIN
    INSERT INTO public.videos (user_id, title, video_url, thumbnail_url, visibility)
    VALUES ('10000000-0000-0000-0000-000000000098', 'spoofed',
            'storage:videos/10000000-0000-0000-0000-000000000098/priv.mp4',
            'storage:videos/10000000-0000-0000-0000-000000000099/victim-thumb.jpg', 'private');
    RAISE EXCEPTION 'Expected private video thumbnail ownership check to fail';
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'PASS Section 2: Private thumbnail requires owned storage object';
  END;
END $$;

-- 4. Verify cleanup enqueue on video deletion
DELETE FROM public.videos WHERE id = 'a0000000-0000-0000-0000-000000000091';
DO $$
DECLARE
  v_count int;
  t_count int;
BEGIN
  SELECT count(*) INTO v_count FROM public.aupv_storage_cleanup_jobs
  WHERE object_name = '10000000-0000-0000-0000-000000000098/pub.mp4';

  SELECT count(*) INTO t_count FROM public.aupv_storage_cleanup_jobs
  WHERE object_name = '10000000-0000-0000-0000-000000000098/pub-thumb.jpg';

  IF v_count <> 1 THEN RAISE EXCEPTION 'Video object was not queued exactly once: %', v_count; END IF;
  IF t_count <> 1 THEN RAISE EXCEPTION 'Thumbnail object was not queued exactly once: %', t_count; END IF;
  RAISE NOTICE 'PASS Section 3: Deleted video queues video and thumbnail exactly once';
END $$;

-- 5. Verify shared thumbnail protection during claim
INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
VALUES
  ('a0000000-0000-0000-0000-000000000093', '10000000-0000-0000-0000-000000000098', 'shared-1',
   'storage:videos/10000000-0000-0000-0000-000000000098/v3.mp4',
   'storage:videos/10000000-0000-0000-0000-000000000098/shared-thumb.jpg', 'public'),
  ('a0000000-0000-0000-0000-000000000094', '10000000-0000-0000-0000-000000000098', 'shared-2',
   'storage:videos/10000000-0000-0000-0000-000000000098/v4.mp4',
   'storage:videos/10000000-0000-0000-0000-000000000098/shared-thumb.jpg', 'public');

INSERT INTO storage.objects (bucket_id, name)
VALUES ('videos', '10000000-0000-0000-0000-000000000098/shared-thumb.jpg');

-- Delete shared-1: shared-thumb.jpg is queued
DELETE FROM public.videos WHERE id = 'a0000000-0000-0000-0000-000000000093';

-- Claim worker attempts to claim shared-thumb.jpg while shared-2 is still using it
SET LOCAL ROLE service_role;
DO $$
DECLARE
  p text := '10000000-0000-0000-0000-000000000098/shared-thumb.jpg';
BEGIN
  IF public.aupv_claim_storage_cleanup(p) THEN
    RAISE EXCEPTION 'Claimed a shared thumbnail that is still in use!';
  END IF;
  IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = p) THEN
    RAISE EXCEPTION 'Referenced cleanup job was not cancelled';
  END IF;
  RAISE NOTICE 'PASS Section 4: Shared thumbnail cannot be claimed or accidentally deleted';
END $$;
RESET ROLE;

-- 6. Verify reference guard blocks attaching pending or tombstoned thumbnail
DO $$
DECLARE
  p text := '10000000-0000-0000-0000-000000000098/priv-thumb.jpg';
BEGIN
  INSERT INTO public.aupv_storage_cleanup_jobs (object_name, status) VALUES (p, 'pending')
  ON CONFLICT (object_name) DO UPDATE SET status = 'pending';

  BEGIN
    INSERT INTO public.videos (user_id, title, video_url, thumbnail_url, visibility)
    VALUES ('10000000-0000-0000-0000-000000000098', 'racing-thumb',
            'storage:videos/10000000-0000-0000-0000-000000000098/new.mp4',
            'storage:videos/' || p, 'public');
    RAISE EXCEPTION 'Expected reference guard to block pending thumbnail';
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'PASS Section 5: Reference guard blocks pending cleanup thumbnail';
  END;
END $$;

RAISE NOTICE '=== ALL MIGRATION 018 VERIFICATION CHECKS PASSED ===';

-- Roll back all test changes
ROLLBACK;

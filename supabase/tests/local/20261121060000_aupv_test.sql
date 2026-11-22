-- ============================================================
-- AUPV Migration 002 — Isolated SQL Test Script v3
-- File: supabase/tests/local/20261121060000_aupv_test.sql
--
-- PURPOSE: Verify Migration 002 behaviour in an isolated local
-- PostgreSQL instance ONLY. Never run against production.
--
-- STRUCTURE:
--   1. assert() helper function  — plain SQL CREATE FUNCTION
--   2. Fixture INSERT/UPDATE     — plain SQL
--   3. DO $TEST$ block           — all 22 tests in one PL/pgSQL block
--      - DECLARE section holds all variables used by sub-blocks
--      - Sub-blocks (T13, T18, T21) use BEGIN...END without DECLARE
--        so they do not accidentally close the outer block
--      - SET LOCAL / RESET are valid inside PL/pgSQL blocks
--   4. Teardown DELETE/DROP      — plain SQL
--
-- SYNTAX RULES APPLIED:
--   - PERFORM, RAISE, SET LOCAL, RESET: valid only inside PL/pgSQL
--   - Inner sub-block variables declared in the OUTER DECLARE section
--   - Inner blocks written as BEGIN...EXCEPTION...END (no DECLARE)
--   - This prevents END; of a sub-block from closing the outer block
--
-- EXPECTED: 22 NOTICE lines each reading 'PASS: <label>'.
-- Any RAISE EXCEPTION aborts the DO block and reports the label.
-- ============================================================

-- ============================================================
-- TEST HARNESS
-- ============================================================
BEGIN;

DO $$ BEGIN
  IF current_database() <> 'aupv_test_isolated' THEN
    RAISE EXCEPTION 'Tests require aupv_test_isolated';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users WHERE id IN ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000003'))
    OR EXISTS (SELECT 1 FROM videos WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001')
    OR EXISTS (SELECT 1 FROM collections WHERE id IN ('cccccccc-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000002'))
    OR EXISTS (SELECT 1 FROM collection_items WHERE id = 'dddddddd-0000-0000-0000-000000000001') THEN
    RAISE EXCEPTION 'Test fixture IDs already exist; refusing to reuse existing data';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.aupv_assert(condition boolean, label text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF condition IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL: %', label;
  END IF;
  RAISE NOTICE 'PASS: %', label;
END;
$$;

-- ============================================================
-- FIXTURE DATA
-- ============================================================
INSERT INTO auth.users (
  id, email, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data,
  is_super_admin, encrypted_password,
  email_confirmed_at, aud, role
) VALUES
  ('00000000-0000-0000-0000-000000000001','user_a@test.local',now(),now(),'{}','{}',false,'x',now(),'authenticated','authenticated'),
  ('00000000-0000-0000-0000-000000000002','user_b@test.local',now(),now(),'{}','{}',false,'x',now(),'authenticated','authenticated'),
  ('00000000-0000-0000-0000-000000000003','admin_c@test.local',now(),now(),'{}','{}',false,'x',now(),'authenticated','authenticated')
ON CONFLICT (id) DO NOTHING;

INSERT INTO profiles (id, display_name, bio, avatar_url) VALUES
  ('00000000-0000-0000-0000-000000000001','User A','',''),
  ('00000000-0000-0000-0000-000000000002','User B','',''),
  ('00000000-0000-0000-0000-000000000003','Admin C','','')
ON CONFLICT (id) DO NOTHING;

UPDATE profiles SET role = 'admin'
WHERE id = '00000000-0000-0000-0000-000000000003';

INSERT INTO videos (id, user_id, title, description, video_url) VALUES (
  'aaaaaaaa-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000001',
  'Test Video', 'desc', 'https://example.com/test.mp4'
) ON CONFLICT (id) DO NOTHING;

-- ============================================================
-- ALL 22 TESTS
-- ============================================================
-- Variables for sub-blocks (T13, T18, T21) are declared here in
-- the outer DECLARE section. Sub-blocks use BEGIN...END without
-- their own DECLARE, so their END; does not close the outer block.
-- ============================================================
DO $TEST$
DECLARE
  v_before  int;
  v_rows    int;
  raised    boolean;
BEGIN

-- ============================================================
-- T1: Schema — new columns exist
-- ============================================================
PERFORM pg_temp.aupv_assert(
  EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'profiles'
            AND column_name = 'role'),
  'T1a: profiles.role column exists');

PERFORM pg_temp.aupv_assert(
  EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'videos'
            AND column_name = 'visibility'),
  'T1b: videos.visibility column exists');

PERFORM pg_temp.aupv_assert(
  EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'videos'
            AND column_name = 'tags'),
  'T1c: videos.tags column exists');

PERFORM pg_temp.aupv_assert(
  EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'videos'
            AND column_name = 'search_vector'),
  'T1d: videos.search_vector column exists');


-- ============================================================
-- T2: Schema — new tables exist
-- ============================================================
PERFORM pg_temp.aupv_assert(
  EXISTS (SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'notifications'),
  'T2a: notifications table exists');

PERFORM pg_temp.aupv_assert(
  EXISTS (SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'watch_history'),
  'T2b: watch_history table exists');

PERFORM pg_temp.aupv_assert(
  EXISTS (SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'video_reports'),
  'T2c: video_reports table exists');

PERFORM pg_temp.aupv_assert(
  EXISTS (SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'view_events'),
  'T2d: view_events table exists');


-- ============================================================
-- T3: profiles.role — default is 'user'
-- ============================================================
PERFORM pg_temp.aupv_assert(
  (SELECT role FROM profiles
   WHERE id = '00000000-0000-0000-0000-000000000001') = 'user',
  'T3: profiles.role defaults to user');


-- ============================================================
-- T4: aupv_get_own_role() — EXECUTE revoked from authenticated/anon
-- ============================================================
PERFORM pg_temp.aupv_assert(
  NOT has_function_privilege('authenticated',
      'public.aupv_get_own_role()', 'EXECUTE'),
  'T4a: aupv_get_own_role EXECUTE not granted to authenticated');

PERFORM pg_temp.aupv_assert(
  NOT has_function_privilege('anon',
      'public.aupv_get_own_role()', 'EXECUTE'),
  'T4b: aupv_get_own_role EXECUTE not granted to anon');


-- ============================================================
-- T5: cleanup_view_events() — EXECUTE revoked from authenticated/anon
-- ============================================================
PERFORM pg_temp.aupv_assert(
  NOT has_function_privilege('authenticated',
      'public.cleanup_view_events()', 'EXECUTE'),
  'T5a: cleanup_view_events EXECUTE not granted to authenticated');

PERFORM pg_temp.aupv_assert(
  NOT has_function_privilege('anon',
      'public.cleanup_view_events()', 'EXECUTE'),
  'T5b: cleanup_view_events EXECUTE not granted to anon');


-- ============================================================
-- T6: increment_view_count — EXECUTE granted to authenticated
-- ============================================================
PERFORM pg_temp.aupv_assert(
  has_function_privilege('authenticated',
      'public.increment_view_count(uuid)', 'EXECUTE'),
  'T6a: increment_view_count(uuid) EXECUTE granted to authenticated');

PERFORM pg_temp.aupv_assert(
  has_function_privilege('authenticated',
      'public.increment_view_count(uuid, text)', 'EXECUTE'),
  'T6b: increment_view_count(uuid,text) EXECUTE granted to authenticated');


-- ============================================================
-- T7: Boost trigger — INSERT increments boost_count
-- ============================================================
PERFORM pg_temp.aupv_assert(
  (SELECT boost_count FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0,
  'T7a: boost_count starts at 0');

INSERT INTO boosts (user_id, video_id)
VALUES ('00000000-0000-0000-0000-000000000002',
        'aaaaaaaa-0000-0000-0000-000000000001');

PERFORM pg_temp.aupv_assert(
  (SELECT boost_count FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 1,
  'T7b: boost_count = 1 after INSERT into boosts');


-- ============================================================
-- T8: Boost trigger — DELETE decrements, GREATEST floor at 0
-- ============================================================
DELETE FROM boosts
WHERE user_id = '00000000-0000-0000-0000-000000000002'
  AND video_id = 'aaaaaaaa-0000-0000-0000-000000000001';

PERFORM pg_temp.aupv_assert(
  (SELECT boost_count FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0,
  'T8a: boost_count = 0 after DELETE from boosts');

-- Force count to 0, fire DELETE trigger — must not go negative
UPDATE videos SET boost_count = 0
WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
INSERT INTO boosts (user_id, video_id)
VALUES ('00000000-0000-0000-0000-000000000001',
        'aaaaaaaa-0000-0000-0000-000000000001');
UPDATE videos SET boost_count = 0
WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
DELETE FROM boosts
WHERE user_id = '00000000-0000-0000-0000-000000000001'
  AND video_id = 'aaaaaaaa-0000-0000-0000-000000000001';

PERFORM pg_temp.aupv_assert(
  (SELECT boost_count FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0,
  'T8b: boost_count floor at 0 (GREATEST guard)');


-- ============================================================
-- T9: Downvote trigger — INSERT/DELETE
-- ============================================================
INSERT INTO downvotes (user_id, video_id)
VALUES ('00000000-0000-0000-0000-000000000002',
        'aaaaaaaa-0000-0000-0000-000000000001');

PERFORM pg_temp.aupv_assert(
  (SELECT downvote_count FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 1,
  'T9a: downvote_count = 1 after INSERT into downvotes');

DELETE FROM downvotes
WHERE user_id = '00000000-0000-0000-0000-000000000002'
  AND video_id = 'aaaaaaaa-0000-0000-0000-000000000001';

PERFORM pg_temp.aupv_assert(
  (SELECT downvote_count FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0,
  'T9b: downvote_count = 0 after DELETE from downvotes');


-- ============================================================
-- T10: View count RPC — basic increment (no fingerprint)
-- ============================================================
UPDATE videos SET view_count = 0
WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';

PERFORM increment_view_count(
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid);

PERFORM pg_temp.aupv_assert(
  (SELECT view_count FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 1,
  'T10: view_count = 1 after increment_view_count(uuid)');


-- ============================================================
-- T11: View count dedup — same fingerprint within 1 hour
-- ============================================================
UPDATE videos SET view_count = 0
WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
DELETE FROM view_events
WHERE video_id = 'aaaaaaaa-0000-0000-0000-000000000001';

PERFORM increment_view_count(
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid, 'test-fingerprint-abc');

PERFORM pg_temp.aupv_assert(
  (SELECT view_count FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 1,
  'T11a: first view with fingerprint counted');

-- Same fingerprint again within 1 hour — must NOT count
PERFORM increment_view_count(
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid, 'test-fingerprint-abc');

PERFORM pg_temp.aupv_assert(
  (SELECT view_count FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 1,
  'T11b: duplicate fingerprint within 1 hour not counted');

-- Different fingerprint — must count
PERFORM increment_view_count(
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid, 'test-fingerprint-xyz');

PERFORM pg_temp.aupv_assert(
  (SELECT view_count FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 2,
  'T11c: different fingerprint counted as new view');


-- ============================================================
-- T12: View count dedup — expired fingerprint (> 1 hour) recounts
-- ============================================================
UPDATE view_events
SET viewed_at = now() - interval '2 hours'
WHERE video_id = 'aaaaaaaa-0000-0000-0000-000000000001'
  AND viewer_fingerprint =
      encode(digest('test-fingerprint-abc', 'sha256'), 'hex');

PERFORM increment_view_count(
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid, 'test-fingerprint-abc');

PERFORM pg_temp.aupv_assert(
  (SELECT view_count FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 3,
  'T12: expired fingerprint (> 1 hour) counted again');


-- ============================================================
-- T13: View count — empty fingerprint always counts (no dedup)
-- Uses v_before declared in outer DECLARE section.
-- Sub-block has no DECLARE so its END does not close the outer block.
-- ============================================================
SELECT view_count INTO v_before
FROM videos WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';

PERFORM increment_view_count(
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid, '');
PERFORM increment_view_count(
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid, '');

PERFORM pg_temp.aupv_assert(
  (SELECT view_count FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = v_before + 2,
  'T13: empty fingerprint always increments (no dedup)');


-- ============================================================
-- T14: cleanup_view_events — removes rows older than 2 hours
-- ============================================================
DELETE FROM view_events
WHERE video_id = 'aaaaaaaa-0000-0000-0000-000000000001';

INSERT INTO view_events (video_id, viewer_fingerprint, viewed_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'old-fp-1',
   now() - interval '3 hours'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'old-fp-2',
   now() - interval '2 hours' - interval '1 second'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'recent-fp',
   now() - interval '30 minutes');

PERFORM cleanup_view_events();

PERFORM pg_temp.aupv_assert(
  (SELECT count(*)::int FROM view_events
   WHERE video_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 1,
  'T14a: cleanup_view_events removes rows older than 2 hours');

PERFORM pg_temp.aupv_assert(
  EXISTS (SELECT 1 FROM view_events
          WHERE video_id = 'aaaaaaaa-0000-0000-0000-000000000001'
            AND viewer_fingerprint = 'recent-fp'),
  'T14b: cleanup_view_events retains rows within 2 hours');


-- ============================================================
-- T15: Collections RLS — private collection hidden from non-owner
-- SET LOCAL role switches the session role; RLS is enforced for
-- non-superuser roles. auth.uid() reads request.jwt.claims GUC.
-- ============================================================
INSERT INTO collections (id, user_id, name, is_public) VALUES (
  'cccccccc-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000001',
  'Private Collection', false
) ON CONFLICT (id) DO NOTHING;

SET LOCAL role = authenticated;
SET LOCAL "request.jwt.claims" =
  '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}';

PERFORM pg_temp.aupv_assert(
  NOT EXISTS (SELECT 1 FROM collections
              WHERE id = 'cccccccc-0000-0000-0000-000000000001'),
  'T15a: private collection invisible to non-owner (User B)');

SET LOCAL "request.jwt.claims" =
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';

PERFORM pg_temp.aupv_assert(
  EXISTS (SELECT 1 FROM collections
          WHERE id = 'cccccccc-0000-0000-0000-000000000001'),
  'T15b: private collection visible to owner (User A)');

RESET role;
RESET "request.jwt.claims";


-- ============================================================
-- T16: Collections RLS — public collection visible to all
-- ============================================================
INSERT INTO collections (id, user_id, name, is_public) VALUES (
  'cccccccc-0000-0000-0000-000000000002',
  '00000000-0000-0000-0000-000000000001',
  'Public Collection', true
) ON CONFLICT (id) DO NOTHING;

SET LOCAL role = authenticated;
SET LOCAL "request.jwt.claims" =
  '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}';

PERFORM pg_temp.aupv_assert(
  EXISTS (SELECT 1 FROM collections
          WHERE id = 'cccccccc-0000-0000-0000-000000000002'),
  'T16: public collection visible to non-owner (User B)');

RESET role;
RESET "request.jwt.claims";


-- ============================================================
-- T17: collection_items RLS — items of private collection hidden
-- ============================================================
INSERT INTO collection_items (id, collection_id, video_id, added_by)
VALUES (
  'dddddddd-0000-0000-0000-000000000001',
  'cccccccc-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000001'
) ON CONFLICT (id) DO NOTHING;

SET LOCAL role = authenticated;
SET LOCAL "request.jwt.claims" =
  '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}';

PERFORM pg_temp.aupv_assert(
  NOT EXISTS (SELECT 1 FROM collection_items
              WHERE id = 'dddddddd-0000-0000-0000-000000000001'),
  'T17: collection_items of private collection hidden from non-owner');

RESET role;
RESET "request.jwt.claims";


-- ============================================================
-- T18: Admin role — ordinary user cannot self-promote
-- aupv_get_own_role() is SECURITY DEFINER so it reads the stored
-- role as the function owner (postgres), bypassing SET LOCAL role.
-- Uses `raised` declared in outer DECLARE section.
-- Sub-block has no DECLARE so its END does not close the outer block.
-- ============================================================
SET LOCAL role = authenticated;
SET LOCAL "request.jwt.claims" =
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';

raised := false;
v_rows := 0;
BEGIN
  UPDATE profiles SET role = 'admin'
  WHERE id = '00000000-0000-0000-0000-000000000001';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
EXCEPTION WHEN check_violation THEN
  raised := true;
END;

PERFORM pg_temp.aupv_assert(
  (raised OR v_rows = 1) AND (SELECT role FROM profiles
             WHERE id = '00000000-0000-0000-0000-000000000001') = 'user',
  'T18: ordinary user cannot self-promote to admin');

RESET role;
RESET "request.jwt.claims";


-- ============================================================
-- T19: Admin role — admin can promote another user
-- ============================================================
SET LOCAL role = authenticated;
SET LOCAL "request.jwt.claims" =
  '{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated"}';

UPDATE profiles SET role = 'moderator'
WHERE id = '00000000-0000-0000-0000-000000000002';

PERFORM pg_temp.aupv_assert(
  (SELECT role FROM profiles
   WHERE id = '00000000-0000-0000-0000-000000000002') = 'moderator',
  'T19: admin can promote another user to moderator');

RESET role;
RESET "request.jwt.claims";

-- Restore User B to 'user' as superuser (no SET LOCAL active)
UPDATE profiles SET role = 'user'
WHERE id = '00000000-0000-0000-0000-000000000002';


-- ============================================================
-- T20: notify_new_follower trigger — inserts notification on follow
-- ============================================================
INSERT INTO follows (follower_id, creator_id) VALUES (
  '00000000-0000-0000-0000-000000000002',
  '00000000-0000-0000-0000-000000000001'
) ON CONFLICT DO NOTHING;

PERFORM pg_temp.aupv_assert(
  EXISTS (SELECT 1 FROM notifications
          WHERE user_id = '00000000-0000-0000-0000-000000000001'
            AND type = 'new_follower'),
  'T20: notify_new_follower trigger inserts notification for creator');


-- ============================================================
-- T21: videos.visibility — default 'public', CHECK constraint
-- Uses `raised` declared in outer DECLARE section.
-- Sub-block has no DECLARE so its END does not close the outer block.
-- ============================================================
PERFORM pg_temp.aupv_assert(
  (SELECT visibility FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 'public',
  'T21a: videos.visibility defaults to public');

raised := false;
BEGIN
  UPDATE videos SET visibility = 'secret'
  WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
EXCEPTION WHEN check_violation THEN
  raised := true;
END;

PERFORM pg_temp.aupv_assert(raised, 'T21b: visibility CHECK rejects invalid value');


-- ============================================================
-- T22: search_vector — populated from title + description
-- ============================================================
PERFORM pg_temp.aupv_assert(
  (SELECT search_vector FROM videos
   WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') IS NOT NULL,
  'T22a: search_vector is not null');

PERFORM pg_temp.aupv_assert(
  (SELECT search_vector @@ to_tsquery('english', 'Test')
   FROM videos WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  'T22b: search_vector matches title word');


RAISE NOTICE '=== All 22 tests completed. ===';

END $TEST$;

-- Roll back fixtures and all test changes.
ROLLBACK;

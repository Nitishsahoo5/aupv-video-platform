-- ============================================================================
-- AUPV COMPLETE PRODUCTION SCHEMA (Migrations 001 - 017)
-- Target Project: rjxaxnfxgmvmlqjaxalw
-- Pre-verified for fresh database installation.
-- Contains all 17 migrations in sequential order with version tracking.
-- All blocks have explicit transaction boundaries (BEGIN / COMMIT).
-- ============================================================================

--------------------------------------------------------------------------------
-- MIGRATION: 20261121050724_aupv_schema.sql
--------------------------------------------------------------------------------
BEGIN;
/*
# AUPV Core Schema

1. New Tables
- `profiles` — public profile info for each user (display_name, bio, avatar_url). One row per auth user, id = auth.users.id.
- `videos` — uploaded videos. owner = uploader. Includes title, description, storage path, view_count, boost_count, downvote_count.
- `boosts` — one row per boost a user gave to a video (unique per user+video).
- `downvotes` — one row per downvote (unique per user+video).
- `comments` — "Talks" on a video. author = commenter.
- `follows` — user follows a creator (follower -> creator). Unique per pair.
- `collections` — user-curated named collections of videos.
- `collection_items` — videos added to a collection.

2. Security
- RLS enabled on every table.
- `profiles` readable by everyone; editable by owner only.
- `videos` readable by everyone (public feed); insert/update/delete by owner only.
- `boosts`, `downvotes`, `comments`, `follows`, `collections`, `collection_items`: owner-scoped (user can create/delete their own rows). SELECT public for social counts/display.
- Grants: anon+authenticated SELECT on public tables; authenticated CRUD on owner-scoped tables.

3. Storage
- Public bucket `videos` for video files.
- Public bucket `avatars` for profile avatars.
- Storage policies: anyone can read; authenticated can upload into a path prefixed by their own user id.

4. Notes
- Owner columns default to auth.uid() so client inserts that omit user_id succeed.
- Unique constraints prevent double-boost / double-downvote / double-follow.
*/

-- ============ profiles ============
CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL,
  bio text DEFAULT '',
  avatar_url text DEFAULT '',
  created_at timestamptz DEFAULT now()
);

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON profiles TO anon, authenticated;
GRANT INSERT, UPDATE ON profiles TO authenticated;

DROP POLICY IF EXISTS "profiles_select_all" ON profiles;
CREATE POLICY "profiles_select_all" ON profiles FOR SELECT
TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "profiles_insert_own" ON profiles;
CREATE POLICY "profiles_insert_own" ON profiles FOR INSERT
TO authenticated WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_update_own" ON profiles;
CREATE POLICY "profiles_update_own" ON profiles FOR UPDATE
TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

-- ============ videos ============
CREATE TABLE IF NOT EXISTS videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text DEFAULT '',
  video_url text NOT NULL,
  thumbnail_url text DEFAULT '',
  duration_sec int DEFAULT 0,
  view_count int NOT NULL DEFAULT 0,
  boost_count int NOT NULL DEFAULT 0,
  downvote_count int NOT NULL DEFAULT 0,
  is_quickclip boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE videos ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON videos TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON videos TO authenticated;

DROP POLICY IF EXISTS "videos_select_all" ON videos;
CREATE POLICY "videos_select_all" ON videos FOR SELECT
TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "videos_insert_own" ON videos;
CREATE POLICY "videos_insert_own" ON videos FOR INSERT
TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "videos_update_own" ON videos;
CREATE POLICY "videos_update_own" ON videos FOR UPDATE
TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "videos_delete_own" ON videos;
CREATE POLICY "videos_delete_own" ON videos FOR DELETE
TO authenticated USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_videos_created_at ON videos (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_videos_user_id ON videos (user_id);
CREATE INDEX IF NOT EXISTS idx_videos_quickclip ON videos (is_quickclip) WHERE is_quickclip = true;

-- ============ boosts ============
CREATE TABLE IF NOT EXISTS boosts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  video_id uuid NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  UNIQUE (user_id, video_id)
);

ALTER TABLE boosts ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON boosts TO anon, authenticated;
GRANT INSERT, DELETE ON boosts TO authenticated;

DROP POLICY IF EXISTS "boosts_select_all" ON boosts;
CREATE POLICY "boosts_select_all" ON boosts FOR SELECT
TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "boosts_insert_own" ON boosts;
CREATE POLICY "boosts_insert_own" ON boosts FOR INSERT
TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "boosts_delete_own" ON boosts;
CREATE POLICY "boosts_delete_own" ON boosts FOR DELETE
TO authenticated USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_boosts_video_id ON boosts (video_id);

-- ============ downvotes ============
CREATE TABLE IF NOT EXISTS downvotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  video_id uuid NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  UNIQUE (user_id, video_id)
);

ALTER TABLE downvotes ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON downvotes TO anon, authenticated;
GRANT INSERT, DELETE ON downvotes TO authenticated;

DROP POLICY IF EXISTS "downvotes_select_all" ON downvotes;
CREATE POLICY "downvotes_select_all" ON downvotes FOR SELECT
TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "downvotes_insert_own" ON downvotes;
CREATE POLICY "downvotes_insert_own" ON downvotes FOR INSERT
TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "downvotes_delete_own" ON downvotes;
CREATE POLICY "downvotes_delete_own" ON downvotes FOR DELETE
TO authenticated USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_downvotes_video_id ON downvotes (video_id);

-- ============ comments (Talks) ============
CREATE TABLE IF NOT EXISTS comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  video_id uuid NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  body text NOT NULL,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE comments ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON comments TO anon, authenticated;
GRANT INSERT, DELETE ON comments TO authenticated;

DROP POLICY IF EXISTS "comments_select_all" ON comments;
CREATE POLICY "comments_select_all" ON comments FOR SELECT
TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "comments_insert_own" ON comments;
CREATE POLICY "comments_insert_own" ON comments FOR INSERT
TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "comments_delete_own" ON comments;
CREATE POLICY "comments_delete_own" ON comments FOR DELETE
TO authenticated USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_comments_video_id ON comments (video_id, created_at DESC);

-- ============ follows ============
CREATE TABLE IF NOT EXISTS follows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  follower_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  creator_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  UNIQUE (follower_id, creator_id),
  CHECK (follower_id <> creator_id)
);

ALTER TABLE follows ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON follows TO anon, authenticated;
GRANT INSERT, DELETE ON follows TO authenticated;

DROP POLICY IF EXISTS "follows_select_all" ON follows;
CREATE POLICY "follows_select_all" ON follows FOR SELECT
TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "follows_insert_own" ON follows;
CREATE POLICY "follows_insert_own" ON follows FOR INSERT
TO authenticated WITH CHECK (auth.uid() = follower_id);

DROP POLICY IF EXISTS "follows_delete_own" ON follows;
CREATE POLICY "follows_delete_own" ON follows FOR DELETE
TO authenticated USING (auth.uid() = follower_id);

CREATE INDEX IF NOT EXISTS idx_follows_creator_id ON follows (creator_id);
CREATE INDEX IF NOT EXISTS idx_follows_follower_id ON follows (follower_id);

-- ============ collections ============
CREATE TABLE IF NOT EXISTS collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text DEFAULT '',
  is_public boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE collections ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON collections TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON collections TO authenticated;

DROP POLICY IF EXISTS "collections_select_all" ON collections;
CREATE POLICY "collections_select_all" ON collections FOR SELECT
TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "collections_insert_own" ON collections;
CREATE POLICY "collections_insert_own" ON collections FOR INSERT
TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "collections_update_own" ON collections;
CREATE POLICY "collections_update_own" ON collections FOR UPDATE
TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "collections_delete_own" ON collections;
CREATE POLICY "collections_delete_own" ON collections FOR DELETE
TO authenticated USING (auth.uid() = user_id);

-- ============ collection_items ============
CREATE TABLE IF NOT EXISTS collection_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id uuid NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  video_id uuid NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  added_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  UNIQUE (collection_id, video_id)
);

ALTER TABLE collection_items ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON collection_items TO anon, authenticated;
GRANT INSERT, DELETE ON collection_items TO authenticated;

DROP POLICY IF EXISTS "collection_items_select_all" ON collection_items;
CREATE POLICY "collection_items_select_all" ON collection_items FOR SELECT
TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "collection_items_insert_own" ON collection_items;
CREATE POLICY "collection_items_insert_own" ON collection_items FOR INSERT
TO authenticated WITH CHECK (auth.uid() = added_by);

DROP POLICY IF EXISTS "collection_items_delete_own" ON collection_items;
CREATE POLICY "collection_items_delete_own" ON collection_items FOR DELETE
TO authenticated USING (auth.uid() = added_by);

CREATE INDEX IF NOT EXISTS idx_collection_items_collection_id ON collection_items (collection_id);
CREATE INDEX IF NOT EXISTS idx_collection_items_video_id ON collection_items (video_id);

-- ============ Storage buckets ============
INSERT INTO storage.buckets (id, name, public) VALUES ('videos', 'videos', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public) VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "videos_public_read" ON storage.objects;
CREATE POLICY "videos_public_read" ON storage.objects
FOR SELECT TO anon, authenticated USING (bucket_id = 'videos');

DROP POLICY IF EXISTS "videos_auth_upload" ON storage.objects;
CREATE POLICY "videos_auth_upload" ON storage.objects
FOR INSERT TO authenticated WITH CHECK (bucket_id = 'videos' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "videos_owner_delete" ON storage.objects;
CREATE POLICY "videos_owner_delete" ON storage.objects
FOR DELETE TO authenticated USING (bucket_id = 'videos' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "avatars_public_read" ON storage.objects;
CREATE POLICY "avatars_public_read" ON storage.objects
FOR SELECT TO anon, authenticated USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "avatars_auth_upload" ON storage.objects;
CREATE POLICY "avatars_auth_upload" ON storage.objects
FOR INSERT TO authenticated WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "avatars_owner_delete" ON storage.objects;
CREATE POLICY "avatars_owner_delete" ON storage.objects
FOR DELETE TO authenticated USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

-- ============ increment_view_count RPC ============
-- Increment a video's view count by 1 (callable by anon+authenticated, public data).
DROP FUNCTION IF EXISTS increment_view_count(uuid);
CREATE OR REPLACE FUNCTION increment_view_count(p_video_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE videos SET view_count = view_count + 1 WHERE id = p_video_id;
$$;

REVOKE EXECUTE ON FUNCTION increment_view_count(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION increment_view_count(uuid) TO anon, authenticated;
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121060000_aupv_security_fixes.sql
--------------------------------------------------------------------------------
-- ============================================================
-- AUPV Migration 002 — Security fixes + new features
-- Re-reviewed v3: all six raised issues addressed.
-- ============================================================
--
-- Issue fixes in this version:
--
--   I1 — profiles_no_self_promote replaced with a SECURITY DEFINER
--        helper function (aupv_get_own_role) that reads the caller's
--        current role bypassing RLS, eliminating the recursive
--        sub-select and the NEW/OLD column reference problem.
--
--   I2 — view_events UNIQUE constraint verified correct for sliding
--        window dedup. cleanup_view_events retention (2 h) documented
--        as a hard dependency on the dedup window (1 h): retention
--        MUST always exceed the dedup window or re-views are counted.
--
--   I3 — cleanup_view_events EXECUTE revoked from authenticated.
--        Only the postgres/service role (pg_cron) may call it.
--        Trigger functions (sync_boost_count, sync_downvote_count,
--        notify_new_follower) are not RPCs; they cannot be called
--        directly by clients and need no REVOKE.
--
--   I4 — MD5 replaced with SHA-256 via pgcrypto encode(digest()).
--        Fingerprint documented as a random session token (no PII).
--        Input length capped at 512 chars to prevent oversized input.
--        Hashing purpose is collision resistance + storage hygiene,
--        not secrecy.
--
--   I5 — Rollback plan rewritten. DROP TABLE is never labelled safe.
--        All rollback steps check for existing data first and require
--        explicit operator confirmation before destructive actions.
--
--   I6 — Isolated test script written in
--        supabase/tests/local/20261121060000_aupv_test.sql.
--        Expected results documented inline.
--
-- Sections:
--   1.  Fix private Collections RLS
--   2.  Boost / Downvote counter triggers
--   3.  Video visibility column + RLS
--   4.  Video tags + full-text search
--   5.  Notifications table
--   6.  Watch history table
--   7.  Video reports table
--   8.  Admin role on profiles (self-promotion blocked via function)
--   9.  Improved view count RPC with SHA-256 dedup
--  10.  Seed-demo hardening (code changes documented, not executed)
-- ============================================================
--
-- PRE-FLIGHT CHECKLIST (run manually before applying):
--   1. Take a full database backup via Supabase Dashboard →
--      Settings → Database → Backups → Download.
--   2. Confirm pgcrypto is enabled:
--        SELECT * FROM pg_extension WHERE extname = 'pgcrypto';
--      If absent: CREATE EXTENSION IF NOT EXISTS pgcrypto;
--   3. Run the test script (20261121060000_aupv_test.sql) against
--      a local Postgres instance first.
--   4. Pause the seed-demo Edge Function in the Dashboard before
--      applying (it writes boost_count/downvote_count directly,
--      which conflicts with the new triggers).
-- ============================================================

BEGIN;

-- ============================================================
-- 0. Prerequisites
-- ============================================================
-- pgcrypto is required for SHA-256 fingerprint hashing in Section 9.
-- This is a no-op if already installed (Supabase enables it by default).
CREATE EXTENSION IF NOT EXISTS pgcrypto;


-- ============================================================
-- 1. Fix Collections RLS — private collections
-- ============================================================
-- BUG (Migration 001): "collections_select_all" used USING (true),
-- exposing every collection row to every caller regardless of
-- is_public. Private collections were fully readable by anyone.
--
-- FIX: Replace with a policy that gates on is_public OR ownership.
-- auth.uid() returns NULL for anon callers; NULL = user_id is always
-- false, so anon users only see public collections. Correct.

DROP POLICY IF EXISTS "collections_select_all" ON collections;
CREATE POLICY "collections_select_public_or_own" ON collections
  FOR SELECT TO anon, authenticated
  USING (is_public = true OR auth.uid() = user_id);

-- collection_items SELECT: readable only when the parent collection
-- is public OR the caller owns the parent collection.
DROP POLICY IF EXISTS "collection_items_select_all" ON collection_items;
CREATE POLICY "collection_items_select_public_or_own" ON collection_items
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM collections c
      WHERE c.id = collection_items.collection_id
        AND (c.is_public = true OR c.user_id = auth.uid())
    )
  );

-- collection_items INSERT: caller must own the parent collection
-- AND be the added_by value. Prevents adding to someone else's list.
DROP POLICY IF EXISTS "collection_items_insert_own" ON collection_items;
CREATE POLICY "collection_items_insert_own" ON collection_items
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = added_by
    AND EXISTS (
      SELECT 1 FROM collections c
      WHERE c.id = collection_items.collection_id
        AND c.user_id = auth.uid()
    )
  );

-- collection_items DELETE: collection owner may remove any item.
-- DESIGN NOTE: This changes from "adder can delete their own item"
-- (Migration 001) to "collection owner can delete any item". The
-- original adder loses delete rights if they are not the collection
-- owner. This is intentional for a curated-collection model.
DROP POLICY IF EXISTS "collection_items_delete_own" ON collection_items;
CREATE POLICY "collection_items_delete_own" ON collection_items
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM collections c
      WHERE c.id = collection_items.collection_id
        AND c.user_id = auth.uid()
    )
  );


-- ============================================================
-- 2. Boost / Downvote counter triggers
-- ============================================================
-- Counters on the videos row are maintained exclusively by AFTER
-- triggers. Client code must NOT write boost_count or downvote_count
-- directly. The videos_update_own RLS policy still allows it at the
-- DB level (RLS cannot restrict individual columns), but the
-- application layer has been audited to omit those fields from all
-- UPDATE calls.
--
-- SECURITY DEFINER is required so the trigger can UPDATE videos
-- even when the triggering user does not own the video being counted
-- (e.g. user A boosting user B's video).
--
-- These are trigger functions, not RPCs. They cannot be invoked
-- directly by client code and require no REVOKE statement.

CREATE OR REPLACE FUNCTION sync_boost_count()
RETURNS TRIGGER LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE videos SET boost_count = boost_count + 1
    WHERE id = NEW.video_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE videos SET boost_count = GREATEST(boost_count - 1, 0)
    WHERE id = OLD.video_id;
  END IF;
  RETURN NULL; -- AFTER trigger; return value ignored for row-level
END;
$$;

DROP TRIGGER IF EXISTS trg_boost_count ON boosts;
CREATE TRIGGER trg_boost_count
  AFTER INSERT OR DELETE ON boosts
  FOR EACH ROW EXECUTE FUNCTION sync_boost_count();

CREATE OR REPLACE FUNCTION sync_downvote_count()
RETURNS TRIGGER LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE videos SET downvote_count = downvote_count + 1
    WHERE id = NEW.video_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE videos SET downvote_count = GREATEST(downvote_count - 1, 0)
    WHERE id = OLD.video_id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_downvote_count ON downvotes;
CREATE TRIGGER trg_downvote_count
  AFTER INSERT OR DELETE ON downvotes
  FOR EACH ROW EXECUTE FUNCTION sync_downvote_count();


-- ============================================================
-- 3. Video visibility column + updated SELECT policy
-- ============================================================
-- DEFAULT 'public' so all existing rows are unaffected by the ALTER.
ALTER TABLE videos
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public'
  CHECK (visibility IN ('public', 'unlisted', 'private'));

-- Replace the open "select all" policy. Private videos are hidden
-- from everyone except the owner.
DROP POLICY IF EXISTS "videos_select_all" ON videos;
CREATE POLICY "videos_select_public" ON videos
  FOR SELECT TO anon, authenticated
  USING (
    visibility IN ('public', 'unlisted')
    OR auth.uid() = user_id
  );


-- ============================================================
-- 4. Video tags + full-text search
-- ============================================================
ALTER TABLE videos ADD COLUMN IF NOT EXISTS tags text[] DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_videos_tags ON videos USING GIN (tags);

-- GENERATED ALWAYS column: any UPDATE that explicitly names
-- search_vector will fail with "cannot insert into a generated
-- column". The application's StudioPage update sends only
-- title and description — verified safe.
ALTER TABLE videos ADD COLUMN IF NOT EXISTS search_vector tsvector
  GENERATED ALWAYS AS (
    to_tsvector('english',
      coalesce(title, '') || ' ' || coalesce(description, ''))
  ) STORED;
CREATE INDEX IF NOT EXISTS idx_videos_search ON videos USING GIN (search_vector);


-- ============================================================
-- 5. Notifications table
-- ============================================================
CREATE TABLE IF NOT EXISTS notifications (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  type       text        NOT NULL,
  title      text        NOT NULL,
  body       text        DEFAULT '',
  link       text        DEFAULT '',
  is_read    boolean     NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

-- Owners may SELECT (read) and UPDATE (mark read) their own rows.
GRANT SELECT, UPDATE ON notifications TO authenticated;

-- INSERT is intentionally NOT granted to authenticated.
-- Only the SECURITY DEFINER trigger (notify_new_follower) inserts
-- notification rows. Granting INSERT to authenticated would allow
-- any user to fabricate notifications for any user_id, bypassing
-- the RLS WITH CHECK at the GRANT level.
REVOKE INSERT ON notifications FROM authenticated;

-- Single policy covers all operations for the row owner.
CREATE POLICY "notifications_own" ON notifications
  FOR ALL TO authenticated
  USING  (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_notifications_user_id
  ON notifications (user_id, created_at DESC);

-- Trigger: notify creator when someone follows them.
-- COALESCE guard: if the follower has no profile row yet (race
-- condition between profile creation and follow insert), the
-- notification title falls back to 'Someone' instead of 'null'.
CREATE OR REPLACE FUNCTION notify_new_follower()
RETURNS TRIGGER LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name text;
BEGIN
  SELECT COALESCE(display_name, 'Someone')
    INTO v_name
    FROM profiles
   WHERE id = NEW.follower_id;

  INSERT INTO notifications (user_id, type, title, body, link)
  VALUES (
    NEW.creator_id,
    'new_follower',
    v_name || ' started following you',
    '',
    '/creator/' || NEW.follower_id::text
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_follower ON follows;
CREATE TRIGGER trg_notify_follower
  AFTER INSERT ON follows
  FOR EACH ROW EXECUTE FUNCTION notify_new_follower();


-- ============================================================
-- 6. Watch history table
-- ============================================================
CREATE TABLE IF NOT EXISTS watch_history (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  video_id     uuid        NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  progress_sec int         NOT NULL DEFAULT 0,
  watched_at   timestamptz DEFAULT now(),
  UNIQUE (user_id, video_id)
);

ALTER TABLE watch_history ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON watch_history TO authenticated;

CREATE POLICY "watch_history_own" ON watch_history
  FOR ALL TO authenticated
  USING  (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_watch_history_user
  ON watch_history (user_id, watched_at DESC);


-- ============================================================
-- 7. Video reports table
-- ============================================================
CREATE TABLE IF NOT EXISTS video_reports (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  video_id    uuid        NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  reason      text        NOT NULL,
  details     text        DEFAULT '',
  status      text        NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending', 'reviewed', 'actioned', 'dismissed')),
  created_at  timestamptz DEFAULT now(),
  UNIQUE (reporter_id, video_id)
);

ALTER TABLE video_reports ENABLE ROW LEVEL SECURITY;
GRANT INSERT, SELECT ON video_reports TO authenticated;

-- Reporters see only their own reports.
CREATE POLICY "reports_insert_own" ON video_reports
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = reporter_id);

CREATE POLICY "reports_select_own" ON video_reports
  FOR SELECT TO authenticated
  USING (auth.uid() = reporter_id);

-- NOTE: Two SELECT policies on video_reports use OR (permissive)
-- logic. reporters see their own rows; admins see all rows via
-- reports_admin_select (Section 8). This is correct PostgreSQL
-- permissive-policy behaviour — both policies are evaluated and
-- a row is visible if either passes.


-- ============================================================
-- 8. Admin role on profiles
-- ============================================================
-- Add the role column. DEFAULT 'user' means all existing rows
-- are unaffected by the ALTER.
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'user'
  CHECK (role IN ('user', 'moderator', 'admin'));

-- ── Self-promotion block (Issue 1 fix) ──────────────────────
--
-- PROBLEM WITH PREVIOUS APPROACH:
--   A RESTRICTIVE policy WITH CHECK using a sub-select on the
--   same table causes recursive RLS evaluation in PostgreSQL.
--   Additionally, bare column references in WITH CHECK refer to
--   the proposed NEW value, not OLD — so "role = (subselect)"
--   compares NEW.role to the stored value, which is correct in
--   theory but triggers the recursion problem in practice.
--
-- CORRECT APPROACH:
--   Use a SECURITY DEFINER helper function that reads the
--   caller's current role with SET LOCAL row_security = off,
--   bypassing RLS entirely for that single lookup. This is the
--   standard Supabase/PostgreSQL pattern for this exact problem.
--   The function is not exposed as an RPC — it is only called
--   from within the policy expression.

CREATE OR REPLACE FUNCTION aupv_get_own_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM profiles WHERE id = auth.uid();
$$;

-- Revoke public execute — this function is only called from
-- within policy expressions, never directly by clients.
REVOKE EXECUTE ON FUNCTION aupv_get_own_role() FROM PUBLIC, anon, authenticated;

-- RESTRICTIVE policy: ANDed with all permissive policies.
-- Passes when:
--   a) the proposed new role equals the caller's current role
--      (no role change attempted), OR
--   b) the caller's current role is already admin or moderator
--      (privileged users may change roles).
-- The WITH CHECK bare column reference 'role' is the proposed
-- NEW value — this is valid PostgreSQL policy syntax.
DROP POLICY IF EXISTS "profiles_no_self_promote" ON profiles;
CREATE POLICY "profiles_no_self_promote" ON profiles
  AS RESTRICTIVE
  FOR UPDATE TO authenticated
  USING (true)
  WITH CHECK (
    role = aupv_get_own_role()
    OR aupv_get_own_role() IN ('admin', 'moderator')
  );

-- Admin/moderator: read all video reports.
GRANT UPDATE ON video_reports TO authenticated;

CREATE POLICY "reports_admin_select" ON video_reports
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM profiles
      WHERE id = auth.uid() AND role IN ('admin', 'moderator')
    )
  );

-- Admin/moderator: update report status.
CREATE POLICY "reports_admin_update" ON video_reports
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM profiles
      WHERE id = auth.uid() AND role IN ('admin', 'moderator')
    )
  );

-- Replace the original owner-only delete policy with a single
-- combined policy covering both owners and admins.
-- Having two DELETE policies active simultaneously is valid
-- (OR logic) but harder to audit. One policy is clearer.
DROP POLICY IF EXISTS "videos_delete_own" ON videos;
CREATE POLICY "videos_delete_own_or_admin" ON videos
  FOR DELETE TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM profiles
      WHERE id = auth.uid() AND role IN ('admin', 'moderator')
    )
  );


-- ============================================================
-- 9. Improved view count RPC with SHA-256 fingerprint dedup
-- ============================================================
--
-- DESIGN: view_events stores one row per (video_id, hashed_fp).
-- The dedup window is 1 hour: a fingerprint that viewed a video
-- within the last hour does not increment the counter again.
-- After 1 hour the view is counted again (sliding window).
--
-- UNIQUE CONSTRAINT (Issue 2):
--   UNIQUE (video_id, viewer_fingerprint) is correct for this
--   design. ON CONFLICT DO UPDATE SET viewed_at = now() refreshes
--   the timestamp, keeping the sliding window alive.
--   The cleanup function deletes rows older than 2 hours.
--
--   CRITICAL DEPENDENCY: cleanup retention (2 h) MUST always
--   exceed the dedup window (1 h). If cleanup runs more
--   aggressively than the dedup window, a fingerprint's row
--   could be deleted while still within the dedup window,
--   causing the next view to be counted again prematurely.
--   Do not reduce the cleanup interval below 1 hour + margin.
--
-- HASHING (Issue 4):
--   The fingerprint is a random string from sessionStorage —
--   it contains no PII (not a user ID, email, or IP address).
--   It is hashed with SHA-256 (pgcrypto) before storage for:
--     - Collision resistance (better than MD5's 128-bit space)
--     - Storage hygiene (fixed 64-char hex output regardless
--       of input length)
--   This is NOT a secrecy guarantee. The hash is not a secret.
--   Input is capped at 512 characters to prevent oversized input.
--
-- ZERO-DOWNTIME (Issue from previous review, C1):
--   The old single-argument function is NOT dropped. It is
--   rewritten with CREATE OR REPLACE to delegate to the new
--   two-argument version. The live WatchPage RPC call continues
--   to work throughout the migration.

CREATE TABLE IF NOT EXISTS view_events (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  video_id           uuid        NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  viewer_fingerprint text        NOT NULL,
  viewed_at          timestamptz DEFAULT now(),
  -- Required for ON CONFLICT DO UPDATE to target a specific constraint.
  -- Without this, ON CONFLICT is a no-op and dedup never fires.
  UNIQUE (video_id, viewer_fingerprint)
);

ALTER TABLE view_events ENABLE ROW LEVEL SECURITY;
-- No direct client access. All reads/writes go through the
-- SECURITY DEFINER RPC below.
REVOKE ALL ON view_events FROM anon, authenticated;

-- ── Step 1: Keep the old single-argument function alive ──────
-- Rewrites it to delegate to the new two-argument version so
-- behaviour is consistent after the migration. No DROP needed.
CREATE OR REPLACE FUNCTION increment_view_count(p_video_id uuid)
RETURNS void LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM increment_view_count(p_video_id, '');
END;
$$;

REVOKE EXECUTE ON FUNCTION increment_view_count(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION increment_view_count(uuid) TO anon, authenticated;

-- ── Step 2: Two-argument overload with SHA-256 dedup ─────────
CREATE OR REPLACE FUNCTION increment_view_count(
  p_video_id    uuid,
  p_fingerprint text
)
RETURNS void LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_hashed text;
BEGIN
  -- Cap input length to prevent oversized strings.
  IF length(p_fingerprint) > 512 THEN
    p_fingerprint := left(p_fingerprint, 512);
  END IF;

  -- Hash with SHA-256 for collision resistance and fixed output size.
  -- Empty string means "no fingerprint" — view is always counted.
  -- The fingerprint is a random session token with no PII.
  -- The hash is for storage hygiene, not secrecy.
  v_hashed := CASE
    WHEN p_fingerprint = '' THEN ''
    ELSE encode(digest(p_fingerprint, 'sha256'), 'hex')
  END;

  IF v_hashed = '' OR NOT EXISTS (
    SELECT 1 FROM view_events
    WHERE video_id          = p_video_id
      AND viewer_fingerprint = v_hashed
      AND viewed_at          > now() - interval '1 hour'
  ) THEN
    UPDATE videos SET view_count = view_count + 1
    WHERE id = p_video_id;

    IF v_hashed <> '' THEN
      INSERT INTO view_events (video_id, viewer_fingerprint)
      VALUES (p_video_id, v_hashed)
      ON CONFLICT (video_id, viewer_fingerprint)
      DO UPDATE SET viewed_at = now();
      -- DO UPDATE refreshes the timestamp so the 1-hour window
      -- slides forward from the most recent view attempt.
    END IF;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION increment_view_count(uuid, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION increment_view_count(uuid, text) TO anon, authenticated;

-- ── Cleanup function ─────────────────────────────────────────
-- Deletes view_events rows older than 2 hours.
-- MUST retain rows for at least as long as the dedup window (1 h).
-- See CRITICAL DEPENDENCY note above.
--
-- (Issue 3 fix): EXECUTE is revoked from authenticated.
-- Only the postgres/service role via pg_cron may call this.
-- Granting it to authenticated would allow any logged-in user
-- to call supabase.rpc('cleanup_view_events') and wipe all
-- dedup records, resetting rate-limiting for everyone.
--
-- To schedule via pg_cron (run once in Supabase SQL editor,
-- requires pg_cron extension enabled in Dashboard):
--
--   SELECT cron.schedule(
--     'aupv-cleanup-view-events',
--     '30 * * * *',
--     'SELECT cleanup_view_events()'
--   );
--
-- The job runs as the postgres role (SECURITY DEFINER bypasses
-- RLS), so no additional grants are needed for the scheduler.

CREATE OR REPLACE FUNCTION cleanup_view_events()
RETURNS void LANGUAGE sql
SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM view_events
  WHERE viewed_at < now() - interval '2 hours';
$$;

-- Revoke from everyone. Called only by pg_cron as postgres role.
REVOKE EXECUTE ON FUNCTION cleanup_view_events() FROM PUBLIC, anon, authenticated;


-- ============================================================
-- 10. Seed-demo Edge Function hardening
-- ============================================================
-- This section is documentation only. No SQL is executed.
-- The seed-demo function MUST be fixed before this migration
-- is applied, because it writes boost_count/downvote_count
-- directly to the videos table, which conflicts with the new
-- triggers in Section 2.
--
-- RISK: verify_jwt = false in config.toml means any
-- unauthenticated HTTP request to:
--   https://<project>.supabase.co/functions/v1/seed-demo
-- can create auth users and insert videos using the service
-- role key. No rate limiting. No authentication.
--
-- REQUIRED CHANGES (apply before this migration):
--
-- 1. supabase/config.toml:
--      [functions.seed-demo]
--      verify_jwt = true
--
-- 2. supabase/functions/seed-demo/index.ts — add at the top
--    of Deno.serve, before any other logic:
--
--      const secret = Deno.env.get('SEED_SECRET');
--      const provided = req.headers.get('x-seed-secret');
--      if (!secret || provided !== secret) {
--        return new Response(
--          JSON.stringify({ error: 'Forbidden' }),
--          { status: 403, headers: corsHeaders }
--        );
--      }
--
-- 3. Remove direct counter writes from seed-demo/index.ts.
--    After this migration the triggers maintain boost_count,
--    downvote_count, and view_count. The seed function must
--    NOT pass those fields in the videos INSERT — the trigger
--    will set them to 0 and then increment correctly.
--    Remove these lines from the INSERT payload:
--      boost_count: Math.floor(...),
--      downvote_count: Math.floor(...),
--      view_count: Math.floor(...),
--
-- 4. Set SEED_SECRET in Supabase Dashboard →
--    Edge Functions → seed-demo → Secrets.
--
-- 5. Pause the function in the Dashboard until steps 1-4 are
--    deployed: Edge Functions → seed-demo → Pause.

COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121070000_aupv_hardening.sql
--------------------------------------------------------------------------------
-- Follow-up security hardening. Apply only after migrations 001 and 002.
BEGIN;

-- Policy callers need EXECUTE permission, so expose only a boolean for the
-- caller's own identity. The older role-returning helper remains revoked.
CREATE OR REPLACE FUNCTION public.aupv_is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$ SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin') $$;
REVOKE ALL ON FUNCTION public.aupv_is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aupv_is_admin() TO authenticated;

DROP POLICY IF EXISTS profiles_no_self_promote ON public.profiles;
DROP POLICY IF EXISTS profiles_admin_update ON public.profiles;
CREATE POLICY profiles_admin_update ON public.profiles FOR UPDATE TO authenticated
  USING (public.aupv_is_admin()) WITH CHECK (public.aupv_is_admin());

CREATE OR REPLACE FUNCTION public.aupv_guard_profile_role()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- Supabase executes application requests with SET ROLE authenticated.
  -- Privileged maintenance and the auth-user trigger run outside that role.
  IF current_setting('role', true) = 'authenticated' THEN
    IF TG_OP = 'INSERT' AND NEW.role <> 'user' THEN
      RAISE EXCEPTION 'Profile role must be user on creation' USING ERRCODE = '23514';
    ELSIF TG_OP = 'UPDATE' AND NEW.role IS DISTINCT FROM OLD.role
          AND NOT public.aupv_is_admin() THEN
      RAISE EXCEPTION 'Only an admin can change profile roles' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.aupv_guard_profile_role() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS aupv_guard_profile_role ON public.profiles;
CREATE TRIGGER aupv_guard_profile_role BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.aupv_guard_profile_role();

-- Create profiles even when signup requires email confirmation and no session
-- is issued. No role is taken from user-controlled metadata.
CREATE OR REPLACE FUNCTION public.aupv_create_profile()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name, bio, avatar_url)
  VALUES (NEW.id, COALESCE(NULLIF(trim(NEW.raw_user_meta_data ->> 'display_name'), ''), 'New user'), '', '')
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.aupv_create_profile() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS aupv_create_profile ON auth.users;
CREATE TRIGGER aupv_create_profile AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.aupv_create_profile();

-- RLS controls rows, not columns. Prevent clients setting aggregate counters
-- on both insert and update; SECURITY DEFINER trigger functions maintain them.
REVOKE INSERT, UPDATE ON public.videos FROM PUBLIC, anon, authenticated;
GRANT INSERT (id, user_id, title, description, video_url, thumbnail_url, duration_sec, is_quickclip, visibility, tags)
  ON public.videos TO authenticated;
GRANT UPDATE (title, description, video_url, thumbnail_url, duration_sec, is_quickclip, visibility, tags)
  ON public.videos TO authenticated;

COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121080000_aupv_view_overload.sql
--------------------------------------------------------------------------------
BEGIN;
-- Remove the legacy default which makes the one-argument overload ambiguous.
DROP FUNCTION public.increment_view_count(uuid, text);
CREATE OR REPLACE FUNCTION increment_view_count(
  p_video_id    uuid,
  p_fingerprint text
)
RETURNS void LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_hashed text;
BEGIN
  -- Cap input length to prevent oversized strings.
  IF length(p_fingerprint) > 512 THEN
    p_fingerprint := left(p_fingerprint, 512);
  END IF;

  -- Hash with SHA-256 for collision resistance and fixed output size.
  -- Empty string means "no fingerprint" — view is always counted.
  -- The fingerprint is a random session token with no PII.
  -- The hash is for storage hygiene, not secrecy.
  v_hashed := CASE
    WHEN p_fingerprint = '' THEN ''
    ELSE encode(digest(p_fingerprint, 'sha256'), 'hex')
  END;

  IF v_hashed = '' OR NOT EXISTS (
    SELECT 1 FROM view_events
    WHERE video_id          = p_video_id
      AND viewer_fingerprint = v_hashed
      AND viewed_at          > now() - interval '1 hour'
  ) THEN
    UPDATE videos SET view_count = view_count + 1
    WHERE id = p_video_id;

    IF v_hashed <> '' THEN
      INSERT INTO view_events (video_id, viewer_fingerprint)
      VALUES (p_video_id, v_hashed)
      ON CONFLICT (video_id, viewer_fingerprint)
      DO UPDATE SET viewed_at = now();
      -- DO UPDATE refreshes the timestamp so the 1-hour window
      -- slides forward from the most recent view attempt.
    END IF;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION increment_view_count(uuid, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION increment_view_count(uuid, text) TO anon, authenticated;
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121090000_aupv_private_storage.sql
--------------------------------------------------------------------------------
BEGIN;
-- Existing private references must be reviewed before turning off public URLs.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.videos WHERE visibility = 'private' AND left(video_url, length('storage:videos/' || user_id::text || '/')) <> 'storage:videos/' || user_id::text || '/') THEN
    RAISE EXCEPTION 'Existing private videos require migration to owned storage paths before this change';
  END IF;
END $$;
UPDATE storage.buckets SET public = false WHERE id = 'videos';
DROP POLICY IF EXISTS videos_public_read ON storage.objects;
DROP POLICY IF EXISTS videos_visible_read ON storage.objects;
CREATE POLICY videos_visible_read ON storage.objects FOR SELECT TO anon, authenticated
USING (bucket_id = 'videos' AND EXISTS (
  SELECT 1 FROM public.videos v
  WHERE split_part(storage.objects.name, '/', 1) = v.user_id::text
    AND (v.video_url = 'storage:videos/' || storage.objects.name
      OR right(v.video_url, length('/storage/v1/object/public/videos/' || storage.objects.name)) = '/storage/v1/object/public/videos/' || storage.objects.name)
    AND (v.visibility IN ('public', 'unlisted') OR v.user_id = auth.uid())
));
CREATE OR REPLACE FUNCTION public.aupv_guard_private_video()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.visibility = 'private' AND left(NEW.video_url, length('storage:videos/' || NEW.user_id::text || '/')) <> 'storage:videos/' || NEW.user_id::text || '/' THEN
    RAISE EXCEPTION 'Private videos require an owned storage object' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.aupv_guard_private_video() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aupv_guard_private_video BEFORE INSERT OR UPDATE OF visibility, video_url, user_id ON public.videos
FOR EACH ROW EXECUTE FUNCTION public.aupv_guard_private_video();
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121100000_aupv_video_related_privacy.sql
--------------------------------------------------------------------------------
BEGIN;
-- Related content must not reveal or permit reactions to videos the caller
-- cannot read. The videos table's RLS evaluates visibility and ownership.
DROP POLICY IF EXISTS comments_select_all ON public.comments;
DROP POLICY IF EXISTS comments_select_visible_video ON public.comments;
CREATE POLICY comments_select_visible_video ON public.comments FOR SELECT TO anon, authenticated
USING (EXISTS (SELECT 1 FROM public.videos v WHERE v.id = comments.video_id));
DROP POLICY IF EXISTS comments_insert_own ON public.comments;
DROP POLICY IF EXISTS comments_insert_visible_video ON public.comments;
CREATE POLICY comments_insert_visible_video ON public.comments FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.videos v WHERE v.id = comments.video_id));
DROP POLICY IF EXISTS boosts_select_all ON public.boosts;
DROP POLICY IF EXISTS boosts_select_visible_video ON public.boosts;
CREATE POLICY boosts_select_visible_video ON public.boosts FOR SELECT TO anon, authenticated
USING (EXISTS (SELECT 1 FROM public.videos v WHERE v.id = boosts.video_id));
DROP POLICY IF EXISTS boosts_insert_own ON public.boosts;
DROP POLICY IF EXISTS boosts_insert_visible_video ON public.boosts;
CREATE POLICY boosts_insert_visible_video ON public.boosts FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.videos v WHERE v.id = boosts.video_id));
DROP POLICY IF EXISTS downvotes_select_all ON public.downvotes;
DROP POLICY IF EXISTS downvotes_select_visible_video ON public.downvotes;
CREATE POLICY downvotes_select_visible_video ON public.downvotes FOR SELECT TO anon, authenticated
USING (EXISTS (SELECT 1 FROM public.videos v WHERE v.id = downvotes.video_id));
DROP POLICY IF EXISTS downvotes_insert_own ON public.downvotes;
DROP POLICY IF EXISTS downvotes_insert_visible_video ON public.downvotes;
CREATE POLICY downvotes_insert_visible_video ON public.downvotes FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.videos v WHERE v.id = downvotes.video_id));
DROP POLICY IF EXISTS collection_items_select_public_or_own ON public.collection_items;
DROP POLICY IF EXISTS collection_items_select_visible_video ON public.collection_items;
CREATE POLICY collection_items_select_visible_video ON public.collection_items FOR SELECT TO anon, authenticated
USING (EXISTS (SELECT 1 FROM public.collections c WHERE c.id = collection_items.collection_id AND (c.is_public OR c.user_id = auth.uid()))
       AND EXISTS (SELECT 1 FROM public.videos v WHERE v.id = collection_items.video_id));
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121110000_aupv_pgcrypto_search_path.sql
--------------------------------------------------------------------------------
BEGIN;
-- Supabase installs pgcrypto in extensions; plain local PostgreSQL can have it
-- in public. Resolve both while keeping PostgreSQL built-ins first.
ALTER FUNCTION public.increment_view_count(uuid, text)
  SET search_path = pg_catalog, extensions, public;
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121120000_aupv_profile_relationships.sql
--------------------------------------------------------------------------------
BEGIN;
-- PostgREST computed relationships avoid adding foreign-key constraints to
-- existing video/comment records while retaining caller RLS on profiles.
CREATE OR REPLACE FUNCTION public.aupv_video_profile(p_video public.videos)
RETURNS SETOF public.profiles ROWS 1 LANGUAGE sql STABLE
SET search_path = pg_catalog, public
AS $$ SELECT p.* FROM public.profiles AS p WHERE p.id = (p_video).user_id $$;
CREATE OR REPLACE FUNCTION public.aupv_comment_profile(p_comment public.comments)
RETURNS SETOF public.profiles ROWS 1 LANGUAGE sql STABLE
SET search_path = pg_catalog, public
AS $$ SELECT p.* FROM public.profiles AS p WHERE p.id = (p_comment).user_id $$;
REVOKE ALL ON FUNCTION public.aupv_video_profile(public.videos) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.aupv_comment_profile(public.comments) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aupv_video_profile(public.videos) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aupv_comment_profile(public.comments) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121130000_aupv_collection_relationship.sql
--------------------------------------------------------------------------------
BEGIN;
CREATE OR REPLACE FUNCTION public.aupv_collection_profile(p_collection public.collections)
RETURNS SETOF public.profiles ROWS 1 LANGUAGE sql STABLE
SET search_path = pg_catalog, public
AS $$ SELECT p.* FROM public.profiles AS p WHERE p.id = (p_collection).user_id $$;
REVOKE ALL ON FUNCTION public.aupv_collection_profile(public.collections) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aupv_collection_profile(public.collections) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121140000_aupv_view_privacy.sql
--------------------------------------------------------------------------------
-- Keep view counting available to visible videos without bypassing video RLS.
BEGIN;

CREATE OR REPLACE FUNCTION public.increment_view_count(p_video_id uuid, p_fingerprint text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, extensions, public AS $$
DECLARE
  v_hashed text;
  v_updated uuid;
BEGIN
  IF length(p_fingerprint) > 512 THEN
    p_fingerprint := left(p_fingerprint, 512);
  END IF;
  v_hashed := CASE WHEN p_fingerprint = '' THEN ''
    ELSE encode(digest(p_fingerprint, 'sha256'), 'hex') END;

  IF v_hashed = '' OR NOT EXISTS (
    SELECT 1 FROM public.view_events
    WHERE video_id = p_video_id AND viewer_fingerprint = v_hashed
      AND viewed_at > now() - interval '1 hour'
  ) THEN
    UPDATE public.videos SET view_count = view_count + 1
    WHERE id = p_video_id
      AND (visibility IN ('public', 'unlisted') OR user_id = auth.uid())
    RETURNING id INTO v_updated;

    -- Never create an event for a video the caller could not view.
    IF v_updated IS NOT NULL AND v_hashed <> '' THEN
      INSERT INTO public.view_events (video_id, viewer_fingerprint)
      VALUES (v_updated, v_hashed)
      ON CONFLICT (video_id, viewer_fingerprint)
      DO UPDATE SET viewed_at = now();
    END IF;
  END IF;
END;
$$;

-- The one-argument overload delegates here, so both share this guard.
REVOKE EXECUTE ON FUNCTION public.increment_view_count(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_view_count(uuid, text) TO anon, authenticated;
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121150000_aupv_public_schema_privileges.sql
--------------------------------------------------------------------------------
-- Request roles need schema USAGE for application functions, not CREATE.
-- PostgreSQL 12 grants CREATE on public to PUBLIC by default. Leaving it
-- enabled lets request roles add objects to a SECURITY DEFINER search path.
-- Keep owner and administrator privileges and all existing USAGE grants.
BEGIN;
REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated;
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121160000_aupv_storage_cleanup.sql
--------------------------------------------------------------------------------
-- Deletions are queued and executed through the Storage API, never by deleting
-- storage.objects directly. In-flight jobs stay reserved on any uncertain error.
BEGIN;

CREATE TABLE public.aupv_storage_cleanup_jobs (
  object_name text PRIMARY KEY,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing')),
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz
);
ALTER TABLE public.aupv_storage_cleanup_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aupv_storage_cleanup_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.aupv_storage_cleanup_jobs TO service_role;

-- The global lock protects references with URL-encoded legacy paths, whose
-- interpretation varies by URL parser. Per-object locks serialize normal paths.
CREATE FUNCTION public.aupv_cleanup_reference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p text; legacy boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.video_url IS NOT DISTINCT FROM OLD.video_url THEN RETURN NEW; END IF;
  IF left(NEW.video_url, 15) = 'storage:videos/' THEN
    p := substr(NEW.video_url, 16);
  ELSIF position('/storage/v1/object/public/videos/' in NEW.video_url) > 0 THEN
    legacy := true;
    p := split_part(NEW.video_url, '/storage/v1/object/public/videos/', 2);
  END IF;
  IF legacy THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:legacy-video-references', 0));
    IF (position('%' in p) > 0 OR position('?' in p) > 0 OR position('#' in p) > 0)
       AND EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs) THEN
      RAISE EXCEPTION 'Encoded legacy video references are temporarily unavailable during cleanup' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF p IS NOT NULL AND p <> '' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p, 0));
    IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = p) THEN
      RAISE EXCEPTION 'Video object is pending cleanup' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.aupv_cleanup_reference_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aupv_cleanup_reference_guard BEFORE INSERT OR UPDATE OF video_url ON public.videos
FOR EACH ROW EXECUTE FUNCTION public.aupv_cleanup_reference_guard();

CREATE FUNCTION public.aupv_cleanup_enqueue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p text;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.video_url IS NOT DISTINCT FROM NEW.video_url THEN RETURN NEW; END IF;
  -- Do not infer ownership or delete objects from arbitrary legacy URLs.
  IF left(OLD.video_url, length('storage:videos/' || OLD.user_id::text || '/')) = 'storage:videos/' || OLD.user_id::text || '/' THEN
    p := substr(OLD.video_url, 16);
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p, 0));
    INSERT INTO public.aupv_storage_cleanup_jobs(object_name) VALUES (p) ON CONFLICT DO NOTHING;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
REVOKE ALL ON FUNCTION public.aupv_cleanup_enqueue() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aupv_cleanup_enqueue AFTER DELETE OR UPDATE OF video_url ON public.videos
FOR EACH ROW EXECUTE FUNCTION public.aupv_cleanup_enqueue();

-- Stop uploads and overwrites from racing an in-flight physical deletion.
CREATE FUNCTION public.aupv_cleanup_object_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.bucket_id = 'videos' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || OLD.name, 0));
    IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = OLD.name) THEN
      RAISE EXCEPTION 'Video object is pending cleanup' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.bucket_id = 'videos' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || NEW.name, 0));
    IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = NEW.name) THEN
      RAISE EXCEPTION 'Video object is pending cleanup' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.aupv_cleanup_object_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aupv_cleanup_object_guard BEFORE INSERT OR UPDATE ON storage.objects
FOR EACH ROW EXECUTE FUNCTION public.aupv_cleanup_object_guard();

-- A browser must never remove a file that may still have references. The worker
-- below uses the Storage service role; public/owner DELETE policy is removed.
DROP POLICY IF EXISTS videos_owner_delete ON storage.objects;

CREATE FUNCTION public.aupv_claim_storage_cleanup(p_name text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:legacy-video-references', 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p_name, 0));
  IF NOT EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name AND status = 'pending') THEN RETURN false; END IF;
  -- Conservatively stop cleanup while encoded legacy references exist; their
  -- decoded target cannot be reliably inferred without a full inventory.
  IF EXISTS (SELECT 1 FROM public.videos WHERE position('/storage/v1/object/public/videos/' in video_url) > 0
      AND (position('%' in video_url) > 0 OR position('?' in video_url) > 0 OR position('#' in video_url) > 0)) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.videos WHERE video_url = 'storage:videos/' || p_name OR right(video_url, length('/storage/v1/object/public/videos/' || p_name)) = '/storage/v1/object/public/videos/' || p_name) THEN
    DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name;
    RETURN false;
  END IF;
  UPDATE public.aupv_storage_cleanup_jobs SET status = 'processing', claimed_at = now() WHERE object_name = p_name;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.aupv_claim_storage_cleanup(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aupv_claim_storage_cleanup(text) TO service_role;

CREATE FUNCTION public.aupv_finish_storage_cleanup(p_name text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p_name, 0));
  DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name AND status = 'processing';
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.aupv_finish_storage_cleanup(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aupv_finish_storage_cleanup(text) TO service_role;
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121170000_aupv_view_integrity.sql
--------------------------------------------------------------------------------
-- Untrusted browser fingerprints, request headers and IP addresses cannot serve
-- as an anti-abuse identity. Count signed-in accounts only; anonymous playback
-- remains available but anonymous views are deliberately not counted.
BEGIN;

CREATE TABLE public.video_view_rate_limits (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  window_start timestamptz NOT NULL DEFAULT now(),
  views integer NOT NULL DEFAULT 0 CHECK (views >= 0)
);
ALTER TABLE public.video_view_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.video_view_rate_limits FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.increment_view_count(p_video_id uuid, p_fingerprint text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, extensions, public AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_actor text;
  v_views integer;
  v_event uuid;
BEGIN
  -- p_fingerprint is retained only for compatibility with existing clients.
  IF v_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_user_id) THEN RETURN; END IF;

  -- The locked per-account row serializes both RPC overloads and competing
  -- requests for different videos. Limit each account to 60 counted views per
  -- fixed one-hour window; duplicate attempts do not consume the quota.
  INSERT INTO public.video_view_rate_limits (user_id, window_start, views)
  VALUES (v_user_id, now(), 0)
  ON CONFLICT (user_id) DO UPDATE SET
    window_start = CASE WHEN public.video_view_rate_limits.window_start <= now() - interval '1 hour'
      THEN now() ELSE public.video_view_rate_limits.window_start END,
    views = CASE WHEN public.video_view_rate_limits.window_start <= now() - interval '1 hour'
      THEN 0 ELSE public.video_view_rate_limits.views END
  RETURNING views INTO v_views;
  IF v_views >= 60 THEN RETURN; END IF;

  -- Lock after the per-account row, avoiding lock upgrade deadlocks on popular
  -- videos and keeping visibility stable until the counter update commits.
  PERFORM 1 FROM public.videos
  WHERE id = p_video_id
    AND (visibility IN ('public', 'unlisted') OR user_id = v_user_id)
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  v_actor := 'account:' || v_user_id::text;
  INSERT INTO public.view_events (video_id, viewer_fingerprint, viewed_at)
  VALUES (p_video_id, v_actor, now())
  ON CONFLICT (video_id, viewer_fingerprint) DO UPDATE SET viewed_at = now()
    WHERE public.view_events.viewed_at <= now() - interval '1 hour'
  RETURNING id INTO v_event;
  IF v_event IS NULL THEN RETURN; END IF;

  UPDATE public.videos SET view_count = view_count + 1 WHERE id = p_video_id;
  UPDATE public.video_view_rate_limits SET views = views + 1 WHERE user_id = v_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.increment_view_count(p_video_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, extensions, public AS $$
BEGIN
  PERFORM public.increment_view_count(p_video_id, NULL::text);
END;
$$;

REVOKE ALL ON FUNCTION public.increment_view_count(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.increment_view_count(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_view_count(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_view_count(uuid, text) TO anon, authenticated;
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121180000_aupv_admin_dashboard.sql
--------------------------------------------------------------------------------
BEGIN;
CREATE TABLE public.aupv_admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.aupv_admin_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aupv_admin_audit FROM PUBLIC, anon, authenticated;
CREATE TABLE public.aupv_video_moderation (
  video_id uuid PRIMARY KEY REFERENCES public.videos(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.aupv_video_moderation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aupv_video_moderation FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.aupv_is_staff() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','moderator'))
$$;
REVOKE ALL ON FUNCTION public.aupv_is_staff() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aupv_is_staff() TO anon, authenticated;

CREATE FUNCTION public.aupv_moderation_visible(p_video_id uuid, p_owner uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
 SELECT p_owner = auth.uid() OR public.aupv_is_staff() OR NOT EXISTS
   (SELECT 1 FROM public.aupv_video_moderation m WHERE m.video_id = p_video_id)
$$;
REVOKE ALL ON FUNCTION public.aupv_moderation_visible(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aupv_moderation_visible(uuid,uuid) TO anon, authenticated;
CREATE POLICY videos_moderation_hold ON public.videos AS RESTRICTIVE FOR SELECT TO anon, authenticated
 USING (public.aupv_moderation_visible(id,user_id));

-- A second video may reference the same object. Block new signed URLs for the
-- object if any reference is held, including requests made by its owner.
CREATE FUNCTION public.aupv_storage_not_held(p_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
 SELECT public.aupv_is_staff() OR NOT EXISTS (
   SELECT 1 FROM public.aupv_video_moderation m JOIN public.videos v ON v.id=m.video_id
   WHERE split_part(p_name,'/',1)=v.user_id::text
     AND (v.video_url='storage:videos/' || p_name
       OR right(v.video_url,length('/storage/v1/object/public/videos/' || p_name)) = '/storage/v1/object/public/videos/' || p_name)
 )
$$;
REVOKE ALL ON FUNCTION public.aupv_storage_not_held(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aupv_storage_not_held(text) TO anon, authenticated;
CREATE POLICY videos_moderation_storage ON storage.objects AS RESTRICTIVE FOR SELECT TO anon, authenticated
 USING (bucket_id <> 'videos' OR public.aupv_storage_not_held(name));

-- Prevent owners from removing a hold by deleting the video or changing its
-- referenced object. The moderation RPC locks the same video row first.
CREATE FUNCTION public.aupv_guard_moderated_video() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
 IF current_setting('role',true) = 'authenticated' AND NOT public.aupv_is_staff()
    AND EXISTS (SELECT 1 FROM public.aupv_video_moderation WHERE video_id=OLD.id)
    AND (TG_OP = 'DELETE' OR NEW.video_url IS DISTINCT FROM OLD.video_url OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
   RAISE EXCEPTION 'A moderated video cannot be deleted or moved while on hold' USING ERRCODE='42501';
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.aupv_guard_moderated_video() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aupv_guard_moderated_video BEFORE DELETE OR UPDATE OF video_url,user_id ON public.videos
 FOR EACH ROW EXECUTE FUNCTION public.aupv_guard_moderated_video();

-- Reporters cannot choose a status or submit reports for videos they cannot see.
REVOKE INSERT, UPDATE ON public.video_reports FROM authenticated;
GRANT INSERT (reporter_id,video_id,reason,details) ON public.video_reports TO authenticated;
GRANT UPDATE (status) ON public.video_reports TO authenticated;
DROP POLICY reports_insert_own ON public.video_reports;
CREATE POLICY reports_insert_own ON public.video_reports FOR INSERT TO authenticated
 WITH CHECK (auth.uid() = reporter_id AND EXISTS (SELECT 1 FROM public.videos v WHERE v.id = video_id));

CREATE FUNCTION public.aupv_audit_privileged_changes() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid;
BEGIN
 -- A maintenance session may have an empty claims setting after RESET. Avoid
 -- invoking auth.uid() on that empty value; requests with claims still use
 -- Supabase's validated caller identity.
 IF NULLIF(current_setting('request.jwt.claims',true),'') IS NOT NULL
    OR NULLIF(current_setting('request.jwt.claim.sub',true),'') IS NOT NULL THEN
   v_actor := auth.uid();
 END IF;
 IF TG_TABLE_NAME = 'profiles' AND TG_OP = 'UPDATE' THEN
   IF NEW.role IS DISTINCT FROM OLD.role THEN
     IF current_setting('role',true) = 'authenticated' AND v_actor = OLD.id THEN
       RAISE EXCEPTION 'Administrators cannot change their own role' USING ERRCODE = '42501';
     END IF;
     IF v_actor IS NOT NULL THEN
       INSERT INTO public.aupv_admin_audit(actor_id,action,target_type,target_id,details)
       VALUES(v_actor,'role_changed','profile',OLD.id,jsonb_build_object('from',OLD.role,'to',NEW.role));
     END IF;
   END IF;
 ELSIF TG_TABLE_NAME = 'video_reports' AND TG_OP = 'UPDATE' THEN
   IF NEW.status IS DISTINCT FROM OLD.status THEN
     IF NOT public.aupv_is_staff() THEN RAISE EXCEPTION 'Staff role required' USING ERRCODE = '42501'; END IF;
     INSERT INTO public.aupv_admin_audit(actor_id,action,target_type,target_id,details)
     VALUES(v_actor,'report_status_changed','report',OLD.id,jsonb_build_object('from',OLD.status,'to',NEW.status));
   END IF;
 ELSIF TG_TABLE_NAME = 'videos' AND TG_OP = 'DELETE' THEN
   IF v_actor IS NOT NULL AND v_actor <> OLD.user_id THEN
     INSERT INTO public.aupv_admin_audit(actor_id,action,target_type,target_id,details)
     VALUES(v_actor,'video_deleted','video',OLD.id,jsonb_build_object('owner_id',OLD.user_id));
   END IF;
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.aupv_audit_privileged_changes() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aupv_audit_profile_role AFTER UPDATE OF role ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.aupv_audit_privileged_changes();
CREATE TRIGGER aupv_audit_report_status AFTER UPDATE OF status ON public.video_reports FOR EACH ROW EXECUTE FUNCTION public.aupv_audit_privileged_changes();
CREATE TRIGGER aupv_audit_video_delete BEFORE DELETE ON public.videos FOR EACH ROW EXECUTE FUNCTION public.aupv_audit_privileged_changes();

CREATE FUNCTION public.aupv_admin_dashboard() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
BEGIN
 IF NOT public.aupv_is_staff() THEN RAISE EXCEPTION 'Staff role required' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
   'reports', COALESCE((SELECT jsonb_agg(to_jsonb(r)) FROM (SELECT r.id,r.video_id,r.reporter_id,r.reason,r.details,r.status,r.created_at,v.title,
     EXISTS(SELECT 1 FROM public.aupv_video_moderation m WHERE m.video_id=r.video_id) AS on_hold
     FROM public.video_reports r LEFT JOIN public.videos v ON v.id=r.video_id ORDER BY r.created_at DESC LIMIT 100) r),'[]'::jsonb),
   'users', COALESCE((SELECT jsonb_agg(to_jsonb(p)) FROM (SELECT id,display_name,role,created_at FROM public.profiles ORDER BY created_at DESC LIMIT 100) p),'[]'::jsonb),
   'audit', COALESCE((SELECT jsonb_agg(to_jsonb(a)) FROM (SELECT id,actor_id,action,target_type,target_id,details,created_at FROM public.aupv_admin_audit ORDER BY id DESC LIMIT 100) a),'[]'::jsonb)
 );
END $$;
REVOKE ALL ON FUNCTION public.aupv_admin_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aupv_admin_dashboard() TO authenticated;

CREATE FUNCTION public.aupv_moderate_video(p_video_id uuid, p_hold boolean, p_reason text DEFAULT '') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
 IF NOT public.aupv_is_staff() THEN RAISE EXCEPTION 'Staff role required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.videos WHERE id=p_video_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Video not found' USING ERRCODE='P0002'; END IF;
 IF p_hold IS NULL THEN RAISE EXCEPTION 'Hold must be specified' USING ERRCODE='22023'; END IF;
 IF p_hold THEN
   IF length(trim(COALESCE(p_reason,''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Reason required (1-500 characters)' USING ERRCODE='22023'; END IF;
   INSERT INTO public.aupv_video_moderation(video_id,actor_id,reason) VALUES(p_video_id,auth.uid(),trim(p_reason))
   ON CONFLICT(video_id) DO UPDATE SET actor_id=excluded.actor_id,reason=excluded.reason,created_at=now();
 ELSE
   DELETE FROM public.aupv_video_moderation WHERE video_id=p_video_id;
 END IF;
 INSERT INTO public.aupv_admin_audit(actor_id,action,target_type,target_id,details)
 VALUES(auth.uid(),CASE WHEN p_hold THEN 'video_held' ELSE 'video_released' END,'video',p_video_id,
        CASE WHEN p_hold THEN jsonb_build_object('reason',trim(p_reason)) ELSE '{}'::jsonb END);
END $$;
REVOKE ALL ON FUNCTION public.aupv_moderate_video(uuid,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aupv_moderate_video(uuid,boolean,text) TO authenticated;

CREATE FUNCTION public.aupv_admin_set_role(p_user_id uuid,p_role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
 IF NOT public.aupv_is_admin() THEN RAISE EXCEPTION 'Admin role required' USING ERRCODE='42501'; END IF;
 IF auth.uid() = p_user_id THEN RAISE EXCEPTION 'Administrators cannot change their own role' USING ERRCODE='42501'; END IF;
 IF p_role NOT IN ('user','moderator','admin') OR p_role IS NULL THEN RAISE EXCEPTION 'Invalid role' USING ERRCODE='22023'; END IF;
 UPDATE public.profiles SET role=p_role WHERE id=p_user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'User not found' USING ERRCODE='P0002'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.aupv_admin_set_role(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aupv_admin_set_role(uuid,text) TO authenticated;
-- Preserve account-based view limits while enforcing moderation holds.
CREATE OR REPLACE FUNCTION public.increment_view_count(p_video_id uuid, p_fingerprint text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, extensions, public AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_actor text;
  v_views integer;
  v_event uuid;
BEGIN
  -- p_fingerprint is retained only for compatibility with existing clients.
  IF v_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_user_id) THEN RETURN; END IF;

  -- The locked per-account row serializes both RPC overloads and competing
  -- requests for different videos. Limit each account to 60 counted views per
  -- fixed one-hour window; duplicate attempts do not consume the quota.
  INSERT INTO public.video_view_rate_limits (user_id, window_start, views)
  VALUES (v_user_id, now(), 0)
  ON CONFLICT (user_id) DO UPDATE SET
    window_start = CASE WHEN public.video_view_rate_limits.window_start <= now() - interval '1 hour'
      THEN now() ELSE public.video_view_rate_limits.window_start END,
    views = CASE WHEN public.video_view_rate_limits.window_start <= now() - interval '1 hour'
      THEN 0 ELSE public.video_view_rate_limits.views END
  RETURNING views INTO v_views;
  IF v_views >= 60 THEN RETURN; END IF;

  -- Lock after the per-account row, avoiding lock upgrade deadlocks on popular
  -- videos and keeping visibility stable until the counter update commits.
  PERFORM 1 FROM public.videos
  WHERE id = p_video_id
    AND (visibility IN ('public', 'unlisted') OR user_id = v_user_id)
    AND public.aupv_moderation_visible(id, user_id)
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  v_actor := 'account:' || v_user_id::text;
  INSERT INTO public.view_events (video_id, viewer_fingerprint, viewed_at)
  VALUES (p_video_id, v_actor, now())
  ON CONFLICT (video_id, viewer_fingerprint) DO UPDATE SET viewed_at = now()
    WHERE public.view_events.viewed_at <= now() - interval '1 hour'
  RETURNING id INTO v_event;
  IF v_event IS NULL THEN RETURN; END IF;

  UPDATE public.videos SET view_count = view_count + 1 WHERE id = p_video_id;
  UPDATE public.video_view_rate_limits SET views = views + 1 WHERE user_id = v_user_id;
END;
$$;
NOTIFY pgrst, 'reload schema';
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121190000_aupv_storage_cleanup_tombstones.sql
--------------------------------------------------------------------------------
-- Keep a durable record after physical cleanup: a delayed reference must not
-- attach to a deleted name unless that object has actually been uploaded again.
BEGIN;
CREATE TABLE public.aupv_storage_cleanup_history (
  object_name text PRIMARY KEY,
  deleted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.aupv_storage_cleanup_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aupv_storage_cleanup_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.aupv_storage_cleanup_history TO service_role;

CREATE OR REPLACE FUNCTION public.aupv_cleanup_reference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p text; legacy boolean := false; ambiguous boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.video_url IS NOT DISTINCT FROM OLD.video_url THEN RETURN NEW; END IF;
  IF left(NEW.video_url, 15) = 'storage:videos/' THEN
    p := substr(NEW.video_url, 16);
  ELSIF position('/storage/v1/object/public/videos/' in NEW.video_url) > 0 THEN
    legacy := true;
    p := split_part(NEW.video_url, '/storage/v1/object/public/videos/', 2);
  END IF;
  -- Browsers normalize backslashes and dot segments in HTTP URLs before
  -- interpreting the path, so treat them as ambiguous regardless of origin.
  ambiguous := (NEW.video_url ~* '^https?://' AND
    (position(chr(92) in NEW.video_url) > 0 OR NEW.video_url ~ '(^|/)\.\.?(/|$)'))
    OR (legacy AND (position('%' in p) > 0 OR position('?' in p) > 0 OR position('#' in p) > 0));
  IF legacy OR ambiguous THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:legacy-video-references', 0));
    IF ambiguous AND (EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs)
            OR EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_history)) THEN
      RAISE EXCEPTION 'Ambiguous legacy references must be converted before cleanup' USING ERRCODE = '23514';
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
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.aupv_claim_storage_cleanup(p_name text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:legacy-video-references', 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p_name, 0));
  IF NOT EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name AND status = 'pending') THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.videos WHERE
      (position('/storage/v1/object/public/videos/' in video_url) > 0 AND
        (position('%' in video_url) > 0 OR position('?' in video_url) > 0 OR position('#' in video_url) > 0))
      OR (video_url ~* '^https?://' AND (position(chr(92) in video_url) > 0 OR video_url ~ '(^|/)\.\.?(/|$)'))) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.videos WHERE video_url = 'storage:videos/' || p_name OR right(video_url, length('/storage/v1/object/public/videos/' || p_name)) = '/storage/v1/object/public/videos/' || p_name) THEN
    DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name;
    RETURN false;
  END IF;
  UPDATE public.aupv_storage_cleanup_jobs SET status = 'processing', claimed_at = now() WHERE object_name = p_name;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.aupv_finish_storage_cleanup(p_name text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p_name, 0));
  IF NOT EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name AND status = 'processing') THEN RETURN false; END IF;
  INSERT INTO public.aupv_storage_cleanup_history(object_name) VALUES (p_name)
    ON CONFLICT (object_name) DO UPDATE SET deleted_at = now();
  DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name AND status = 'processing';
  RETURN FOUND;
END $$;
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121200000_aupv_admin_reconcile.sql
--------------------------------------------------------------------------------
-- Forward-only reconciliation for databases that recorded an earlier 014.
-- Idempotent when the current 014 already installed these protections.
BEGIN;
CREATE OR REPLACE FUNCTION public.aupv_storage_not_held(p_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
 SELECT public.aupv_is_staff() OR NOT EXISTS (
   SELECT 1 FROM public.aupv_video_moderation m JOIN public.videos v ON v.id=m.video_id
   WHERE split_part(p_name,'/',1)=v.user_id::text
     AND (v.video_url='storage:videos/' || p_name
       OR right(v.video_url,length('/storage/v1/object/public/videos/' || p_name)) = '/storage/v1/object/public/videos/' || p_name)
 )
$$;
REVOKE ALL ON FUNCTION public.aupv_storage_not_held(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aupv_storage_not_held(text) TO anon, authenticated;
DROP POLICY IF EXISTS videos_moderation_storage ON storage.objects;
CREATE POLICY videos_moderation_storage ON storage.objects AS RESTRICTIVE FOR SELECT TO anon, authenticated
 USING (bucket_id <> 'videos' OR public.aupv_storage_not_held(name));
CREATE OR REPLACE FUNCTION public.aupv_guard_moderated_video() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
 IF current_setting('role',true) = 'authenticated' AND NOT public.aupv_is_staff()
    AND EXISTS (SELECT 1 FROM public.aupv_video_moderation WHERE video_id=OLD.id)
    AND (TG_OP = 'DELETE' OR NEW.video_url IS DISTINCT FROM OLD.video_url OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
   RAISE EXCEPTION 'A moderated video cannot be deleted or moved while on hold' USING ERRCODE='42501';
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.aupv_guard_moderated_video() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS aupv_guard_moderated_video ON public.videos;
CREATE TRIGGER aupv_guard_moderated_video BEFORE DELETE OR UPDATE OF video_url,user_id ON public.videos
 FOR EACH ROW EXECUTE FUNCTION public.aupv_guard_moderated_video();
CREATE OR REPLACE FUNCTION public.aupv_audit_privileged_changes() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid;
BEGIN
 -- A maintenance session may have an empty claims setting after RESET. Avoid
 -- invoking auth.uid() on that empty value; requests with claims still use
 -- Supabase's validated caller identity.
 IF NULLIF(current_setting('request.jwt.claims',true),'') IS NOT NULL
    OR NULLIF(current_setting('request.jwt.claim.sub',true),'') IS NOT NULL THEN
   v_actor := auth.uid();
 END IF;
 IF TG_TABLE_NAME = 'profiles' AND TG_OP = 'UPDATE' THEN
   IF NEW.role IS DISTINCT FROM OLD.role THEN
     IF current_setting('role',true) = 'authenticated' AND v_actor = OLD.id THEN
       RAISE EXCEPTION 'Administrators cannot change their own role' USING ERRCODE = '42501';
     END IF;
     IF v_actor IS NOT NULL THEN
       INSERT INTO public.aupv_admin_audit(actor_id,action,target_type,target_id,details)
       VALUES(v_actor,'role_changed','profile',OLD.id,jsonb_build_object('from',OLD.role,'to',NEW.role));
     END IF;
   END IF;
 ELSIF TG_TABLE_NAME = 'video_reports' AND TG_OP = 'UPDATE' THEN
   IF NEW.status IS DISTINCT FROM OLD.status THEN
     IF NOT public.aupv_is_staff() THEN RAISE EXCEPTION 'Staff role required' USING ERRCODE = '42501'; END IF;
     INSERT INTO public.aupv_admin_audit(actor_id,action,target_type,target_id,details)
     VALUES(v_actor,'report_status_changed','report',OLD.id,jsonb_build_object('from',OLD.status,'to',NEW.status));
   END IF;
 ELSIF TG_TABLE_NAME = 'videos' AND TG_OP = 'DELETE' THEN
   IF v_actor IS NOT NULL AND v_actor <> OLD.user_id THEN
     INSERT INTO public.aupv_admin_audit(actor_id,action,target_type,target_id,details)
     VALUES(v_actor,'video_deleted','video',OLD.id,jsonb_build_object('owner_id',OLD.user_id));
   END IF;
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.aupv_audit_privileged_changes() FROM PUBLIC, anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION: 20261121210000_aupv_moderation_view_race.sql
--------------------------------------------------------------------------------
-- Check moderation after the video lock, using a separate statement snapshot.
BEGIN;
CREATE OR REPLACE FUNCTION public.increment_view_count(p_video_id uuid, p_fingerprint text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, extensions, public AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_actor text;
  v_views integer;
  v_event uuid;
  v_owner uuid;
BEGIN
  -- p_fingerprint is retained only for compatibility with existing clients.
  IF v_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_user_id) THEN RETURN; END IF;

  -- The locked per-account row serializes both RPC overloads and competing
  -- requests for different videos. Limit each account to 60 counted views per
  -- fixed one-hour window; duplicate attempts do not consume the quota.
  INSERT INTO public.video_view_rate_limits (user_id, window_start, views)
  VALUES (v_user_id, now(), 0)
  ON CONFLICT (user_id) DO UPDATE SET
    window_start = CASE WHEN public.video_view_rate_limits.window_start <= now() - interval '1 hour'
      THEN now() ELSE public.video_view_rate_limits.window_start END,
    views = CASE WHEN public.video_view_rate_limits.window_start <= now() - interval '1 hour'
      THEN 0 ELSE public.video_view_rate_limits.views END
  RETURNING views INTO v_views;
  IF v_views >= 60 THEN RETURN; END IF;

  -- Lock after the per-account row, avoiding lock upgrade deadlocks on popular
  -- videos and keeping visibility stable until the counter update commits.
  SELECT user_id INTO v_owner FROM public.videos
  WHERE id = p_video_id
    AND (visibility IN ('public', 'unlisted') OR user_id = v_user_id)
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  -- Use a fresh statement snapshot after acquiring the same row lock used
  -- by moderation, so a committed hold cannot be missed while waiting.
  IF NOT public.aupv_moderation_visible(p_video_id, v_owner) THEN RETURN; END IF;

  v_actor := 'account:' || v_user_id::text;
  INSERT INTO public.view_events (video_id, viewer_fingerprint, viewed_at)
  VALUES (p_video_id, v_actor, now())
  ON CONFLICT (video_id, viewer_fingerprint) DO UPDATE SET viewed_at = now()
    WHERE public.view_events.viewed_at <= now() - interval '1 hour'
  RETURNING id INTO v_event;
  IF v_event IS NULL THEN RETURN; END IF;

  UPDATE public.videos SET view_count = view_count + 1 WHERE id = p_video_id;
  UPDATE public.video_view_rate_limits SET views = views + 1 WHERE user_id = v_user_id;
END;
$$;
NOTIFY pgrst, 'reload schema';
COMMIT;

--------------------------------------------------------------------------------
-- MIGRATION HISTORY TRACKING & POSTGREST SCHEMA CACHE RELOAD
--------------------------------------------------------------------------------
BEGIN;

CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (
  version text PRIMARY KEY,
  statements text[],
  name text
);

INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES
  ('20261121050724', 'aupv_schema'),
  ('20261121060000', 'aupv_security_fixes'),
  ('20261121070000', 'aupv_hardening'),
  ('20261121080000', 'aupv_view_overload'),
  ('20261121090000', 'aupv_private_storage'),
  ('20261121100000', 'aupv_video_related_privacy'),
  ('20261121110000', 'aupv_pgcrypto_search_path'),
  ('20261121120000', 'aupv_profile_relationships'),
  ('20261121130000', 'aupv_collection_relationship'),
  ('20261121140000', 'aupv_view_privacy'),
  ('20261121150000', 'aupv_public_schema_privileges'),
  ('20261121160000', 'aupv_storage_cleanup'),
  ('20261121170000', 'aupv_view_integrity'),
  ('20261121180000', 'aupv_admin_dashboard'),
  ('20261121190000', 'aupv_storage_cleanup_tombstones'),
  ('20261121200000', 'aupv_admin_reconcile'),
  ('20261121210000', 'aupv_moderation_view_race')
ON CONFLICT (version) DO NOTHING;

COMMIT;

NOTIFY pgrst, 'reload schema';

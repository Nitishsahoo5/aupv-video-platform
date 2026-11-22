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

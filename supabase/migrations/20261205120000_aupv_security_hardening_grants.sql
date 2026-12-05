-- ============================================================================
-- AUPV Migration 020: Profile Role Column Isolation & Anon RPC Hardening
-- Forward-only migration (do not apply to production without explicit approval).
-- ============================================================================
BEGIN;

-- 1. Strip role exposure from public PostgREST relationship helper functions
--    while keeping exact SETOF public.profiles signature and SECURITY INVOKER.
CREATE OR REPLACE FUNCTION public.aupv_video_profile(p_video public.videos)
RETURNS SETOF public.profiles
LANGUAGE sql
STABLE
ROWS 1
SET search_path = pg_catalog, public
AS $$
  SELECT p.id, p.display_name, p.bio, p.avatar_url, p.created_at, NULL::text AS role
  FROM public.profiles AS p
  WHERE p.id = (p_video).user_id;
$$;

CREATE OR REPLACE FUNCTION public.aupv_comment_profile(p_comment public.comments)
RETURNS SETOF public.profiles
LANGUAGE sql
STABLE
ROWS 1
SET search_path = pg_catalog, public
AS $$
  SELECT p.id, p.display_name, p.bio, p.avatar_url, p.created_at, NULL::text AS role
  FROM public.profiles AS p
  WHERE p.id = (p_comment).user_id;
$$;

CREATE OR REPLACE FUNCTION public.aupv_collection_profile(p_collection public.collections)
RETURNS SETOF public.profiles
LANGUAGE sql
STABLE
ROWS 1
SET search_path = pg_catalog, public
AS $$
  SELECT p.id, p.display_name, p.bio, p.avatar_url, p.created_at, NULL::text AS role
  FROM public.profiles AS p
  WHERE p.id = (p_collection).user_id;
$$;

-- 2. Column-level SELECT on public.profiles for anon (blocks ?select=role and ?select=*)
--    Compatible with FeedPage, WatchPage, CreatorPage, CollectionsPage, and Comments.
--    authenticated keeps SELECT (id..role) for own-profile UI checks (auth.tsx).
REVOKE SELECT ON public.profiles FROM anon;
GRANT SELECT (id, display_name, bio, avatar_url, created_at) ON public.profiles TO anon;

-- 3. Remove lingering explicit anon EXECUTE grants on authenticated-only RPCs
REVOKE ALL ON FUNCTION public.aupv_cancel_upload(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aupv_cancel_upload(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.aupv_is_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aupv_is_staff() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.increment_view_count(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.increment_view_count(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.increment_view_count(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.increment_view_count(uuid, text) TO authenticated, service_role;

INSERT INTO supabase_migrations.schema_migrations (version, name)
VALUES ('20261205120000', 'aupv_security_hardening_grants')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

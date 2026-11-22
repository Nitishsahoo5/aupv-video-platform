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

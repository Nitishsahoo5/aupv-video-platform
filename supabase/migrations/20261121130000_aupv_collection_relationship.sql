BEGIN;
CREATE OR REPLACE FUNCTION public.aupv_collection_profile(p_collection public.collections)
RETURNS SETOF public.profiles ROWS 1 LANGUAGE sql STABLE
SET search_path = pg_catalog, public
AS $$ SELECT p.* FROM public.profiles AS p WHERE p.id = (p_collection).user_id $$;
REVOKE ALL ON FUNCTION public.aupv_collection_profile(public.collections) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aupv_collection_profile(public.collections) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;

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

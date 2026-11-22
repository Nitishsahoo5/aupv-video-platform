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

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

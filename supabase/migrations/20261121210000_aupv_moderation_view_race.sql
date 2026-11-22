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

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

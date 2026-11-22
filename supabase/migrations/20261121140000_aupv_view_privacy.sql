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

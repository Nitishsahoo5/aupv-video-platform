BEGIN;
-- Remove the legacy default which makes the one-argument overload ambiguous.
DROP FUNCTION public.increment_view_count(uuid, text);
CREATE OR REPLACE FUNCTION increment_view_count(
  p_video_id    uuid,
  p_fingerprint text
)
RETURNS void LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_hashed text;
BEGIN
  -- Cap input length to prevent oversized strings.
  IF length(p_fingerprint) > 512 THEN
    p_fingerprint := left(p_fingerprint, 512);
  END IF;

  -- Hash with SHA-256 for collision resistance and fixed output size.
  -- Empty string means "no fingerprint" — view is always counted.
  -- The fingerprint is a random session token with no PII.
  -- The hash is for storage hygiene, not secrecy.
  v_hashed := CASE
    WHEN p_fingerprint = '' THEN ''
    ELSE encode(digest(p_fingerprint, 'sha256'), 'hex')
  END;

  IF v_hashed = '' OR NOT EXISTS (
    SELECT 1 FROM view_events
    WHERE video_id          = p_video_id
      AND viewer_fingerprint = v_hashed
      AND viewed_at          > now() - interval '1 hour'
  ) THEN
    UPDATE videos SET view_count = view_count + 1
    WHERE id = p_video_id;

    IF v_hashed <> '' THEN
      INSERT INTO view_events (video_id, viewer_fingerprint)
      VALUES (p_video_id, v_hashed)
      ON CONFLICT (video_id, viewer_fingerprint)
      DO UPDATE SET viewed_at = now();
      -- DO UPDATE refreshes the timestamp so the 1-hour window
      -- slides forward from the most recent view attempt.
    END IF;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION increment_view_count(uuid, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION increment_view_count(uuid, text) TO anon, authenticated;
COMMIT;

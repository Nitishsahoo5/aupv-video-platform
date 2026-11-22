-- Keep a durable record after physical cleanup: a delayed reference must not
-- attach to a deleted name unless that object has actually been uploaded again.
BEGIN;
CREATE TABLE public.aupv_storage_cleanup_history (
  object_name text PRIMARY KEY,
  deleted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.aupv_storage_cleanup_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aupv_storage_cleanup_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.aupv_storage_cleanup_history TO service_role;

CREATE OR REPLACE FUNCTION public.aupv_cleanup_reference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p text; legacy boolean := false; ambiguous boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.video_url IS NOT DISTINCT FROM OLD.video_url THEN RETURN NEW; END IF;
  IF left(NEW.video_url, 15) = 'storage:videos/' THEN
    p := substr(NEW.video_url, 16);
  ELSIF position('/storage/v1/object/public/videos/' in NEW.video_url) > 0 THEN
    legacy := true;
    p := split_part(NEW.video_url, '/storage/v1/object/public/videos/', 2);
  END IF;
  -- Browsers normalize backslashes and dot segments in HTTP URLs before
  -- interpreting the path, so treat them as ambiguous regardless of origin.
  ambiguous := (NEW.video_url ~* '^https?://' AND
    (position(chr(92) in NEW.video_url) > 0 OR NEW.video_url ~ '(^|/)\.\.?(/|$)'))
    OR (legacy AND (position('%' in p) > 0 OR position('?' in p) > 0 OR position('#' in p) > 0));
  IF legacy OR ambiguous THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:legacy-video-references', 0));
    IF ambiguous AND (EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs)
            OR EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_history)) THEN
      RAISE EXCEPTION 'Ambiguous legacy references must be converted before cleanup' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF p IS NOT NULL AND p <> '' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p, 0));
    IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = p) THEN
      RAISE EXCEPTION 'Video object is pending cleanup' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_history WHERE object_name = p)
       AND NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'videos' AND name = p) THEN
      RAISE EXCEPTION 'Video object no longer exists' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.aupv_claim_storage_cleanup(p_name text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:legacy-video-references', 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p_name, 0));
  IF NOT EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name AND status = 'pending') THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.videos WHERE
      (position('/storage/v1/object/public/videos/' in video_url) > 0 AND
        (position('%' in video_url) > 0 OR position('?' in video_url) > 0 OR position('#' in video_url) > 0))
      OR (video_url ~* '^https?://' AND (position(chr(92) in video_url) > 0 OR video_url ~ '(^|/)\.\.?(/|$)'))) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.videos WHERE video_url = 'storage:videos/' || p_name OR right(video_url, length('/storage/v1/object/public/videos/' || p_name)) = '/storage/v1/object/public/videos/' || p_name) THEN
    DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name;
    RETURN false;
  END IF;
  UPDATE public.aupv_storage_cleanup_jobs SET status = 'processing', claimed_at = now() WHERE object_name = p_name;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.aupv_finish_storage_cleanup(p_name text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p_name, 0));
  IF NOT EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name AND status = 'processing') THEN RETURN false; END IF;
  INSERT INTO public.aupv_storage_cleanup_history(object_name) VALUES (p_name)
    ON CONFLICT (object_name) DO UPDATE SET deleted_at = now();
  DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name AND status = 'processing';
  RETURN FOUND;
END $$;
COMMIT;

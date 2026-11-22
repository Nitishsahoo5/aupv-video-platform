-- Deletions are queued and executed through the Storage API, never by deleting
-- storage.objects directly. In-flight jobs stay reserved on any uncertain error.
BEGIN;

CREATE TABLE public.aupv_storage_cleanup_jobs (
  object_name text PRIMARY KEY,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing')),
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz
);
ALTER TABLE public.aupv_storage_cleanup_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aupv_storage_cleanup_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.aupv_storage_cleanup_jobs TO service_role;

-- The global lock protects references with URL-encoded legacy paths, whose
-- interpretation varies by URL parser. Per-object locks serialize normal paths.
CREATE FUNCTION public.aupv_cleanup_reference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p text; legacy boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.video_url IS NOT DISTINCT FROM OLD.video_url THEN RETURN NEW; END IF;
  IF left(NEW.video_url, 15) = 'storage:videos/' THEN
    p := substr(NEW.video_url, 16);
  ELSIF position('/storage/v1/object/public/videos/' in NEW.video_url) > 0 THEN
    legacy := true;
    p := split_part(NEW.video_url, '/storage/v1/object/public/videos/', 2);
  END IF;
  IF legacy THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:legacy-video-references', 0));
    IF (position('%' in p) > 0 OR position('?' in p) > 0 OR position('#' in p) > 0)
       AND EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs) THEN
      RAISE EXCEPTION 'Encoded legacy video references are temporarily unavailable during cleanup' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF p IS NOT NULL AND p <> '' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p, 0));
    IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = p) THEN
      RAISE EXCEPTION 'Video object is pending cleanup' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.aupv_cleanup_reference_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aupv_cleanup_reference_guard BEFORE INSERT OR UPDATE OF video_url ON public.videos
FOR EACH ROW EXECUTE FUNCTION public.aupv_cleanup_reference_guard();

CREATE FUNCTION public.aupv_cleanup_enqueue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p text;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.video_url IS NOT DISTINCT FROM NEW.video_url THEN RETURN NEW; END IF;
  -- Do not infer ownership or delete objects from arbitrary legacy URLs.
  IF left(OLD.video_url, length('storage:videos/' || OLD.user_id::text || '/')) = 'storage:videos/' || OLD.user_id::text || '/' THEN
    p := substr(OLD.video_url, 16);
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p, 0));
    INSERT INTO public.aupv_storage_cleanup_jobs(object_name) VALUES (p) ON CONFLICT DO NOTHING;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
REVOKE ALL ON FUNCTION public.aupv_cleanup_enqueue() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aupv_cleanup_enqueue AFTER DELETE OR UPDATE OF video_url ON public.videos
FOR EACH ROW EXECUTE FUNCTION public.aupv_cleanup_enqueue();

-- Stop uploads and overwrites from racing an in-flight physical deletion.
CREATE FUNCTION public.aupv_cleanup_object_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.bucket_id = 'videos' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || OLD.name, 0));
    IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = OLD.name) THEN
      RAISE EXCEPTION 'Video object is pending cleanup' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.bucket_id = 'videos' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || NEW.name, 0));
    IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = NEW.name) THEN
      RAISE EXCEPTION 'Video object is pending cleanup' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.aupv_cleanup_object_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aupv_cleanup_object_guard BEFORE INSERT OR UPDATE ON storage.objects
FOR EACH ROW EXECUTE FUNCTION public.aupv_cleanup_object_guard();

-- A browser must never remove a file that may still have references. The worker
-- below uses the Storage service role; public/owner DELETE policy is removed.
DROP POLICY IF EXISTS videos_owner_delete ON storage.objects;

CREATE FUNCTION public.aupv_claim_storage_cleanup(p_name text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:legacy-video-references', 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p_name, 0));
  IF NOT EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name AND status = 'pending') THEN RETURN false; END IF;
  -- Conservatively stop cleanup while encoded legacy references exist; their
  -- decoded target cannot be reliably inferred without a full inventory.
  IF EXISTS (SELECT 1 FROM public.videos WHERE position('/storage/v1/object/public/videos/' in video_url) > 0
      AND (position('%' in video_url) > 0 OR position('?' in video_url) > 0 OR position('#' in video_url) > 0)) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.videos WHERE video_url = 'storage:videos/' || p_name OR right(video_url, length('/storage/v1/object/public/videos/' || p_name)) = '/storage/v1/object/public/videos/' || p_name) THEN
    DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name;
    RETURN false;
  END IF;
  UPDATE public.aupv_storage_cleanup_jobs SET status = 'processing', claimed_at = now() WHERE object_name = p_name;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.aupv_claim_storage_cleanup(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aupv_claim_storage_cleanup(text) TO service_role;

CREATE FUNCTION public.aupv_finish_storage_cleanup(p_name text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('aupv:video-object:' || p_name, 0));
  DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = p_name AND status = 'processing';
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.aupv_finish_storage_cleanup(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aupv_finish_storage_cleanup(text) TO service_role;
COMMIT;

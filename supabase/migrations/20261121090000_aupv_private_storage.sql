BEGIN;
-- Existing private references must be reviewed before turning off public URLs.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.videos WHERE visibility = 'private' AND left(video_url, length('storage:videos/' || user_id::text || '/')) <> 'storage:videos/' || user_id::text || '/') THEN
    RAISE EXCEPTION 'Existing private videos require migration to owned storage paths before this change';
  END IF;
END $$;
UPDATE storage.buckets SET public = false WHERE id = 'videos';
DROP POLICY IF EXISTS videos_public_read ON storage.objects;
DROP POLICY IF EXISTS videos_visible_read ON storage.objects;
CREATE POLICY videos_visible_read ON storage.objects FOR SELECT TO anon, authenticated
USING (bucket_id = 'videos' AND EXISTS (
  SELECT 1 FROM public.videos v
  WHERE split_part(storage.objects.name, '/', 1) = v.user_id::text
    AND (v.video_url = 'storage:videos/' || storage.objects.name
      OR right(v.video_url, length('/storage/v1/object/public/videos/' || storage.objects.name)) = '/storage/v1/object/public/videos/' || storage.objects.name)
    AND (v.visibility IN ('public', 'unlisted') OR v.user_id = auth.uid())
));
CREATE OR REPLACE FUNCTION public.aupv_guard_private_video()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.visibility = 'private' AND left(NEW.video_url, length('storage:videos/' || NEW.user_id::text || '/')) <> 'storage:videos/' || NEW.user_id::text || '/' THEN
    RAISE EXCEPTION 'Private videos require an owned storage object' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.aupv_guard_private_video() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aupv_guard_private_video BEFORE INSERT OR UPDATE OF visibility, video_url, user_id ON public.videos
FOR EACH ROW EXECUTE FUNCTION public.aupv_guard_private_video();
COMMIT;

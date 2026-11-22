BEGIN;
DO $$ BEGIN IF current_database() <> 'aupv_test_isolated' THEN RAISE EXCEPTION 'wrong database'; END IF; END $$;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO anon, authenticated;
GRANT SELECT ON storage.objects TO anon, authenticated;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
 ('10000000-0000-0000-0000-000000000001','storage-a@test.invalid','{"display_name":"A"}'),
 ('10000000-0000-0000-0000-000000000002','storage-b@test.invalid','{"display_name":"B"}');
DO $$ BEGIN
 IF (SELECT display_name FROM public.profiles WHERE id='10000000-0000-0000-0000-000000000001') IS DISTINCT FROM 'A' THEN RAISE EXCEPTION 'signup profile missing'; END IF;
 RAISE NOTICE 'PASS: auth signup creates profile';
END $$;
INSERT INTO public.videos(id,user_id,title,video_url,visibility) VALUES
 ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','private','storage:videos/10000000-0000-0000-0000-000000000001/private.mp4','private'),
 ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','public','storage:videos/10000000-0000-0000-0000-000000000001/public.mp4','public');
INSERT INTO storage.objects(bucket_id,name) VALUES
 ('videos','10000000-0000-0000-0000-000000000001/private.mp4'),
 ('videos','10000000-0000-0000-0000-000000000001/public.mp4'),
 ('videos','10000000-0000-0000-0000-000000000001/unreferenced.mp4');
SET LOCAL ROLE anon;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM storage.objects WHERE name LIKE '%private.mp4') THEN RAISE EXCEPTION 'anonymous private read allowed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE name LIKE '%public.mp4') THEN RAISE EXCEPTION 'anonymous public read denied'; END IF;
 IF EXISTS(SELECT 1 FROM storage.objects WHERE name LIKE '%unreferenced.mp4') THEN RAISE EXCEPTION 'unreferenced object exposed'; END IF;
 RAISE NOTICE 'PASS: anonymous public/private/unreferenced storage access';
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}';
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM storage.objects WHERE name LIKE '%private.mp4') THEN RAISE EXCEPTION 'other user private read allowed'; END IF;
 RAISE NOTICE 'PASS: other user denied private storage';
END $$;
SET LOCAL "request.jwt.claims" = '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}';
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE name LIKE '%private.mp4') THEN RAISE EXCEPTION 'owner private read denied'; END IF;
 RAISE NOTICE 'PASS: owner private storage access';
 BEGIN
   UPDATE public.videos SET boost_count = 999 WHERE id = '20000000-0000-0000-0000-000000000001';
   RAISE EXCEPTION 'counter write was allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   UPDATE public.profiles SET role = 'admin' WHERE id = '10000000-0000-0000-0000-000000000001';
   RAISE EXCEPTION 'role escalation was allowed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 RAISE NOTICE 'PASS: counter writes and self-promotion denied';
END $$;
RESET ROLE;
DELETE FROM public.profiles WHERE id = '10000000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}';
DO $$ BEGIN
 BEGIN
   INSERT INTO public.profiles (id,display_name,role) VALUES ('10000000-0000-0000-0000-000000000002','B','admin');
   RAISE EXCEPTION 'privileged profile insert was allowed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 RAISE NOTICE 'PASS: privileged profile insert denied';
END $$;
RESET ROLE;
DO $$ BEGIN
 BEGIN
   UPDATE public.videos SET video_url = 'https://external.example/private.mp4' WHERE id = '20000000-0000-0000-0000-000000000001';
   RAISE EXCEPTION 'private external URL was allowed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 RAISE NOTICE 'PASS: private external URL denied';
 IF (SELECT public FROM storage.buckets WHERE id='videos') THEN RAISE EXCEPTION 'video bucket remains public'; END IF;
 RAISE NOTICE 'PASS: video bucket private';
END $$;
ROLLBACK;

-- Synthetic fixture. Invoke only inside a transaction that will be rolled back.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM auth.users WHERE id='10000000-0000-0000-0000-000000000098') THEN RAISE EXCEPTION 'Fixture already exists'; END IF;
END $$;
INSERT INTO auth.users (id,email,raw_app_meta_data,raw_user_meta_data,is_super_admin,encrypted_password,email_confirmed_at,aud,role)
VALUES ('10000000-0000-0000-0000-000000000098','cleanup-tombstone@test.local','{}','{}',false,'x',now(),'authenticated','authenticated');
INSERT INTO storage.objects(bucket_id,name) VALUES ('videos','10000000-0000-0000-0000-000000000098/deleted.mp4');
INSERT INTO public.videos(id,user_id,title,video_url,visibility) VALUES
('a0000000-0000-0000-0000-000000000098','10000000-0000-0000-0000-000000000098','deleted','storage:videos/10000000-0000-0000-0000-000000000098/deleted.mp4','private');
INSERT INTO public.videos(id,user_id,title,video_url,visibility) VALUES
('a0000000-0000-0000-0000-000000000099','10000000-0000-0000-0000-000000000098','dot legacy','https://local.test/storage/v1/object/public/videos/other/../10000000-0000-0000-0000-000000000098/deleted.mp4','public');
DELETE FROM public.videos WHERE id='a0000000-0000-0000-0000-000000000098';
DO $$ BEGIN
 IF public.aupv_claim_storage_cleanup('10000000-0000-0000-0000-000000000098/deleted.mp4') THEN RAISE EXCEPTION 'Dot-segment legacy URL failed to block cleanup'; END IF;
 RAISE NOTICE 'PASS normalized legacy URLs block cleanup';
END $$;
DELETE FROM public.videos WHERE id='a0000000-0000-0000-0000-000000000099';
DO $$ BEGIN
 IF NOT public.aupv_claim_storage_cleanup('10000000-0000-0000-0000-000000000098/deleted.mp4') THEN RAISE EXCEPTION 'Claim failed'; END IF;
END $$;
-- Test-only shim for a successful Storage API deletion, always rolled back.
DELETE FROM storage.objects WHERE bucket_id='videos' AND name='10000000-0000-0000-0000-000000000098/deleted.mp4';
DO $$ BEGIN
 IF NOT public.aupv_finish_storage_cleanup('10000000-0000-0000-0000-000000000098/deleted.mp4') THEN RAISE EXCEPTION 'Finish failed'; END IF;
 BEGIN
   INSERT INTO public.videos(user_id,title,video_url,visibility) VALUES ('10000000-0000-0000-0000-000000000098','late reference','storage:videos/10000000-0000-0000-0000-000000000098/deleted.mp4','private');
   RAISE EXCEPTION 'Reference to deleted name accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
   INSERT INTO public.videos(user_id,title,video_url,visibility) VALUES ('10000000-0000-0000-0000-000000000098','ambiguous legacy','https://local.test/storage/v1/object/public/videos/other/../10000000-0000-0000-0000-000000000098/deleted.mp4','public');
   RAISE EXCEPTION 'Normalized late legacy reference accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 RAISE NOTICE 'PASS delayed reference to deleted object is denied';
END $$;
INSERT INTO storage.objects(bucket_id,name) VALUES ('videos','10000000-0000-0000-0000-000000000098/deleted.mp4');
INSERT INTO public.videos(user_id,title,video_url,visibility) VALUES ('10000000-0000-0000-0000-000000000098','re-uploaded','storage:videos/10000000-0000-0000-0000-000000000098/deleted.mp4','private');
DO $$ BEGIN RAISE NOTICE 'PASS re-uploaded object can be referenced'; END $$;

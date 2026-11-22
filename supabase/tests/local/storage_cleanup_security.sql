-- Run after migration 012 in an isolated database; all test changes roll back.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'aupv_test_isolated' THEN RAISE EXCEPTION 'Wrong database'; END IF;
  IF EXISTS (SELECT 1 FROM auth.users WHERE id = '10000000-0000-0000-0000-000000000095') THEN RAISE EXCEPTION 'Fixture already exists'; END IF;
END $$;
INSERT INTO auth.users (id,email,raw_app_meta_data,raw_user_meta_data,is_super_admin,encrypted_password,email_confirmed_at,aud,role)
VALUES ('10000000-0000-0000-0000-000000000095','cleanup-owner@test.local','{}','{}',false,'x',now(),'authenticated','authenticated');
INSERT INTO public.videos (id,user_id,title,video_url,visibility) VALUES
('a0000000-0000-0000-0000-000000000095','10000000-0000-0000-0000-000000000095','one','storage:videos/10000000-0000-0000-0000-000000000095/shared.mp4','private'),
('a0000000-0000-0000-0000-000000000096','10000000-0000-0000-0000-000000000095','two','storage:videos/10000000-0000-0000-0000-000000000095/shared.mp4','private');
INSERT INTO storage.objects(bucket_id,name) VALUES ('videos','10000000-0000-0000-0000-000000000095/shared.mp4');
DELETE FROM public.videos WHERE id='a0000000-0000-0000-0000-000000000095';
DO $$ DECLARE p text := '10000000-0000-0000-0000-000000000095/shared.mp4'; BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name=p) THEN RAISE EXCEPTION 'No job was queued'; END IF;
  IF public.aupv_claim_storage_cleanup(p) THEN RAISE EXCEPTION 'Claimed a referenced object'; END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='videos' AND name=p) THEN RAISE EXCEPTION 'Shared object was removed'; END IF;
  IF EXISTS (SELECT 1 FROM public.aupv_storage_cleanup_jobs WHERE object_name=p) THEN RAISE EXCEPTION 'Referenced job was not cancelled'; END IF;
  RAISE NOTICE 'PASS shared reference prevents cleanup';
END $$;
DELETE FROM public.videos WHERE id='a0000000-0000-0000-0000-000000000096';
DO $$ DECLARE p text := '10000000-0000-0000-0000-000000000095/shared.mp4'; BEGIN
  IF NOT public.aupv_claim_storage_cleanup(p) THEN RAISE EXCEPTION 'Unreferenced object was not claimed'; END IF;
  IF public.aupv_claim_storage_cleanup(p) THEN RAISE EXCEPTION 'Claimed twice'; END IF;
  BEGIN
    INSERT INTO public.videos(user_id,title,video_url,visibility) VALUES ('10000000-0000-0000-0000-000000000095','race','storage:videos/'||p,'private');
    RAISE EXCEPTION 'Pending object accepted a reference';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE storage.objects SET name=name WHERE bucket_id='videos' AND name=p;
    RAISE EXCEPTION 'Pending object accepted an overwrite';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO storage.objects(bucket_id,name) VALUES ('videos',p);
    RAISE EXCEPTION 'Pending object accepted upload';
  EXCEPTION WHEN check_violation THEN NULL; END;
  RAISE NOTICE 'PASS exclusive claim and in-flight reference/upload guards';
  IF NOT public.aupv_finish_storage_cleanup(p) THEN RAISE EXCEPTION 'Finish failed'; END IF;
  INSERT INTO public.videos(user_id,title,video_url,visibility) VALUES ('10000000-0000-0000-0000-000000000095','reuse','storage:videos/'||p,'private');
  RAISE NOTICE 'PASS name reusable after successful finish';
END $$;
DO $$ BEGIN
 IF has_function_privilege('anon','public.aupv_claim_storage_cleanup(text)','execute')
 OR has_function_privilege('authenticated','public.aupv_claim_storage_cleanup(text)','execute')
 OR has_function_privilege('authenticated','public.aupv_finish_storage_cleanup(text)','execute')
 OR NOT has_function_privilege('service_role','public.aupv_claim_storage_cleanup(text)','execute') THEN
   RAISE EXCEPTION 'Cleanup function grants are unsafe';
 END IF;
 IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='videos_owner_delete') THEN
   RAISE EXCEPTION 'Direct owner delete remains enabled';
 END IF;
 RAISE NOTICE 'PASS service-only execution and owner deletion disabled';
END $$;

INSERT INTO public.videos (id,user_id,title,video_url,visibility) VALUES
('a0000000-0000-0000-0000-000000000097','10000000-0000-0000-0000-000000000095','encoded legacy','https://local.test/storage/v1/object/public/videos/10000000-0000-0000-0000-000000000095/shared%2Emp4','public');
DELETE FROM public.videos WHERE title='reuse' AND user_id='10000000-0000-0000-0000-000000000095';
DO $$ DECLARE p text := '10000000-0000-0000-0000-000000000095/shared.mp4'; BEGIN
  IF public.aupv_claim_storage_cleanup(p) THEN RAISE EXCEPTION 'Encoded legacy reference did not block cleanup'; END IF;
  BEGIN
    INSERT INTO public.videos(user_id,title,video_url,visibility)
      VALUES ('10000000-0000-0000-0000-000000000095','late legacy','https://local.test/storage/v1/object/public/videos/10000000-0000-0000-0000-000000000095/shared%2Emp4','public');
    RAISE EXCEPTION 'Encoded legacy reference bypassed pending job';
  EXCEPTION WHEN check_violation THEN NULL; END;
  RAISE NOTICE 'PASS ambiguous legacy references fail closed';
END $$;
DELETE FROM public.videos WHERE id='a0000000-0000-0000-0000-000000000097';
DO $$ BEGIN
  IF NOT public.aupv_claim_storage_cleanup('10000000-0000-0000-0000-000000000095/shared.mp4') THEN RAISE EXCEPTION 'Cleanup did not resume after legacy reference removal'; END IF;
  RAISE NOTICE 'PASS cleanup resumes after ambiguous reference removed';
END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.aupv_finish_storage_cleanup('10000000-0000-0000-0000-000000000095/shared.mp4');
    RAISE EXCEPTION 'Authenticated caller finished job';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS authenticated caller cannot finish cleanup';
END $$;
RESET ROLE;

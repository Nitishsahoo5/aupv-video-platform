-- Isolated database regression: fixtures and test actions are rolled back.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'aupv_test_isolated' THEN RAISE EXCEPTION 'Isolated database required'; END IF;
 IF EXISTS (SELECT 1 FROM auth.users WHERE id IN ('20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000003')) THEN RAISE EXCEPTION 'Fixture collision'; END IF;
END $$;
INSERT INTO auth.users (id,email,raw_app_meta_data,raw_user_meta_data,is_super_admin,encrypted_password,email_confirmed_at,aud,role) VALUES
('20000000-0000-0000-0000-000000000001','admin-fixture@test.local','{}','{}',false,'x',now(),'authenticated','authenticated'),
('20000000-0000-0000-0000-000000000002','moderator-fixture@test.local','{}','{}',false,'x',now(),'authenticated','authenticated'),
('20000000-0000-0000-0000-000000000003','user-fixture@test.local','{}','{}',false,'x',now(),'authenticated','authenticated');
UPDATE public.profiles SET role='admin' WHERE id='20000000-0000-0000-0000-000000000001';
UPDATE public.profiles SET role='moderator' WHERE id='20000000-0000-0000-0000-000000000002';
INSERT INTO public.videos(id,user_id,title,video_url,visibility) VALUES ('b0000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000003','Admin fixture','storage:videos/20000000-0000-0000-0000-000000000003/admin-fixture.mp4','public');
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"20000000-0000-0000-0000-000000000003","role":"authenticated"}';
INSERT INTO public.video_reports(reporter_id,video_id,reason) VALUES ('20000000-0000-0000-0000-000000000003','b0000000-0000-0000-0000-000000000001','Testing');
DO $$ BEGIN
 BEGIN PERFORM public.aupv_admin_dashboard(); RAISE EXCEPTION 'FAIL: user dashboard access'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.aupv_moderate_video('b0000000-0000-0000-0000-000000000001',true,'no'); RAISE EXCEPTION 'FAIL: user moderation'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.aupv_admin_set_role('20000000-0000-0000-0000-000000000003','admin'); RAISE EXCEPTION 'FAIL: user role escalation'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS: ordinary user denied dashboard, moderation and escalation';
END $$;
SET LOCAL "request.jwt.claims" = '{"sub":"20000000-0000-0000-0000-000000000002","role":"authenticated"}';
DO $$ BEGIN
 PERFORM public.aupv_admin_dashboard();
 BEGIN PERFORM public.aupv_admin_set_role('20000000-0000-0000-0000-000000000003','admin'); RAISE EXCEPTION 'FAIL: moderator role escalation'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.aupv_moderate_video('b0000000-0000-0000-0000-000000000001',true,'Review required');
 RAISE NOTICE 'PASS: moderator can hold video but cannot change roles';
END $$;
UPDATE public.video_reports SET status='reviewed' WHERE video_id='b0000000-0000-0000-0000-000000000001';
SET LOCAL "request.jwt.claims" = '{"sub":"20000000-0000-0000-0000-000000000003","role":"authenticated"}';
DO $$ BEGIN
 BEGIN
   DELETE FROM public.videos WHERE id='b0000000-0000-0000-0000-000000000001';
   RAISE EXCEPTION 'FAIL: owner deleted held video';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   UPDATE public.videos SET video_url='storage:videos/20000000-0000-0000-0000-000000000003/other.mp4' WHERE id='b0000000-0000-0000-0000-000000000001';
   RAISE EXCEPTION 'FAIL: owner changed held reference';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS: owner cannot delete or move held video';
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
SET LOCAL "request.jwt.claims" = '{}';
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM public.videos WHERE id='b0000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'FAIL: held video visible to anonymous user'; END IF;
 RAISE NOTICE 'PASS: moderation hold hides video from anonymous user';
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"20000000-0000-0000-0000-000000000001","role":"authenticated"}';
SELECT public.aupv_admin_set_role('20000000-0000-0000-0000-000000000003','moderator');
SELECT public.aupv_moderate_video('b0000000-0000-0000-0000-000000000001',false,'');
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.videos WHERE id='b0000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'FAIL: released video unavailable'; END IF;
 IF jsonb_array_length(public.aupv_admin_dashboard()->'audit') < 4 THEN RAISE EXCEPTION 'FAIL: missing audit records'; END IF;
 BEGIN PERFORM public.aupv_admin_set_role('20000000-0000-0000-0000-000000000001','user'); RAISE EXCEPTION 'FAIL: self role change'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS: admin changes role, releases video and audit records exist';
END $$;
RESET ROLE;
ROLLBACK;

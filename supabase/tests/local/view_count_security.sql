-- Local PostgreSQL shim regression. Fixtures and changes are rolled back.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'aupv_test_isolated' THEN
    RAISE EXCEPTION 'This test requires aupv_test_isolated';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users WHERE id IN ('10000000-0000-0000-0000-000000000091', '10000000-0000-0000-0000-000000000092'))
     OR EXISTS (SELECT 1 FROM public.videos WHERE id IN ('a0000000-0000-0000-0000-000000000091', 'a0000000-0000-0000-0000-000000000092', 'a0000000-0000-0000-0000-000000000093')) THEN
    RAISE EXCEPTION 'Fixture IDs already exist';
  END IF;
END $$;
INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data, is_super_admin, encrypted_password, email_confirmed_at, aud, role)
VALUES ('10000000-0000-0000-0000-000000000091','view-owner@test.local','{}','{}',false,'x',now(),'authenticated','authenticated'),
       ('10000000-0000-0000-0000-000000000092','view-other@test.local','{}','{}',false,'x',now(),'authenticated','authenticated');
INSERT INTO public.videos (id, user_id, title, video_url, visibility) VALUES
('a0000000-0000-0000-0000-000000000091','10000000-0000-0000-0000-000000000091','private','storage:videos/10000000-0000-0000-0000-000000000091/private.mp4','private'),
('a0000000-0000-0000-0000-000000000092','10000000-0000-0000-0000-000000000091','public','storage:videos/10000000-0000-0000-0000-000000000091/public.mp4','public'),
('a0000000-0000-0000-0000-000000000093','10000000-0000-0000-0000-000000000091','unlisted','storage:videos/10000000-0000-0000-0000-000000000091/unlisted.mp4','unlisted');

SET LOCAL ROLE anon;
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000091');
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000091', 'anon-private');
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"10000000-0000-0000-0000-000000000092","role":"authenticated"}';
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000091');
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000091', 'other-private');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT view_count FROM public.videos WHERE id='a0000000-0000-0000-0000-000000000091') <> 0
 OR EXISTS (SELECT 1 FROM public.view_events WHERE video_id='a0000000-0000-0000-0000-000000000091') THEN
   RAISE EXCEPTION 'FAIL: unauthorized private view';
 END IF;
 RAISE NOTICE 'PASS: anon and other user cannot count private video';
END $$;

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"10000000-0000-0000-0000-000000000091","role":"authenticated"}';
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000091');
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000091', 'owner-private');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT view_count FROM public.videos WHERE id='a0000000-0000-0000-0000-000000000091') <> 2 THEN
   RAISE EXCEPTION 'FAIL: owner private view';
 END IF;
 RAISE NOTICE 'PASS: owner can count private video';
END $$;

SET LOCAL ROLE anon;
RESET "request.jwt.claims";
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000092');
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000092', 'public-viewer');
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000092', 'public-viewer');
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000093');
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000093', 'unlisted-viewer');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT view_count FROM public.videos WHERE id='a0000000-0000-0000-0000-000000000092') <> 2
 OR (SELECT view_count FROM public.videos WHERE id='a0000000-0000-0000-0000-000000000093') <> 2 THEN
   RAISE EXCEPTION 'FAIL: public/unlisted counting or deduplication';
 END IF;
 RAISE NOTICE 'PASS: anon can count visible videos and repeated fingerprint is deduplicated';
END $$;
ROLLBACK;

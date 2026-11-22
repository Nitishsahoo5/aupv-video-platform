-- Regression against aupv_test_isolated only. All fixture changes roll back.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'aupv_test_isolated' THEN RAISE EXCEPTION 'wrong database'; END IF;
  IF EXISTS (SELECT 1 FROM auth.users WHERE id IN
      ('10000000-0000-0000-0000-000000000081', '10000000-0000-0000-0000-000000000082'))
     OR EXISTS (SELECT 1 FROM public.videos WHERE id = 'a0000000-0000-0000-0000-000000000081') THEN
    RAISE EXCEPTION 'fixture already exists';
  END IF;
END $$;
INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data, is_super_admin, encrypted_password, email_confirmed_at, aud, role)
VALUES ('10000000-0000-0000-0000-000000000081', 'view-integrity-owner@test.local', '{}', '{}', false, 'x', now(), 'authenticated', 'authenticated'),
       ('10000000-0000-0000-0000-000000000082', 'view-integrity-other@test.local', '{}', '{}', false, 'x', now(), 'authenticated', 'authenticated');
INSERT INTO public.videos (id, user_id, title, video_url, visibility) VALUES
('a0000000-0000-0000-0000-000000000081', '10000000-0000-0000-0000-000000000081', 'public', 'storage:videos/10000000-0000-0000-0000-000000000081/public.mp4', 'public'),
('a0000000-0000-0000-0000-000000000082', '10000000-0000-0000-0000-000000000081', 'private', 'storage:videos/10000000-0000-0000-0000-000000000081/private.mp4', 'private');

SET LOCAL "request.jwt.claims" = '{"role":"anon"}';
SET LOCAL ROLE anon;
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000081');
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000081', 'rotated');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT view_count FROM public.videos WHERE id = 'a0000000-0000-0000-0000-000000000081') <> 0 THEN
    RAISE EXCEPTION 'anonymous calls must not count';
  END IF;
  RAISE NOTICE 'PASS: anonymous calls cannot count through either overload';
END $$;

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"10000000-0000-0000-0000-000000000082","role":"authenticated"}';
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000081');
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000081', 'rotated-1');
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000081', 'rotated-2');
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000082', 'private');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT view_count FROM public.videos WHERE id = 'a0000000-0000-0000-0000-000000000081') <> 1
     OR (SELECT view_count FROM public.videos WHERE id = 'a0000000-0000-0000-0000-000000000082') <> 0 THEN
    RAISE EXCEPTION 'account deduplication or private visibility failed';
  END IF;
  RAISE NOTICE 'PASS: rotated fingerprints and overload cannot bypass account deduplication; private access denied';
END $$;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"10000000-0000-0000-0000-000000000081","role":"authenticated"}';
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000081', 'same');
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000082');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT view_count FROM public.videos WHERE id = 'a0000000-0000-0000-0000-000000000081') <> 2
     OR (SELECT view_count FROM public.videos WHERE id = 'a0000000-0000-0000-0000-000000000082') <> 1 THEN
    RAISE EXCEPTION 'distinct accounts or owner private view failed';
  END IF;
  IF has_table_privilege('authenticated', 'public.video_view_rate_limits', 'SELECT') OR
     has_table_privilege('anon', 'public.video_view_rate_limits', 'SELECT') THEN
    RAISE EXCEPTION 'rate-limit table exposed';
  END IF;
  RAISE NOTICE 'PASS: distinct signed-in viewers count and owners can count private videos';
  RAISE NOTICE 'PASS: account quota table inaccessible to application roles';
END $$;
-- Expire an event and confirm it can be recounted.
UPDATE public.view_events SET viewed_at = now() - interval '61 minutes'
WHERE video_id = 'a0000000-0000-0000-0000-000000000081'
  AND viewer_fingerprint = 'account:10000000-0000-0000-0000-000000000082';
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"10000000-0000-0000-0000-000000000082","role":"authenticated"}';
SELECT public.increment_view_count('a0000000-0000-0000-0000-000000000081', 'any');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT view_count FROM public.videos WHERE id = 'a0000000-0000-0000-0000-000000000081') <> 3 THEN
    RAISE EXCEPTION 'expired view did not recount';
  END IF;
  RAISE NOTICE 'PASS: a view can be recounted after one hour';
END $$;

-- Count many distinct videos to exercise the cross-video quota.
INSERT INTO public.videos (id, user_id, title, video_url, visibility)
SELECT ('b0000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid,
       '10000000-0000-0000-0000-000000000081', 'quota fixture',
       'storage:videos/10000000-0000-0000-0000-000000000081/quota-' || g || '.mp4', 'public'
FROM generate_series(1, 65) g;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"10000000-0000-0000-0000-000000000082","role":"authenticated"}';
SELECT public.increment_view_count(('b0000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, g::text)
FROM generate_series(1, 65) g;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT sum(view_count) FROM public.videos WHERE title = 'quota fixture') <> 58
     OR (SELECT views FROM public.video_view_rate_limits WHERE user_id = '10000000-0000-0000-0000-000000000082') <> 60 THEN
    RAISE EXCEPTION 'per-account hourly quota not enforced';
  END IF;
  RAISE NOTICE 'PASS: quota stops 61st account view across distinct videos';
END $$;
UPDATE public.video_view_rate_limits SET window_start = now() - interval '61 minutes'
WHERE user_id = '10000000-0000-0000-0000-000000000082';
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"10000000-0000-0000-0000-000000000082","role":"authenticated"}';
SELECT public.increment_view_count('b0000000-0000-0000-0000-000000000065');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT view_count FROM public.videos WHERE id = 'b0000000-0000-0000-0000-000000000065') <> 1
     OR (SELECT views FROM public.video_view_rate_limits WHERE user_id = '10000000-0000-0000-0000-000000000082') <> 1 THEN
    RAISE EXCEPTION 'quota window did not reset';
  END IF;
  RAISE NOTICE 'PASS: account quota resets after an hour';
END $$;
ROLLBACK;

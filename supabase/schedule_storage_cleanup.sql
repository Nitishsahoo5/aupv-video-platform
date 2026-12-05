-- ============================================================================
-- AUPV PRODUCTION STORAGE CLEANUP SCHEDULER & OPERATIONAL CONTROLS
-- Target Project: rjxaxnfxgmvmlqjaxalw
-- Edge Function: /functions/v1/video-storage-cleanup
-- Schedule: Every 10 minutes ('*/10 * * * *')
--
-- SECURITY COMPLIANCE:
-- - NEVER place actual API keys or service role tokens in this file or Git.
-- - Uses Supabase Vault (vault.decrypted_secrets) to retrieve the service role token.
-- - Authenticates to Edge Function via Bearer token: Authorization: Bearer <key>.
-- - Provides an instant database-level pause killswitch and queue inspection.
-- ============================================================================

-- ============================================================================
-- 1. DATABASE-LEVEL EMERGENCY PAUSE KILLSWITCH & CONTROL TABLE
-- ============================================================================
-- Allows operators to immediately freeze all physical deletions without
-- needing to alter cron schedules or redeploy Edge Functions.

CREATE TABLE IF NOT EXISTS public.aupv_storage_cleanup_controls (
  singleton_id integer PRIMARY KEY DEFAULT 1 CHECK (singleton_id = 1),
  is_paused boolean NOT NULL DEFAULT true,
  paused_reason text DEFAULT 'Initial pre-approval hold',
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.aupv_storage_cleanup_controls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aupv_storage_cleanup_controls FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.aupv_storage_cleanup_controls TO service_role;

-- Initialize singleton control row strictly PAUSED until operator explicitly resumes
INSERT INTO public.aupv_storage_cleanup_controls (singleton_id, is_paused, paused_reason)
VALUES (1, true, 'Initial pre-approval hold')
ON CONFLICT (singleton_id) DO NOTHING;

-- Operational helper procedures (Admin / Service Role only)
CREATE OR REPLACE FUNCTION public.aupv_pause_cleanup(p_reason text DEFAULT 'Operator hold')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_setting('role', true) = 'authenticated' AND NOT public.aupv_is_staff() THEN
    RAISE EXCEPTION 'Staff role required to pause storage cleanup' USING ERRCODE = '42501';
  END IF;
  UPDATE public.aupv_storage_cleanup_controls
  SET is_paused = true, paused_reason = p_reason, updated_at = now()
  WHERE singleton_id = 1;
END $$;
REVOKE ALL ON FUNCTION public.aupv_pause_cleanup(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aupv_pause_cleanup(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.aupv_resume_cleanup()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_setting('role', true) = 'authenticated' AND NOT public.aupv_is_staff() THEN
    RAISE EXCEPTION 'Staff role required to resume storage cleanup' USING ERRCODE = '42501';
  END IF;
  UPDATE public.aupv_storage_cleanup_controls
  SET is_paused = false, paused_reason = '', updated_at = now()
  WHERE singleton_id = 1;
END $$;
REVOKE ALL ON FUNCTION public.aupv_resume_cleanup() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aupv_resume_cleanup() TO authenticated, service_role;

-- ============================================================================
-- 2. OPERATOR INSPECTION QUERIES (Read-Only)
-- ============================================================================
-- Run these in Supabase SQL Editor to monitor the queue before physical deletion:

/*
-- A. Check current pause state:
SELECT is_paused, paused_reason, updated_at 
FROM public.aupv_storage_cleanup_controls 
WHERE singleton_id = 1;

-- B. View summary counts of cleanup jobs:
SELECT status, count(*) AS job_count, min(created_at) AS oldest_job, max(created_at) AS newest_job
FROM public.aupv_storage_cleanup_jobs
GROUP BY status;

-- C. Inspect pending jobs before deletion occurs:
SELECT object_name, status, created_at, claimed_at
FROM public.aupv_storage_cleanup_jobs
ORDER BY created_at ASC
LIMIT 50;

-- D. Inspect recently completed cleanup history:
SELECT object_name, deleted_at
FROM public.aupv_storage_cleanup_history
ORDER BY deleted_at DESC
LIMIT 50;
*/

-- ============================================================================
-- 3. SECURE VAULT SETUP (Run in Supabase Dashboard SQL Editor)
-- ============================================================================
-- Step A: Ensure required extensions are enabled in your Supabase project:
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;
CREATE EXTENSION IF NOT EXISTS supabase_vault;

-- Step B: Store your Project Service Role Key securely in Vault.
-- DO NOT COMMIT YOUR KEY TO GIT. Replace '[PASTE_YOUR_SERVICE_ROLE_KEY_HERE]' 
-- with your actual key only inside the private Supabase SQL Editor:
/*
SELECT vault.create_secret(
  '[PASTE_YOUR_SERVICE_ROLE_KEY_HERE]',
  'service_role_key',
  'Service role key used by pg_cron to invoke Edge Functions'
);
*/

-- ============================================================================
-- 4. PG_CRON SCHEDULE CONFIGURATION (Every 10 minutes)
-- ============================================================================
-- Unschedule existing job if previously registered
SELECT cron.unschedule('aupv-video-storage-cleanup')
WHERE EXISTS (
  SELECT 1 FROM cron.job WHERE jobname = 'aupv-video-storage-cleanup'
);

-- Register cron schedule to invoke Edge Function every 10 minutes
-- Checks if cleanup is paused; if not, invokes Edge Function via pg_net
SELECT cron.schedule(
  'aupv-video-storage-cleanup',
  '*/10 * * * *',
  $$
  DO $cron$
  DECLARE
    v_is_paused boolean;
    v_key text;
  BEGIN
    -- Check database-level pause killswitch
    SELECT is_paused INTO v_is_paused 
    FROM public.aupv_storage_cleanup_controls 
    WHERE singleton_id = 1;

    IF v_is_paused IS TRUE THEN
      RAISE NOTICE 'AUPV Storage Cleanup is paused by operator. Skipping invocation.';
      RETURN;
    END IF;

    -- Retrieve service role key securely from Vault
    SELECT decrypted_secret INTO v_key 
    FROM vault.decrypted_secrets 
    WHERE name = 'service_role_key' 
    LIMIT 1;

    IF v_key IS NULL OR v_key = '' THEN
      RAISE WARNING 'AUPV Storage Cleanup skipped: service_role_key secret not found in Vault.';
      RETURN;
    END IF;

    -- Dispatch POST request to deployed Edge Function
    PERFORM net.http_post(
      url := 'https://rjxaxnfxgmvmlqjaxalw.supabase.co/functions/v1/video-storage-cleanup',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_key
      ),
      body := '{}'::jsonb
    );
  END $cron$;
  $$
);

-- ============================================================================
-- 5. PAUSING & RESUMING INSTRUCTIONS
-- ============================================================================
-- Instant Pause:
--   SELECT public.aupv_pause_cleanup('Investigating deletion report');
--
-- Instant Resume:
--   SELECT public.aupv_resume_cleanup();
--
-- Disable Cron entirely:
--   UPDATE cron.job SET active = false WHERE jobname = 'aupv-video-storage-cleanup';
--
-- Re-enable Cron:
--   UPDATE cron.job SET active = true WHERE jobname = 'aupv-video-storage-cleanup';
-- ============================================================================

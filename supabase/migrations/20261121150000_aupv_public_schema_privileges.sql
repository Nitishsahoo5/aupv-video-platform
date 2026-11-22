-- Request roles need schema USAGE for application functions, not CREATE.
-- PostgreSQL 12 grants CREATE on public to PUBLIC by default. Leaving it
-- enabled lets request roles add objects to a SECURITY DEFINER search path.
-- Keep owner and administrator privileges and all existing USAGE grants.
BEGIN;
REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated;
COMMIT;

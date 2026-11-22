BEGIN;
-- Supabase installs pgcrypto in extensions; plain local PostgreSQL can have it
-- in public. Resolve both while keeping PostgreSQL built-ins first.
ALTER FUNCTION public.increment_view_count(uuid, text)
  SET search_path = pg_catalog, extensions, public;
COMMIT;

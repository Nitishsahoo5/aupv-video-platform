-- Local PostgreSQL shim regression; does not modify persistent data.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'aupv_test_isolated' THEN
    RAISE EXCEPTION 'This test requires aupv_test_isolated';
  END IF;
  IF has_schema_privilege('anon', 'public', 'CREATE')
     OR has_schema_privilege('authenticated', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'FAIL: application role can create in public';
  END IF;
  IF NOT has_schema_privilege('anon', 'public', 'USAGE')
     OR NOT has_schema_privilege('authenticated', 'public', 'USAGE') THEN
    RAISE EXCEPTION 'FAIL: application role lost public schema usage';
  END IF;
  RAISE NOTICE 'PASS: application roles retain USAGE and cannot CREATE in public';
END $$;
SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN
    EXECUTE 'CREATE FUNCTION public.aupv_schema_privilege_test_20261122() RETURNS int LANGUAGE sql AS ''SELECT 1''';
    RAISE EXCEPTION 'FAIL: anonymous DDL unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: anonymous function creation denied';
  END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    EXECUTE 'CREATE FUNCTION public.aupv_schema_privilege_test_20261122() RETURNS int LANGUAGE sql AS ''SELECT 1''';
    RAISE EXCEPTION 'FAIL: authenticated DDL unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: authenticated function creation denied';
  END;
END $$;
ROLLBACK;

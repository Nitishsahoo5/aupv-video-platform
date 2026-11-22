-- ============================================================
-- AUPV Local Test Shim
-- File: supabase/tests/local/00000000000000_aupv_local_shim.sql
--
-- PURPOSE: Reproduce the Supabase-managed infrastructure that
-- plain PostgreSQL 12 does not provide out of the box.
-- Run this ONCE against the isolated test database BEFORE
-- applying Migration 001 or Migration 002.
--
-- NEVER run against production Supabase — these objects already
-- exist there and this script would conflict with them.
--
-- Creates:
--   - roles: anon, authenticated, service_role
--   - schema: auth  (stub for auth.users FK target)
--   - table:  auth.users  (minimal columns used by migrations)
--   - function: auth.uid()  (reads request.jwt.claims GUC)
--   - schema: storage  (stub — storage policies not tested locally)
--   - table:  storage.buckets, storage.objects  (stubs)
--   - function: storage.foldername()  (stub)
-- ============================================================

-- ── Roles ────────────────────────────────────────────────────
-- Abort before creating any cluster-wide roles outside the isolated database.
DO $$ BEGIN
  IF current_database() <> 'aupv_test_isolated' THEN
    RAISE EXCEPTION 'Local shim requires aupv_test_isolated';
  END IF;
END $$;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN;
  END IF;
END;
$$;

-- ── auth schema ───────────────────────────────────────────────
CREATE SCHEMA IF NOT EXISTS auth;

-- Minimal auth.users — only the columns referenced by migrations.
CREATE TABLE IF NOT EXISTS auth.users (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  email                text        UNIQUE,
  created_at           timestamptz DEFAULT now(),
  updated_at           timestamptz DEFAULT now(),
  raw_app_meta_data    jsonb       DEFAULT '{}',
  raw_user_meta_data   jsonb       DEFAULT '{}',
  is_super_admin       boolean     DEFAULT false,
  encrypted_password   text,
  email_confirmed_at   timestamptz,
  aud                  text,
  role                 text
);

-- auth.uid() reads the sub claim from the request.jwt.claims GUC.
-- In Supabase this is set by the PostgREST gateway per-request.
-- In tests we set it with: SET LOCAL "request.jwt.claims" = '{"sub":"..."}';
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub',
    ''
  )::uuid;
$$;

-- ── storage schema (stub — not tested locally) ────────────────
CREATE SCHEMA IF NOT EXISTS storage;

CREATE TABLE IF NOT EXISTS storage.buckets (
  id     text PRIMARY KEY,
  name   text,
  public boolean DEFAULT false
);

CREATE TABLE IF NOT EXISTS storage.objects (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id  text,
  name       text,
  owner      uuid
);

-- storage.foldername() stub — returns the path segments of a name.
CREATE OR REPLACE FUNCTION storage.foldername(name text)
RETURNS text[]
LANGUAGE sql
AS $$
  SELECT string_to_array(name, '/');
$$;

-- Supabase provides access to auth.uid() to application roles.
GRANT USAGE ON SCHEMA auth TO anon, authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;

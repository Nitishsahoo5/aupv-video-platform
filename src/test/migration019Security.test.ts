import { describe, it, expect, beforeAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import * as fs from 'node:fs';
import * as path from 'node:path';

describe('Real PostgreSQL Integration Test: Migration 019 Storage Limits & Security', () => {
  let db: PGlite;
  const ownerId = '10000000-0000-0000-0000-000000000001';

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS extensions;
      CREATE OR REPLACE FUNCTION extensions.digest(data text, type text)
      RETURNS bytea LANGUAGE sql IMMUTABLE AS $$ SELECT sha256(data::bytea); $$;
      CREATE OR REPLACE FUNCTION public.digest(data text, type text)
      RETURNS bytea LANGUAGE sql IMMUTABLE AS $$ SELECT sha256(data::bytea); $$;

      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
      END $$;

      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE TABLE IF NOT EXISTS auth.users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email text UNIQUE,
        created_at timestamptz DEFAULT now(),
        updated_at timestamptz DEFAULT now(),
        raw_app_meta_data jsonb DEFAULT '{}',
        raw_user_meta_data jsonb DEFAULT '{}',
        is_super_admin boolean DEFAULT false,
        encrypted_password text,
        email_confirmed_at timestamptz,
        aud text,
        role text
      );

      CREATE OR REPLACE FUNCTION auth.uid()
      RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT NULLIF(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
      $$;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

      CREATE SCHEMA IF NOT EXISTS storage;
      CREATE TABLE IF NOT EXISTS storage.buckets (
        id text PRIMARY KEY,
        name text,
        public boolean DEFAULT false,
        file_size_limit bigint,
        allowed_mime_types text[]
      );
      CREATE TABLE IF NOT EXISTS storage.objects (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        bucket_id text,
        name text,
        owner uuid,
        created_at timestamptz DEFAULT now()
      );
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

      CREATE OR REPLACE FUNCTION storage.foldername(name text)
      RETURNS text[] LANGUAGE sql AS $$ SELECT string_to_array(name, '/'); $$;

      GRANT ALL ON SCHEMA storage TO anon, authenticated, service_role;
      GRANT ALL ON ALL TABLES IN SCHEMA storage TO anon, authenticated, service_role;
    `);

    let schema017 = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/production_schema_001_to_017.sql'),
      'utf8'
    );
    schema017 = schema017.replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/gi, '-- pgcrypto shimmed');
    await db.exec(schema017);

    const mig018 = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20261124140000_aupv_thumbnail_cleanup_and_access.sql'),
      'utf8'
    );
    await db.exec(mig018);

    const mig019 = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20261204150000_aupv_storage_limits_and_security.sql'),
      'utf8'
    );
    await db.exec(mig019);

    await db.query(`INSERT INTO auth.users (id, email) VALUES ('${ownerId}', 'owner@test.local');`);
  }, 45000);

  it('enforces file_size_limit and safe MIME allowlists on videos and avatars buckets', async () => {
    const res = await db.query<{
      id: string;
      public: boolean;
      file_size_limit: string;
      allowed_mime_types: string[];
    }>(`SELECT id, public, file_size_limit::text, allowed_mime_types FROM storage.buckets ORDER BY id;`);

    const avatars = res.rows.find((r) => r.id === 'avatars')!;
    const videos = res.rows.find((r) => r.id === 'videos')!;

    expect(avatars.public).toBe(true);
    expect(Number(avatars.file_size_limit)).toBe(5242880);
    expect(avatars.allowed_mime_types).toEqual(['image/jpeg', 'image/png', 'image/webp']);
    expect(avatars.allowed_mime_types).not.toContain('image/svg+xml');
    expect(avatars.allowed_mime_types).not.toContain('text/html');

    expect(videos.public).toBe(false);
    expect(Number(videos.file_size_limit)).toBe(52428800);
    expect(videos.allowed_mime_types).toContain('video/mp4');
    expect(videos.allowed_mime_types).toContain('video/webm');
    expect(videos.allowed_mime_types).toContain('video/quicktime');
    expect(videos.allowed_mime_types).not.toContain('text/html');
  });

  it('blocks javascript: and data: URL schemes in video_url and thumbnail_url', async () => {
    await expect(
      db.query(`
        INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
        VALUES (gen_random_uuid(), '${ownerId}', 'XSS Video', 'javascript:alert(1)', '', 'public');
      `)
    ).rejects.toThrow();

    await expect(
      db.query(`
          INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
          VALUES (gen_random_uuid(), '${ownerId}', 'Data Thumb', 'storage:videos/${ownerId}/ok.mp4', 'data:text/html,<script>alert(1)</script>', 'public');
        `)
    ).rejects.toThrow();

    await expect(
      db.query(`
          INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
          VALUES (gen_random_uuid(), '${ownerId}', 'Ctrl Video', E' \\njavascript:alert(1)', '', 'public');
        `)
    ).rejects.toThrow();

    await expect(
      db.query(`
          INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
          VALUES (gen_random_uuid(), '${ownerId}', 'Ctrl Thumb', 'storage:videos/${ownerId}/ok.mp4', E'vbscript:\\x07alert(1)', 'public');
        `)
    ).rejects.toThrow();

    await expect(
      db.query(`
        INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
        VALUES (gen_random_uuid(), '${ownerId}', 'Safe Video', 'storage:videos/${ownerId}/safe.mp4', 'storage:videos/${ownerId}/safe-thumb.jpg', 'public');
      `)
    ).resolves.not.toThrow();
  });

  it('blocks storage upload policies with path traversal or backslashes', async () => {
    try {
      await db.query(`SET "request.jwt.claims" = '{"sub": "${ownerId}"}';`);
      await db.query(`SET role = 'authenticated';`);

      await expect(
        db.query(`INSERT INTO storage.objects (bucket_id, name) VALUES ('videos', '${ownerId}/../other/evil.mp4');`)
      ).rejects.toThrow();

      await expect(
        db.query(`INSERT INTO storage.objects (bucket_id, name) VALUES ('avatars', '${ownerId}\\evil.png');`)
      ).rejects.toThrow();

      await expect(
        db.query(`INSERT INTO storage.objects (bucket_id, name) VALUES ('videos', '${ownerId}/bad%2Fclip.mp4');`)
      ).rejects.toThrow();

      await expect(
        db.query(`INSERT INTO storage.objects (bucket_id, name) VALUES ('avatars', '${ownerId}/bad%2Favatar.png');`)
      ).rejects.toThrow();

      await expect(
        db.query(`INSERT INTO storage.objects (bucket_id, name) VALUES ('videos', '${ownerId}/valid-clip.mov');`)
      ).resolves.not.toThrow();
    } finally {
      await db.query(`RESET role;`);
      await db.query(`RESET "request.jwt.claims";`);
    }
  });

  it('applies Migration 020 to isolate anon role reads and revoke anon RPC executes while preserving compatibility', async () => {
    const mig020 = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20261205120000_aupv_security_hardening_grants.sql'),
      'utf8'
    );
    await db.exec(mig020);

    const verify020 = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/verify_production_020.sql'),
      'utf8'
    );
    const vRes = await db.query<Record<string, boolean>>(verify020);
    const row = vRes.rows[0];
    expect(row.migration_history_020_complete).toBe(true);
    expect(row.anon_table_select_revoked).toBe(true);
    expect(row.anon_role_column_denied).toBe(true);
    expect(row.anon_public_profile_columns_allowed).toBe(true);
    expect(row.auth_profile_role_preserved).toBe(true);
    expect(row.cancel_upload_anon_revoked).toBe(true);
    expect(row.is_staff_anon_revoked).toBe(true);
    expect(row.increment_view_count_anon_revoked).toBe(true);

    try {
      await db.query(`GRANT USAGE ON SCHEMA public TO anon, authenticated;`);
      await db.query(`SET role = 'anon';`);

      // Explicit non-role columns still readable
      const pubProf = await db.query<{ display_name: string }>(
        `SELECT display_name FROM public.profiles WHERE id = '${ownerId}';`
      );
      expect(pubProf.rows).toHaveLength(1);

      // Relationship helper still works for anon and returns NULL role
      const rel = await db.query<{ display_name: string; role: string | null }>(
        `SELECT p.display_name, p.role FROM public.videos v, LATERAL public.aupv_video_profile(v) p LIMIT 1;`
      );
      expect(rel.rows).toHaveLength(1);
      expect(rel.rows[0].role).toBeNull();

      // Wildcard / role column & revoked RPCs fail for anon
      await expect(db.query(`SELECT * FROM public.profiles LIMIT 1;`)).rejects.toThrow();
      await expect(db.query(`SELECT role FROM public.profiles LIMIT 1;`)).rejects.toThrow();
      await expect(db.query(`SELECT public.aupv_cancel_upload('${ownerId}/x.mp4');`)).rejects.toThrow();
      await expect(db.query(`SELECT public.aupv_is_staff();`)).rejects.toThrow();
      await expect(db.query(`SELECT public.increment_view_count(gen_random_uuid());`)).rejects.toThrow();
    } finally {
      await db.query(`RESET role;`);
    }
  });
});

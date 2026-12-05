import { describe, it, expect, beforeAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';

/**
 * Isolated Local Database Recovery Validation Test
 *
 * Simulates recovering from the manual backup in an isolated clean PostgreSQL database.
 * Confirms that schema, migrations 001-017, admin profile, production videos, comments,
 * and downloaded storage objects restore completely with zero corruption.
 */
describe('AUPV Backup Recovery Validation (Isolated Database)', () => {
  let db: PGlite;
  const backupDir = path.resolve(process.cwd(), 'AUPV_BACKUP_BEFORE_018');

  beforeAll(async () => {
    // 1. Create a brand new isolated in-process PostgreSQL 16 WASM database
    db = new PGlite();

    // 2. Setup standard Supabase environment mocks/roles
    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS extensions;
      CREATE OR REPLACE FUNCTION extensions.digest(data text, type text)
      RETURNS bytea LANGUAGE sql IMMUTABLE AS $$ SELECT sha256(data::bytea); $$;
      CREATE OR REPLACE FUNCTION public.digest(data text, type text)
      RETURNS bytea LANGUAGE sql IMMUTABLE AS $$ SELECT sha256(data::bytea); $$;

      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
          CREATE ROLE anon NOLOGIN;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
          CREATE ROLE authenticated NOLOGIN;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
          CREATE ROLE service_role NOLOGIN;
        END IF;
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

      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT NULLIF(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
      $$;

      GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

      CREATE SCHEMA IF NOT EXISTS storage;
      CREATE TABLE IF NOT EXISTS storage.buckets (
        id text PRIMARY KEY,
        name text,
        public boolean DEFAULT false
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
      RETURNS text[]
      LANGUAGE sql
      AS $$
        SELECT string_to_array(name, '/');
      $$;

      GRANT ALL ON SCHEMA storage TO anon, authenticated, service_role;
      GRANT ALL ON ALL TABLES IN SCHEMA storage TO anon, authenticated, service_role;
    `);

    // 3. Apply the backed-up consolidated schema DDL
    const schemaSql = fs.readFileSync(
      path.join(backupDir, 'schema', 'production_schema_001_to_017.sql'),
      'utf8'
    ).replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/gi, '-- pgcrypto provided by platform');
    await db.exec(schemaSql);

    // 4. Apply the backed-up migration history records
    const migrationSql = fs.readFileSync(
      path.join(backupDir, 'schema', 'production_schema_migrations.sql'),
      'utf8'
    );
    await db.exec(migrationSql);

    // 5. Restore data records (profiles, videos, comments)
    const dataSql = fs.readFileSync(
      path.join(backupDir, 'data', 'restore_data.sql'),
      'utf8'
    );
    await db.exec(dataSql);
  }, 45000);

  it('validates all 17 pre-018 migrations are accurately restored', async () => {
    const res = await db.query<{ count: string }>(
      'SELECT count(*)::text as count FROM supabase_migrations.schema_migrations;'
    );
    expect(parseInt(res.rows[0].count, 10)).toBe(17);

    // Verify all 17 individual migration files exist on disk
    const migrationsOnDisk = fs.readdirSync(path.join(backupDir, 'schema', 'migrations_001_to_017'));
    expect(migrationsOnDisk.length).toBe(17);
    expect(migrationsOnDisk).toContain('20261121050724_aupv_schema.sql');
    expect(migrationsOnDisk).toContain('20261121210000_aupv_moderation_view_race.sql');
  });

  it('validates the admin profile is restored with correct role and ID', async () => {
    const res = await db.query<{ id: string; display_name: string; role: string }>(
      'SELECT id, display_name, role FROM public.profiles;'
    );
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].id).toBe('4c6000f5-6bdf-4e55-8c01-d1bbb53cd162');
    expect(res.rows[0].display_name).toBe('New user');
    expect(res.rows[0].role).toBe('admin');
  });

  it('validates both production videos are restored with complete attributes', async () => {
    const res = await db.query<{ id: string; title: string; video_url: string; visibility: string }>(
      'SELECT id, title, video_url, visibility FROM public.videos ORDER BY created_at ASC;'
    );
    expect(res.rows).toHaveLength(2);

    expect(res.rows[0].id).toBe('042e13a6-a94c-4e1c-a0ab-0867575ca30d');
    expect(res.rows[0].title).toBe('AUPV_upload_test');
    expect(res.rows[0].video_url).toBe('storage:videos/4c6000f5-6bdf-4e55-8c01-d1bbb53cd162/1795349840792.mp4');
    expect(res.rows[0].visibility).toBe('public');

    expect(res.rows[1].id).toBe('705cb2a9-7035-43d9-a23f-66c44903ae28');
    expect(res.rows[1].title).toBe('AUPV_audio_video_test');
    expect(res.rows[1].video_url).toBe('storage:videos/4c6000f5-6bdf-4e55-8c01-d1bbb53cd162/1795350122223.mp4');
    expect(res.rows[1].visibility).toBe('public');
  });

  it('validates comments are restored correctly', async () => {
    const res = await db.query<{ id: string; body: string; video_id: string }>(
      'SELECT id, body, video_id FROM public.comments;'
    );
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].id).toBe('51f9c3e2-8ed8-4fe1-af2e-499df61810f4');
    expect(res.rows[0].body).toBe('n,mnmv');
    expect(res.rows[0].video_id).toBe('042e13a6-a94c-4e1c-a0ab-0867575ca30d');
  });

  it('validates downloaded physical storage objects match database video paths and integrity hashes', () => {
    const video1Path = path.join(
      backupDir,
      'storage',
      'videos',
      '4c6000f5-6bdf-4e55-8c01-d1bbb53cd162',
      '1795349840792.mp4'
    );
    const video2Path = path.join(
      backupDir,
      'storage',
      'videos',
      '4c6000f5-6bdf-4e55-8c01-d1bbb53cd162',
      '1795350122223.mp4'
    );

    expect(fs.existsSync(video1Path)).toBe(true);
    expect(fs.existsSync(video2Path)).toBe(true);

    const video1Buf = fs.readFileSync(video1Path);
    const video2Buf = fs.readFileSync(video2Path);

    expect(video1Buf.length).toBe(8902);
    expect(video2Buf.length).toBe(47557);

    const hash1 = crypto.createHash('sha256').update(video1Buf).digest('hex');
    const hash2 = crypto.createHash('sha256').update(video2Buf).digest('hex');

    expect(hash1).toBe('9481997dd87a3c3ab8fca2f789d8415cad2c14e485b73979e1c3698a5fd68b01');
    expect(hash2).toBe('9da5225f84d240829b1c88755e72919849a256db512a839f9b911cea716f8c8c');

    // Verify valid MP4 container signature ('ftyp' at bytes 4..7)
    expect(video1Buf.subarray(4, 8).toString('ascii')).toBe('ftyp');
    expect(video2Buf.subarray(4, 8).toString('ascii')).toBe('ftyp');
  });

  it('verifies RLS policies and table triggers are functioning properly in recovered database', async () => {
    // 1. Check policies on videos table
    const policies = await db.query<{ policyname: string }>(
      "SELECT policyname FROM pg_policies WHERE tablename = 'videos';"
    );
    const policyNames = policies.rows.map(r => r.policyname);
    expect(policyNames).toContain('videos_select_public');
    expect(policyNames).toContain('videos_delete_own_or_admin');

    // 2. Check triggers on videos table
    const triggers = await db.query<{ trigger_name: string }>(
      "SELECT DISTINCT trigger_name FROM information_schema.triggers WHERE event_object_table = 'videos';"
    );
    const triggerNames = triggers.rows.map(r => r.trigger_name);
    expect(triggerNames).toContain('aupv_cleanup_reference_guard');
  });

  it('validates read-only preflight and full export SQL scripts against isolated PostgreSQL', async () => {
    const preflightSql = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/preflight_inventory.sql'),
      'utf8'
    );
    await expect(db.exec(preflightSql)).resolves.not.toThrow();

    const exportDbSql = fs.readFileSync(
      path.join(backupDir, 'schema', 'export_live_db_readonly.sql'),
      'utf8'
    );
    const exportDbResult = await db.exec(exportDbSql);
    const dbPayload = exportDbResult[exportDbResult.length - 1].rows[0].json_build_object as {
      migration_018_prerequisites: { all_001_to_017_present: boolean; has_videos_bucket: boolean };
      public_data: { videos: unknown[]; profiles: unknown[]; comments: unknown[] };
    };
    expect(dbPayload.migration_018_prerequisites.all_001_to_017_present).toBe(true);
    expect(dbPayload.migration_018_prerequisites.has_videos_bucket).toBe(true);
    expect(dbPayload.public_data.videos).toHaveLength(2);
    expect(dbPayload.public_data.profiles).toHaveLength(1);
    expect(dbPayload.public_data.comments).toHaveLength(1);

    const exportAuthSql = fs.readFileSync(
      path.join(backupDir, 'schema', 'export_live_auth_readonly.sql'),
      'utf8'
    );
    const exportAuthResult = await db.exec(exportAuthSql);
    const authPayload = exportAuthResult[exportAuthResult.length - 1].rows[0].json_build_object as {
      auth_users: { id: string }[];
    };
    expect(authPayload.auth_users).toHaveLength(1);
    expect(authPayload.auth_users[0].id).toBe('4c6000f5-6bdf-4e55-8c01-d1bbb53cd162');

    await db.exec('SET SESSION CHARACTERISTICS AS TRANSACTION READ WRITE;');
  }, 15000);
});

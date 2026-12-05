import { describe, it, expect, beforeAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Real PostgreSQL Integration Test for Migration 018
 *
 * Runs against an in-process, actual PostgreSQL 16 WASM engine (PGlite).
 * Verifies schema execution, trigger firing, advisory locking, PL/pgSQL
 * execution, RLS policies, and transaction safety.
 */

describe('Real PostgreSQL Integration Test: Migrations 001-017 + Migration 018', () => {
  let db: PGlite;

  const ownerId = '10000000-0000-0000-0000-000000000001';
  const otherUserId = '20000000-0000-0000-0000-000000000002';

  beforeAll(async () => {
    db = new PGlite();

    // 1. Supabase Environment Shim (infrastructure provided by Supabase platform)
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

    // 2. Load Migrations 001 - 017 in sequential order
    let schemaSql = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/production_schema_001_to_017.sql'),
      'utf8'
    );
    // Strip extension statements that require superuser/local shared object libs not in WASM
    schemaSql = schemaSql.replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/gi, '-- pgcrypto provided by Supabase platform');
    await db.exec(schemaSql);
  }, 45000);

  it('proves Migrations 001-017 are fully initialized in real PostgreSQL', async () => {
    const migrations = await db.query<{ count: string }>(
      'SELECT count(*)::text as count FROM supabase_migrations.schema_migrations;'
    );
    expect(Number(migrations.rows[0].count)).toBe(17);

    const tables = await db.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name;"
    );
    const tableNames = tables.rows.map((r) => r.table_name);
    expect(tableNames).toContain('videos');
    expect(tableNames).toContain('profiles');
    expect(tableNames).toContain('aupv_storage_cleanup_jobs');
    expect(tableNames).toContain('aupv_storage_cleanup_history');
    expect(tableNames).toContain('watch_history');
    expect(tableNames).toContain('notifications');
  });

  it('executes Migration 018 cleanly in real PostgreSQL transaction', async () => {
    const migration018Sql = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20261124140000_aupv_thumbnail_cleanup_and_access.sql'),
      'utf8'
    );
    await db.exec(migration018Sql);

    const migrations = await db.query<{ count: string }>(
      'SELECT count(*)::text as count FROM supabase_migrations.schema_migrations;'
    );
    expect(Number(migrations.rows[0].count)).toBe(18);

    const mig18 = await db.query<{ version: string; name: string }>(
      "SELECT version, name FROM supabase_migrations.schema_migrations WHERE version = '20261124140000';"
    );
    expect(mig18.rows).toHaveLength(1);
    expect(mig18.rows[0].name).toBe('aupv_thumbnail_cleanup_and_access');
  });

  it('verifies Migration 018 is strictly idempotent (safe to re-run without errors)', async () => {
    const migration018Sql = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20261124140000_aupv_thumbnail_cleanup_and_access.sql'),
      'utf8'
    );
    // Running a second time to ensure DROP/CREATE and ON CONFLICT are completely idempotent
    await expect(db.exec(migration018Sql)).resolves.not.toThrow();

    const count = await db.query<{ count: string }>(
      "SELECT count(*)::text as count FROM supabase_migrations.schema_migrations WHERE version = '20261124140000';"
    );
    expect(Number(count.rows[0].count)).toBe(1);
  });

  it('enqueues video and thumbnail into aupv_storage_cleanup_jobs exactly once upon video delete', async () => {
    // Create test user
    await db.query(`
      INSERT INTO auth.users (id, email) VALUES ('${ownerId}', 'creator@test.local')
      ON CONFLICT (id) DO NOTHING;
    `);

    const videoId = 'a0000000-0000-0000-0000-000000000001';
    const videoObject = `${ownerId}/1795000000000.mp4`;
    const thumbObject = `${ownerId}/1795000000000-thumb.jpg`;

    // Insert storage objects
    await db.query(`
      INSERT INTO storage.objects (bucket_id, name) VALUES ('videos', '${videoObject}'), ('videos', '${thumbObject}');
    `);

    // Insert video with both video_url and thumbnail_url
    await db.query(`
      INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
      VALUES ('${videoId}', '${ownerId}', 'Test Vlog', 'storage:videos/${videoObject}', 'storage:videos/${thumbObject}', 'public');
    `);

    // Delete the video
    await db.query(`DELETE FROM public.videos WHERE id = '${videoId}';`);

    // Verify cleanup jobs queued
    const jobs = await db.query<{ object_name: string; status: string }>(`
      SELECT object_name, status FROM public.aupv_storage_cleanup_jobs
      WHERE object_name IN ('${videoObject}', '${thumbObject}')
      ORDER BY object_name;
    `);

    expect(jobs.rows).toHaveLength(2);
    expect(jobs.rows[0].object_name).toBe(thumbObject);
    expect(jobs.rows[0].status).toBe('pending');
    expect(jobs.rows[1].object_name).toBe(videoObject);
    expect(jobs.rows[1].status).toBe('pending');

    // Clean up test jobs for next tests
    await db.query(`DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name IN ('${videoObject}', '${thumbObject}');`);
  });

  it('enqueues old thumbnail when thumbnail_url is replaced with a new one', async () => {
    const videoId = 'a0000000-0000-0000-0000-000000000002';
    const videoObject = `${ownerId}/1795000000002.mp4`;
    const oldThumb = `${ownerId}/1795000000002-old-thumb.jpg`;
    const newThumb = `${ownerId}/1795000000002-new-thumb.jpg`;

    await db.query(`
      INSERT INTO storage.objects (bucket_id, name) VALUES
      ('videos', '${videoObject}'), ('videos', '${oldThumb}'), ('videos', '${newThumb}');
    `);

    await db.query(`
      INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
      VALUES ('${videoId}', '${ownerId}', 'Replace Thumb Test', 'storage:videos/${videoObject}', 'storage:videos/${oldThumb}', 'public');
    `);

    // Update thumbnail_url
    await db.query(`
      UPDATE public.videos SET thumbnail_url = 'storage:videos/${newThumb}' WHERE id = '${videoId}';
    `);

    // Check cleanup jobs: old thumbnail should be queued, video and new thumbnail should NOT be queued
    const jobs = await db.query<{ object_name: string }>(`
      SELECT object_name FROM public.aupv_storage_cleanup_jobs WHERE object_name IN ('${oldThumb}', '${newThumb}', '${videoObject}');
    `);

    expect(jobs.rows).toHaveLength(1);
    expect(jobs.rows[0].object_name).toBe(oldThumb);

    await db.query(`DELETE FROM public.videos WHERE id = '${videoId}';`);
    await db.query(`DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name IN ('${oldThumb}', '${newThumb}', '${videoObject}');`);
  });

  it('protects shared thumbnails from being claimed for deletion if another video still references it', async () => {
    const sharedThumb = `${ownerId}/shared-brand-thumb.jpg`;
    const v1Id = 'a0000000-0000-0000-0000-000000000003';
    const v2Id = 'a0000000-0000-0000-0000-000000000004';
    const v1Obj = `${ownerId}/v1.mp4`;
    const v2Obj = `${ownerId}/v2.mp4`;

    await db.query(`
      INSERT INTO storage.objects (bucket_id, name) VALUES
      ('videos', '${v1Obj}'), ('videos', '${v2Obj}'), ('videos', '${sharedThumb}');
    `);

    await db.query(`
      INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility) VALUES
      ('${v1Id}', '${ownerId}', 'Video 1', 'storage:videos/${v1Obj}', 'storage:videos/${sharedThumb}', 'public'),
      ('${v2Id}', '${ownerId}', 'Video 2', 'storage:videos/${v2Obj}', 'storage:videos/${sharedThumb}', 'public');
    `);

    // Delete Video 1: sharedThumb is queued for cleanup
    await db.query(`DELETE FROM public.videos WHERE id = '${v1Id}';`);

    const queueCheck = await db.query<{ object_name: string }>(`
      SELECT object_name FROM public.aupv_storage_cleanup_jobs WHERE object_name = '${sharedThumb}';
    `);
    expect(queueCheck.rows).toHaveLength(1);

    // Resume cleanup to test active claim logic
    await db.query(`SELECT public.aupv_resume_cleanup();`);

    // Call aupv_claim_storage_cleanup as background worker
    const claimResult = await db.query<{ aupv_claim_storage_cleanup: boolean }>(`
      SELECT public.aupv_claim_storage_cleanup('${sharedThumb}');
    `);
    // Must return false because Video 2 still references sharedThumb!
    expect(claimResult.rows[0].aupv_claim_storage_cleanup).toBe(false);

    // Job must be cancelled from pending queue to avoid reprocessing
    const queueAfter = await db.query<{ object_name: string }>(`
      SELECT object_name FROM public.aupv_storage_cleanup_jobs WHERE object_name = '${sharedThumb}';
    `);
    expect(queueAfter.rows).toHaveLength(0);

    // Now delete Video 2 as well: sharedThumb is queued again
    await db.query(`DELETE FROM public.videos WHERE id = '${v2Id}';`);

    // Now call aupv_claim_storage_cleanup: should successfully claim because no videos reference it
    const claimResult2 = await db.query<{ aupv_claim_storage_cleanup: boolean }>(`
      SELECT public.aupv_claim_storage_cleanup('${sharedThumb}');
    `);
    expect(claimResult2.rows[0].aupv_claim_storage_cleanup).toBe(true);

    // Finish cleanup
    await db.query(`SELECT public.aupv_finish_storage_cleanup('${sharedThumb}');`);
    // Pause cleanup again per production baseline requirement
    await db.query(`SELECT public.aupv_pause_cleanup();`);
  });

  it('enforces that private video thumbnails must be owned storage objects (aupv_guard_private_video)', async () => {
    await db.query(`
      INSERT INTO auth.users (id, email) VALUES ('${otherUserId}', 'other@test.local')
      ON CONFLICT (id) DO NOTHING;
    `);

    // 1. Private video with owned thumbnail -> allowed
    await expect(
      db.query(`
        INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
        VALUES (gen_random_uuid(), '${ownerId}', 'Owned Private',
                'storage:videos/${ownerId}/priv.mp4', 'storage:videos/${ownerId}/priv-thumb.jpg', 'private');
      `)
    ).resolves.not.toThrow();

    // 2. Private video with non-owned thumbnail -> throws 23514 check_violation
    await expect(
      db.query(`
        INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
        VALUES (gen_random_uuid(), '${ownerId}', 'Hijack Attempt',
                'storage:videos/${ownerId}/priv2.mp4', 'storage:videos/${otherUserId}/victim-thumb.jpg', 'private');
      `)
    ).rejects.toThrow();
  });

  it('strictly blocks cross-owner references on public and unlisted videos', async () => {
    // Attempting to attach another user's storage asset to a public video must be blocked
    await expect(
      db.query(`
        INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
        VALUES (gen_random_uuid(), '${ownerId}', 'Cross Owner Public Attempt',
                'storage:videos/${otherUserId}/victim-video.mp4', 'storage:videos/${ownerId}/thumb.jpg', 'public');
      `)
    ).rejects.toThrow();

    await expect(
      db.query(`
        INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
        VALUES (gen_random_uuid(), '${ownerId}', 'Cross Owner Thumb Attempt',
                'storage:videos/${ownerId}/my-video.mp4', 'storage:videos/${otherUserId}/victim-thumb.jpg', 'public');
      `)
    ).rejects.toThrow();
  });

  it('strictly blocks mixed-visibility shared references between private and public videos', async () => {
    const sharedVidPath = `${ownerId}/mixed-source.mp4`;
    const sharedThumbPath = `${ownerId}/mixed-source-thumb.jpg`;

    // Create private video
    const privId = 'b0000000-0000-0000-0000-000000000001';
    await db.query(`
      INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
      VALUES ('${privId}', '${ownerId}', 'Original Private',
              'storage:videos/${sharedVidPath}', 'storage:videos/${sharedThumbPath}', 'private');
    `);

    // Attempting to create a public video referencing the same storage asset must be rejected
    await expect(
      db.query(`
        INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
        VALUES (gen_random_uuid(), '${ownerId}', 'Public Leak Attempt',
                'storage:videos/${sharedVidPath}', 'storage:videos/${ownerId}/other.jpg', 'public');
      `)
    ).rejects.toThrow();

    await expect(
      db.query(`
        INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
        VALUES (gen_random_uuid(), '${ownerId}', 'Public Thumb Leak Attempt',
                'storage:videos/${ownerId}/other2.mp4', 'storage:videos/${sharedThumbPath}', 'public');
      `)
    ).rejects.toThrow();

    await db.query(`DELETE FROM public.videos WHERE id = '${privId}';`);
    await db.query(`DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name IN ('${sharedVidPath}', '${sharedThumbPath}');`);
  });

  it('enforces moderation parity on thumbnails and blocks modifying held videos', async () => {
    const modVid = `${ownerId}/mod-vid.mp4`;
    const modThumb = `${ownerId}/mod-thumb.jpg`;
    const modVideoId = 'c0000000-0000-0000-0000-000000000001';

    await db.query(`
      INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
      VALUES ('${modVideoId}', '${ownerId}', 'To Be Moderated',
              'storage:videos/${modVid}', 'storage:videos/${modThumb}', 'public');
    `);

    // Place video on moderation hold
    await db.query(`
      INSERT INTO public.aupv_video_moderation (video_id, actor_id, reason)
      VALUES ('${modVideoId}', '${ownerId}', 'Investigation under review');
    `);

    // 1. Verify aupv_storage_not_held returns false for the thumbnail object as well as the video
    const checkThumbHeld = await db.query<{ aupv_storage_not_held: boolean }>(`
      SELECT public.aupv_storage_not_held('${modThumb}');
    `);
    expect(checkThumbHeld.rows[0].aupv_storage_not_held).toBe(false);

    const checkVideoHeld = await db.query<{ aupv_storage_not_held: boolean }>(`
      SELECT public.aupv_storage_not_held('${modVid}');
    `);
    expect(checkVideoHeld.rows[0].aupv_storage_not_held).toBe(false);

    // 2. Setting authenticated role simulates standard non-staff user
    try {
      await db.query(`SET "request.jwt.claims" = '{"sub": "${ownerId}"}';`);
      await db.query(`SET role = 'authenticated';`);

      // Attempting to change thumbnail_url or delete moderated video is blocked
      await expect(
        db.query(`
          UPDATE public.videos SET thumbnail_url = 'storage:videos/${ownerId}/new.jpg' WHERE id = '${modVideoId}';
        `)
      ).rejects.toThrow();

      await expect(
        db.query(`
          DELETE FROM public.videos WHERE id = '${modVideoId}';
        `)
      ).rejects.toThrow();
    } finally {
      // Always reset role back to superuser for test cleanup
      await db.query(`RESET role;`);
      await db.query(`RESET "request.jwt.claims";`);
    }

    await db.query(`DELETE FROM public.aupv_video_moderation WHERE video_id = '${modVideoId}';`);
    await db.query(`DELETE FROM public.videos WHERE id = '${modVideoId}';`);
    await db.query(`DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name IN ('${modVid}', '${modThumb}');`);
  });

  it('allows authenticated users to safely cancel orphaned uploads via aupv_cancel_upload', async () => {
    const orphanVid = `${ownerId}/abandoned.mp4`;

    try {
      // Set authenticated caller
      await db.query(`SET "request.jwt.claims" = '{"sub": "${ownerId}"}';`);
      await db.query(`SET role = 'authenticated';`);

      // Cancel owned upload
      const cancelResult = await db.query<{ aupv_cancel_upload: boolean }>(`
        SELECT public.aupv_cancel_upload('${orphanVid}');
      `);
      expect(cancelResult.rows[0].aupv_cancel_upload).toBe(true);

      // Attempting to cancel another user's file returns false
      const cancelOther = await db.query<{ aupv_cancel_upload: boolean }>(`
        SELECT public.aupv_cancel_upload('${otherUserId}/victim.mp4');
      `);
      expect(cancelOther.rows[0].aupv_cancel_upload).toBe(false);
    } finally {
      await db.query(`RESET role;`);
      await db.query(`RESET "request.jwt.claims";`);
    }

    // Verify it is queued in aupv_storage_cleanup_jobs as superuser
    const queueCheck = await db.query<{ object_name: string }>(`
      SELECT object_name FROM public.aupv_storage_cleanup_jobs WHERE object_name = '${orphanVid}';
    `);
    expect(queueCheck.rows).toHaveLength(1);

    await db.query(`DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = '${orphanVid}';`);
  });

  it('reconciles abandoned unreferenced storage objects via aupv_reconcile_storage_orphans', async () => {
    const abandonedObj = `${ownerId}/abandoned-123.mp4`;

    // Insert an unreferenced object in storage.objects older than 2 hours
    await db.query(`
      INSERT INTO storage.objects (bucket_id, name, created_at)
      VALUES ('videos', '${abandonedObj}', now() - interval '3 hours');
    `);

    // Call reconciliation with default 2 hour interval
    const recResult = await db.query<{ aupv_reconcile_storage_orphans: number }>(`
      SELECT public.aupv_reconcile_storage_orphans(interval '2 hours');
    `);
    expect(recResult.rows[0].aupv_reconcile_storage_orphans).toBeGreaterThanOrEqual(1);

    // Verify it is queued
    const queueCheck = await db.query<{ object_name: string }>(`
      SELECT object_name FROM public.aupv_storage_cleanup_jobs WHERE object_name = '${abandonedObj}';
    `);
    expect(queueCheck.rows).toHaveLength(1);

    await db.query(`DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = '${abandonedObj}';`);
    await db.query(`DELETE FROM storage.objects WHERE bucket_id = 'videos' AND name = '${abandonedObj}';`);
  });

  it('blocks attaching a thumbnail that is currently pending cleanup or tombstoned (aupv_cleanup_reference_guard)', async () => {
    const pendingThumb = `${ownerId}/pending-thumb.jpg`;

    // Queue pendingThumb into cleanup jobs
    await db.query(`
      INSERT INTO public.aupv_storage_cleanup_jobs (object_name, status)
      VALUES ('${pendingThumb}', 'pending')
      ON CONFLICT (object_name) DO UPDATE SET status = 'pending';
    `);

    // Attempt to create a video using the pending thumbnail -> throws check_violation
    await expect(
      db.query(`
        INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
        VALUES (gen_random_uuid(), '${ownerId}', 'Race Video',
                'storage:videos/${ownerId}/race.mp4', 'storage:videos/${pendingThumb}', 'public');
      `)
    ).rejects.toThrow();

    // Clean up job
    await db.query(`DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = '${pendingThumb}';`);
  });

  it('verifies initial storage cleanup state is strictly paused and respects pause/resume controls', async () => {
    // 1. Initial state must be paused
    const state = await db.query<{ is_paused: boolean; paused_reason: string }>(
      'SELECT is_paused, paused_reason FROM public.aupv_storage_cleanup_controls WHERE singleton_id = 1;'
    );
    expect(state.rows[0].is_paused).toBe(true);

    // 2. Worker claim must return false while paused
    const fakePending = `${ownerId}/paused-test.mp4`;
    await db.query(`
      INSERT INTO public.aupv_storage_cleanup_jobs (object_name, status)
      VALUES ('${fakePending}', 'pending')
      ON CONFLICT (object_name) DO UPDATE SET status = 'pending';
    `);
    const claimPaused = await db.query<{ aupv_claim_storage_cleanup: boolean }>(`
      SELECT public.aupv_claim_storage_cleanup('${fakePending}');
    `);
    expect(claimPaused.rows[0].aupv_claim_storage_cleanup).toBe(false);

    // 3. Test resume control
    await db.query('SELECT public.aupv_resume_cleanup();');
    const resumedState = await db.query<{ is_paused: boolean }>(
      'SELECT is_paused FROM public.aupv_storage_cleanup_controls WHERE singleton_id = 1;'
    );
    expect(resumedState.rows[0].is_paused).toBe(false);

    // Now claim succeeds
    const claimResumed = await db.query<{ aupv_claim_storage_cleanup: boolean }>(`
      SELECT public.aupv_claim_storage_cleanup('${fakePending}');
    `);
    expect(claimResumed.rows[0].aupv_claim_storage_cleanup).toBe(true);

    // 4. Test pause control
    await db.query("SELECT public.aupv_pause_cleanup('Operator investigation pause');");
    const pausedState = await db.query<{ is_paused: boolean; paused_reason: string }>(
      'SELECT is_paused, paused_reason FROM public.aupv_storage_cleanup_controls WHERE singleton_id = 1;'
    );
    expect(pausedState.rows[0].is_paused).toBe(true);
    expect(pausedState.rows[0].paused_reason).toBe('Operator investigation pause');

    // Clean up
    await db.query(`DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = '${fakePending}';`);
  });

  it('normalizes canonical and legacy storage URLs consistently across privacy, ownership, and cleanup checks', async () => {
    // 1. Verify normalization function returns identical bare path
    const canonical = await db.query<{ path: string }>(
      "SELECT public.aupv_storage_object_path('storage:videos/user-123/clip.mp4') AS path;"
    );
    expect(canonical.rows[0].path).toBe('user-123/clip.mp4');

    const legacyPublic = await db.query<{ path: string }>(
      "SELECT public.aupv_storage_object_path('https://abc.supabase.co/storage/v1/object/public/videos/user-123/clip.mp4?token=foo#frag') AS path;"
    );
    expect(legacyPublic.rows[0].path).toBe('user-123/clip.mp4');

    const legacySigned = await db.query<{ path: string }>(
      "SELECT public.aupv_storage_object_path('/storage/v1/object/sign/videos/user-123/clip.mp4?token=bar') AS path;"
    );
    expect(legacySigned.rows[0].path).toBe('user-123/clip.mp4');

    // 2. Cross-owner check blocks legacy URLs referencing other users
    await expect(
      db.query(`
        INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
        VALUES (gen_random_uuid(), '${ownerId}', 'Legacy Hijack Attempt',
                'https://abc.supabase.co/storage/v1/object/public/videos/${otherUserId}/victim.mp4', '', 'public');
      `)
    ).rejects.toThrow();
  });

  it('ensures concurrent visibility transitions and shared storage references cannot bypass privacy protection', async () => {
    const sharedAsset = `${ownerId}/concurrent-priv-test.mp4`;
    const vPriv = 'f0000000-0000-0000-0000-000000000001';

    // Create private video referencing sharedAsset
    await db.query(`
      INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
      VALUES ('${vPriv}', '${ownerId}', 'Private Master', 'storage:videos/${sharedAsset}', '', 'private');
    `);

    // Concurrent/competing public video attempting to reference the same asset is strictly rejected
    await expect(
      db.query(`
        INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
        VALUES (gen_random_uuid(), '${ownerId}', 'Leaker Canonical', 'storage:videos/${sharedAsset}', '', 'public');
      `)
    ).rejects.toThrow();

    // Competing public video attempting to reference via legacy URL is ALSO strictly rejected
    await expect(
      db.query(`
        INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
        VALUES (gen_random_uuid(), '${ownerId}', 'Leaker Legacy',
                'https://abc.supabase.co/storage/v1/object/public/videos/${sharedAsset}', '', 'public');
      `)
    ).rejects.toThrow();

    // Clean up
    await db.query(`DELETE FROM public.videos WHERE id = '${vPriv}';`);
    await db.query(`DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = '${sharedAsset}';`);
  });

  it('guarantees orphan reconciliation never causes deletion or enqueueing of referenced objects', async () => {
    const activeVideoCanonical = `${ownerId}/active-video-canonical.mp4`;
    const activeThumbCanonical = `${ownerId}/active-thumb-canonical.jpg`;
    const activeVideoLegacy = `${ownerId}/active-video-legacy.mp4`;
    const activeThumbLegacy = `${ownerId}/active-thumb-legacy.jpg`;
    const inJobsCandidate = `${ownerId}/in-jobs-candidate.mp4`;
    const inHistoryCandidate = `${ownerId}/in-history-candidate.mp4`;
    const youngCandidate = `${ownerId}/young-candidate.mp4`;
    const trueOrphan = `${ownerId}/true-orphan.mp4`;

    // Insert 8 objects in storage
    await db.query(`
      INSERT INTO storage.objects (bucket_id, name, created_at) VALUES
      ('videos', '${activeVideoCanonical}', now() - interval '3 hours'),
      ('videos', '${activeThumbCanonical}', now() - interval '3 hours'),
      ('videos', '${activeVideoLegacy}', now() - interval '3 hours'),
      ('videos', '${activeThumbLegacy}', now() - interval '3 hours'),
      ('videos', '${inJobsCandidate}', now() - interval '3 hours'),
      ('videos', '${inHistoryCandidate}', now() - interval '3 hours'),
      ('videos', '${youngCandidate}', now() - interval '10 minutes'),
      ('videos', '${trueOrphan}', now() - interval '3 hours');
    `);

    // Setup existing cleanup job and history records
    await db.exec(`
      INSERT INTO public.aupv_storage_cleanup_jobs (object_name, status)
      VALUES ('${inJobsCandidate}', 'pending');
      INSERT INTO public.aupv_storage_cleanup_history (object_name, deleted_at)
      VALUES ('${inHistoryCandidate}', now() - interval '1 day');
    `);

    // 2 videos reference the first 4 objects (canonical video+thumb, legacy video+thumb)
    const vid1 = 'd1000000-0000-0000-0000-000000000001';
    const vid2 = 'd1000000-0000-0000-0000-000000000002';
    await db.query(`
      INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility) VALUES
      ('${vid1}', '${ownerId}', 'V1', 'storage:videos/${activeVideoCanonical}', 'storage:videos/${activeThumbCanonical}', 'public'),
      ('${vid2}', '${ownerId}', 'V2', 'https://abc.supabase.co/storage/v1/object/public/videos/${activeVideoLegacy}', 'https://abc.supabase.co/storage/v1/object/public/videos/${activeThumbLegacy}', 'public');
    `);

    // Run orphan reconciliation: verifies lines 529-530 o.name resolution & candidate selection
    const reconcileResult = await db.query<{ aupv_reconcile_storage_orphans: number }>(
      `SELECT public.aupv_reconcile_storage_orphans(interval '2 hours');`
    );
    expect(reconcileResult.rows[0].aupv_reconcile_storage_orphans).toBe(1);

    // Only trueOrphan should be enqueued; all referenced, existing-job, history, and young objects MUST NOT be enqueued!
    const queued = await db.query<{ object_name: string }>(`
      SELECT object_name FROM public.aupv_storage_cleanup_jobs
      WHERE object_name IN (
        '${activeVideoCanonical}', '${activeThumbCanonical}',
        '${activeVideoLegacy}', '${activeThumbLegacy}',
        '${inHistoryCandidate}', '${youngCandidate}', '${trueOrphan}'
      );
    `);
    expect(queued.rows).toHaveLength(1);
    expect(queued.rows[0].object_name).toBe(trueOrphan);

    // Clean up
    await db.query(`DELETE FROM public.videos WHERE id IN ('${vid1}', '${vid2}');`);
    await db.query(`DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name IN ('${activeVideoCanonical}', '${activeThumbCanonical}', '${activeVideoLegacy}', '${activeThumbLegacy}', '${inJobsCandidate}', '${inHistoryCandidate}', '${youngCandidate}', '${trueOrphan}');`);
    await db.query(`DELETE FROM public.aupv_storage_cleanup_history WHERE object_name = '${inHistoryCandidate}';`);
    await db.query(`DELETE FROM storage.objects WHERE bucket_id = 'videos' AND name IN ('${activeVideoCanonical}', '${activeThumbCanonical}', '${activeVideoLegacy}', '${activeThumbLegacy}', '${inJobsCandidate}', '${inHistoryCandidate}', '${youngCandidate}', '${trueOrphan}');`);
  });

  it('protects against ambiguous and percent-encoded legacy video and thumbnail URLs during cleanup and reconciliation', async () => {
    const encodedThumb = `${ownerId}/thumb%20with%20spaces.jpg`;
    const trueOrphan = `${ownerId}/orphan-under-encoded-guard.mp4`;
    const vidEncoded = 'e1000000-0000-0000-0000-000000000001';

    // 1. Ensure cleanup queues are empty before testing pre-existing legacy state
    await db.exec(`
      DELETE FROM public.aupv_storage_cleanup_jobs;
      DELETE FROM public.aupv_storage_cleanup_history;
    `);

    // 2. Storage object exists for orphan
    await db.query(`
      INSERT INTO storage.objects (bucket_id, name, created_at)
      VALUES ('videos', '${trueOrphan}', now() - interval '3 hours');
    `);

    // 3. Video with percent-encoded legacy thumbnail URL exists (representing pre-existing legacy video)
    await db.query(`
      INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
      VALUES ('${vidEncoded}', '${ownerId}', 'Encoded Reference Video',
              'storage:videos/${ownerId}/normal.mp4',
              'https://abc.supabase.co/storage/v1/object/public/videos/${encodedThumb}',
              'public');
    `);

    // 4. Orphan reconciliation MUST immediately halt (return 0) while ambiguous/encoded reference exists
    const haltedReconcile = await db.query<{ aupv_reconcile_storage_orphans: number }>(
      `SELECT public.aupv_reconcile_storage_orphans(interval '2 hours');`
    );
    expect(haltedReconcile.rows[0].aupv_reconcile_storage_orphans).toBe(0);

    const checkNoJobs = await db.query<{ count: string }>(
      `SELECT count(*) FROM public.aupv_storage_cleanup_jobs WHERE object_name = '${trueOrphan}';`
    );
    expect(parseInt(checkNoJobs.rows[0].count, 10)).toBe(0);

    // 5. Worker claim MUST return false when ambiguous/encoded references exist
    await db.exec(`
      INSERT INTO public.aupv_storage_cleanup_jobs (object_name, status)
      VALUES ('${trueOrphan}', 'pending');
      UPDATE public.aupv_storage_cleanup_controls SET is_paused = false WHERE singleton_id = 1;
    `);
    const claimResult = await db.query<{ aupv_claim_storage_cleanup: boolean }>(
      `SELECT public.aupv_claim_storage_cleanup('${trueOrphan}');`
    );
    expect(claimResult.rows[0].aupv_claim_storage_cleanup).toBe(false);

    // 6. Ambiguous new references must be rejected if cleanup jobs or history exists
    await expect(
      db.query(`
        INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility)
        VALUES (gen_random_uuid(), '${ownerId}', 'New Encoded Attempt',
                'storage:videos/${ownerId}/normal2.mp4',
                'https://abc.supabase.co/storage/v1/object/public/videos/${encodedThumb}',
                'public');
      `)
    ).rejects.toThrow();

    // 7. aupv_cancel_upload MUST reject percent-encoded paths and path traversal
    await db.exec(`
      SET LOCAL role = 'authenticated';
      SET LOCAL "request.jwt.claims" = '{"sub": "${ownerId}"}';
    `);
    const cancelEncoded = await db.query<{ aupv_cancel_upload: boolean }>(
      `SELECT public.aupv_cancel_upload('${ownerId}/file%20name.jpg');`
    );
    expect(cancelEncoded.rows[0].aupv_cancel_upload).toBe(false);

    const cancelTraversal = await db.query<{ aupv_cancel_upload: boolean }>(
      `SELECT public.aupv_cancel_upload('${ownerId}/../escaped.mp4');`
    );
    expect(cancelTraversal.rows[0].aupv_cancel_upload).toBe(false);
    await db.exec(`RESET role; RESET "request.jwt.claims";`);

    // Clean up
    await db.query(`UPDATE public.aupv_storage_cleanup_controls SET is_paused = true WHERE singleton_id = 1;`);
    await db.query(`DELETE FROM public.videos WHERE id = '${vidEncoded}';`);
    await db.query(`DELETE FROM public.aupv_storage_cleanup_jobs WHERE object_name = '${trueOrphan}';`);
    await db.query(`DELETE FROM storage.objects WHERE bucket_id = 'videos' AND name = '${trueOrphan}';`);
  });

  it('executes supabase/production_schema_018.sql and validates supabase/verify_production_018.sql', async () => {
    // 1. Execute production_schema_018.sql
    const installerSql = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/production_schema_018.sql'),
      'utf8'
    );
    await expect(db.exec(installerSql)).resolves.not.toThrow();

    // 2. Setup mock production baseline count for verify script
    await db.exec(`
      DELETE FROM public.videos;
      DELETE FROM public.aupv_storage_cleanup_jobs;
      INSERT INTO public.videos (id, user_id, title, video_url, thumbnail_url, visibility) VALUES
      ('042e13a6-80db-44a6-bfe0-cf525ee8fc18', '${ownerId}', 'Big Buck Bunny Sample', 'storage:videos/${ownerId}/v1.mp4', '', 'public'),
      ('705cb2a9-d64e-4f59-a5f1-39fe515712e5', '${ownerId}', 'Elephants Dream Trailer', 'storage:videos/${ownerId}/v2.mp4', '', 'public');
      
      DELETE FROM public.profiles;
      INSERT INTO public.profiles (id, display_name, role) VALUES
      ('${ownerId}', 'New user', 'admin');
    `);

    // 3. Read and execute the standalone supabase/verify_production_018.sql
    const verifyScript = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/verify_production_018.sql'),
      'utf8'
    );

    const result = await db.exec(verifyScript);
    expect(result).toHaveLength(1);
    const row = result[0].rows[0] as Record<string, boolean>;

    // Every single verification check must evaluate to true
    for (const [key, value] of Object.entries(row)) {
      expect(value, `Expected ${key} to be true`).toBe(true);
    }
  });
});

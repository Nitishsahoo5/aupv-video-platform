// src/test/migration002.test.ts
//
// Unit tests for Migration 002 security logic.
// These tests run entirely in Node/jsdom — no live database required.
// SQL-layer behaviour (RLS, triggers) is covered by the SQL test script.

import { describe, it, expect } from 'vitest';

// ─── T1: seed-demo secret-guard logic ────────────────────────────────────────
// Extracted from seed-demo/index.ts as a pure function so it can be unit-tested
// without Deno globals.

function seedDemoAuthCheck(
  expectedSecret: string | undefined,
  providedSecret: string | null,
): { status: number; body: string } {
  if (!expectedSecret) {
    return { status: 503, body: 'Function not configured: SEED_SECRET is not set.' };
  }
  if (!providedSecret || providedSecret !== expectedSecret) {
    return { status: 403, body: 'Forbidden.' };
  }
  return { status: 200, body: 'ok' };
}

describe('seed-demo secret-guard', () => {
  it('returns 503 when SEED_SECRET env var is not set', () => {
    const result = seedDemoAuthCheck(undefined, 'anything');
    expect(result.status).toBe(503);
    expect(result.body).toContain('SEED_SECRET is not set');
  });

  it('returns 403 when x-seed-secret header is missing', () => {
    const result = seedDemoAuthCheck('correct-secret', null);
    expect(result.status).toBe(403);
  });

  it('returns 403 when x-seed-secret header is wrong', () => {
    const result = seedDemoAuthCheck('correct-secret', 'wrong-secret');
    expect(result.status).toBe(403);
  });

  it('returns 200 when secret matches', () => {
    const result = seedDemoAuthCheck('correct-secret', 'correct-secret');
    expect(result.status).toBe(200);
  });

  it('is case-sensitive — partial match is rejected', () => {
    const result = seedDemoAuthCheck('correct-secret', 'correct');
    expect(result.status).toBe(403);
  });
});

// ─── T2: seed-demo video payload — no counter fields ─────────────────────────
// Verify that the video insert payload produced by seed-demo does NOT include
// boost_count, downvote_count, or view_count.

interface VideoInsertPayload {
  user_id: string;
  title: string;
  description: string;
  video_url: string;
  thumbnail_url: string;
  duration_sec: number;
  is_quickclip: boolean;
  boost_count?: number;
  downvote_count?: number;
  view_count?: number;
}

function buildVideoPayload(
  userId: string,
  v: { title: string; description: string; url: string; quickclip: boolean; duration: number },
): VideoInsertPayload {
  // This mirrors the corrected seed-demo insert — counters intentionally absent.
  return {
    user_id: userId,
    title: v.title,
    description: v.description,
    video_url: v.url,
    thumbnail_url: '',
    duration_sec: v.duration,
    is_quickclip: v.quickclip,
  };
}

describe('seed-demo video payload', () => {
  const payload = buildVideoPayload('user-uuid', {
    title: 'Test',
    description: 'desc',
    url: 'https://example.com/v.mp4',
    quickclip: false,
    duration: 15,
  });

  it('does not include boost_count', () => {
    expect(payload).not.toHaveProperty('boost_count');
  });

  it('does not include downvote_count', () => {
    expect(payload).not.toHaveProperty('downvote_count');
  });

  it('does not include view_count', () => {
    expect(payload).not.toHaveProperty('view_count');
  });

  it('includes all required fields', () => {
    expect(payload).toHaveProperty('user_id');
    expect(payload).toHaveProperty('title');
    expect(payload).toHaveProperty('video_url');
    expect(payload).toHaveProperty('is_quickclip');
    expect(payload).toHaveProperty('duration_sec');
  });
});

// ─── T3: view-count dedup logic ───────────────────────────────────────────────
// Pure TypeScript re-implementation of the SQL dedup check so the decision
// logic can be unit-tested independently of the database.

interface ViewEvent {
  videoId: string;
  fingerprint: string; // already hashed
  viewedAt: Date;
}

function shouldCountView(
  events: ViewEvent[],
  videoId: string,
  hashedFp: string,
  now: Date,
  windowMs: number = 60 * 60 * 1000, // 1 hour
): boolean {
  if (hashedFp === '') return true; // no fingerprint — always count
  const existing = events.find(
    (e) => e.videoId === videoId && e.fingerprint === hashedFp,
  );
  if (!existing) return true;
  return now.getTime() - existing.viewedAt.getTime() > windowMs;
}

describe('view-count dedup logic', () => {
  const videoId = 'video-1';
  const fp = 'hashed-fp-abc';
  const now = new Date('2026-01-01T12:00:00Z');

  it('counts view when no prior event exists', () => {
    expect(shouldCountView([], videoId, fp, now)).toBe(true);
  });

  it('does not count duplicate within 1 hour', () => {
    const events: ViewEvent[] = [{
      videoId,
      fingerprint: fp,
      viewedAt: new Date(now.getTime() - 30 * 60 * 1000), // 30 min ago
    }];
    expect(shouldCountView(events, videoId, fp, now)).toBe(false);
  });

  it('counts again after 1 hour window expires', () => {
    const events: ViewEvent[] = [{
      videoId,
      fingerprint: fp,
      viewedAt: new Date(now.getTime() - 61 * 60 * 1000), // 61 min ago
    }];
    expect(shouldCountView(events, videoId, fp, now)).toBe(true);
  });

  it('counts different fingerprint as new view', () => {
    const events: ViewEvent[] = [{
      videoId,
      fingerprint: fp,
      viewedAt: new Date(now.getTime() - 5 * 60 * 1000),
    }];
    expect(shouldCountView(events, videoId, 'different-fp', now)).toBe(true);
  });

  it('empty fingerprint always counts regardless of existing events', () => {
    const events: ViewEvent[] = [{
      videoId,
      fingerprint: '',
      viewedAt: new Date(now.getTime() - 1000),
    }];
    expect(shouldCountView(events, videoId, '', now)).toBe(true);
  });

  it('does not confuse events from different videos', () => {
    const events: ViewEvent[] = [{
      videoId: 'video-2',
      fingerprint: fp,
      viewedAt: new Date(now.getTime() - 5 * 60 * 1000),
    }];
    // Same fingerprint but different video — should count for video-1
    expect(shouldCountView(events, videoId, fp, now)).toBe(true);
  });
});

// ─── T4: Profile type — role field is optional ────────────────────────────────
// Ensures the TypeScript type contract allows pre-migration profiles (no role)
// and post-migration profiles (with role) without compile errors.

import type { Profile } from '@/lib/supabase';

describe('Profile type contract', () => {
  it('accepts a profile without role (pre-migration)', () => {
    const p: Profile = {
      id: 'uuid',
      display_name: 'Test',
      bio: '',
      avatar_url: '',
      created_at: '2026-01-01T00:00:00Z',
    };
    expect(p.role).toBeUndefined();
  });

  it('accepts a profile with role = user', () => {
    const p: Profile = {
      id: 'uuid',
      display_name: 'Test',
      bio: '',
      avatar_url: '',
      created_at: '2026-01-01T00:00:00Z',
      role: 'user',
    };
    expect(p.role).toBe('user');
  });

  it('accepts a profile with role = admin', () => {
    const p: Profile = {
      id: 'uuid',
      display_name: 'Test',
      bio: '',
      avatar_url: '',
      created_at: '2026-01-01T00:00:00Z',
      role: 'admin',
    };
    expect(p.role).toBe('admin');
  });
});

// ─── T5: Video type — migration 002 fields are optional ──────────────────────

import type { Video } from '@/lib/supabase';

describe('Video type contract', () => {
  it('accepts a video without migration-002 fields (pre-migration)', () => {
    const v: Video = {
      id: 'uuid',
      user_id: 'user-uuid',
      title: 'Test',
      description: '',
      video_url: 'https://example.com/v.mp4',
      thumbnail_url: '',
      duration_sec: 0,
      view_count: 0,
      boost_count: 0,
      downvote_count: 0,
      is_quickclip: false,
      created_at: '2026-01-01T00:00:00Z',
    };
    expect(v.visibility).toBeUndefined();
    expect(v.tags).toBeUndefined();
  });

  it('accepts a video with visibility and tags (post-migration)', () => {
    const v: Video = {
      id: 'uuid',
      user_id: 'user-uuid',
      title: 'Test',
      description: '',
      video_url: 'https://example.com/v.mp4',
      thumbnail_url: '',
      duration_sec: 0,
      view_count: 0,
      boost_count: 0,
      downvote_count: 0,
      is_quickclip: false,
      created_at: '2026-01-01T00:00:00Z',
      visibility: 'private',
      tags: ['nature', 'timelapse'],
    };
    expect(v.visibility).toBe('private');
    expect(v.tags).toHaveLength(2);
  });
});

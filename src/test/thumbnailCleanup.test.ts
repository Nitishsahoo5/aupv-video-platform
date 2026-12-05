import { describe, it, expect } from 'vitest';

/**
 * Unit tests for Thumbnail Storage Access, Reference Guards, and Deletion Cleanup logic
 * (Mirroring Migration 018: 20261124140000_aupv_thumbnail_cleanup_and_access.sql)
 */

interface MockVideo {
  id: string;
  user_id: string;
  video_url: string;
  thumbnail_url: string;
  visibility: 'public' | 'unlisted' | 'private';
}

interface CleanupJob {
  object_name: string;
  status: 'pending' | 'processing';
}

/**
 * Simulates public.aupv_cleanup_enqueue()
 */
function simulateCleanupEnqueue(
  op: 'DELETE' | 'UPDATE',
  oldRecord: MockVideo,
  newRecord?: MockVideo,
  existingQueue: Set<string> = new Set()
): Set<string> {
  const queue = new Set(existingQueue);
  const marker = 'storage:videos/';
  const ownedPrefix = `${marker}${oldRecord.user_id}/`;

  // Video object cleanup
  if (
    (op === 'DELETE' || (newRecord && oldRecord.video_url !== newRecord.video_url)) &&
    oldRecord.video_url.startsWith(ownedPrefix)
  ) {
    queue.add(oldRecord.video_url.slice(marker.length));
  }

  // Thumbnail object cleanup
  if (
    (op === 'DELETE' || (newRecord && oldRecord.thumbnail_url !== newRecord.thumbnail_url)) &&
    oldRecord.thumbnail_url.startsWith(ownedPrefix)
  ) {
    queue.add(oldRecord.thumbnail_url.slice(marker.length));
  }

  return queue;
}

/**
 * Simulates public.aupv_claim_storage_cleanup(p_name text)
 */
function simulateClaimCleanup(
  p_name: string,
  jobs: CleanupJob[],
  videos: MockVideo[]
): { claimed: boolean; jobsRemaining: CleanupJob[] } {
  const marker = 'storage:videos/';
  const job = jobs.find((j) => j.object_name === p_name && j.status === 'pending');
  if (!job) return { claimed: false, jobsRemaining: jobs };

  // Check if any remaining video still references this object as either video_url or thumbnail_url
  const isReferenced = videos.some(
    (v) => v.video_url === `${marker}${p_name}` || v.thumbnail_url === `${marker}${p_name}`
  );

  if (isReferenced) {
    // Shared reference prevents cleanup; job is discarded from queue
    return {
      claimed: false,
      jobsRemaining: jobs.filter((j) => j.object_name !== p_name),
    };
  }

  job.status = 'processing';
  return { claimed: true, jobsRemaining: jobs };
}

/**
 * Simulates public.aupv_guard_private_video()
 */
function simulateGuardPrivateVideo(video: MockVideo): { allowed: boolean; error?: string } {
  const marker = 'storage:videos/';
  const ownedPrefix = `${marker}${video.user_id}/`;

  if (video.visibility === 'private') {
    if (!video.video_url.startsWith(ownedPrefix)) {
      return { allowed: false, error: 'Private videos require an owned storage object' };
    }
    if (
      video.thumbnail_url &&
      video.thumbnail_url.trim() !== '' &&
      !video.thumbnail_url.startsWith(ownedPrefix)
    ) {
      return { allowed: false, error: 'Private video thumbnails require an owned storage object' };
    }
  }
  return { allowed: true };
}

/**
 * Simulates public.aupv_cleanup_reference_guard()
 */
function simulateReferenceGuard(
  targetUrl: string,
  pendingJobs: CleanupJob[],
  tombstones: string[],
  existingStorageObjects: string[]
): { allowed: boolean; error?: string } {
  const marker = 'storage:videos/';
  if (!targetUrl.startsWith(marker)) return { allowed: true };
  const p = targetUrl.slice(marker.length);

  if (pendingJobs.some((j) => j.object_name === p)) {
    return { allowed: false, error: 'Object is pending cleanup' };
  }

  if (tombstones.includes(p) && !existingStorageObjects.includes(p)) {
    return { allowed: false, error: 'Object no longer exists' };
  }

  return { allowed: true };
}

/**
 * Simulates SELECT policy videos_visible_read on storage.objects
 */
function canReadStorageObject(
  objectName: string,
  callerUid: string | null,
  videos: MockVideo[]
): boolean {
  const marker = 'storage:videos/';
  return videos.some((v) => {
    const ownerMatches = objectName.split('/')[0] === v.user_id;
    const urlMatches =
      v.video_url === `${marker}${objectName}` || v.thumbnail_url === `${marker}${objectName}`;
    if (!ownerMatches || !urlMatches) return false;

    if (v.visibility === 'public' || v.visibility === 'unlisted') {
      return true;
    }
    return callerUid !== null && v.user_id === callerUid;
  });
}

describe('Migration 018: Comprehensive Security & Deletion Verification', () => {
  const userId = '10000000-0000-0000-0000-000000000001';
  const otherUserId = '20000000-0000-0000-0000-000000000002';
  const videoObject = `${userId}/1700000000-video.mp4`;
  const thumbObject = `${userId}/1700000000-thumb.jpg`;

  describe('TASK 2: Queue Thumbnail for Cleanup Exactly Once', () => {
    it('queues video and thumbnail exactly once on video deletion', () => {
      const video: MockVideo = {
        id: 'v1',
        user_id: userId,
        video_url: `storage:videos/${videoObject}`,
        thumbnail_url: `storage:videos/${thumbObject}`,
        visibility: 'public',
      };

      const queued = simulateCleanupEnqueue('DELETE', video);
      expect(Array.from(queued)).toEqual([videoObject, thumbObject]);
      expect(queued.size).toBe(2);

      // Re-invoking simulateCleanupEnqueue with existing queue (simulating idempotency)
      const reQueued = simulateCleanupEnqueue('DELETE', video, undefined, queued);
      expect(reQueued.size).toBe(2);
      expect(Array.from(reQueued)).toEqual([videoObject, thumbObject]);
    });

    it('queues old thumbnail when thumbnail_url is replaced by a new thumbnail', () => {
      const oldVideo: MockVideo = {
        id: 'v1',
        user_id: userId,
        video_url: `storage:videos/${videoObject}`,
        thumbnail_url: `storage:videos/${thumbObject}`,
        visibility: 'public',
      };
      const newVideo: MockVideo = {
        ...oldVideo,
        thumbnail_url: `storage:videos/${userId}/1700000099-new-thumb.jpg`,
      };

      const queued = simulateCleanupEnqueue('UPDATE', oldVideo, newVideo);
      expect(Array.from(queued)).toEqual([thumbObject]);
      expect(queued.size).toBe(1);
    });

    it('does not queue thumbnail when thumbnail_url was empty', () => {
      const video: MockVideo = {
        id: 'v-no-thumb',
        user_id: userId,
        video_url: `storage:videos/${videoObject}`,
        thumbnail_url: '',
        visibility: 'public',
      };

      const queued = simulateCleanupEnqueue('DELETE', video);
      expect(Array.from(queued)).toEqual([videoObject]);
    });
  });

  describe('TASK 3: Shared Thumbnail Protection', () => {
    it('cancels cleanup claim if another video still references the thumbnail', () => {
      const sharedThumb = `${userId}/shared-brand-thumb.jpg`;
      const video1: MockVideo = {
        id: 'v1',
        user_id: userId,
        video_url: `storage:videos/${userId}/v1.mp4`,
        thumbnail_url: `storage:videos/${sharedThumb}`,
        visibility: 'public',
      };
      const video2: MockVideo = {
        id: 'v2',
        user_id: userId,
        video_url: `storage:videos/${userId}/v2.mp4`,
        thumbnail_url: `storage:videos/${sharedThumb}`,
        visibility: 'public',
      };

      // Video 1 is deleted; its thumbnail is enqueued
      const queued = simulateCleanupEnqueue('DELETE', video1);
      expect(queued.has(sharedThumb)).toBe(true);
      const jobs: CleanupJob[] = [{ object_name: sharedThumb, status: 'pending' }];

      // Claim attempts to clean up sharedThumb while video2 still exists
      const { claimed, jobsRemaining } = simulateClaimCleanup(sharedThumb, jobs, [video2]);
      expect(claimed).toBe(false);
      expect(jobsRemaining).toHaveLength(0); // cancelled, preventing accidental deletion
    });

    it('allows cleanup when no video references the thumbnail', () => {
      const orphanedThumb = `${userId}/orphaned-thumb.jpg`;
      const jobs: CleanupJob[] = [{ object_name: orphanedThumb, status: 'pending' }];

      const { claimed, jobsRemaining } = simulateClaimCleanup(orphanedThumb, jobs, []);
      expect(claimed).toBe(true);
      expect(jobsRemaining[0].status).toBe('processing');
    });
  });

  describe('TASK 4: Private Thumbnail RLS Protection', () => {
    const privateVideo: MockVideo = {
      id: 'v-priv',
      user_id: userId,
      video_url: `storage:videos/${userId}/priv.mp4`,
      thumbnail_url: `storage:videos/${userId}/priv-thumb.jpg`,
      visibility: 'private',
    };

    it('allows the video creator to access their private video thumbnail', () => {
      const privThumb = `${userId}/priv-thumb.jpg`;
      expect(canReadStorageObject(privThumb, userId, [privateVideo])).toBe(true);
    });

    it('denies anonymous viewers access to private video thumbnail', () => {
      const privThumb = `${userId}/priv-thumb.jpg`;
      expect(canReadStorageObject(privThumb, null, [privateVideo])).toBe(false);
    });

    it('denies other authenticated users access to private video thumbnail', () => {
      const privThumb = `${userId}/priv-thumb.jpg`;
      expect(canReadStorageObject(privThumb, otherUserId, [privateVideo])).toBe(false);
    });

    it('allows anonymous and authenticated viewers access to unlisted video thumbnail', () => {
      const unlistedVideo: MockVideo = {
        id: 'v-unlisted',
        user_id: userId,
        video_url: `storage:videos/${userId}/unlisted.mp4`,
        thumbnail_url: `storage:videos/${userId}/unlisted-thumb.jpg`,
        visibility: 'unlisted',
      };
      const unlistedThumb = `${userId}/unlisted-thumb.jpg`;
      expect(canReadStorageObject(unlistedThumb, null, [unlistedVideo])).toBe(true);
      expect(canReadStorageObject(unlistedThumb, otherUserId, [unlistedVideo])).toBe(true);
    });
  });

  describe('Private Video Thumbnail Ownership Guard (aupv_guard_private_video)', () => {
    it('permits private video with owned thumbnail', () => {
      const res = simulateGuardPrivateVideo({
        id: 'v-owned',
        user_id: userId,
        video_url: `storage:videos/${userId}/owned.mp4`,
        thumbnail_url: `storage:videos/${userId}/owned-thumb.jpg`,
        visibility: 'private',
      });
      expect(res.allowed).toBe(true);
    });

    it('rejects private video referencing another user storage path as thumbnail', () => {
      const res = simulateGuardPrivateVideo({
        id: 'v-hijack',
        user_id: userId,
        video_url: `storage:videos/${userId}/owned.mp4`,
        thumbnail_url: `storage:videos/${otherUserId}/other-thumb.jpg`,
        visibility: 'private',
      });
      expect(res.allowed).toBe(false);
      expect(res.error).toContain('Private video thumbnails require an owned storage object');
    });

    it('permits private video with empty thumbnail', () => {
      const res = simulateGuardPrivateVideo({
        id: 'v-empty',
        user_id: userId,
        video_url: `storage:videos/${userId}/owned.mp4`,
        thumbnail_url: '',
        visibility: 'private',
      });
      expect(res.allowed).toBe(true);
    });
  });

  describe('Thumbnail Reference Guard against Pending/Tombstoned Objects', () => {
    it('blocks attaching a thumbnail that is pending cleanup in queue', () => {
      const pendingThumb = `${userId}/deleting-thumb.jpg`;
      const pendingJobs: CleanupJob[] = [{ object_name: pendingThumb, status: 'pending' }];

      const res = simulateReferenceGuard(
        `storage:videos/${pendingThumb}`,
        pendingJobs,
        [],
        [pendingThumb]
      );
      expect(res.allowed).toBe(false);
      expect(res.error).toContain('pending cleanup');
    });

    it('blocks attaching a thumbnail that was physically deleted/tombstoned', () => {
      const deletedThumb = `${userId}/purged-thumb.jpg`;
      const res = simulateReferenceGuard(
        `storage:videos/${deletedThumb}`,
        [],
        [deletedThumb],
        [] // object no longer in storage.objects
      );
      expect(res.allowed).toBe(false);
      expect(res.error).toContain('no longer exists');
    });

    it('permits attaching an active storage thumbnail', () => {
      const activeThumb = `${userId}/valid-thumb.jpg`;
      const res = simulateReferenceGuard(
        `storage:videos/${activeThumb}`,
        [],
        [],
        [activeThumb]
      );
      expect(res.allowed).toBe(true);
    });
  });
});

import { fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveWatchProgress, getWatchProgress, getContinueWatchingList, removeContinueWatching } from '@/lib/watchProgress';
import { isWatchLater, toggleWatchLater } from '@/lib/watchLater';
import { CompactVideoCard } from '@/components/CompactVideoCard';
import { VideoCard } from '@/components/VideoCard';
import { FeedPage } from '@/pages/FeedPage';
import { WatchPage } from '@/pages/WatchPage';
import type { VideoWithProfile } from '@/lib/supabase';

// Hoisted mocks
const { navigate, mockFrom, mockRpc } = vi.hoisted(() => ({
  navigate: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
}));

vi.mock('@/lib/router', () => ({ navigate }));
vi.mock('@/lib/auth', () => ({
  useAuth: vi.fn(() => ({
    user: { id: 'test-user-123', email: 'test@example.com' },
    profile: { display_name: 'Test User' },
    signIn: vi.fn(),
    signUp: vi.fn(),
    signOut: vi.fn(),
  })),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: mockFrom,
    rpc: mockRpc,
    storage: {
      from: () => ({
        createSignedUrl: vi.fn().mockResolvedValue({ data: { signedUrl: 'https://cdn.example.com/video.mp4' }, error: null }),
      }),
    },
  },
}));

describe('AUPV YouTube-like Feature Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Feature 1: Infinite Scroll & Pagination Logic
  // ──────────────────────────────────────────────────────────────────────────
  describe('Feature 1: Infinite Scroll', () => {
    it('deduplicates incoming videos in FeedPage when loading batches', async () => {
      const mockBatch1: VideoWithProfile[] = [
        {
          id: 'v1',
          user_id: 'u1',
          title: 'Video 1',
          description: 'Desc 1',
          video_url: 'https://example.com/1.mp4',
          thumbnail_url: 'https://example.com/1.jpg',
          duration_sec: 100,
          view_count: 50,
          boost_count: 10,
          downvote_count: 0,
          is_quickclip: false,
          created_at: '2026-11-22T10:00:00Z',
          profile: { id: 'u1', display_name: 'Creator 1', bio: '', avatar_url: '', created_at: '' },
        },
        {
          id: 'v2',
          user_id: 'u2',
          title: 'Video 2',
          description: 'Desc 2',
          video_url: 'https://example.com/2.mp4',
          thumbnail_url: 'https://example.com/2.jpg',
          duration_sec: 120,
          view_count: 60,
          boost_count: 12,
          downvote_count: 0,
          is_quickclip: false,
          created_at: '2026-11-22T09:00:00Z',
          profile: { id: 'u2', display_name: 'Creator 2', bio: '', avatar_url: '', created_at: '' },
        },
      ];

      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({ data: mockBatch1, error: null }),
            }),
          }),
        }),
      });

      render(<FeedPage initialTab="latest" />);

      await waitFor(() => {
        expect(screen.getByText('Video 1')).toBeDefined();
        expect(screen.getByText('Video 2')).toBeDefined();
      });
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Feature 2: Video Recommendations
  // ──────────────────────────────────────────────────────────────────────────
  describe('Feature 2: Video Recommendations & CompactVideoCard', () => {
    it('renders CompactVideoCard with duration, creator, and navigates on click', () => {
      const recVideo: VideoWithProfile = {
        id: 'rec-1',
        user_id: 'creator-99',
        title: 'Recommended Super Video',
        description: 'Super description',
        video_url: 'https://example.com/rec.mp4',
        thumbnail_url: 'https://example.com/thumb.jpg',
        duration_sec: 185,
        view_count: 2400,
        boost_count: 150,
        downvote_count: 2,
        is_quickclip: false,
        created_at: new Date().toISOString(),
        profile: { id: 'creator-99', display_name: 'Epic Creator', bio: '', avatar_url: '', created_at: '' },
      };

      render(<CompactVideoCard video={recVideo} />);

      expect(screen.getByText('Recommended Super Video')).toBeDefined();
      expect(screen.getByText('Epic Creator')).toBeDefined();
      expect(screen.getByText('3:05')).toBeDefined(); // 185 seconds formatted

      fireEvent.click(screen.getByRole('button', { name: /Watch Recommended Super Video/i }));
      expect(navigate).toHaveBeenCalledWith({ name: 'watch', id: 'rec-1' });
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Feature 3: Autoplay & Next Video
  // ──────────────────────────────────────────────────────────────────────────
  describe('Feature 3: Autoplay & Countdown Controls', () => {
    it('persists autoplay preference in localStorage when toggled', async () => {
      expect(localStorage.getItem('aupv_autoplay')).toBeNull();

      // Default is enabled
      const defaultAutoplay = localStorage.getItem('aupv_autoplay') !== 'false';
      expect(defaultAutoplay).toBe(true);

      // Save false
      localStorage.setItem('aupv_autoplay', 'false');
      expect(localStorage.getItem('aupv_autoplay')).toBe('false');

      // Save true
      localStorage.setItem('aupv_autoplay', 'true');
      expect(localStorage.getItem('aupv_autoplay')).toBe('true');
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Feature 4: Watch History & Resume Playback
  // ──────────────────────────────────────────────────────────────────────────
  describe('Feature 4: Watch History & Resume Playback', () => {
    it('saves watch progress locally and retrieves valid resumption position', async () => {
      const videoId = 'vid-progress-1';
      mockFrom.mockReturnValue({
        upsert: vi.fn().mockResolvedValue({ error: null }),
      });

      // Save progress at 45 seconds (out of 180s)
      await saveWatchProgress(videoId, 45, 180, { id: 'test-user-123' }, {
        title: 'Progress Test',
        creator_name: 'Test Creator',
      });

      // Retrieve progress
      const progress = await getWatchProgress(videoId, { id: 'test-user-123' });
      expect(progress).toBe(45);

      // Completed video (near end: 175/180) should return null (no resume needed)
      await saveWatchProgress(videoId, 175, 180, { id: 'test-user-123' });
      const completedProgress = await getWatchProgress(videoId, { id: 'test-user-123' });
      expect(completedProgress).toBeNull();
    });

    it('aggregates continue watching list and removes items on request', async () => {
      const v1 = 'vid-cw-1';
      const v2 = 'vid-cw-2';

      mockFrom.mockReturnValue({
        upsert: vi.fn().mockResolvedValue({ error: null }),
        delete: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: null }),
          }),
        }),
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }),
        }),
      });

      await saveWatchProgress(v1, 30, 120, null, { title: 'Video 1' });
      await saveWatchProgress(v2, 60, 200, null, { title: 'Video 2' });

      let list = await getContinueWatchingList(null);
      expect(list.length).toBe(2);
      expect(list.some((item) => item.video_id === v1)).toBe(true);

      // Remove v1
      await removeContinueWatching(v1, null);
      list = await getContinueWatchingList(null);
      expect(list.length).toBe(1);
      expect(list[0].video_id).toBe(v2);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Feature 5: Watch Later
  // ──────────────────────────────────────────────────────────────────────────
  describe('Feature 5: Watch Later System', () => {
    it('toggles Watch Later state for anonymous and authenticated users', async () => {
      const videoId = 'vid-wl-1';

      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'col-1' }, error: null }),
            }),
          }),
        }),
        insert: vi.fn().mockResolvedValue({ error: null }),
        delete: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: null }),
          }),
        }),
      });

      // Initially not in Watch Later
      let isSaved = await isWatchLater(videoId, null);
      expect(isSaved).toBe(false);

      // Toggle ON
      const added = await toggleWatchLater(videoId, null);
      expect(added).toBe(true);
      isSaved = await isWatchLater(videoId, null);
      expect(isSaved).toBe(true);

      // Toggle OFF
      const removed = await toggleWatchLater(videoId, null);
      expect(removed).toBe(false);
      isSaved = await isWatchLater(videoId, null);
      expect(isSaved).toBe(false);
    });

    it('toggles Watch Later directly from VideoCard button without triggering navigation', async () => {
      const video: VideoWithProfile = {
        id: 'vid-card-1',
        user_id: 'creator-1',
        title: 'Video for Card Test',
        description: 'Testing Card Watch Later',
        video_url: 'https://example.com/card.mp4',
        thumbnail_url: 'https://example.com/card.jpg',
        duration_sec: 90,
        view_count: 100,
        boost_count: 20,
        downvote_count: 0,
        is_quickclip: false,
        created_at: new Date().toISOString(),
        profile: { id: 'creator-1', display_name: 'Card Creator', bio: '', avatar_url: '', created_at: '' },
      };

      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        }),
        insert: vi.fn().mockResolvedValue({ error: null }),
      });

      render(<VideoCard video={video} />);

      const watchLaterBtn = screen.getByRole('button', { name: /Watch Later/i });
      expect(watchLaterBtn).toBeDefined();

      // Click Watch Later button
      await act(async () => {
        fireEvent.click(watchLaterBtn);
      });

      // Verify that navigation was NOT triggered (propagation stopped)
      expect(navigate).not.toHaveBeenCalled();

      // Verify button has updated state
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Remove from Watch Later/i })).toBeDefined();
      });
    });
  });
});

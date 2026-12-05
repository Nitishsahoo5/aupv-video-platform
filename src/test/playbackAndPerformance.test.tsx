import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WatchPage } from '@/pages/WatchPage';
import { FeedPage } from '@/pages/FeedPage';
import { SearchPage } from '@/pages/SearchPage';
import { QuickClipsPage } from '@/pages/QuickClipsPage';
import { SecureVideo } from '@/components/SecureVideo';
import { isWatchLater, resetWatchLaterCache } from '@/lib/watchLater';
import { saveWatchProgress, getWatchProgress } from '@/lib/watchProgress';

const { navigate, mockFrom, mockRpc, createSignedUrl, mockAuthState } = vi.hoisted(() => ({
  navigate: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  createSignedUrl: vi.fn(),
  mockAuthState: {
    user: { id: 'viewer-1', email: 'viewer@test.com' },
    profile: { id: 'viewer-1', display_name: 'Viewer One', bio: '', avatar_url: '' },
  },
}));

vi.mock('@/lib/router', () => ({ navigate }));
vi.mock('@/lib/auth', () => ({
  useAuth: vi.fn(() => mockAuthState),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: mockFrom,
    rpc: mockRpc,
    storage: {
      from: () => ({
        createSignedUrl,
      }),
    },
  },
}));

describe('Playback, Autoplay, Resume, Performance & Security Regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://local.example.test');
    createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://signed.example.test/media' }, error: null });
    mockRpc.mockResolvedValue({ data: null, error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('WatchPage counts down full 5s autoplay overlay before navigating to next video', async () => {
    const mainVideo = {
      id: 'v-main',
      user_id: 'creator-1',
      title: 'Main Video',
      description: 'Desc',
      video_url: 'https://cdn.example.test/main.mp4',
      thumbnail_url: '',
      duration_sec: 100,
      view_count: 10,
      boost_count: 2,
      downvote_count: 0,
      is_quickclip: false,
      visibility: 'public',
      created_at: '2026-01-01T00:00:00Z',
    };
    const nextVideo = {
      ...mainVideo,
      id: 'v-next',
      title: 'Up Next Video',
      profile: { id: 'creator-1', display_name: 'Creator', bio: '', avatar_url: '', created_at: '' },
    };
    const unlistedVideo = {
      ...mainVideo,
      id: 'v-unlisted',
      title: 'Secret Unlisted Video',
      visibility: 'unlisted',
      profile: { id: 'creator-1', display_name: 'Creator', bio: '', avatar_url: '', created_at: '' },
    };

    mockFrom.mockImplementation((table: string) => {
      if (table === 'videos') {
        return {
          select: (cols: string) => {
            if (cols === '*') {
              return {
                eq: () => ({
                  maybeSingle: vi.fn().mockResolvedValue({ data: mainVideo, error: null }),
                }),
              };
            }
            const chain: Record<string, unknown> = {
              neq: () => chain,
              eq: () => chain,
              limit: vi.fn().mockResolvedValue({ data: [unlistedVideo, nextVideo], error: null }),
            };
            return chain;
          },
        };
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: 'creator-1', display_name: 'Creator', bio: '', avatar_url: '', created_at: '' },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'comments') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: vi.fn().mockResolvedValue({ data: [], error: null }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        }),
      };
    });

    const { container } = render(<WatchPage id="v-main" />);

    await waitFor(() => {
      expect(screen.getByText('Main Video')).toBeInTheDocument();
      expect(screen.getByText('Up Next Video')).toBeInTheDocument();
    });
    // Unlisted video must be excluded from recommendations
    expect(screen.queryByText('Secret Unlisted Video')).toBeNull();

    vi.useFakeTimers();
    const videoEl = container.querySelector('video')!;
    fireEvent.ended(videoEl);

    // Must display 5s countdown immediately instead of skipping straight to null/1s
    expect(screen.getByText(/Up Next in 5s/i)).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText(/Up Next in 4s/i)).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(navigate).toHaveBeenCalledWith({ name: 'watch', id: 'v-next' });
  });

  it('applies resume time once and does not rewind on later loadedmetadata events or overwrite on video switch', async () => {
    await saveWatchProgress('vid-a', 120, 300, null, { title: 'Video A' });
    await saveWatchProgress('vid-b', 65, 300, null, { title: 'Video B' });

    const makeVideo = (id: string, title: string) => ({
      id,
      user_id: 'creator-1',
      title,
      description: '',
      video_url: `https://cdn.example.test/${id}.mp4`,
      thumbnail_url: '',
      duration_sec: 300,
      view_count: 1,
      boost_count: 1,
      downvote_count: 0,
      is_quickclip: false,
      visibility: 'public',
      created_at: '2026-01-01T00:00:00Z',
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'videos') {
        return {
          select: (cols: string) => {
            if (cols === '*') {
              return {
                eq: (_col: string, val: string) => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: makeVideo(val, val === 'vid-a' ? 'Video A' : 'Video B'),
                    error: null,
                  }),
                }),
              };
            }
            const chain: Record<string, unknown> = {
              neq: () => chain,
              eq: () => chain,
              limit: vi.fn().mockResolvedValue({ data: [], error: null }),
            };
            return chain;
          },
        };
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: 'creator-1', display_name: 'Creator', bio: '', avatar_url: '', created_at: '' },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'comments') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: vi.fn().mockResolvedValue({ data: [], error: null }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        }),
        upsert: vi.fn().mockResolvedValue({ error: null }),
      };
    });

    const { container, rerender } = render(<WatchPage id="vid-a" />);
    await waitFor(() => expect(screen.getByText(/Resumed from 2:00/i)).toBeInTheDocument());

    const videoEl = container.querySelector('video')!;
    Object.defineProperty(videoEl, 'duration', { value: 300, configurable: true });

    // Initial loadedmetadata applies resume (120s)
    fireEvent.loadedMetadata(videoEl);
    expect(videoEl.currentTime).toBe(120);

    // User progresses to 250s; simulated signed URL renewal fires loadedmetadata again
    videoEl.currentTime = 250;
    fireEvent.timeUpdate(videoEl);
    fireEvent.loadedMetadata(videoEl);
    // Must NOT rewind back to 120s!
    expect(videoEl.currentTime).toBe(250);

    // Switch to Video B (which has 65s saved progress)
    rerender(<WatchPage id="vid-b" />);
    await waitFor(() => {
      expect(screen.getByText('Video B')).toBeInTheDocument();
      expect(container.querySelector('video')).toBeTruthy();
    });

    // Simulate early timeupdate at 0.5s before resume finishes
    const videoElB = container.querySelector('video')!;
    Object.defineProperty(videoElB, 'duration', { value: 300, configurable: true });
    videoElB.currentTime = 0.5;
    fireEvent.timeUpdate(videoElB);

    // Video B's saved resume position (65s) must NOT have been overwritten with 0s!
    const remainingProgress = await getWatchProgress('vid-b', null);
    expect(remainingProgress).toBe(65);
  });

  it('SecureVideo rejects unsafe URL schemes and recovers on online event', async () => {
    const { container: unsafeContainer } = render(<SecureVideo controls src="javascript:alert(1)" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/unavailable/i);
    expect(unsafeContainer.querySelector('video')?.getAttribute('src')).toBeNull();

    createSignedUrl
      .mockResolvedValueOnce({ data: null, error: { name: 'StorageUnknownError' } })
      .mockResolvedValueOnce({ data: { signedUrl: 'https://signed.example.test/back-online.mp4' }, error: null });

    const { container } = render(<SecureVideo controls src="storage:videos/user/clip.mp4" />);
    expect(await screen.findByRole('status')).toHaveTextContent(/retrying/i);

    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() =>
      expect(container.querySelector('video')?.getAttribute('src')).toBe('https://signed.example.test/back-online.mp4')
    );
  });

  it('FeedPage signs storage:videos/ thumbnails in Continue Watching and hides unlisted videos', async () => {
    await saveWatchProgress('cw-1', 30, 120, null, {
      title: 'Resume Storage Video',
      thumbnail_url: 'storage:videos/u1/cw-thumb.jpg',
      creator_name: 'Creator',
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'watch_history') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: vi.fn().mockResolvedValue({ data: [], error: null }),
              }),
            }),
          }),
        };
      }
      if (table === 'videos') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: vi.fn().mockResolvedValue({
                  data: [
                    {
                      id: 'pub-1',
                      user_id: 'u1',
                      title: 'Public Feed Video',
                      description: '',
                      video_url: 'https://cdn.example.test/pub.mp4',
                      thumbnail_url: 'https://cdn.example.test/pub.jpg',
                      duration_sec: 40,
                      view_count: 10,
                      boost_count: 2,
                      downvote_count: 0,
                      is_quickclip: false,
                      visibility: 'public',
                      created_at: '2026-01-01T00:00:00Z',
                    },
                    {
                      id: 'unl-1',
                      user_id: 'u1',
                      title: 'Hidden Unlisted Video',
                      description: '',
                      video_url: 'https://cdn.example.test/unl.mp4',
                      thumbnail_url: 'https://cdn.example.test/unl.jpg',
                      duration_sec: 40,
                      view_count: 10,
                      boost_count: 2,
                      downvote_count: 0,
                      is_quickclip: false,
                      visibility: 'unlisted',
                      created_at: '2026-01-01T00:00:00Z',
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        }),
      };
    });

    render(<FeedPage initialTab="latest" />);

    await waitFor(() => expect(screen.getByText('Public Feed Video')).toBeInTheDocument());
    expect(screen.queryByText('Hidden Unlisted Video')).toBeNull();

    // Continue Watching signed thumbnail resolves cleanly instead of keeping storage: protocol
    const cwImg = await screen.findByAltText('Resume Storage Video');
    expect(cwImg.getAttribute('src')).toBe('https://signed.example.test/media');
    expect(createSignedUrl).toHaveBeenCalledWith('u1/cw-thumb.jpg', 300);
  });

  it('deduplicates concurrent isWatchLater queries instead of firing N+1 requests', async () => {
    const collectionSelectSpy = vi.fn().mockResolvedValue({ data: { id: 'wl-col-1' }, error: null });
    const itemsSelectSpy = vi.fn().mockResolvedValue({ data: [{ video_id: 'v-2' }], error: null });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'collections') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: collectionSelectSpy,
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: itemsSelectSpy,
        }),
      };
    });

    const user = { id: 'batch-user-1' };
    const results = await Promise.all([
      isWatchLater('v-1', user),
      isWatchLater('v-2', user),
      isWatchLater('v-3', user),
      isWatchLater('v-4', user),
    ]);

    expect(results).toEqual([false, true, false, false]);
    expect(collectionSelectSpy).toHaveBeenCalledTimes(1);
    expect(itemsSelectSpy).toHaveBeenCalledTimes(1);
  });

  it('SearchPage sanitizes PostgREST filter syntax and reports query errors', async () => {
    const orSpy = vi.fn();
    const buildChain = (err: unknown) => {
      const chain: Record<string, unknown> = {
        or: (expr: string) => {
          orSpy(expr);
          return chain;
        },
        eq: () => chain,
        order: () => chain,
        range: vi.fn().mockResolvedValue({ data: null, error: err }),
      };
      return chain;
    };

    mockFrom.mockReturnValue({
      select: () => buildChain({ message: 'Network error' }),
    });

    render(<SearchPage initialQuery="hello,world(test)" />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/Unable to search videos/i);
    expect(orSpy).toHaveBeenCalledWith('title.ilike.%hello world test%,description.ilike.%hello world test%');
  });

  it('QuickClipsPage windows active videos and renders Back to feed button', async () => {
    const clips = Array.from({ length: 8 }, (_, idx) => ({
      id: `clip-${idx}`,
      user_id: 'u1',
      title: `Clip ${idx}`,
      description: '',
      video_url: `https://cdn.example.test/clip-${idx}.mp4`,
      thumbnail_url: '',
      duration_sec: 15,
      view_count: 10,
      boost_count: 10 - idx,
      downvote_count: 0,
      is_quickclip: true,
      visibility: 'public',
      created_at: '2026-01-01T00:00:00Z',
    }));

    mockFrom.mockImplementation((table: string) => {
      if (table === 'videos') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: vi.fn().mockResolvedValue({ data: clips, error: null }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            in: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
      };
    });

    const { container } = render(<QuickClipsPage />);
    await waitFor(() => expect(screen.getByText('Clip 0')).toBeInTheDocument());

    // Windowed: at index 0, only index 0 and 1 should mount (< 3 videos, NOT all 8)
    expect(container.querySelectorAll('video').length).toBeLessThanOrEqual(3);

    fireEvent.click(screen.getByRole('button', { name: /back to feed/i }));
    expect(navigate).toHaveBeenCalledWith({ name: 'feed' });
  });

  it('batches watchLater lookups across multiple video checks without N+1 queries', async () => {
    resetWatchLaterCache();
    let collectionsCalls = 0;
    let itemsCalls = 0;

    mockFrom.mockImplementation((table: string) => {
      if (table === 'collections') {
        collectionsCalls += 1;
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'wl-col-1' }, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === 'collection_items') {
        itemsCalls += 1;
        return {
          select: () => ({
            eq: vi.fn().mockResolvedValue({
              data: [{ video_id: 'v-1' }, { video_id: 'v-3' }],
              error: null,
            }),
          }),
        };
      }
      return {};
    });

    const user = { id: 'viewer-batch' };
    const results = await Promise.all([
      isWatchLater('v-1', user),
      isWatchLater('v-2', user),
      isWatchLater('v-3', user),
      isWatchLater('v-4', user),
    ]);

    expect(results).toEqual([true, false, true, false]);
    expect(collectionsCalls).toBe(1);
    expect(itemsCalls).toBe(1);

    // Subsequent sequential check hits cached items set
    await expect(isWatchLater('v-2', user)).resolves.toBe(false);
    expect(collectionsCalls).toBe(1);
    expect(itemsCalls).toBe(1);
  });

  it('safely parses malformed percent-encoded search hashes without throwing', async () => {
    const { parseHash } = await vi.importActual<typeof import('@/lib/router')>('@/lib/router');
    expect(parseHash('#/search/%')).toEqual({ name: 'search', q: '%' });
    expect(parseHash('#/search/hello%20world')).toEqual({ name: 'search', q: 'hello world' });
  });
});

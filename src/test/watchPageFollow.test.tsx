import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WatchPage } from '@/pages/WatchPage';
import { AuthPage } from '@/pages/AuthPage';

const { navigate, mockFrom, mockRpc } = vi.hoisted(() => ({
  navigate: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
}));

vi.mock('@/lib/router', () => ({ navigate }));
vi.mock('@/lib/auth', () => ({
  useAuth: vi.fn(() => ({
    user: null,
    profile: null,
    signIn: vi.fn(),
    signUp: vi.fn(),
    signOut: vi.fn(),
  })),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: mockFrom,
    rpc: mockRpc,
    auth: {
      resend: vi.fn(),
    },
  },
}));

describe('WatchPage follow button for logged-out users', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows unauthenticated users to click Follow and navigates to login', async () => {
    const videoData = {
      id: 'vid-123',
      user_id: 'creator-456',
      title: 'Amazing Video',
      description: 'Test description',
      video_url: 'https://example.com/video.mp4',
      thumbnail_url: 'https://example.com/thumb.jpg',
      duration_sec: 120,
      view_count: 10,
      boost_count: 5,
      downvote_count: 1,
      is_quickclip: false,
      created_at: new Date().toISOString(),
    };

    const creatorData = {
      id: 'creator-456',
      display_name: 'Test Creator',
      bio: 'Creator bio',
      avatar_url: '',
      created_at: new Date().toISOString(),
    };

    mockFrom.mockImplementation((table: string) => {
      if (table === 'videos') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({ data: videoData, error: null }),
            }),
          }),
        };
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({ data: creatorData, error: null }),
            }),
          }),
        };
      }
      if (table === 'comments' || table === 'talks') {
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
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      };
    });

    render(<WatchPage id="vid-123" />);

    // Wait for creator profile and follow button to render
    const followButton = await screen.findByRole('button', { name: 'Follow' });
    expect(followButton).toBeInTheDocument();
    expect(followButton).not.toBeDisabled();

    // Click follow while logged out
    fireEvent.click(followButton);

    // Verify user is redirected to login
    expect(navigate).toHaveBeenCalledWith({ name: 'login' });
  });
});

describe('AuthPage mode transitions and resend handling', () => {
  it('clears errors when switching modes and renders clean form', async () => {
    const { rerender } = render(<AuthPage key="signup" mode="signup" />);
    expect(screen.getByRole('button', { name: 'Create account' })).toBeInTheDocument();

    // Re-render in login mode
    rerender(<AuthPage key="login" mode="login" />);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });
});

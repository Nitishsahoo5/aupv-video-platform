import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudioPage } from '@/pages/StudioPage';

const { deletion, auth } = vi.hoisted(() => ({ deletion: vi.fn(), auth: { user: { id: 'owner' }, profile: { display_name: 'Owner' } } }));
vi.mock('@/lib/auth', () => ({ useAuth: () => auth }));
vi.mock('@/components/SecureVideo', () => ({ SecureVideo: () => null }));
vi.mock('@/lib/router', () => ({ navigate: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { from: (table: string) => {
  let deleting = false;
  const chain = {
    select: () => chain, eq: () => chain,
    delete: () => { deleting = true; return chain; },
    order: async () => ({ data: [{ id: 'v1', user_id: 'owner', title: 'Existing video', description: '', video_url: 'https://example.test/video', view_count: 0, boost_count: 0, downvote_count: 0, is_quickclip: false, created_at: '2026-01-01' }] }),
    maybeSingle: () => deletion(),
    then: (resolve: (value: unknown) => void) => resolve(table === 'follows' ? { count: 0 } : { data: [], deleting }),
  };
  return chain;
} } }));

describe('Studio deletion feedback', () => {
  afterEach(() => vi.restoreAllMocks());
  it('keeps the video visible and reports a failed delete', async () => {
    deletion.mockResolvedValue({ data: null, error: { message: 'denied' } });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<StudioPage />);
    await screen.findByText('Existing video');
    fireEvent.click(screen.getByTitle('Delete'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Delete failed');
    expect(screen.getByText('Existing video')).toBeInTheDocument();
  });
  it('removes the video after the server confirms deletion', async () => {
    deletion.mockResolvedValue({ data: { id: 'v1' }, error: null });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<StudioPage />);
    await screen.findByText('Existing video');
    fireEvent.click(screen.getByTitle('Delete'));
    expect(await screen.findByText('No videos yet.')).toBeInTheDocument();
  });
});

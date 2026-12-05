import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SecureVideo } from '@/components/SecureVideo';
import { storageVideoPath } from '@/lib/videoStorage';

const { createSignedUrl } = vi.hoisted(() => ({ createSignedUrl: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { storage: { from: () => ({ createSignedUrl }) } } }));

describe('secure video playback', () => {
  beforeEach(() => { vi.stubEnv('VITE_SUPABASE_URL', 'https://local.example.test'); createSignedUrl.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });
  it('requests an authorized signed URL for stored video', async () => {
    createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://signed.example.test/video' }, error: null });
    const { container } = render(<SecureVideo src="storage:videos/user/video.mp4" />);
    await waitFor(() => expect(container.querySelector('video')?.getAttribute('src')).toBe('https://signed.example.test/video'));
    expect(createSignedUrl).toHaveBeenCalledWith('user/video.mp4', 300);
  });
  it('never falls back to the storage identifier when signing is denied', async () => {
    createSignedUrl.mockResolvedValue({ data: null, error: { message: 'denied' } });
    const { container } = render(<SecureVideo src="storage:videos/user/private.mp4" />);
    await waitFor(() => expect(createSignedUrl).toHaveBeenCalled());
    expect(container.querySelector('video')?.getAttribute('src')).toBeNull();
  });
  it('renews and restores playback position', async () => {
    vi.useFakeTimers();
    createSignedUrl.mockResolvedValueOnce({ data: { signedUrl: 'https://signed.example.test/first' }, error: null })
      .mockResolvedValueOnce({ data: { signedUrl: 'https://signed.example.test/second' }, error: null });
    const { container } = render(<SecureVideo src="storage:videos/user/video.mp4" />);
    await act(async () => {});
    const video = container.querySelector('video')!;
    video.currentTime = 37;
    await act(async () => { await vi.advanceTimersByTimeAsync(240_000); });
    expect(video.getAttribute('src')).toBe('https://signed.example.test/second');
    video.currentTime = 0;
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(37);
    expect(createSignedUrl).toHaveBeenCalledTimes(2);
  });
  it('resumes a playing video after renewal', async () => {
    vi.useFakeTimers();
    createSignedUrl.mockResolvedValueOnce({ data: { signedUrl: 'https://signed.example.test/first' }, error: null })
      .mockResolvedValueOnce({ data: { signedUrl: 'https://signed.example.test/second' }, error: null });
    const { container } = render(<SecureVideo src="storage:videos/user/video.mp4" />);
    await act(async () => {});
    const video = container.querySelector('video')!;
    Object.defineProperty(video, 'paused', { configurable: true, value: false });
    const play = vi.spyOn(video, 'play').mockResolvedValue();
    await act(async () => { await vi.advanceTimersByTimeAsync(240_000); });
    fireEvent.loadedMetadata(video);
    expect(play).toHaveBeenCalledTimes(1);
  });
  it('cancels renewal after unmount', async () => {
    vi.useFakeTimers();
    createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://signed.example.test/first' }, error: null });
    const { unmount } = render(<SecureVideo src="storage:videos/user/video.mp4" />);
    await act(async () => {});
    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(240_000); });
    expect(createSignedUrl).toHaveBeenCalledTimes(1);
  });
  it('clears a previously signed URL if renewal is denied', async () => {
    vi.useFakeTimers();
    createSignedUrl.mockResolvedValueOnce({ data: { signedUrl: 'https://signed.example.test/first' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'denied' } });
    const { container } = render(<SecureVideo src="storage:videos/user/video.mp4" />);
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(240_000); });
    expect(container.querySelector('video')?.getAttribute('src')).toBeNull();
  });
  it('retries a temporary initial network failure without reloading the page', async () => {
    vi.useFakeTimers();
    createSignedUrl.mockResolvedValueOnce({ data: null, error: { name: 'StorageUnknownError' } })
      .mockResolvedValueOnce({ data: { signedUrl: 'https://signed.example.test/recovered' }, error: null });
    const { container } = render(<SecureVideo src="storage:videos/user/video.mp4" />);
    await act(async () => {});
    expect(container.querySelector('video')?.getAttribute('src')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(container.querySelector('video')?.getAttribute('src')).toBe('https://signed.example.test/recovered');
  });
  it('keeps an unexpired URL during a transient renewal error and retries', async () => {
    vi.useFakeTimers();
    createSignedUrl.mockResolvedValueOnce({ data: { signedUrl: 'https://signed.example.test/first' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { name: 'StorageUnknownError' } })
      .mockResolvedValueOnce({ data: { signedUrl: 'https://signed.example.test/recovered' }, error: null });
    const { container } = render(<SecureVideo src="storage:videos/user/video.mp4" />);
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(240_000); });
    expect(container.querySelector('video')?.getAttribute('src')).toBe('https://signed.example.test/first');
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(container.querySelector('video')?.getAttribute('src')).toBe('https://signed.example.test/recovered');
  });
  it('clears an expired URL when a renewal request never completes', async () => {
    vi.useFakeTimers();
    createSignedUrl.mockResolvedValueOnce({ data: { signedUrl: 'https://signed.example.test/first' }, error: null })
      .mockReturnValueOnce(new Promise(() => {}));
    const { container } = render(<SecureVideo src="storage:videos/user/video.mp4" />);
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
    expect(container.querySelector('video')?.getAttribute('src')).toBeNull();
  });
  it('shows an accessible error and lets the viewer retry an unavailable video', async () => {
    createSignedUrl.mockResolvedValueOnce({ data: null, error: { message: 'denied' } })
      .mockResolvedValueOnce({ data: { signedUrl: 'https://signed.example.test/recovered' }, error: null });
    const { container } = render(<SecureVideo controls src="storage:videos/user/video.mp4" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(container.querySelector('video')?.getAttribute('src')).toBe('https://signed.example.test/recovered'));
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('stops automatic retries after a bounded number of network failures', async () => {
    vi.useFakeTimers();
    createSignedUrl.mockResolvedValue({ data: null, error: { name: 'StorageUnknownError' } });
    render(<SecureVideo controls src="storage:videos/user/video.mp4" />);
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(createSignedUrl).toHaveBeenCalledTimes(7);
    expect(screen.getByRole('alert')).toHaveTextContent('Unable to play');
  });
  it('reports browser media decoding failures', async () => {
    createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://signed.example.test/video' }, error: null });
    const { container } = render(<SecureVideo controls src="storage:videos/user/video.mp4" />);
    await waitFor(() => expect(container.querySelector('video')?.getAttribute('src')).toBeTruthy());
    fireEvent.error(container.querySelector('video')!);
    expect(screen.getByRole('alert')).toHaveTextContent('Unable to play');
  });
  it('recognizes only the configured project origin for legacy storage URLs', () => {
    expect(storageVideoPath('https://local.example.test/storage/v1/object/public/videos/user/a.mp4')).toBe('user/a.mp4');
    expect(storageVideoPath('https://other.example.test/storage/v1/object/public/videos/user/a.mp4')).toBeNull();
  });
  it('requests an authorized signed URL for stored poster thumbnail', async () => {
    createSignedUrl.mockImplementation(async (path: string) => {
      if (path === 'user/thumb.jpg') {
        return { data: { signedUrl: 'https://signed.example.test/thumb.jpg' }, error: null };
      }
      return { data: { signedUrl: 'https://signed.example.test/video.mp4' }, error: null };
    });
    const { container } = render(
      <SecureVideo src="storage:videos/user/video.mp4" poster="storage:videos/user/thumb.jpg" />
    );
    await waitFor(() =>
      expect(container.querySelector('video')?.getAttribute('poster')).toBe(
        'https://signed.example.test/thumb.jpg'
      )
    );
    expect(createSignedUrl).toHaveBeenCalledWith('user/thumb.jpg', 300);
  });
  it('passes through external poster URLs without signing', async () => {
    createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://signed.example.test/video' }, error: null });
    const { container } = render(
      <SecureVideo src="storage:videos/user/video.mp4" poster="https://external.cdn/poster.jpg" />
    );
    await waitFor(() => expect(container.querySelector('video')?.getAttribute('poster')).toBe('https://external.cdn/poster.jpg'));
  });
  it('renews signed poster URLs before expiration and re-signs on retry', async () => {
    vi.useFakeTimers();
    let thumbCalls = 0;
    createSignedUrl.mockImplementation(async (path: string) => {
      if (path === 'user/thumb.jpg') {
        thumbCalls++;
        return { data: { signedUrl: `https://signed.example.test/thumb-${thumbCalls}.jpg` }, error: null };
      }
      return { data: { signedUrl: 'https://signed.example.test/video.mp4' }, error: null };
    });

    const { container } = render(
      <SecureVideo src="storage:videos/user/video.mp4" poster="storage:videos/user/thumb.jpg" />
    );
    await act(async () => {});
    expect(container.querySelector('video')?.getAttribute('poster')).toBe('https://signed.example.test/thumb-1.jpg');

    // Advance 4 minutes (240,000ms) to trigger automatic renewal
    await act(async () => {
      await vi.advanceTimersByTimeAsync(240_000);
    });
    expect(container.querySelector('video')?.getAttribute('poster')).toBe('https://signed.example.test/thumb-2.jpg');
    expect(thumbCalls).toBe(2);
  });
  it('leaves poster undefined for videos without thumbnails', async () => {
    createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://signed.example.test/video' }, error: null });
    const { container } = render(<SecureVideo src="storage:videos/user/video.mp4" poster={undefined} />);
    await waitFor(() => expect(container.querySelector('video')?.getAttribute('src')).toBeTruthy());
    expect(container.querySelector('video')?.getAttribute('poster')).toBeNull();
  });
});

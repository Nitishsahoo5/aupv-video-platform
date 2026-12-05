import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { UploadPage } from '@/pages/UploadPage';
import * as videoMetadata from '@/lib/videoMetadata';

const mockUpload = vi.fn();
const mockInsert = vi.fn();
const mockMaybeSingle = vi.fn();
const mockRpc = vi.fn().mockResolvedValue({ data: true, error: null });

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    storage: {
      from: () => ({
        upload: mockUpload,
      }),
    },
    from: () => ({
      insert: (...args: unknown[]) => {
        mockInsert(...args);
        return {
          select: () => ({
            maybeSingle: mockMaybeSingle,
          }),
        };
      },
    }),
  },
}));

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({
    user: { id: 'test-user-id', email: 'creator@test.com' },
  }),
}));

vi.mock('@/lib/router', () => ({
  navigate: vi.fn(),
}));

describe('UploadPage: Automatic Thumbnail & Duration Integration', () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    vi.clearAllMocks();
    mockMaybeSingle.mockResolvedValue({ data: { id: 'new-video-id' }, error: null });
    URL.createObjectURL = vi.fn(() => 'blob:mock-preview-url');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('extracts metadata on video selection and uploads both video and thumbnail', async () => {
    const mockThumbBlob = new Blob(['thumb-data'], { type: 'image/jpeg' });
    vi.spyOn(videoMetadata, 'extractVideoMetadata').mockResolvedValue({
      durationSec: 125,
      thumbnailBlob: mockThumbBlob,
      width: 640,
      height: 360,
    });

    mockUpload.mockResolvedValue({ data: { path: 'uploaded' }, error: null });

    const { container } = render(<UploadPage />);

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const testFile = new File(['fake-video-bytes'], 'my-awesome-vlog.mp4', { type: 'video/mp4' });

    fireEvent.change(fileInput, { target: { files: [testFile] } });

    // Duration badge should render formatted as 2:05
    await waitFor(() => {
      expect(screen.getByText('2:05')).toBeInTheDocument();
    });

    const submitBtn = screen.getByRole('button', { name: /publish video/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      // 2 uploads should occur: 1 for video, 1 for thumbnail
      expect(mockUpload).toHaveBeenCalledTimes(2);
    });

    // Check thumbnail upload arguments
    const thumbUploadCall = mockUpload.mock.calls.find(([path]) => (path as string).endsWith('-thumb.jpg'));
    expect(thumbUploadCall).toBeDefined();
    expect(thumbUploadCall![0]).toMatch(/^test-user-id\/\d+-thumb\.jpg$/);
    expect(thumbUploadCall![1]).toBe(mockThumbBlob);

    // Check database insert contains correct duration_sec and storage reference
    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'test-user-id',
        title: 'my-awesome-vlog',
        duration_sec: 125,
        thumbnail_url: expect.stringMatching(/^storage:videos\/test-user-id\/\d+-thumb\.jpg$/),
      })
    );
  });

  it('proceeds with video upload even if thumbnail upload fails', async () => {
    const mockThumbBlob = new Blob(['thumb-data'], { type: 'image/jpeg' });
    vi.spyOn(videoMetadata, 'extractVideoMetadata').mockResolvedValue({
      durationSec: 45,
      thumbnailBlob: mockThumbBlob,
      width: 640,
      height: 360,
    });

    // Video upload succeeds, thumbnail upload fails
    mockUpload.mockImplementation((path: string) => {
      if (path.endsWith('-thumb.jpg')) {
        return Promise.resolve({ data: null, error: { message: 'Storage quota exceeded' } });
      }
      return Promise.resolve({ data: { path }, error: null });
    });

    const { container } = render(<UploadPage />);

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const testFile = new File(['video-bytes'], 'fallback-test.mp4', { type: 'video/mp4' });

    fireEvent.change(fileInput, { target: { files: [testFile] } });

    await waitFor(() => {
      expect(screen.getByText('0:45')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /publish video/i }));

    // Should successfully insert video with duration_sec = 45 and empty thumbnail_url
    await waitFor(() => {
      expect(mockInsert).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'test-user-id',
          title: 'fallback-test',
          duration_sec: 45,
          thumbnail_url: '',
        })
      );
    });
  });

  it('proceeds with video upload when metadata extraction fails or returns null blob', async () => {
    vi.spyOn(videoMetadata, 'extractVideoMetadata').mockResolvedValue({
      durationSec: 0,
      thumbnailBlob: null,
      width: 0,
      height: 0,
    });

    mockUpload.mockResolvedValue({ data: { path: 'uploaded' }, error: null });

    const { container } = render(<UploadPage />);

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const testFile = new File(['video-bytes'], 'no-thumb.mp4', { type: 'video/mp4' });

    fireEvent.change(fileInput, { target: { files: [testFile] } });

    await waitFor(() => {
      expect(screen.getByDisplayValue('no-thumb')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /publish video/i }));

    await waitFor(() => {
      // Only 1 upload should occur (video file only)
      expect(mockUpload).toHaveBeenCalledTimes(1);
      expect(mockInsert).toHaveBeenCalledWith(
        expect.objectContaining({
          duration_sec: 0,
          thumbnail_url: '',
        })
      );
    });
  });

  it('enqueues uploaded video and thumbnail for orphan cleanup if database publish fails', async () => {
    const mockThumbBlob = new Blob(['thumb-data'], { type: 'image/jpeg' });
    vi.spyOn(videoMetadata, 'extractVideoMetadata').mockResolvedValue({
      durationSec: 30,
      thumbnailBlob: mockThumbBlob,
      width: 640,
      height: 360,
    });

    mockUpload.mockResolvedValue({ data: { path: 'uploaded' }, error: null });
    // Simulate database insert failure (e.g., constraint error, network timeout)
    mockMaybeSingle.mockResolvedValue({ data: null, error: { message: 'Database constraint violation' } });

    const { container } = render(<UploadPage />);
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const testFile = new File(['video-bytes'], 'orphan-test.mp4', { type: 'video/mp4' });

    fireEvent.change(fileInput, { target: { files: [testFile] } });

    await waitFor(() => {
      expect(screen.getByDisplayValue('orphan-test')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /publish video/i }));

    await waitFor(() => {
      expect(screen.getByText(/Failed to save video: Database constraint violation/i)).toBeInTheDocument();
    });

    // Verify both uploaded objects were immediately enqueued for orphan cleanup via aupv_cancel_upload
    expect(mockRpc).toHaveBeenCalledWith('aupv_cancel_upload', expect.objectContaining({
      p_object_name: expect.stringMatching(/^test-user-id\/\d+\.mp4$/),
    }));
    expect(mockRpc).toHaveBeenCalledWith('aupv_cancel_upload', expect.objectContaining({
      p_object_name: expect.stringMatching(/^test-user-id\/\d+-thumb\.jpg$/),
    }));
  });
});

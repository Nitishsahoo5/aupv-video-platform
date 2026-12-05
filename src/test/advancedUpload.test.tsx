import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { UploadPage } from '@/pages/UploadPage';
import * as videoMetadata from '@/lib/videoMetadata';
import {
  MAX_UPLOAD_BYTES,
  validateVideoFile,
  uploadVideoObject,
} from '@/lib/videoUpload';

const mockUpload = vi.fn();
const mockInsert = vi.fn();
const mockMaybeSingle = vi.fn();
const mockRpc = vi.fn().mockResolvedValue({ data: true, error: null });
const mockGetSession = vi.fn();

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => mockGetSession(),
    },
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

describe('Advanced Video Upload Validation & Resilience', () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const originalXHR = globalThis.XMLHttpRequest;

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockMaybeSingle.mockResolvedValue({ data: { id: 'vid-new' }, error: null });
    URL.createObjectURL = vi.fn(() => 'blob:mock-preview-url');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(videoMetadata, 'extractVideoMetadata').mockResolvedValue({
      durationSec: 12,
      thumbnailBlob: null,
      width: 640,
      height: 360,
    });
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    globalThis.XMLHttpRequest = originalXHR;
    vi.restoreAllMocks();
  });

  describe('validateVideoFile', () => {
    it('accepts MP4, WebM, and MOV formats up to 50MB', () => {
      expect(validateVideoFile({ name: 'clip.mp4', size: 1024, type: 'video/mp4' })).toEqual({
        valid: true,
        extension: 'mp4',
        contentType: 'video/mp4',
      });
      expect(validateVideoFile({ name: 'clip.webm', size: 1024, type: 'video/webm' })).toEqual({
        valid: true,
        extension: 'webm',
        contentType: 'video/webm',
      });
      expect(validateVideoFile({ name: 'clip.MOV', size: 1024, type: 'video/quicktime' })).toEqual({
        valid: true,
        extension: 'mov',
        contentType: 'video/quicktime',
      });
      // Exact 50MB boundary allowed
      expect(validateVideoFile({ name: 'max.mp4', size: MAX_UPLOAD_BYTES, type: 'video/mp4' }).valid).toBe(true);
      // Missing browser MIME type falls back to extension
      expect(validateVideoFile({ name: 'iphone.mov', size: 2048, type: '' })).toEqual({
        valid: true,
        extension: 'mov',
        contentType: 'video/quicktime',
      });
    });

    it('rejects empty files, >50MB files, and unsupported or spoofed formats', () => {
      expect(validateVideoFile({ name: 'empty.mp4', size: 0, type: 'video/mp4' }).valid).toBe(false);
      expect(validateVideoFile({ name: 'huge.mp4', size: MAX_UPLOAD_BYTES + 1, type: 'video/mp4' }).valid).toBe(false);
      expect(validateVideoFile({ name: 'photo.png', size: 1024, type: 'image/png' }).valid).toBe(false);
      expect(validateVideoFile({ name: 'doc.pdf', size: 1024, type: 'application/pdf' }).valid).toBe(false);
      expect(validateVideoFile({ name: 'movie.avi', size: 1024, type: 'video/x-msvideo' }).valid).toBe(false);
      expect(validateVideoFile({ name: 'movie.mkv', size: 1024, type: 'video/x-matroska' }).valid).toBe(false);
      expect(validateVideoFile({ name: 'spoof.mp4', size: 1024, type: 'image/png' }).valid).toBe(false);
      expect(validateVideoFile({ name: 'payload.exe', size: 1024, type: 'video/mp4' }).valid).toBe(false);
    });
  });

  describe('uploadVideoObject XHR progress, cancellation, and network errors', () => {
    it('reports real upload progress and supports AbortSignal cancellation', async () => {
      vi.stubEnv('VITE_SUPABASE_URL', 'https://local.example.test');
      vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key');
      mockGetSession.mockResolvedValue({ data: { session: { access_token: 'jwt-token' } } });

      const aborted = vi.fn();
      class MockXHR {
        upload: { onprogress?: (e: ProgressEvent) => void } = {};
        onload?: () => void;
        onerror?: () => void;
        onabort?: () => void;
        status = 200;
        responseText = '{}';
        open = vi.fn();
        setRequestHeader = vi.fn();
        send = vi.fn(() => {
          this.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 } as ProgressEvent);
        });
        abort = vi.fn(() => {
          aborted();
          this.onabort?.();
        });
      }
      globalThis.XMLHttpRequest = MockXHR as unknown as typeof XMLHttpRequest;

      const controller = new AbortController();
      const progressEvents: number[] = [];
      const uploadPromise = uploadVideoObject('user/test.mp4', new Blob(['x']), {
        contentType: 'video/mp4',
        signal: controller.signal,
        onProgress: (p) => progressEvents.push(p.percent),
      });

      await waitFor(() => expect(progressEvents).toContain(50));
      controller.abort();
      const res = await uploadPromise;

      expect(aborted).toHaveBeenCalledTimes(1);
      expect(res.cancelled).toBe(true);
    });
  });

  describe('UploadPage UI flows', () => {
    it('blocks unsupported formats on selection and accepts MOV files', async () => {
      const { container } = render(<UploadPage />);
      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;

      const badFile = new File(['not-a-video'], 'malware.exe', { type: 'application/octet-stream' });
      fireEvent.change(fileInput, { target: { files: [badFile] } });
      expect(screen.getByRole('alert')).toHaveTextContent(/Unsupported format/i);

      const movFile = new File(['mov-bytes'], 'iphone-clip.mov', { type: 'video/quicktime' });
      fireEvent.change(fileInput, { target: { files: [movFile] } });
      await waitFor(() => expect(screen.getByDisplayValue('iphone-clip')).toBeInTheDocument());
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('cancels an in-flight upload cleanly and prevents DB insert', async () => {
      let resolveUpload!: (val: { error: { message: string } | null }) => void;
      mockUpload.mockImplementation(
        () => new Promise((resolve) => { resolveUpload = resolve; })
      );

      const { container } = render(<UploadPage />);
      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      const testFile = new File(['video-bytes'], 'cancel-me.mp4', { type: 'video/mp4' });

      fireEvent.change(fileInput, { target: { files: [testFile] } });
      await waitFor(() => expect(screen.getByDisplayValue('cancel-me')).toBeInTheDocument());

      fireEvent.click(screen.getByRole('button', { name: /publish video/i }));

      const cancelBtn = await screen.findByRole('button', { name: /^Cancel$/i });
      expect(screen.getByLabelText('Remove selected file')).toBeDisabled();

      fireEvent.click(cancelBtn);
      await act(async () => {
        resolveUpload({ error: null });
      });

      expect(await screen.findByRole('alert')).toHaveTextContent('Upload cancelled.');
      expect(mockInsert).not.toHaveBeenCalled();
    });

    it('offers Retry on network failure and succeeds on retry', async () => {
      mockUpload
        .mockResolvedValueOnce({ data: null, error: { message: 'Network error during upload' } })
        .mockResolvedValueOnce({ data: { path: 'ok' }, error: null });

      const { container } = render(<UploadPage />);
      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      const testFile = new File(['video-bytes'], 'flaky.webm', { type: 'video/webm' });

      fireEvent.change(fileInput, { target: { files: [testFile] } });
      await waitFor(() => expect(screen.getByDisplayValue('flaky')).toBeInTheDocument());

      fireEvent.click(screen.getByRole('button', { name: /publish video/i }));

      const retryBtn = await screen.findByRole('button', { name: /retry upload/i });
      expect(screen.getByRole('alert')).toHaveTextContent('Network error during upload');

      fireEvent.click(retryBtn);
      await waitFor(() => expect(screen.getByText(/Upload complete/i)).toBeInTheDocument());
      expect(mockInsert).toHaveBeenCalledTimes(1);
    });

    it('prevents accidental duplicate uploads of the same file in the same session', async () => {
      mockUpload.mockResolvedValue({ data: { path: 'ok' }, error: null });
      const testFile = new File(['same-bytes'], 'dup-test.mp4', { type: 'video/mp4', lastModified: 1700000000000 });

      const first = render(<UploadPage />);
      const input1 = first.container.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(input1, { target: { files: [testFile] } });
      await waitFor(() => expect(screen.getByDisplayValue('dup-test')).toBeInTheDocument());
      fireEvent.click(screen.getByRole('button', { name: /publish video/i }));
      await waitFor(() => expect(screen.getByText(/Upload complete/i)).toBeInTheDocument());
      first.unmount();

      // Re-selecting the exact same file in the same session warns and blocks until allowed
      const second = render(<UploadPage />);
      const input2 = second.container.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(input2, { target: { files: [testFile] } });
      await waitFor(() => expect(screen.getByDisplayValue('dup-test')).toBeInTheDocument());

      fireEvent.click(screen.getByRole('button', { name: /publish video/i }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/already uploaded in this session/i);
      expect(mockUpload).toHaveBeenCalledTimes(1);

      // Checking allow duplicate permits re-upload
      fireEvent.click(screen.getByRole('checkbox'));
      fireEvent.click(screen.getByRole('button', { name: /publish video/i }));
      await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(2));
    });

    it('ignores stale metadata extraction when file is cleared before extraction resolves', async () => {
      let resolveMeta!: (meta: videoMetadata.ExtractedVideoMetadata) => void;
      vi.spyOn(videoMetadata, 'extractVideoMetadata').mockImplementationOnce(
        () => new Promise((resolve) => { resolveMeta = resolve; })
      );

      const { container } = render(<UploadPage />);
      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      const testFile = new File(['video-bytes'], 'slow-meta.mp4', { type: 'video/mp4' });

      fireEvent.change(fileInput, { target: { files: [testFile] } });
      await waitFor(() => expect(screen.getByDisplayValue('slow-meta')).toBeInTheDocument());

      fireEvent.click(screen.getByLabelText('Remove selected file'));
      await act(async () => {
        resolveMeta({
          durationSec: 99,
          thumbnailBlob: new Blob(['late'], { type: 'image/jpeg' }),
          width: 640,
          height: 360,
        });
      });

      // File should stay cleared and late duration badge should not appear
      expect(screen.queryByText('1:39')).toBeNull();
    });
  });
});

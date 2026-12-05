import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  sanitizeDuration,
  getThumbnailStoragePath,
  extractVideoMetadata,
} from '@/lib/videoMetadata';
import { formatDuration } from '@/lib/ui';
import { resolveMediaUrl } from '@/lib/videoStorage';

describe('FEATURE 2: Duration Detection & Formatting', () => {
  describe('sanitizeDuration', () => {
    it('returns exact integer for positive numbers', () => {
      expect(sanitizeDuration(15)).toBe(15);
      expect(sanitizeDuration(120)).toBe(120);
      expect(sanitizeDuration(3600)).toBe(3600);
    });

    it('rounds decimal seconds to the nearest integer', () => {
      expect(sanitizeDuration(14.2)).toBe(14);
      expect(sanitizeDuration(14.8)).toBe(15);
      expect(sanitizeDuration(0.4)).toBe(0);
      expect(sanitizeDuration(0.6)).toBe(1);
    });

    it('parses valid numeric strings', () => {
      expect(sanitizeDuration('45')).toBe(45);
      expect(sanitizeDuration('120.4')).toBe(120);
    });

    it('returns 0 for zero or negative values', () => {
      expect(sanitizeDuration(0)).toBe(0);
      expect(sanitizeDuration(-1)).toBe(0);
      expect(sanitizeDuration(-999)).toBe(0);
    });

    it('safely handles non-finite or invalid inputs', () => {
      expect(sanitizeDuration(NaN)).toBe(0);
      expect(sanitizeDuration(Infinity)).toBe(0);
      expect(sanitizeDuration(-Infinity)).toBe(0);
      expect(sanitizeDuration(null)).toBe(0);
      expect(sanitizeDuration(undefined)).toBe(0);
      expect(sanitizeDuration('invalid-string')).toBe(0);
      expect(sanitizeDuration({})).toBe(0);
    });

    it('caps excessively large durations at 7 days (604,800 seconds)', () => {
      expect(sanitizeDuration(1_000_000)).toBe(604800);
      expect(sanitizeDuration(604800)).toBe(604800);
      expect(sanitizeDuration(604799)).toBe(604799);
    });
  });

  describe('formatDuration', () => {
    it('returns 0:00 for zero, negative, or invalid durations', () => {
      expect(formatDuration(0)).toBe('0:00');
      expect(formatDuration(-10)).toBe('0:00');
      expect(formatDuration(NaN)).toBe('0:00');
      expect(formatDuration(Infinity)).toBe('0:00');
      expect(formatDuration(-Infinity)).toBe('0:00');
      expect(formatDuration(null as unknown as number)).toBe('0:00');
      expect(formatDuration(undefined as unknown as number)).toBe('0:00');
    });

    it('formats durations under 1 minute as 0:SS', () => {
      expect(formatDuration(5)).toBe('0:05');
      expect(formatDuration(9)).toBe('0:09');
      expect(formatDuration(45)).toBe('0:45');
      expect(formatDuration(59)).toBe('0:59');
    });

    it('formats durations under 1 hour as MM:SS', () => {
      expect(formatDuration(60)).toBe('1:00');
      expect(formatDuration(65)).toBe('1:05');
      expect(formatDuration(125)).toBe('2:05');
      expect(formatDuration(612)).toBe('10:12');
      expect(formatDuration(3599)).toBe('59:59');
    });

    it('formats durations 1 hour or greater as HH:MM:SS', () => {
      expect(formatDuration(3600)).toBe('1:00:00');
      expect(formatDuration(3661)).toBe('1:01:01');
      expect(formatDuration(7325)).toBe('2:02:05');
      expect(formatDuration(36000)).toBe('10:00:00');
      expect(formatDuration(86400)).toBe('24:00:00');
    });

    it('floors fractional seconds without visual glitches', () => {
      expect(formatDuration(65.9)).toBe('1:05');
      expect(formatDuration(3661.2)).toBe('1:01:01');
    });
  });
});

describe('FEATURE 1: Automatic Video Thumbnail & Storage Path', () => {
  it('generates an authorized thumbnail storage path under user directory', () => {
    const path = getThumbnailStoragePath('user-123', 1700000000000);
    expect(path).toBe('user-123/1700000000000-thumb.jpg');
    expect(path.startsWith('user-123/')).toBe(true);
    expect(path.endsWith('-thumb.jpg')).toBe(true);
  });

  describe('extractVideoMetadata', () => {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;

    beforeEach(() => {
      URL.createObjectURL = vi.fn(() => 'blob:mock-video-url');
      URL.revokeObjectURL = vi.fn();
    });

    afterEach(() => {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      vi.restoreAllMocks();
    });

    it('extracts duration and captures a thumbnail frame on normal video', async () => {
      const mockBlob = new Blob(['mock-thumb'], { type: 'image/jpeg' });
      const drawImageSpy = vi.fn();

      // Mock canvas getContext and toBlob
      const originalCreateElement = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
        if (tagName === 'canvas') {
          const canvas = originalCreateElement('canvas');
          canvas.getContext = vi.fn().mockReturnValue({
            drawImage: drawImageSpy,
          }) as unknown as typeof canvas.getContext;
          canvas.toBlob = vi.fn((cb: (b: Blob | null) => void) => {
            cb(mockBlob);
          });
          return canvas;
        }
        if (tagName === 'video') {
          const video = originalCreateElement('video');
          // Emulate HTML5 video event sequence
          setTimeout(() => {
            Object.defineProperty(video, 'duration', { value: 45.2, configurable: true });
            Object.defineProperty(video, 'videoWidth', { value: 1280, configurable: true });
            Object.defineProperty(video, 'videoHeight', { value: 720, configurable: true });
            video.dispatchEvent(new Event('loadedmetadata'));

            // When currentTime is set, trigger seeked
            setTimeout(() => {
              video.dispatchEvent(new Event('seeked'));
            }, 10);
          }, 10);
          return video;
        }
        return originalCreateElement(tagName);
      });

      const file = new File(['fake-video-content'], 'test.mp4', { type: 'video/mp4' });
      const meta = await extractVideoMetadata(file);

      expect(meta.durationSec).toBe(45);
      expect(meta.thumbnailBlob).toBe(mockBlob);
      expect(meta.width).toBe(640);
      expect(meta.height).toBe(360);
      expect(drawImageSpy).toHaveBeenCalled();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-video-url');
    });

    it('handles short videos (< 1s) by seeking proportionally', async () => {
      const mockBlob = new Blob(['mock-thumb-short'], { type: 'image/jpeg' });
      let seekTarget = 0;

      const originalCreateElement = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
        if (tagName === 'canvas') {
          const canvas = originalCreateElement('canvas');
          canvas.getContext = vi.fn().mockReturnValue({
            drawImage: vi.fn(),
          }) as unknown as typeof canvas.getContext;
          canvas.toBlob = vi.fn((cb: (b: Blob | null) => void) => {
            cb(mockBlob);
          });
          return canvas;
        }
        if (tagName === 'video') {
          const video = originalCreateElement('video');
          Object.defineProperty(video, 'currentTime', {
            set(val: number) {
              seekTarget = val;
            },
            get() {
              return seekTarget;
            },
          });
          setTimeout(() => {
            Object.defineProperty(video, 'duration', { value: 0.6, configurable: true });
            Object.defineProperty(video, 'videoWidth', { value: 640, configurable: true });
            Object.defineProperty(video, 'videoHeight', { value: 360, configurable: true });
            video.dispatchEvent(new Event('loadedmetadata'));
            setTimeout(() => {
              video.dispatchEvent(new Event('seeked'));
            }, 10);
          }, 10);
          return video;
        }
        return originalCreateElement(tagName);
      });

      const file = new File(['short-video'], 'clip.webm', { type: 'video/webm' });
      const meta = await extractVideoMetadata(file);

      expect(meta.durationSec).toBe(1); // 0.6s rounds to 1s
      expect(meta.thumbnailBlob).toBe(mockBlob);
      // For 0.6s duration, seekTarget should be duration/2 = 0.3s (not 1.0s)
      expect(seekTarget).toBeCloseTo(0.3, 2);
    });

    it('handles video load or codec error gracefully without throwing', async () => {
      const originalCreateElement = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
        if (tagName === 'video') {
          const video = originalCreateElement('video');
          setTimeout(() => {
            video.dispatchEvent(new Event('error'));
          }, 10);
          return video;
        }
        return originalCreateElement(tagName);
      });

      const file = new File(['bad-data'], 'corrupt.mp4', { type: 'video/mp4' });
      const meta = await extractVideoMetadata(file);

      expect(meta.durationSec).toBe(0);
      expect(meta.thumbnailBlob).toBeNull();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-video-url');
    });

    it('falls back gracefully on timeout when metadata does not fire', async () => {
      const originalCreateElement = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
        if (tagName === 'video') {
          // Never dispatches events
          return originalCreateElement('video');
        }
        return originalCreateElement(tagName);
      });

      const file = new File(['stalled-video'], 'stalled.mp4', { type: 'video/mp4' });
      const meta = await extractVideoMetadata(file, { timeoutMs: 50 });

      expect(meta.durationSec).toBe(0);
      expect(meta.thumbnailBlob).toBeNull();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-video-url');
    });
  });
});

describe('Media URL Resolution', () => {
  it('returns raw URL directly for HTTP/HTTPS public resources', async () => {
    const url = 'https://cdn.example.com/images/thumb.jpg';
    const resolved = await resolveMediaUrl(url);
    expect(resolved).toBe(url);
  });

  it('returns null for empty or null inputs', async () => {
    expect(await resolveMediaUrl('')).toBeNull();
    expect(await resolveMediaUrl(null as unknown as string)).toBeNull();
  });
});

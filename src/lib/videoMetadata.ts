/**
 * Automatic Video Metadata Extraction & Duration Formatting
 *
 * Provides safe HTML5 video metadata inspection, canvas frame capture
 * for automatic video thumbnails, and sanitized duration calculation.
 */

export interface ExtractedVideoMetadata {
  durationSec: number;
  thumbnailBlob: Blob | null;
  width: number;
  height: number;
}

export interface ExtractVideoMetadataOptions {
  /** Timeout in milliseconds before falling back (default: 5000ms) */
  timeoutMs?: number;
  /** Maximum thumbnail dimension in pixels (default: 640px) */
  maxWidth?: number;
  /** JPEG compression quality between 0.1 and 1.0 (default: 0.8) */
  quality?: number;
  /** Target frame offset in seconds for normal-length videos (default: 1.0s) */
  preferredSeekSec?: number;
}

/**
 * Sanitizes and validates video duration into a non-negative integer.
 * Handles NaN, Infinity, negative values, non-numbers, and caps at 7 days.
 */
export function sanitizeDuration(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(num) || num <= 0) {
    return 0;
  }
  const rounded = Math.round(num);
  // Cap at 7 days (604,800 seconds) to guard against corrupted container metadata
  return Math.min(Math.max(0, rounded), 604800);
}

/**
 * Generates an authorized storage path for video thumbnails.
 * Stored in the private 'videos' bucket under the user's folder.
 */
export function getThumbnailStoragePath(userId: string, timestamp = Date.now()): string {
  return `${userId}/${timestamp}-thumb.jpg`;
}

/**
 * Extracts metadata (duration and first/representative frame thumbnail)
 * from a user-selected video File or Blob using an offscreen HTML5 <video>
 * and <canvas>.
 *
 * Resilient against:
 * - Unsupported codecs / decode errors (resolves with durationSec and null blob)
 * - Timeouts (resolves gracefully after timeoutMs without throwing)
 * - Short videos (seeks to rawDuration / 2 if < 1s)
 * - Headless / non-DOM environments (returns safe defaults)
 *
 * Never throws or blocks video upload if thumbnail extraction fails.
 */
export function extractVideoMetadata(
  file: File | Blob,
  options: ExtractVideoMetadataOptions = {}
): Promise<ExtractedVideoMetadata> {
  const {
    timeoutMs = 5000,
    maxWidth = 640,
    quality = 0.8,
    preferredSeekSec = 1.0,
  } = options;

  // Non-browser or SSR guard
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return Promise.resolve({
      durationSec: 0,
      thumbnailBlob: null,
      width: 0,
      height: 0,
    });
  }

  return new Promise<ExtractedVideoMetadata>((resolve) => {
    let objectUrl = '';
    try {
      objectUrl = URL.createObjectURL(file);
    } catch {
      resolve({ durationSec: 0, thumbnailBlob: null, width: 0, height: 0 });
      return;
    }

    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    let durationSec = 0;
    let cleanedUp = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (timer) clearTimeout(timer);
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      try {
        const isJSDOM = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
        if (!isJSDOM) {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } else {
          video.removeAttribute('src');
        }
      } catch {
        // ignore
      }
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore
      }
    };

    const captureFrame = () => {
      try {
        const videoWidth = video.videoWidth || 640;
        const videoHeight = video.videoHeight || 360;
        const scale = Math.min(1, maxWidth / videoWidth);
        const targetWidth = Math.max(1, Math.round(videoWidth * scale));
        const targetHeight = Math.max(1, Math.round(videoHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup();
          resolve({ durationSec, thumbnailBlob: null, width: targetWidth, height: targetHeight });
          return;
        }

        ctx.drawImage(video, 0, 0, targetWidth, targetHeight);

        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob(
            (blob) => {
              cleanup();
              resolve({
                durationSec,
                thumbnailBlob: blob,
                width: targetWidth,
                height: targetHeight,
              });
            },
            'image/jpeg',
            quality
          );
        } else {
          cleanup();
          resolve({ durationSec, thumbnailBlob: null, width: targetWidth, height: targetHeight });
        }
      } catch (err) {
        console.warn('Frame capture failed:', err);
        cleanup();
        resolve({ durationSec, thumbnailBlob: null, width: 0, height: 0 });
      }
    };

    const onLoadedMetadata = () => {
      const rawDuration = video.duration;
      durationSec = sanitizeDuration(rawDuration);

      // Prefer ~1s into the video, or earlier (rawDuration / 2) for short videos
      let seekTarget = 0.1;
      if (Number.isFinite(rawDuration) && rawDuration > 0) {
        seekTarget = Math.min(preferredSeekSec, Math.max(0.05, rawDuration / 2));
      }

      try {
        video.currentTime = seekTarget;
      } catch {
        // If seeking fails immediately, capture whatever is available
        captureFrame();
      }
    };

    const onSeeked = () => {
      captureFrame();
    };

    const onError = () => {
      cleanup();
      resolve({ durationSec, thumbnailBlob: null, width: 0, height: 0 });
    };

    // Timeout guard to prevent hanging if media events never fire
    timer = setTimeout(() => {
      cleanup();
      resolve({ durationSec, thumbnailBlob: null, width: 0, height: 0 });
    }, timeoutMs);

    video.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.src = objectUrl;
  });
}

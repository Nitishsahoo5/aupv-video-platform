import { supabase } from '@/lib/supabase';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50MB free-tier-friendly limit

export type SupportedVideoExtension = 'mp4' | 'webm' | 'mov';

const MIME_TO_EXT: Record<string, SupportedVideoExtension> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

const EXT_TO_MIME: Record<SupportedVideoExtension, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

export type VideoValidationResult =
  | { valid: true; extension: SupportedVideoExtension; contentType: string }
  | { valid: false; error: string };

/**
 * Validates selected video file format (MP4, WebM, MOV) and size (1 byte to 50MB).
 */
export function validateVideoFile(
  file: Pick<File, 'name' | 'size' | 'type'>
): VideoValidationResult {
  const nameParts = file.name.split('.');
  const rawExt = nameParts.length > 1 ? nameParts.pop()!.toLowerCase().trim() : '';
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();

  const extAllowed = rawExt === 'mp4' || rawExt === 'webm' || rawExt === 'mov';
  const mimeExt = MIME_TO_EXT[mime];

  if (mime && !mimeExt) {
    return {
      valid: false,
      error: 'Unsupported format. Please choose an MP4, WebM, or MOV video file.',
    };
  }

  if (rawExt && !extAllowed) {
    return {
      valid: false,
      error: 'Unsupported file extension. Please choose an MP4, WebM, or MOV video file.',
    };
  }

  if (!mimeExt && !extAllowed) {
    return {
      valid: false,
      error: 'Unsupported format. Please choose an MP4, WebM, or MOV video file.',
    };
  }

  if (file.size <= 0) {
    return {
      valid: false,
      error: 'Selected video file is empty.',
    };
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return {
      valid: false,
      error: `File is too large. Max ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)}MB on the free tier.`,
    };
  }

  const extension: SupportedVideoExtension =
    (extAllowed ? (rawExt as SupportedVideoExtension) : undefined) ?? mimeExt ?? 'mp4';
  const contentType = mimeExt ? mime : EXT_TO_MIME[extension];

  return { valid: true, extension, contentType };
}

export function getFileFingerprint(
  file: Pick<File, 'name' | 'size' | 'lastModified' | 'type'>
): string {
  return `${file.name}:${file.size}:${file.lastModified}:${file.type}`;
}

const RECENT_UPLOADS_KEY = 'aupv_recent_uploads';
const memoryRecentUploads = new Set<string>();

function readRecentUploads(): Set<string> {
  try {
    const raw = sessionStorage.getItem(RECENT_UPLOADS_KEY);
    if (!raw) return new Set(memoryRecentUploads);
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed) : new Set(memoryRecentUploads);
  } catch {
    return new Set(memoryRecentUploads);
  }
}

export function hasRecentUploadFingerprint(fingerprint: string): boolean {
  return readRecentUploads().has(fingerprint);
}

export function recordRecentUploadFingerprint(fingerprint: string): void {
  memoryRecentUploads.add(fingerprint);
  try {
    const set = readRecentUploads();
    set.add(fingerprint);
    const bounded = Array.from(set).slice(-25);
    sessionStorage.setItem(RECENT_UPLOADS_KEY, JSON.stringify(bounded));
  } catch {
    // ignore sessionStorage failures
  }
}

export interface UploadProgressEvent {
  loaded: number;
  total: number;
  percent: number;
}

export interface UploadObjectOptions {
  contentType: string;
  signal?: AbortSignal;
  onProgress?: (progress: UploadProgressEvent) => void;
}

export interface UploadObjectResult {
  error: string | null;
  cancelled?: boolean;
}

function encodeStoragePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

/**
 * Uploads a file to Supabase Storage 'videos' bucket with real byte-level
 * progress and cancellation support when an authenticated session is active,
 * falling back to supabase-js upload when running under mocked clients.
 */
export async function uploadVideoObject(
  path: string,
  file: Blob,
  options: UploadObjectOptions
): Promise<UploadObjectResult> {
  const { contentType, signal, onProgress } = options;
  if (signal?.aborted) {
    return { error: 'Upload cancelled.', cancelled: true };
  }

  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anonKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined;

  let accessToken: string | undefined;
  try {
    const authClient = (supabase as unknown as {
      auth?: { getSession?: () => Promise<{ data?: { session?: { access_token?: string } | null } }> };
    }).auth;
    if (typeof authClient?.getSession === 'function') {
      const { data } = await authClient.getSession();
      accessToken = data?.session?.access_token;
    }
  } catch {
    accessToken = undefined;
  }

  if (
    typeof XMLHttpRequest !== 'undefined' &&
    supabaseUrl &&
    anonKey &&
    accessToken
  ) {
    return new Promise<UploadObjectResult>((resolve) => {
      const xhr = new XMLHttpRequest();
      let settled = false;
      const finish = (res: UploadObjectResult) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        resolve(res);
      };

      const onAbort = () => {
        try {
          xhr.abort();
        } catch {
          // ignore
        }
        finish({ error: 'Upload cancelled.', cancelled: true });
      };

      signal?.addEventListener('abort', onAbort, { once: true });

      const cleanBase = supabaseUrl.replace(/\/+$/, '');
      xhr.open('POST', `${cleanBase}/storage/v1/object/videos/${encodeStoragePath(path)}`, true);
      xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
      xhr.setRequestHeader('apikey', anonKey);
      xhr.setRequestHeader('x-upsert', 'false');
      xhr.setRequestHeader('cache-control', '3600');
      xhr.setRequestHeader('Content-Type', contentType);

      if (xhr.upload) {
        xhr.upload.onprogress = (ev: ProgressEvent) => {
          const total = ev.lengthComputable && ev.total > 0 ? ev.total : file.size || 1;
          const percent = Math.min(100, Math.max(0, Math.round((ev.loaded / total) * 100)));
          onProgress?.({ loaded: ev.loaded, total, percent });
        };
      }

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress?.({ loaded: file.size, total: file.size || 1, percent: 100 });
          finish({ error: null });
          return;
        }
        let message = `Storage upload failed (${xhr.status})`;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed?.message) message = parsed.message;
          else if (parsed?.error) message = parsed.error;
        } catch {
          // ignore JSON parse failure
        }
        finish({ error: message });
      };

      xhr.onerror = () => {
        finish({ error: 'Network error during upload. Please check your connection and retry.' });
      };
      xhr.ontimeout = () => {
        finish({ error: 'Upload timed out. Please retry.' });
      };
      xhr.onabort = () => {
        finish({ error: 'Upload cancelled.', cancelled: true });
      };

      xhr.send(file);
    });
  }

  // Fallback for mocked Supabase environments / unit tests
  const { error } = await supabase.storage.from('videos').upload(path, file, {
    cacheControl: '3600',
    upsert: false,
    contentType,
  });
  if (signal?.aborted) {
    return { error: 'Upload cancelled.', cancelled: true };
  }
  if (error) {
    return { error: error.message };
  }
  onProgress?.({ loaded: file.size, total: file.size || 1, percent: 100 });
  return { error: null };
}

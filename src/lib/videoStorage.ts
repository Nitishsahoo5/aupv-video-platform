import { supabase } from '@/lib/supabase';

export const marker = 'storage:videos/';
const publicPath = '/storage/v1/object/public/videos/';

export function isSafeMediaUrl(src: string): boolean {
  if (!src) return false;
  if (src.startsWith(marker)) return storageVideoPath(src) !== null;
  try {
    const url = new URL(src);
    if (url.protocol === 'https:') return true;
    if (url.protocol === 'http:') {
      const host = url.hostname.toLowerCase();
      if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return true;
      const configured = import.meta.env.VITE_SUPABASE_URL as string | undefined;
      if (configured && url.origin === new URL(configured).origin) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function storageVideoPath(src: string): string | null {
  if (!src) return null;
  if (src.startsWith(marker)) {
    const path = src.slice(marker.length);
    if (!path || path.includes('..') || path.includes('\\')) return null;
    return path;
  }
  try {
    const url = new URL(src);
    const origin = new URL(import.meta.env.VITE_SUPABASE_URL).origin;
    if (url.origin !== origin || !url.pathname.startsWith(publicPath)) return null;
    const decoded = decodeURIComponent(url.pathname.slice(publicPath.length));
    if (!decoded || decoded.includes('..') || decoded.includes('\\')) return null;
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Resolves a stored media reference (or HTTP URL) into a playable/viewable signed URL.
 * Returns null if the reference is invalid, unsafe, or signing is denied.
 */
export async function resolveMediaUrl(src: string, expiresIn = 3600): Promise<string | null> {
  if (!src || !isSafeMediaUrl(src)) return null;
  const path = storageVideoPath(src);
  if (!path) {
    if (!src.startsWith(marker)) return src;
    return null;
  }
  try {
    const { data, error } = await supabase.storage.from('videos').createSignedUrl(path, expiresIn);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  } catch {
    return null;
  }
}

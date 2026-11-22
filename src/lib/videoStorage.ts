export const marker = 'storage:videos/';
const publicPath = '/storage/v1/object/public/videos/';

export function storageVideoPath(src: string): string | null {
  if (src.startsWith(marker)) return src.slice(marker.length) || null;
  try {
    const url = new URL(src);
    const origin = new URL(import.meta.env.VITE_SUPABASE_URL).origin;
    if (url.origin !== origin || !url.pathname.startsWith(publicPath)) return null;
    return decodeURIComponent(url.pathname.slice(publicPath.length)) || null;
  } catch { return null; }
}

import { useEffect, useState, type ReactNode } from 'react';
import { isSafeMediaUrl, marker, resolveMediaUrl, storageVideoPath } from '@/lib/videoStorage';

interface SecureThumbnailProps {
  src?: string | null;
  alt: string;
  className?: string;
  fallback?: ReactNode;
}

function syncThumbnailUrl(src?: string | null): string | null {
  if (!src || !isSafeMediaUrl(src)) return null;
  if (!src.startsWith(marker) && !storageVideoPath(src)) return src;
  return null;
}

/**
 * Renders a video thumbnail from either a safe HTTP(S) URL or a private
 * `storage:videos/...` reference resolved via a signed URL.
 */
export function SecureThumbnail({ src, alt, className = '', fallback = null }: SecureThumbnailProps) {
  const [resolved, setResolved] = useState<string | null>(() => syncThumbnailUrl(src));
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    let active = true;
    setErrored(false);
    if (!src || !isSafeMediaUrl(src)) {
      setResolved(null);
      return;
    }

    const syncUrl = syncThumbnailUrl(src);
    if (syncUrl) {
      setResolved(syncUrl);
      return;
    }

    setResolved(null);
    void resolveMediaUrl(src, 300).then((url) => {
      if (active) setResolved(url);
    });

    return () => {
      active = false;
    };
  }, [src]);

  if (!resolved || errored) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={resolved}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={className}
      onError={() => setErrored(true)}
    />
  );
}

import { useEffect, useRef, useState } from 'react';
import { SecureVideo } from '@/components/SecureVideo';
import { SecureThumbnail } from '@/components/SecureThumbnail';
import { navigate } from '@/lib/router';
import { formatCount, formatDuration, timeAgo } from '@/lib/ui';
import type { VideoWithProfile } from '@/lib/supabase';
import { Play } from 'lucide-react';

export function CompactVideoCard({ video }: { video: VideoWithProfile }) {
  const [inView, setInView] = useState(() => typeof IntersectionObserver === 'undefined');
  const cardRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (inView || video.thumbnail_url || typeof IntersectionObserver === 'undefined') return;
    const node = cardRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [inView, video.thumbnail_url]);

  return (
    <button
      ref={cardRef}
      onClick={() => navigate({ name: 'watch', id: video.id })}
      className="group flex w-full text-left gap-3 rounded-xl p-1.5 transition-all hover:bg-white/5 active:scale-[0.99]"
      aria-label={`Watch ${video.title}`}
    >
      {/* 16:9 Thumbnail preview */}
      <div className="relative aspect-video w-36 sm:w-40 shrink-0 overflow-hidden rounded-lg bg-black">
        {video.thumbnail_url ? (
          <SecureThumbnail
            src={video.thumbnail_url}
            alt={video.title}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            fallback={<div className="h-full w-full bg-slate-900" />}
          />
        ) : inView ? (
          <SecureVideo
            src={video.video_url}
            muted
            loop
            playsInline
            preload="metadata"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="h-full w-full bg-slate-900" />
        )}
        <div className="absolute inset-0 bg-black/20 opacity-0 transition-opacity group-hover:opacity-100 flex items-center justify-center">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20 backdrop-blur-sm">
            <Play className="h-4 w-4 text-white" fill="white" />
          </div>
        </div>
        {video.duration_sec > 0 && (
          <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 py-0.5 text-[10px] font-medium text-white">
            {formatDuration(video.duration_sec)}
          </span>
        )}
      </div>

      {/* Details */}
      <div className="min-w-0 flex-1 py-0.5">
        <h4 className="line-clamp-2 text-xs sm:text-sm font-semibold leading-snug text-white group-hover:text-amber-400 transition-colors">
          {video.title}
        </h4>
        <p className="mt-1 truncate text-xs text-slate-400">
          {video.profile?.display_name ?? 'Unknown creator'}
        </p>
        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
          <span>{formatCount(video.view_count)} views</span>
          <span>•</span>
          <span>{timeAgo(video.created_at)}</span>
        </div>
      </div>
    </button>
  );
}

export function CompactVideoCardSkeleton() {
  return (
    <div className="flex w-full gap-3 rounded-xl p-1.5">
      <div className="aspect-video w-36 sm:w-40 shrink-0 rounded-lg bg-white/5 aupv-shimmer relative overflow-hidden" />
      <div className="min-w-0 flex-1 space-y-2 py-1">
        <div className="h-3 w-5/6 rounded bg-white/5" />
        <div className="h-2.5 w-1/2 rounded bg-white/5" />
        <div className="h-2 w-1/3 rounded bg-white/5" />
      </div>
    </div>
  );
}

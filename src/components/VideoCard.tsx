import { useState, useEffect, useRef } from 'react';
import { SecureVideo } from '@/components/SecureVideo';
import { SecureThumbnail } from '@/components/SecureThumbnail';
import { Zap, Eye, Play, Clock, Check } from 'lucide-react';
import { navigate } from '@/lib/router';
import { Avatar, formatCount, formatDuration } from '@/lib/ui';
import type { VideoWithProfile } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { isWatchLater, toggleWatchLater } from '@/lib/watchLater';

export function VideoCard({ video }: { video: VideoWithProfile }) {
  const { user } = useAuth();
  const [savedLater, setSavedLater] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [hoverPreview, setHoverPreview] = useState(false);
  const [inView, setInView] = useState(() => typeof IntersectionObserver === 'undefined');
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    void isWatchLater(video.id, user).then((saved) => {
      if (active) setSavedLater(saved);
    });

    const handleWatchLaterChange = (e: Event) => {
      const customEvent = e as CustomEvent<{ videoId: string; saved: boolean }>;
      if (customEvent.detail && customEvent.detail.videoId === video.id) {
        setSavedLater(customEvent.detail.saved);
      }
    };

    window.addEventListener('aupv_watch_later_change', handleWatchLaterChange);
    return () => {
      active = false;
      window.removeEventListener('aupv_watch_later_change', handleWatchLaterChange);
    };
  }, [video.id, user]);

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

  const handleWatchLater = async (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const nextState = await toggleWatchLater(video.id, user);
    setSavedLater(nextState);
    if (nextState) {
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 1500);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      navigate({ name: 'watch', id: video.id });
    }
  };

  const hasThumb = Boolean(video.thumbnail_url);

  return (
    <div
      ref={cardRef}
      role="link"
      tabIndex={0}
      onClick={() => navigate({ name: 'watch', id: video.id })}
      onKeyDown={handleKeyDown}
      onMouseEnter={() => setHoverPreview(true)}
      onMouseLeave={() => setHoverPreview(false)}
      className="group flex flex-col text-left rounded-2xl overflow-hidden bg-[#14141c] border border-white/5 hover:border-white/15 transition-all hover:-translate-y-0.5 hover:shadow-2xl hover:shadow-black/40 cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-400/50"
      aria-label={`Watch ${video.title}`}
    >
      <div className="relative aspect-video bg-black overflow-hidden">
        {hasThumb ? (
          <>
            <SecureThumbnail
              src={video.thumbnail_url}
              alt={video.title}
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
              fallback={<div className="h-full w-full bg-slate-900" />}
            />
            {hoverPreview && (
              <SecureVideo
                src={video.video_url}
                poster={video.thumbnail_url || undefined}
                autoPlay
                muted
                loop
                playsInline
                preload="metadata"
                className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
              />
            )}
          </>
        ) : inView ? (
          <SecureVideo
            src={video.video_url}
            muted
            loop
            playsInline
            preload="metadata"
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
            onMouseEnter={(e) => e.currentTarget.play().catch(() => {})}
            onMouseLeave={(e) => {
              e.currentTarget.pause();
              e.currentTarget.currentTime = 0;
            }}
          />
        ) : (
          <div className="h-full w-full bg-slate-900" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 backdrop-blur-md">
            <Play className="h-5 w-5 text-white" fill="white" />
          </div>
        </div>

        {/* Quick Watch Later button */}
        <button
          type="button"
          onClick={handleWatchLater}
          title={savedLater ? 'Remove from Watch Later' : 'Watch Later'}
          aria-label={savedLater ? 'Remove from Watch Later' : 'Watch Later'}
          className={`absolute top-2 right-2 z-10 flex min-h-8 min-w-8 items-center justify-center rounded-lg backdrop-blur-md transition-all ${
            savedLater
              ? 'bg-amber-400 text-black shadow-lg shadow-amber-400/20'
              : 'bg-black/70 text-white hover:bg-amber-400 hover:text-black opacity-90 sm:opacity-0 sm:group-hover:opacity-100'
          }`}
        >
          {justSaved ? (
            <Check className="h-4 w-4" />
          ) : (
            <Clock className="h-4 w-4" fill={savedLater ? 'currentColor' : 'none'} />
          )}
        </button>

        {video.is_quickclip && (
          <span className="absolute top-2 left-2 rounded-md bg-amber-400 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-black">
            QuickClip
          </span>
        )}
        {video.duration_sec > 0 && (
          <span className="absolute bottom-2 right-2 rounded bg-black/75 px-1.5 py-0.5 text-[11px] font-medium text-white">
            {formatDuration(video.duration_sec)}
          </span>
        )}
      </div>

      <div className="flex gap-3 p-3">
        {video.profile && (
          <Avatar profile={video.profile} size={36} className="mt-0.5 shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-white group-hover:text-amber-400 transition-colors">
            {video.title}
          </h3>
          <p className="mt-1 truncate text-xs text-slate-400">
            {video.profile?.display_name ?? 'Unknown creator'}
          </p>
          <div className="mt-1 flex items-center gap-3 text-xs text-slate-500">
            <span className="flex items-center gap-1">
              <Eye className="h-3 w-3" /> {formatCount(video.view_count)}
            </span>
            <span className="flex items-center gap-1 text-amber-400">
              <Zap className="h-3 w-3" fill="currentColor" /> {formatCount(video.boost_count)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function VideoCardSkeleton() {
  return (
    <div className="rounded-2xl overflow-hidden bg-[#14141c] border border-white/5">
      <div className="aspect-video bg-white/5 aupv-shimmer relative overflow-hidden" />
      <div className="flex gap-3 p-3">
        <div className="h-9 w-9 rounded-full bg-white/5" />
        <div className="flex-1 space-y-2">
          <div className="h-3 w-3/4 rounded bg-white/5" />
          <div className="h-2.5 w-1/2 rounded bg-white/5" />
        </div>
      </div>
    </div>
  );
}

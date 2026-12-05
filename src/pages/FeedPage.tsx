import { useEffect, useState, useRef, useCallback } from 'react';
import { Flame, Sparkles, Zap, Clock, X, Play } from 'lucide-react';
import { supabase, type VideoWithProfile } from '@/lib/supabase';
import { VideoCard, VideoCardSkeleton } from '@/components/VideoCard';
import { SecureThumbnail } from '@/components/SecureThumbnail';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import { formatDuration } from '@/lib/ui';
import {
  getContinueWatchingList,
  removeContinueWatching,
  type WatchProgressRecord,
} from '@/lib/watchProgress';

type Tab = 'latest' | 'trending';
const PAGE_SIZE = 12;

export function FeedPage({ initialTab = 'latest' }: { initialTab?: Tab }) {
  const { user } = useAuth();
  const [videos, setVideos] = useState<VideoWithProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [continueWatching, setContinueWatching] = useState<WatchProgressRecord[]>([]);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadingRef = useRef(false);
  const videosRef = useRef<VideoWithProfile[]>([]);
  videosRef.current = videos;
  const tabRef = useRef<Tab>(tab);
  tabRef.current = tab;

  // Load Continue Watching shelf
  useEffect(() => {
    let active = true;
    void getContinueWatchingList(user).then((list) => {
      if (active) setContinueWatching(list);
    });
    return () => {
      active = false;
    };
  }, [user]);

  const handleDismissContinueWatching = (e: React.MouseEvent, videoId: string) => {
    e.stopPropagation();
    e.preventDefault();
    void removeContinueWatching(videoId, user);
    setContinueWatching((prev) => prev.filter((item) => item.video_id !== videoId));
  };

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  // Initial tab load
  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadingMore(false);
    setError(false);
    setHasMore(true);
    loadingRef.current = true;

    (async () => {
      let query = supabase
        .from('videos')
        .select('*, profile:aupv_video_profile(id, display_name, bio, avatar_url, created_at)')
        .eq('is_quickclip', false);

      if (tab === 'trending') {
        query = query
          .order('boost_count', { ascending: false })
          .order('view_count', { ascending: false });
        if (typeof (query as unknown as { order?: unknown }).order === 'function') {
          query = query.order('id', { ascending: false });
        }
        query = query.range(0, PAGE_SIZE - 1);
      } else {
        query = query.order('created_at', { ascending: false }).limit(PAGE_SIZE);
      }

      try {
        const { data, error: queryError } = await query;
        if (!active) return;
        if (queryError) {
          setError(true);
          setLoading(false);
          loadingRef.current = false;
          return;
        }

        const rawBatch = (data as unknown as VideoWithProfile[]) ?? [];
        const batch = rawBatch.filter((v) => (v.visibility ?? 'public') === 'public');
        setVideos(batch);
        setHasMore(rawBatch.length >= PAGE_SIZE);
        setLoading(false);
        loadingRef.current = false;
      } catch {
        if (active) {
          setError(true);
          setLoading(false);
          loadingRef.current = false;
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [tab]);

  // Load More function for infinite scroll
  const loadMore = useCallback(async () => {
    if (loadingRef.current || !hasMore || loading) return;
    const requestTab = tab;
    const currentVideos = videosRef.current;
    loadingRef.current = true;
    setLoadingMore(true);

    try {
      let query = supabase
        .from('videos')
        .select('*, profile:aupv_video_profile(id, display_name, bio, avatar_url, created_at)')
        .eq('is_quickclip', false);

      if (requestTab === 'latest') {
        const oldestVideo = currentVideos[currentVideos.length - 1];
        if (oldestVideo?.created_at) {
          query = query
            .order('created_at', { ascending: false })
            .lt('created_at', oldestVideo.created_at)
            .limit(PAGE_SIZE);
        } else {
          query = query.order('created_at', { ascending: false }).limit(PAGE_SIZE);
        }
      } else {
        // Trending range pagination with deterministic tie-breaker
        const offset = currentVideos.length;
        query = query
          .order('boost_count', { ascending: false })
          .order('view_count', { ascending: false });
        if (typeof (query as unknown as { order?: unknown }).order === 'function') {
          query = query.order('id', { ascending: false });
        }
        query = query.range(offset, offset + PAGE_SIZE - 1);
      }

      const { data, error: err } = await query;
      if (tabRef.current !== requestTab) return;
      if (err || !data) {
        setHasMore(false);
      } else {
        const rawBatch = (data as unknown as VideoWithProfile[]) ?? [];
        const newBatch = rawBatch.filter((v) => (v.visibility ?? 'public') === 'public');
        if (rawBatch.length < PAGE_SIZE) {
          setHasMore(false);
        }
        setVideos((prev) => {
          const existingIds = new Set(prev.map((v) => v.id));
          const fresh = newBatch.filter((v) => !existingIds.has(v.id));
          return [...prev, ...fresh];
        });
      }
    } catch {
      if (tabRef.current === requestTab) setHasMore(false);
    } finally {
      if (tabRef.current === requestTab) {
        setLoadingMore(false);
        loadingRef.current = false;
      }
    }
  }, [hasMore, loading, tab]);

  // IntersectionObserver for bottom sentinel
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || loading || loadingMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadMore();
        }
      },
      { rootMargin: '350px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, loadMore]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {/* Continue Watching Shelf */}
      {continueWatching.length > 0 && (
        <section className="mb-8" aria-label="Continue Watching">
          <div className="flex items-center gap-2 mb-3">
            <Clock className="h-5 w-5 text-amber-400" />
            <h2 className="text-lg font-bold text-white">Continue Watching</h2>
          </div>
          <div className="flex gap-4 overflow-x-auto pb-3 pt-1 scrollbar-thin">
            {continueWatching.map((item) => {
              const progressPct =
                item.duration_sec > 0
                  ? Math.min(100, Math.max(5, (item.progress_sec / item.duration_sec) * 100))
                  : 50;
              const remainingSec = Math.max(0, item.duration_sec - item.progress_sec);

              return (
                <div
                  key={item.video_id}
                  onClick={() => navigate({ name: 'watch', id: item.video_id })}
                  className="group relative flex-shrink-0 w-64 cursor-pointer rounded-xl bg-[#14141c] border border-white/5 overflow-hidden transition-all hover:-translate-y-0.5 hover:border-white/15"
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') navigate({ name: 'watch', id: item.video_id });
                  }}
                  aria-label={`Resume ${item.title || 'video'}`}
                >
                  <div className="relative aspect-video bg-black overflow-hidden">
                    {item.thumbnail_url ? (
                      <SecureThumbnail
                        src={item.thumbnail_url}
                        alt={item.title || 'Video preview'}
                        className="h-full w-full object-cover"
                        fallback={
                          <div className="h-full w-full flex items-center justify-center bg-slate-900">
                            <Play className="h-8 w-8 text-white/40" />
                          </div>
                        }
                      />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center bg-slate-900">
                        <Play className="h-8 w-8 text-white/40" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white/20 backdrop-blur-md">
                        <Play className="h-5 w-5 text-white" fill="white" />
                      </div>
                    </div>
                    {/* Progress bar */}
                    <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-white/20">
                      <div
                        className="h-full bg-gradient-to-r from-amber-400 to-pink-500"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    {/* Dismiss button */}
                    <button
                      type="button"
                      onClick={(e) => handleDismissContinueWatching(e, item.video_id)}
                      className="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-slate-300 hover:text-white hover:bg-black/90 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                      aria-label="Remove from continue watching"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="p-3">
                    <h3 className="line-clamp-1 text-sm font-semibold text-white group-hover:text-amber-400 transition-colors">
                      {item.title || 'Untitled Video'}
                    </h3>
                    <div className="mt-1 flex items-center justify-between text-xs text-slate-400">
                      <span className="truncate max-w-[130px]">{item.creator_name || 'Creator'}</span>
                      {remainingSec > 0 && <span>{formatDuration(remainingSec)} left</span>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Tabs */}
      <div className="mb-6 flex items-center gap-2">
        <div className="flex rounded-xl border border-white/10 bg-[#14141c] p-1">
          <button
            onClick={() => setTab('latest')}
            className={`flex min-h-11 items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
              tab === 'latest' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Sparkles className="h-4 w-4" /> Latest
          </button>
          <button
            onClick={() => setTab('trending')}
            className={`flex min-h-11 items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
              tab === 'trending' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Flame className="h-4 w-4" /> Trending
          </button>
        </div>
      </div>

      {/* Feed Content */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <VideoCardSkeleton key={i} />
          ))}
        </div>
      ) : error ? (
        <p role="alert" className="py-12 text-center text-rose-400">
          Unable to load videos. Please try again.
        </p>
      ) : videos.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <Zap className="h-10 w-10 text-slate-600" />
          <p className="mt-3 text-slate-400">No videos yet. Be the first to upload!</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {videos.map((v) => (
              <VideoCard key={v.id} video={v} />
            ))}
          </div>

          {/* Loading More Indicator */}
          {loadingMore && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 mt-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <VideoCardSkeleton key={`more-${i}`} />
              ))}
            </div>
          )}

          {/* Infinite Scroll Sentinel */}
          {hasMore && <div ref={sentinelRef} className="h-12 w-full" />}

          {/* End of Feed Message */}
          {!hasMore && videos.length > 0 && (
            <div className="py-12 text-center text-xs text-slate-500">
              You're all caught up ✨
            </div>
          )}
        </>
      )}
    </div>
  );
}

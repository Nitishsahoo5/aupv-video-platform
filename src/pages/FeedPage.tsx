import { useEffect, useState } from 'react';
import { Flame, Sparkles, Zap } from 'lucide-react';
import { supabase, type VideoWithProfile } from '@/lib/supabase';
import { VideoCard, VideoCardSkeleton } from '@/components/VideoCard';

type Tab = 'latest' | 'trending';

export function FeedPage({ initialTab = 'latest' }: { initialTab?: Tab }) {
  const [videos, setVideos] = useState<VideoWithProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState<Tab>(initialTab);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    (async () => {
      let query = supabase
        .from('videos')
        .select('*, profile:aupv_video_profile(id, display_name, bio, avatar_url, created_at)')
        .eq('is_quickclip', false);
      if (tab === 'trending') {
        query = query.order('boost_count', { ascending: false }).order('view_count', { ascending: false });
      } else {
        query = query.order('created_at', { ascending: false });
      }
      try {
        const { data, error: queryError } = await query.limit(24);
        if (active) {
          setError(Boolean(queryError));
          setVideos((data as unknown as VideoWithProfile[]) ?? []);
          setLoading(false);
        }
      } catch {
        if (active) { setError(true); setLoading(false); }
      }
    })();
    return () => {
      active = false;
    };
  }, [tab]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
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

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <VideoCardSkeleton key={i} />
          ))}
        </div>
      ) : error ? (
        <p role="alert" className="py-12 text-center text-rose-400">Unable to load videos. Please try again.</p>
      ) : videos.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <Zap className="h-10 w-10 text-slate-600" />
          <p className="mt-3 text-slate-400">No videos yet. Be the first to upload!</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {videos.map((v) => (
            <VideoCard key={v.id} video={v} />
          ))}
        </div>
      )}
    </div>
  );
}

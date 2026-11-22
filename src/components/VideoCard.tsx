import { SecureVideo } from '@/components/SecureVideo';
import { Zap, Eye, Play } from 'lucide-react';
import { navigate } from '@/lib/router';
import { Avatar, formatCount, formatDuration } from '@/lib/ui';
import type { VideoWithProfile } from '@/lib/supabase';

export function VideoCard({ video }: { video: VideoWithProfile }) {
  return (
    <button
      onClick={() => navigate({ name: 'watch', id: video.id })}
      className="group flex flex-col text-left rounded-2xl overflow-hidden bg-[#14141c] border border-white/5 hover:border-white/15 transition-all hover:-translate-y-0.5 hover:shadow-2xl hover:shadow-black/40"
    >
      <div className="relative aspect-video bg-black overflow-hidden">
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
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 backdrop-blur-md">
            <Play className="h-5 w-5 text-white" fill="white" />
          </div>
        </div>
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
          <Avatar profile={video.profile} size={36} className="mt-0.5" />
        )}
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-white">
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
    </button>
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

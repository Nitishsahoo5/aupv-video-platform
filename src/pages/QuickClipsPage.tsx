import { SecureVideo } from '@/components/SecureVideo';
import { useEffect, useState, useRef, useCallback } from 'react';
import { Zap, Share2, MessageCircle, ChevronUp, ChevronDown, ArrowLeft } from 'lucide-react';
import { supabase, type VideoWithProfile } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import { Avatar, formatCount } from '@/lib/ui';

export function QuickClipsPage() {
  const { user } = useAuth();
  const [clips, setClips] = useState<VideoWithProfile[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [boostedSet, setBoostedSet] = useState<Set<string>>(new Set());
  const [boostCounts, setBoostCounts] = useState<Record<string, number>>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const touchStartY = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data, error: queryError } = await supabase
          .from('videos')
          .select('*, profile:aupv_video_profile(id, display_name, bio, avatar_url, created_at)')
          .eq('is_quickclip', true)
          .order('boost_count', { ascending: false })
          .limit(30);
        if (!active) return;
        if (queryError) {
          setError(true);
          setLoading(false);
          return;
        }
        const list = ((data as unknown as VideoWithProfile[]) ?? []).filter(
          (c) => (c.visibility ?? 'public') === 'public'
        );
        setClips(list);
        const counts: Record<string, number> = {};
        list.forEach((c) => { counts[c.id] = c.boost_count; });
        setBoostCounts(counts);
      } catch {
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  // Load user's boosts
  useEffect(() => {
    if (!user || clips.length === 0) return;
    const ids = clips.map((c) => c.id);
    supabase.from('boosts').select('video_id').eq('user_id', user.id).in('video_id', ids).then(({ data }) => {
      if (data) setBoostedSet(new Set(data.map((b) => b.video_id)));
    });
  }, [user, clips]);

  // Play/pause based on active index
  useEffect(() => {
    clips.forEach((c, i) => {
      const el = videoRefs.current[c.id];
      if (!el) return;
      if (i === index) {
        el.play()?.catch(() => {});
      } else {
        el.pause();
        el.currentTime = 0;
      }
    });
  }, [index, clips]);

  const goTo = useCallback((i: number) => {
    if (i < 0 || i >= clips.length) return;
    setIndex(i);
  }, [clips.length]);

  // Keyboard navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') goTo(index + 1);
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') goTo(index - 1);
      if (e.key === 'Escape') navigate({ name: 'feed' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, goTo]);

  // Touch swipe
  const onTouchStart = (e: React.TouchEvent) => {
    touchStartY.current = e.touches[0].clientY;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (touchStartY.current === null) return;
    const delta = touchStartY.current - e.changedTouches[0].clientY;
    if (Math.abs(delta) > 50) goTo(delta > 0 ? index + 1 : index - 1);
    touchStartY.current = null;
  };

  const toggleBoost = async (clipId: string) => {
    if (!user) { navigate({ name: 'login' }); return; }
    const isBoosted = boostedSet.has(clipId);
    if (isBoosted) {
      await supabase.from('boosts').delete().eq('video_id', clipId).eq('user_id', user.id);
      setBoostedSet((s) => { const n = new Set(s); n.delete(clipId); return n; });
      setBoostCounts((c) => ({ ...c, [clipId]: Math.max(0, (c[clipId] ?? 0) - 1) }));
    } else {
      await supabase.from('boosts').insert({ video_id: clipId, user_id: user.id });
      setBoostedSet((s) => new Set(s).add(clipId));
      setBoostCounts((c) => ({ ...c, [clipId]: (c[clipId] ?? 0) + 1 }));
    }
  };

  const spread = async (clip: VideoWithProfile) => {
    const url = `${window.location.origin}/#/watch/${clip.id}`;
    try {
      if (navigator.share) await navigator.share({ title: clip.title, url });
      else await navigator.clipboard.writeText(url);
    } catch { /* ignore */ }
  };

  if (loading) {
    return (
      <div className="flex h-[100dvh] items-center justify-center">
        <Zap className="h-8 w-8 text-amber-400 aupv-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-[100dvh] flex-col items-center justify-center px-4 text-center">
        <Zap className="h-10 w-10 text-rose-400" />
        <p role="alert" className="mt-3 text-rose-400">Unable to load QuickClips. Please try again.</p>
        <button onClick={() => navigate({ name: 'feed' })} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg bg-white/10 px-4 py-2 text-sm font-semibold text-white hover:bg-white/20">
          <ArrowLeft className="h-4 w-4" /> Back to feed
        </button>
      </div>
    );
  }

  if (clips.length === 0) {
    return (
      <div className="flex h-[100dvh] flex-col items-center justify-center px-4 text-center">
        <Zap className="h-10 w-10 text-slate-600" />
        <p className="mt-3 text-slate-400">No QuickClips yet.</p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          <button onClick={() => navigate({ name: 'feed' })} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-white/10 px-4 py-2 text-sm font-semibold text-white hover:bg-white/20">
            <ArrowLeft className="h-4 w-4" /> Back to feed
          </button>
          <button onClick={() => navigate({ name: 'upload' })} className="inline-flex min-h-11 items-center rounded-lg px-4 py-2 text-sm font-semibold text-amber-400 hover:underline hover:bg-white/5">
            Upload the first one
          </button>
        </div>
      </div>
    );
  }

  const clip = clips[index];

  return (
    <div
      ref={containerRef}
      className="relative flex h-[100dvh] items-center justify-center bg-black overflow-hidden"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <button
        type="button"
        onClick={() => navigate({ name: 'feed' })}
        aria-label="Back to feed"
        className="absolute left-3 top-3 z-30 flex min-h-11 min-w-11 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-md transition hover:bg-black/80"
      >
        <ArrowLeft className="h-5 w-5" />
      </button>

      {/* Windowed video rendering: only mount previous, current, and next clip */}
      {clips.map((c, i) => {
        if (Math.abs(i - index) > 1) return null;
        return (
          <SecureVideo
            key={c.id}
            ref={(el) => { videoRefs.current[c.id] = el; }}
            src={c.video_url}
            poster={c.thumbnail_url || undefined}
            loop
            autoPlay={i === index}
            playsInline
            muted={false}
            showStatus={i === index}
            statusClassName="absolute left-4 right-4 top-16 z-30 rounded-xl bg-black/90 p-3 text-center text-sm text-white"
            preload="auto"
            className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-300 ${i === index ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'}`}
            onClick={() => {
              const el = videoRefs.current[c.id];
              if (!el) return;
              if (el.paused) el.play()?.catch(() => {});
              else el.pause();
            }}
          />
        );
      })}

      {/* Overlay info */}
      <div className="absolute bottom-0 left-0 right-0 z-20 p-4 pb-6 bg-gradient-to-t from-black/80 via-black/30 to-transparent pointer-events-none">
        <div className="pointer-events-auto">
          <div className="flex items-center gap-2 mb-2">
            {clip.profile && (
              <button onClick={() => navigate({ name: 'creator', id: clip.profile!.id })}>
                <Avatar profile={clip.profile} size={32} />
              </button>
            )}
            <button
              onClick={() => clip.profile && navigate({ name: 'creator', id: clip.profile.id })}
              className="text-sm font-semibold text-white"
            >
              {clip.profile?.display_name}
            </button>
          </div>
          <h3 className="text-sm font-medium text-white line-clamp-2">{clip.title}</h3>
        </div>
      </div>

      {/* Side actions */}
      <div className="absolute right-3 bottom-24 z-20 flex flex-col items-center gap-5">
        <button
          onClick={() => toggleBoost(clip.id)}
          className="flex flex-col items-center gap-1"
        >
          <div className={`flex h-11 w-11 items-center justify-center rounded-full transition ${boostedSet.has(clip.id) ? 'bg-amber-400 text-black' : 'bg-white/10 text-white'}`}>
            <Zap className="h-5 w-5" fill={boostedSet.has(clip.id) ? 'black' : 'none'} />
          </div>
          <span className="text-xs text-white">{formatCount(boostCounts[clip.id] ?? 0)}</span>
        </button>

        <button
          onClick={() => navigate({ name: 'watch', id: clip.id })}
          className="flex flex-col items-center gap-1"
        >
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white">
            <MessageCircle className="h-5 w-5" />
          </div>
          <span className="text-xs text-white">Talk</span>
        </button>

        <button
          onClick={() => spread(clip)}
          className="flex flex-col items-center gap-1"
        >
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white">
            <Share2 className="h-5 w-5" />
          </div>
          <span className="text-xs text-white">Spread</span>
        </button>
      </div>

      {/* Navigation arrows */}
      <div className="absolute right-3 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-2">
        <button
          onClick={() => goTo(index - 1)}
          disabled={index === 0}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white disabled:opacity-30 hover:bg-white/20 transition"
        >
          <ChevronUp className="h-5 w-5" />
        </button>
        <button
          onClick={() => goTo(index + 1)}
          disabled={index === clips.length - 1}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white disabled:opacity-30 hover:bg-white/20 transition"
        >
          <ChevronDown className="h-5 w-5" />
        </button>
      </div>

      {/* Progress dots */}
      <div className="absolute left-3 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-1.5">
        {clips.slice(Math.max(0, index - 3), Math.min(clips.length, index + 4)).map((_, i) => {
          const realI = Math.max(0, index - 3) + i;
          return (
            <button
              key={realI}
              onClick={() => goTo(realI)}
              className={`rounded-full transition-all ${realI === index ? 'h-4 w-1.5 bg-white' : 'h-1.5 w-1.5 bg-white/30'}`}
            />
          );
        })}
      </div>

      {/* Counter */}
      <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 rounded-full bg-black/50 px-3 py-1 text-xs text-white/70">
        {index + 1} / {clips.length}
      </div>
    </div>
  );
}

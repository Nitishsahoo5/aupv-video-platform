import { SecureVideo } from '@/components/SecureVideo';
import { useEffect, useState, useRef, useCallback } from 'react';
import { Zap, ArrowBigDown, Share2, Eye, Check, Trash2, Send, Flag, X, Clock, Play, RotateCcw } from 'lucide-react';
import { supabase, type Video, type Profile, type Comment, type VideoWithProfile } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import { Avatar, formatCount, formatDuration, timeAgo } from '@/lib/ui';
import { AddToCollection } from '@/components/AddToCollection';
import { CompactVideoCard, CompactVideoCardSkeleton } from '@/components/CompactVideoCard';
import { saveWatchProgress, getWatchProgress } from '@/lib/watchProgress';
import { isWatchLater, toggleWatchLater } from '@/lib/watchLater';

type FullComment = Comment & { profile?: Profile };

export function WatchPage({ id }: { id: string }) {
  const { user, profile } = useAuth();
  const userId = user?.id ?? null;
  const [video, setVideo] = useState<Video | null>(null);
  const [creator, setCreator] = useState<Profile | null>(null);
  const [comments, setComments] = useState<FullComment[]>([]);
  const [recommendations, setRecommendations] = useState<VideoWithProfile[]>([]);
  const [recsLoading, setRecsLoading] = useState(true);
  const [boosted, setBoosted] = useState(false);
  const [downvoted, setDownvoted] = useState(false);
  const [boostCount, setBoostCount] = useState(0);
  const [downvoteCount, setDownvoteCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [commentBody, setCommentBody] = useState('');
  const [posting, setPosting] = useState(false);
  const [spreadCopied, setSpreadCopied] = useState(false);
  const [popBoost, setPopBoost] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isFollowing, setIsFollowing] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [reportSent, setReportSent] = useState(false);
  const [reportUnavailable, setReportUnavailable] = useState(false);
  const [reportError, setReportError] = useState('');
  const [reportSubmitting, setReportSubmitting] = useState(false);

  // Watch Later state
  const [savedLater, setSavedLater] = useState(false);

  // Autoplay & countdown state
  const [autoplay, setAutoplay] = useState<boolean>(() => {
    try {
      return localStorage.getItem('aupv_autoplay') !== 'false';
    } catch {
      return true;
    }
  });
  const [countdown, setCountdown] = useState<number | null>(null);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Watch progress & resume state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoMetaRef = useRef<{ title?: string; thumbnail_url?: string; creator_name?: string }>({});
  const playbackSnapshotRef = useRef<{ time: number; duration: number }>({ time: 0, duration: 0 });
  const lastSavedTime = useRef<number>(0);
  const resumedTimeRef = useRef<number | null>(null);
  const appliedResumeRef = useRef<boolean>(false);
  const [resumedTime, setResumedTime] = useState<number | null>(null);
  const [showResumeBanner, setShowResumeBanner] = useState(false);

  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
    return window.matchMedia('(min-width: 1024px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const boostBusy = useRef(false);
  const downvoteBusy = useRef(false);

  const cancelCountdown = useCallback(() => {
    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
    setCountdown(null);
  }, []);

  // Toggle autoplay preference
  const toggleAutoplay = () => {
    const next = !autoplay;
    setAutoplay(next);
    try {
      localStorage.setItem('aupv_autoplay', String(next));
    } catch {
      // ignore
    }
    if (!next && countdown !== null) {
      cancelCountdown();
    }
  };

  const recordProgress = useCallback(
    (time: number, duration: number) => {
      if (!id || time <= 0) return;
      void saveWatchProgress(id, time, duration, userId ? { id: userId } : null, videoMetaRef.current);
    },
    [id, userId]
  );

  useEffect(() => {
    let active = true;
    const authUser = userId ? { id: userId } : null;
    setLoading(true);
    setError(null);
    setBoosted(false);
    setDownvoted(false);
    setIsFollowing(false);
    setSavedLater(false);
    setResumedTime(null);
    setShowResumeBanner(false);
    lastSavedTime.current = 0;
    playbackSnapshotRef.current = { time: 0, duration: 0 };
    resumedTimeRef.current = null;
    appliedResumeRef.current = false;
    videoMetaRef.current = {};
    cancelCountdown();

    const metaSnapshot = videoMetaRef.current;

    (async () => {
      // ── 1. Check Watch Later & Resume Progress in parallel with main video ─
      const watchLaterPromise = isWatchLater(id, authUser).then((saved) => {
        if (active) setSavedLater(saved);
      });
      const resumePromise = getWatchProgress(id, authUser).catch(() => null);

      // ── 2. Load video ──────────────────────────────────────────────────────
      const { data: v, error: ve } = await supabase
        .from('videos')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (!active) return;
      if (ve || !v) {
        setError('Video not found.');
        setLoading(false);
        return;
      }

      const vid = v as Video;
      setVideo(vid);
      setBoostCount(vid.boost_count);
      setDownvoteCount(vid.downvote_count);
      metaSnapshot.title = vid.title;
      metaSnapshot.thumbnail_url = vid.thumbnail_url;
      // Render player immediately while secondary metadata loads in parallel
      setLoading(false);

      // ── 3-8. Run all secondary queries concurrently ────────────────────────
      const loadCreator = async () => {
        const { data: prof } = await supabase
          .from('profiles')
          .select('id, display_name, bio, avatar_url, created_at')
          .eq('id', vid.user_id)
          .maybeSingle();
        if (active && prof) {
          setCreator(prof as Profile);
          metaSnapshot.creator_name = (prof as Profile).display_name;
        }
      };

      const countView = async () => {
        if (authUser) await supabase.rpc('increment_view_count', { p_video_id: id });
      };

      const loadUserReactions = async () => {
        if (!authUser) return;
        const [{ data: b }, { data: d }, { data: f }] = await Promise.all([
          supabase.from('boosts').select('id').eq('video_id', id).eq('user_id', authUser.id).maybeSingle(),
          supabase.from('downvotes').select('id').eq('video_id', id).eq('user_id', authUser.id).maybeSingle(),
          supabase.from('follows').select('id').eq('follower_id', authUser.id).eq('creator_id', vid.user_id).maybeSingle(),
        ]);
        if (active) {
          setBoosted(!!b);
          setDownvoted(!!d);
          setIsFollowing(!!f);
        }
      };

      const loadComments = async () => {
        const { data: cs } = await supabase
          .from('comments')
          .select('*, profile:aupv_comment_profile(id, display_name, bio, avatar_url, created_at)')
          .eq('video_id', id)
          .order('created_at', { ascending: false })
          .limit(100);
        if (active) setComments((cs as unknown as FullComment[]) ?? []);
      };

      const loadRecommendations = async () => {
        setRecsLoading(true);
        try {
          let recQuery = supabase
            .from('videos')
            .select('*, profile:aupv_video_profile(id, display_name, bio, avatar_url, created_at)') as unknown as Record<string, unknown>;
          if (typeof recQuery.neq === 'function') {
            recQuery = (recQuery.neq as (col: string, val: string) => Record<string, unknown>)('id', id);
          }
          if (typeof recQuery.eq === 'function') {
            recQuery = (recQuery.eq as (col: string, val: boolean) => Record<string, unknown>)('is_quickclip', false);
          }
          if (typeof recQuery.limit === 'function') {
            recQuery = (recQuery.limit as (count: number) => Record<string, unknown>)(20);
          }
          const { data: recData } = await (recQuery as unknown as PromiseLike<{ data: unknown }>);

          if (active && recData && Array.isArray(recData)) {
            const currentTags = Array.isArray((vid as Video).tags) ? ((vid as Video).tags as string[]) : [];
            const ranked = (recData as unknown as VideoWithProfile[])
              .filter((item) => item.id !== id && (item.visibility ?? 'public') === 'public')
              .map((item) => {
                let score = 0;
                const itemTags = Array.isArray((item as Video).tags) ? ((item as Video).tags as string[]) : [];
                const sharedTags = itemTags.filter((t) => currentTags.includes(t)).length;
                score += sharedTags * 10;
                if (item.user_id === vid.user_id) score += 6;
                score += (item.boost_count || 0) * 2 + (item.view_count || 0) * 0.1;
                return { item, score };
              })
              .sort((a, b) => b.score - a.score)
              .map((x) => x.item)
              .slice(0, 10);

            setRecommendations(ranked);
          }
        } catch {
          // ignore recommendations error
        } finally {
          if (active) setRecsLoading(false);
        }
      };

      const applyResume = async () => {
        const savedProgress = await resumePromise;
        if (active && savedProgress && savedProgress >= 5) {
          resumedTimeRef.current = savedProgress;
          setResumedTime(savedProgress);
          setShowResumeBanner(true);
          if (videoRef.current && videoRef.current.readyState >= 1 && !appliedResumeRef.current) {
            videoRef.current.currentTime = savedProgress;
            appliedResumeRef.current = true;
          }
        }
      };

      await Promise.all([
        watchLaterPromise,
        loadCreator(),
        countView(),
        loadUserReactions(),
        loadComments(),
        loadRecommendations(),
        applyResume(),
      ]);
    })();

    // Listen for watch later custom events
    const handleWatchLaterChange = (e: Event) => {
      const customEvent = e as CustomEvent<{ videoId: string; saved: boolean }>;
      if (customEvent.detail && customEvent.detail.videoId === id) {
        setSavedLater(customEvent.detail.saved);
      }
    };
    window.addEventListener('aupv_watch_later_change', handleWatchLaterChange);

    return () => {
      active = false;
      cancelCountdown();
      window.removeEventListener('aupv_watch_later_change', handleWatchLaterChange);
      // Save progress on unmount if playing
      const snap = playbackSnapshotRef.current;
      if (snap.time > 5 && snap.duration > 0) {
        void saveWatchProgress(id, snap.time, snap.duration, authUser, metaSnapshot);
      }
    };
  }, [id, userId, cancelCountdown]);

  // Video playback callbacks
  const handleLoadedMetadata = () => {
    const resumeTarget = resumedTimeRef.current;
    if (!appliedResumeRef.current && resumeTarget && videoRef.current && resumeTarget > 5) {
      videoRef.current.currentTime = resumeTarget;
      appliedResumeRef.current = true;
    }
  };

  const handleTimeUpdate = () => {
    if (!videoRef.current) return;
    const current = videoRef.current.currentTime;
    const duration = videoRef.current.duration;
    playbackSnapshotRef.current = { time: current, duration };
    if (current >= 5 && Math.abs(current - lastSavedTime.current) >= 5) {
      lastSavedTime.current = current;
      recordProgress(current, duration);
    }
  };

  const handlePause = () => {
    if (videoRef.current && videoRef.current.currentTime > 5 && videoRef.current.duration > 0) {
      playbackSnapshotRef.current = {
        time: videoRef.current.currentTime,
        duration: videoRef.current.duration,
      };
      recordProgress(videoRef.current.currentTime, videoRef.current.duration);
    }
  };

  // Video ended -> Autoplay Next Video Countdown
  const handleVideoEnded = () => {
    if (videoRef.current && videoRef.current.duration) {
      recordProgress(videoRef.current.duration, videoRef.current.duration);
    }

    if (!autoplay || recommendations.length === 0) return;

    const nextVid = recommendations[0];
    if (!nextVid) return;

    cancelCountdown();
    setCountdown(5);

    countdownIntervalRef.current = setInterval(() => {
      setCountdown((prev) => {
        if (prev === null || prev <= 1) {
          cancelCountdown();
          navigate({ name: 'watch', id: nextVid.id });
          return null;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const playNextNow = () => {
    cancelCountdown();
    if (recommendations.length > 0) {
      navigate({ name: 'watch', id: recommendations[0].id });
    }
  };

  const handleRestartVideo = () => {
    if (videoRef.current) {
      videoRef.current.currentTime = 0;
      videoRef.current.play().catch(() => {});
    }
    setShowResumeBanner(false);
  };

  // ── Watch Later Toggle ─────────────────────────────────────────────────────
  const toggleWatchLaterAction = async () => {
    const nextState = await toggleWatchLater(id, user);
    setSavedLater(nextState);
  };

  // ── Boost ──────────────────────────────────────────────────────────────────
  const toggleBoost = async () => {
    if (!user) { navigate({ name: 'login' }); return; }
    if (boostBusy.current) return;
    boostBusy.current = true;
    try {
      if (boosted) {
        const { error: err } = await supabase
          .from('boosts').delete().eq('video_id', id).eq('user_id', user.id);
        if (err) return;
        setBoosted(false);
        setBoostCount((c) => Math.max(0, c - 1));
      } else {
        if (downvoted) {
          const { error: dvErr } = await supabase
            .from('downvotes').delete().eq('video_id', id).eq('user_id', user.id);
          if (!dvErr) { setDownvoted(false); setDownvoteCount((c) => Math.max(0, c - 1)); }
        }
        const { error: err } = await supabase
          .from('boosts').insert({ video_id: id, user_id: user.id });
        if (err) return;
        setBoosted(true);
        setBoostCount((c) => c + 1);
        setPopBoost(true);
        setTimeout(() => setPopBoost(false), 400);
      }
    } finally {
      boostBusy.current = false;
    }
  };

  // ── Downvote ───────────────────────────────────────────────────────────────
  const toggleDownvote = async () => {
    if (!user) { navigate({ name: 'login' }); return; }
    if (downvoteBusy.current) return;
    downvoteBusy.current = true;
    try {
      if (downvoted) {
        const { error: err } = await supabase
          .from('downvotes').delete().eq('video_id', id).eq('user_id', user.id);
        if (err) return;
        setDownvoted(false);
        setDownvoteCount((c) => Math.max(0, c - 1));
      } else {
        if (boosted) {
          const { error: bErr } = await supabase
            .from('boosts').delete().eq('video_id', id).eq('user_id', user.id);
          if (!bErr) { setBoosted(false); setBoostCount((c) => Math.max(0, c - 1)); }
        }
        const { error: err } = await supabase
          .from('downvotes').insert({ video_id: id, user_id: user.id });
        if (err) return;
        setDownvoted(true);
        setDownvoteCount((c) => c + 1);
      }
    } finally {
      downvoteBusy.current = false;
    }
  };

  // ── Follow ─────────────────────────────────────────────────────────────────
  const toggleFollow = async () => {
    if (!user || !video) { navigate({ name: 'login' }); return; }
    if (isFollowing) {
      await supabase.from('follows').delete().eq('follower_id', user.id).eq('creator_id', video.user_id);
      setIsFollowing(false);
    } else {
      await supabase.from('follows').insert({ follower_id: user.id, creator_id: video.user_id });
      setIsFollowing(true);
    }
  };

  // ── Post comment ───────────────────────────────────────────────────────────
  const postComment = async () => {
    if (!user) { navigate({ name: 'login' }); return; }
    const body = commentBody.trim();
    if (!body || posting) return;
    setPosting(true);
    try {
      const { data } = await supabase
        .from('comments')
        .insert({ video_id: id, user_id: user.id, body })
        .select('*, profile:aupv_comment_profile(id, display_name, bio, avatar_url, created_at)')
        .maybeSingle();
      if (data) {
        setComments((c) => [data as unknown as FullComment, ...c]);
        setCommentBody('');
      }
    } finally {
      setPosting(false);
    }
  };

  // ── Delete comment ─────────────────────────────────────────────────────────
  const deleteComment = async (cid: string) => {
    if (!user) return;
    await supabase.from('comments').delete().eq('id', cid).eq('user_id', user.id);
    setComments((c) => c.filter((x) => x.id !== cid));
  };

  // ── Spread ─────────────────────────────────────────────────────────────────
  const spread = async () => {
    const url = `${window.location.origin}/#/watch/${id}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: video?.title ?? 'AUPV video', url });
      } else {
        await navigator.clipboard.writeText(url);
        setSpreadCopied(true);
        setTimeout(() => setSpreadCopied(false), 2000);
      }
    } catch {
      try {
        await navigator.clipboard.writeText(url);
        setSpreadCopied(true);
        setTimeout(() => setSpreadCopied(false), 2000);
      } catch {
        /* ignore */
      }
    }
  };

  // ── Report ─────────────────────────────────────────────────────────────────
  const submitReport = async () => {
    if (!user || !reportReason.trim() || reportSubmitting) return;
    setReportError('');
    setReportSubmitting(true);
    const { error } = await supabase.from('video_reports').insert({
      reporter_id: user.id,
      video_id: id,
      reason: reportReason.trim(),
    });
    setReportSubmitting(false);
    if (error) {
      const isMissing =
        error.code === '42P01' ||
        error.code === 'PGRST116' ||
        error.message?.toLowerCase().includes('does not exist');
      if (isMissing) {
        setReportUnavailable(true);
        return;
      }
      setReportError(
        error.code === '23505'
          ? 'You have already reported this video.'
          : 'Could not submit your report. Please try again.'
      );
      return;
    }
    setReportSent(true);
    setTimeout(() => {
      setShowReport(false);
      setReportSent(false);
      setReportReason('');
      setReportUnavailable(false);
    }, 1500);
  };

  // ── Loading Skeleton ───────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-8 space-y-4">
            <div className="aspect-video rounded-2xl bg-white/5 aupv-shimmer relative overflow-hidden" />
            <div className="h-6 w-2/3 rounded bg-white/5" />
            <div className="h-4 w-1/3 rounded bg-white/5" />
          </div>
          <div className="lg:col-span-4 space-y-3">
            <div className="h-6 w-24 rounded bg-white/5" />
            {Array.from({ length: 4 }).map((_, i) => (
              <CompactVideoCardSkeleton key={i} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error || !video) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-24 text-center">
        <p className="text-slate-400">{error ?? 'Unable to load video.'}</p>
        <button onClick={() => navigate({ name: 'feed' })} className="mt-4 inline-flex min-h-11 items-center rounded-lg px-4 py-2 text-amber-400 hover:underline">
          Back to feed
        </button>
      </div>
    );
  }

  const isOwner = user?.id === video.user_id;
  const tags: string[] = Array.isArray((video as Video & { tags?: string[] }).tags)
    ? (video as Video & { tags?: string[] }).tags!
    : [];

  const nextVideo = recommendations[0];

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Main Column (Player, Actions, Comments) */}
        <div className="lg:col-span-8 space-y-4 min-w-0">
          {/* Player & Overlays */}
          <div className="relative overflow-hidden rounded-2xl border border-white/5 bg-black shadow-2xl">
            <SecureVideo
              ref={videoRef}
              key={video.video_url}
              src={video.video_url}
              poster={video.thumbnail_url || undefined}
              controls
              autoPlay
              playsInline
              onLoadedMetadata={handleLoadedMetadata}
              onTimeUpdate={handleTimeUpdate}
              onPause={handlePause}
              onEnded={handleVideoEnded}
              className="aspect-video w-full bg-black"
            />

            {/* Resume Playback Banner */}
            {showResumeBanner && resumedTime && (
              <div className="absolute top-3 left-3 z-20 flex items-center gap-2 rounded-xl border border-white/10 bg-black/85 backdrop-blur-md px-3.5 py-2 text-xs text-white shadow-xl aupv-fade-up">
                <span>Resumed from {formatDuration(resumedTime)}</span>
                <button
                  onClick={handleRestartVideo}
                  className="flex items-center gap-1 font-semibold text-amber-400 hover:underline ml-1"
                >
                  <RotateCcw className="h-3 w-3" /> Start over
                </button>
                <button
                  onClick={() => setShowResumeBanner(false)}
                  className="text-slate-400 hover:text-white ml-2"
                  aria-label="Dismiss banner"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Autoplay Next Video Countdown Overlay */}
            {countdown !== null && nextVideo && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/85 backdrop-blur-md p-6 text-center aupv-fade-up">
                <p className="text-xs font-semibold uppercase tracking-wider text-amber-400">Up Next in {countdown}s</p>
                <h3 className="mt-2 max-w-md line-clamp-2 text-base font-bold text-white sm:text-lg">
                  {nextVideo.title}
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  {nextVideo.profile?.display_name ?? 'Unknown creator'}
                </p>

                <div className="mt-5 flex items-center gap-3">
                  <button
                    onClick={cancelCountdown}
                    className="flex min-h-11 items-center gap-2 rounded-xl bg-white/10 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-white/20 active:scale-95"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={playNextNow}
                    className="flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-pink-500 px-6 py-2.5 text-sm font-bold text-black transition hover:scale-[1.03] active:scale-95 shadow-lg shadow-amber-400/20"
                  >
                    <Play className="h-4 w-4" fill="black" /> Play Now
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Video Metadata Header */}
          <div>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h1 className="text-xl font-bold leading-tight sm:text-2xl text-white">{video.title}</h1>
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Eye className="h-4 w-4" /> {formatCount(video.view_count)} views
              </div>
            </div>

            {video.description && (
              <p className="mt-2 whitespace-pre-wrap text-sm text-slate-300">{video.description}</p>
            )}

            {tags.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <span key={tag} className="rounded-full bg-white/5 px-2.5 py-0.5 text-xs text-slate-400">
                    #{tag}
                  </span>
                ))}
              </div>
            )}

            {/* Action Bar */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                onClick={toggleBoost}
                className={`flex min-h-11 items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition active:scale-95 ${
                  boosted
                    ? 'bg-gradient-to-r from-amber-400 to-pink-500 text-black'
                    : 'bg-white/5 text-slate-200 hover:bg-white/10'
                }`}
              >
                <Zap className={`h-4 w-4 ${popBoost ? 'aupv-pop' : ''}`} fill={boosted ? 'black' : 'none'} />
                Boost · {formatCount(boostCount)}
              </button>

              <button
                onClick={toggleDownvote}
                className={`flex min-h-11 items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition active:scale-95 ${
                  downvoted ? 'bg-rose-500/15 text-rose-400' : 'bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                <ArrowBigDown className="h-4 w-4" fill={downvoted ? 'currentColor' : 'none'} />
                {formatCount(downvoteCount)}
              </button>

              {/* Watch Later Action */}
              <button
                onClick={toggleWatchLaterAction}
                className={`flex min-h-11 items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition active:scale-95 ${
                  savedLater
                    ? 'bg-amber-400/20 text-amber-400 border border-amber-400/30'
                    : 'bg-white/5 text-slate-200 hover:bg-white/10'
                }`}
              >
                <Clock className="h-4 w-4" fill={savedLater ? 'currentColor' : 'none'} />
                {savedLater ? 'Saved' : 'Watch Later'}
              </button>

              <button
                onClick={spread}
                className="flex min-h-11 items-center gap-2 rounded-full bg-white/5 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-white/10 active:scale-95"
              >
                {spreadCopied ? <Check className="h-4 w-4 text-emerald-400" /> : <Share2 className="h-4 w-4" />}
                {spreadCopied ? 'Link copied' : 'Spread'}
              </button>

              {user && <AddToCollection videoId={id} />}

              {user && !isOwner && (
                <button
                  onClick={() => { setReportError(''); setReportUnavailable(false); setShowReport(true); }}
                  className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full bg-white/5 px-3 py-2 text-sm text-slate-400 transition hover:bg-white/10 hover:text-rose-400 active:scale-95"
                  title="Report video"
                >
                  <Flag className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {/* Creator Bar */}
          {creator && (
            <div className="flex items-center gap-3 rounded-2xl border border-white/5 bg-[#14141c] p-3">
              <button onClick={() => navigate({ name: 'creator', id: creator.id })}>
                <Avatar profile={creator} size={48} />
              </button>
              <button
                onClick={() => navigate({ name: 'creator', id: creator.id })}
                className="min-h-11 min-w-0 flex-1 text-left"
              >
                <p className="truncate font-semibold">{creator.display_name}</p>
                <p className="truncate text-xs text-slate-400">{creator.bio || 'Creator on AUPV'}</p>
              </button>
              {!isOwner && (
                <button
                  onClick={toggleFollow}
                  className={`min-h-11 rounded-full px-4 py-2 text-sm font-semibold transition active:scale-95 ${
                    isFollowing
                      ? 'bg-white/5 text-slate-200 hover:bg-white/10'
                      : 'bg-white text-black hover:bg-slate-200'
                  }`}
                >
                  {isFollowing ? 'Following' : 'Follow'}
                </button>
              )}
            </div>
          )}

          {/* Mobile Recommendations (shown between Creator and Talks on small screens) */}
          {!isDesktop && (
          <div className="rounded-2xl border border-white/5 bg-[#14141c] p-4">
            <div className="flex items-center justify-between pb-3">
              <h3 className="font-bold text-white text-sm sm:text-base">Up Next</h3>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">Autoplay</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoplay}
                  aria-label="Toggle autoplay"
                  onClick={toggleAutoplay}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors ${
                    autoplay ? 'bg-amber-400' : 'bg-white/20'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-black transition-transform mt-0.5 ml-0.5 ${
                      autoplay ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
            {recsLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 3 }).map((_, i) => (
                  <CompactVideoCardSkeleton key={i} />
                ))}
              </div>
            ) : recommendations.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-500">No recommended videos yet.</p>
            ) : (
              <div className="space-y-2">
                {recommendations.slice(0, 4).map((rec) => (
                  <CompactVideoCard key={rec.id} video={rec} />
                ))}
              </div>
            )}
          </div>
          )}

          {/* Talks (Comments) */}
          <div className="pt-2">
            <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">
              Talks <span className="text-sm font-normal text-slate-500">({comments.length})</span>
            </h2>

            {user ? (
              <div className="mb-5 flex gap-3">
                {profile && <Avatar profile={profile} size={36} />}
                <div className="flex-1">
                  <textarea
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                    placeholder="Add your talk..."
                    rows={2}
                    className="w-full resize-none rounded-xl border border-white/10 bg-[#14141c] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-amber-400/50 focus:outline-none"
                  />
                  <div className="mt-2 flex justify-end">
                    <button
                      onClick={postComment}
                      disabled={posting || !commentBody.trim()}
                      className="flex min-h-11 items-center gap-2 rounded-lg bg-gradient-to-r from-amber-400 to-pink-500 px-4 py-2 text-sm font-semibold text-black transition disabled:opacity-40 active:scale-95"
                    >
                      <Send className="h-4 w-4" /> Post
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mb-5 rounded-xl border border-white/5 bg-[#14141c] p-4 text-sm text-slate-400">
                <button onClick={() => navigate({ name: 'login' })} className="inline-flex min-h-11 min-w-11 items-center text-amber-400 hover:underline">
                  Sign in
                </button>{' '}
                to join the conversation.
              </div>
            )}

            <div className="space-y-3">
              {comments.length === 0 && (
                <p className="py-6 text-center text-sm text-slate-500">No talks yet. Start the conversation.</p>
              )}
              {comments.map((c) => (
                <div key={c.id} className="flex gap-3 rounded-xl border border-white/5 bg-[#14141c] p-3 aupv-fade-up">
                  {c.profile && <Avatar profile={c.profile} size={36} />}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold">{c.profile?.display_name ?? 'User'}</span>
                      <span className="text-xs text-slate-500">{timeAgo(c.created_at)}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-200 break-words">{c.body}</p>
                  </div>
                  {user?.id === c.user_id && (
                    <button
                      onClick={() => deleteComment(c.id)}
                      className="flex min-h-11 min-w-11 items-center justify-center self-start text-slate-500 hover:text-rose-400"
                      aria-label="Delete"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Sidebar Column (Desktop "Up Next" Recommendations & Autoplay) */}
        {isDesktop && (
        <div className="lg:col-span-4 space-y-4">
          <div className="rounded-2xl border border-white/5 bg-[#14141c] p-4 sticky top-20">
            <div className="flex items-center justify-between pb-3 border-b border-white/5">
              <h3 className="font-bold text-white text-base">Up Next</h3>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">Autoplay</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoplay}
                  onClick={toggleAutoplay}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors ${
                    autoplay ? 'bg-amber-400' : 'bg-white/20'
                  }`}
                  aria-label="Toggle autoplay"
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-black transition-transform mt-0.5 ml-0.5 ${
                      autoplay ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="mt-3 space-y-2 max-h-[calc(100vh-140px)] overflow-y-auto pr-1">
              {recsLoading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <CompactVideoCardSkeleton key={i} />
                ))
              ) : recommendations.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">No recommendations available.</p>
              ) : (
                recommendations.map((rec) => (
                  <CompactVideoCard key={rec.id} video={rec} />
                ))
              )}
            </div>
          </div>
        </div>
        )}
      </div>

      {/* Report Modal */}
      {showReport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setShowReport(false)}
        >
          <div
            className="max-h-[calc(100vh-2rem)] max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-2xl border border-white/10 bg-[#14141c] p-5 aupv-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-bold">Report video</h2>
              <button onClick={() => setShowReport(false)} className="text-slate-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            {reportSent ? (
              <p className="py-4 text-center text-sm text-emerald-400">Report submitted. Thank you.</p>
            ) : reportUnavailable ? (
              <div className="py-4 text-center">
                <p className="text-sm text-slate-400">Reporting is not available yet.</p>
                <p className="mt-1 text-xs text-slate-500">This feature requires a database update.</p>
                <button
                  onClick={() => { setShowReport(false); setReportUnavailable(false); setReportReason(''); }}
                  className="mt-3 rounded-lg bg-white/5 px-4 py-2 text-sm text-slate-300 hover:bg-white/10"
                >
                  Close
                </button>
              </div>
            ) : (
              <>
                <select
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#0a0a0f] px-3 py-2.5 text-sm text-white focus:border-amber-400/50 focus:outline-none"
                >
                  <option value="">Select a reason</option>
                  <option value="spam">Spam or misleading</option>
                  <option value="harassment">Harassment or hate speech</option>
                  <option value="copyright">Copyright infringement</option>
                  <option value="violence">Violence or dangerous content</option>
                  <option value="other">Other</option>
                </select>
                {reportError && <p role="alert" className="mt-3 text-sm text-rose-400">{reportError}</p>}
                <button
                  onClick={submitReport}
                  disabled={!reportReason || reportSubmitting}
                  className="mt-3 w-full rounded-lg bg-rose-500/80 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40 hover:bg-rose-500 transition"
                >
                  {reportSubmitting ? 'Submitting…' : 'Submit report'}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

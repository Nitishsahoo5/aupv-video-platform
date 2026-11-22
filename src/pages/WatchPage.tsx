import { SecureVideo } from '@/components/SecureVideo';
import { useEffect, useState, useRef } from 'react';
import { Zap, ArrowBigDown, Share2, Eye, Check, Trash2, Send, Flag, X } from 'lucide-react';
import { supabase, type Video, type Profile, type Comment } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import { Avatar, formatCount, timeAgo } from '@/lib/ui';
import { AddToCollection } from '@/components/AddToCollection';

type FullComment = Comment & { profile?: Profile };

export function WatchPage({ id }: { id: string }) {
  const { user, profile } = useAuth();
  const [video, setVideo] = useState<Video | null>(null);
  const [creator, setCreator] = useState<Profile | null>(null);
  const [comments, setComments] = useState<FullComment[]>([]);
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

  // Bug fix #7: use refs to prevent concurrent double-clicks, always reset in finally.
  const boostBusy = useRef(false);
  const downvoteBusy = useRef(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setBoosted(false);
    setDownvoted(false);
    setIsFollowing(false);

    (async () => {
      // ── 1. Load video ──────────────────────────────────────────────────────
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

      // ── 2. Load creator profile ────────────────────────────────────────────
      // Bug fix #4/#8: select only columns that exist in the live schema.
      // 'role' is in an unapplied migration — omit it here so PostgREST
      // doesn't return a column-not-found error that empties the result.
      const { data: prof } = await supabase
        .from('profiles')
        .select('id, display_name, bio, avatar_url, created_at')
        .eq('id', vid.user_id)
        .maybeSingle();

      if (active) setCreator((prof as Profile) ?? null);

      // ── 3. Increment view count ────────────────────────────────────────────
      // The server counts signed-in accounts once per video per hour. Anonymous
      // playback is available, but has no trustworthy identity for view counts.
      if (user) await supabase.rpc('increment_view_count', { p_video_id: id });

      // ── 4. Per-user state (boost / downvote / follow) ──────────────────────
      if (user) {
        const [{ data: b }, { data: d }, { data: f }] = await Promise.all([
          supabase.from('boosts').select('id').eq('video_id', id).eq('user_id', user.id).maybeSingle(),
          supabase.from('downvotes').select('id').eq('video_id', id).eq('user_id', user.id).maybeSingle(),
          supabase.from('follows').select('id').eq('follower_id', user.id).eq('creator_id', vid.user_id).maybeSingle(),
        ]);
        if (active) {
          setBoosted(!!b);
          setDownvoted(!!d);
          setIsFollowing(!!f);
        }
      }

      // ── 5. Load comments (Talks) ───────────────────────────────────────────
      // Bug fix #4: omit 'role' from the profile sub-select — column absent
      // in the live schema causes PostgREST to return an error for every row.
      const { data: cs } = await supabase
        .from('comments')
        .select('*, profile:aupv_comment_profile(id, display_name, bio, avatar_url, created_at)')
        .eq('video_id', id)
        .order('created_at', { ascending: false })
        .limit(100);

      if (active) setComments((cs as unknown as FullComment[]) ?? []);

      if (active) setLoading(false);
    })();

    return () => { active = false; };
  }, [id, user]);

  // ── Boost ──────────────────────────────────────────────────────────────────
  // Busy ref prevents double-clicks. Optimistic update rolls back on DB error.
  const toggleBoost = async () => {
    if (!user) { navigate({ name: 'login' }); return; }
    if (boostBusy.current) return;
    boostBusy.current = true;
    try {
      if (boosted) {
        const { error: err } = await supabase
          .from('boosts').delete().eq('video_id', id).eq('user_id', user.id);
        if (err) return; // leave state unchanged on failure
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
      // Bug fix #8: omit 'role' from profile sub-select.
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
      } catch { /* clipboard unavailable */ }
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
      // 42P01 = undefined_table; PGRST116 = PostgREST table-not-found
      const isMissing = error.code === '42P01' || error.code === 'PGRST116' ||
        error.message?.toLowerCase().includes('does not exist');
      if (isMissing) {
        setReportUnavailable(true);
        return;
      }
      setReportError(error.code === '23505' ? 'You have already reported this video.' : 'Could not submit your report. Please try again.');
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

  // ── Render: loading skeleton ───────────────────────────────────────────────
  if (loading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
        <div className="aspect-video rounded-2xl bg-white/5 aupv-shimmer relative overflow-hidden" />
        <div className="mt-4 h-6 w-2/3 rounded bg-white/5" />
        <div className="mt-2 h-4 w-1/3 rounded bg-white/5" />
      </div>
    );
  }

  if (error || !video) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-24 text-center">
        <p className="text-slate-400">{error ?? 'Unable to load video.'}</p>
        <button onClick={() => navigate({ name: 'feed' })} className="mt-4 text-amber-400 hover:underline">
          Back to feed
        </button>
      </div>
    );
  }

  const isOwner = user?.id === video.user_id;

  // Bug fix #5: tags / visibility may be absent on the live schema — guard both.
  const tags: string[] = Array.isArray((video as Video & { tags?: string[] }).tags)
    ? (video as Video & { tags?: string[] }).tags!
    : [];

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      {/* Player */}
      <div className="overflow-hidden rounded-2xl border border-white/5 bg-black">
        <SecureVideo
          key={video.video_url}
          src={video.video_url}
          controls
          autoPlay
          playsInline
          className="aspect-video w-full bg-black"
        />
      </div>

      <div className="mt-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-xl font-bold leading-tight sm:text-2xl">{video.title}</h1>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Eye className="h-4 w-4" /> {formatCount(video.view_count)} views
          </div>
        </div>

        {video.description && (
          <p className="mt-2 whitespace-pre-wrap text-sm text-slate-300">{video.description}</p>
        )}

        {/* Bug fix #5: only render tags section when the array is non-empty */}
        {tags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <span key={tag} className="rounded-full bg-white/5 px-2.5 py-0.5 text-xs text-slate-400">
                #{tag}
              </span>
            ))}
          </div>
        )}

        {/* Action bar */}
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

      {/* Creator bar */}
      {creator && (
        <div className="mt-5 flex items-center gap-3 rounded-2xl border border-white/5 bg-[#14141c] p-3">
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
              disabled={!user}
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

      {/* Talks */}
      <div className="mt-6">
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

      {/* Report modal */}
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

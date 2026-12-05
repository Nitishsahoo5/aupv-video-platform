import { storageVideoPath } from '@/lib/videoStorage';
import { SecureVideo } from '@/components/SecureVideo';
import { SecureThumbnail } from '@/components/SecureThumbnail';
import { useEffect, useState } from 'react';
import { BarChart2, Eye, Zap, Users, Video as VideoIcon, Trash2, Edit2, Check, X, Loader2, Upload } from 'lucide-react';
import { supabase, type Video } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import { formatCount, timeAgo } from '@/lib/ui';

type StudioVideo = Video & { comment_count?: number };

type EditState = {
  id: string;
  title: string;
  description: string;
  visibility: 'public' | 'unlisted' | 'private';
  tags: string;
};

export function StudioPage() {
  const { user, profile } = useAuth();
  const [videos, setVideos] = useState<StudioVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [totalFollowers, setTotalFollowers] = useState(0);
  const [editing, setEditing] = useState<EditState | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    (async () => {
      const [{ data: vids }, { count: followers }] = await Promise.all([
        supabase
          .from('videos')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false }),
        supabase.from('follows').select('*', { count: 'exact', head: true }).eq('creator_id', user.id),
      ]);
      if (!active) return;
      setVideos((vids as StudioVideo[]) ?? []);
      setTotalFollowers(followers ?? 0);
      setLoading(false);
    })();
    return () => { active = false; };
  }, [user]);

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-24 text-center">
        <p className="text-slate-300">Sign in to access AUPV Studio.</p>
        <button onClick={() => navigate({ name: 'login' })} className="mt-4 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black">
          Sign in
        </button>
      </div>
    );
  }

  const totalViews = videos.reduce((s, v) => s + v.view_count, 0);
  const totalBoosts = videos.reduce((s, v) => s + v.boost_count, 0);

  const startEdit = (v: StudioVideo) => {
    setEditing({
      id: v.id,
      title: v.title,
      description: v.description,
      visibility: v.visibility ?? 'public',
      tags: (v.tags ?? []).join(', '),
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    if (!editing.title.trim()) {
      setSaveError('Title is required.');
      return;
    }
    setSaving(true);
    setSaveError(null);
    const current = videos.find((v) => v.id === editing.id);
    if (!current) { setSaveError('Video not found.'); setSaving(false); return; }
    const path = storageVideoPath(current.video_url);
    if (editing.visibility === 'private' && (!path || !path.startsWith(`${user.id}/`))) {
      setSaveError('Only videos in your own storage can be made private.');
      setSaving(false);
      return;
    }
    const videoUrl = editing.visibility === 'private' ? `storage:videos/${path}` : current.video_url;
    const { error } = await supabase
      .from('videos')
      .update({
        title: editing.title.trim(),
        description: editing.description.trim(),
        video_url: videoUrl,
        visibility: editing.visibility,
        tags: editing.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      })
      .eq('id', editing.id)
      .eq('user_id', user.id);
    if (error) {
      setSaveError('Save failed — please try again.');
    } else {
      setVideos((vs) =>
        vs.map((v) =>
          v.id === editing.id
            ? { ...v, title: editing.title.trim(), description: editing.description.trim(), video_url: videoUrl, visibility: editing.visibility, tags: editing.tags.split(',').map((tag) => tag.trim()).filter(Boolean) }
            : v
        )
      );
      setEditing(null);
      setSaveError(null);
    }
    setSaving(false);
  };

  const deleteVideo = async (vid: string) => {
    if (!confirm('Delete this video? This cannot be undone.')) return;
    setDeleting(vid);
    setDeleteError(null);
    try {
      const { data, error } = await supabase.from('videos').delete().eq('id', vid).eq('user_id', user.id).select('id').maybeSingle();
      if (error || !data) setDeleteError('Delete failed — please try again.');
      else setVideos((vs) => vs.filter((v) => v.id !== vid));
    } catch {
      setDeleteError('Delete failed — please try again.');
    } finally {
      setDeleting(null);
    }
  };

  const visibilityBadge = (v: 'public' | 'unlisted' | 'private') => {
    const map = {
      public: 'bg-emerald-500/15 text-emerald-400',
      unlisted: 'bg-amber-500/15 text-amber-400',
      private: 'bg-slate-500/15 text-slate-400',
    };
    return <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${map[v]}`}>{v}</span>;
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {/* Header */}
      <div className="mb-6 flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">AUPV Studio</h1>
          <p className="text-sm text-slate-400">Welcome back, {profile?.display_name}</p>
        </div>
        <button
          onClick={() => navigate({ name: 'upload' })}
          className="flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-pink-500 px-4 py-2.5 text-sm font-semibold text-black transition hover:scale-[1.02] active:scale-95"
        >
          <Upload className="h-4 w-4" /> Upload
        </button>
      </div>

      {/* Stats */}
      <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: 'Total Views', value: formatCount(totalViews), icon: Eye, color: 'text-sky-400' },
          { label: 'Total Boosts', value: formatCount(totalBoosts), icon: Zap, color: 'text-amber-400' },
          { label: 'Followers', value: formatCount(totalFollowers), icon: Users, color: 'text-pink-400' },
          { label: 'Videos', value: String(videos.length), icon: VideoIcon, color: 'text-violet-400' },
        ].map(({ label, value, icon: Icon, color }) => (
          <div key={label} className="rounded-2xl border border-white/5 bg-[#14141c] p-4">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Icon className={`h-4 w-4 ${color}`} />
              {label}
            </div>
            <p className="mt-2 text-2xl font-bold">{value}</p>
          </div>
        ))}
      </div>

      {deleteError && <p role="alert" className="mb-4 text-sm text-rose-400">{deleteError}</p>}

      {/* Video list */}
      <div className="rounded-2xl border border-white/5 bg-[#14141c] overflow-hidden">
        <div className="flex items-center gap-2 border-b border-white/5 px-5 py-4">
          <BarChart2 className="h-5 w-5 text-slate-400" />
          <h2 className="font-semibold">Your Videos</h2>
        </div>

        {loading ? (
          <div className="p-8 text-center text-slate-400">
            <Loader2 className="mx-auto h-6 w-6 aupv-spin" />
          </div>
        ) : videos.length === 0 ? (
          <div className="p-10 text-center text-slate-400">
            No videos yet.{' '}
            <button onClick={() => navigate({ name: 'upload' })} className="inline-flex min-h-11 items-center text-amber-400 hover:underline">
              Upload your first video
            </button>
          </div>
        ) : (
          <div className="divide-y divide-white/5">
            {videos.map((v) => (
              <div key={v.id} className="px-5 py-4">
                {editing?.id === v.id ? (
                  <div className="space-y-3 aupv-fade-up">
                    <input
                      value={editing.title}
                      onChange={(e) => setEditing((prev) => prev ? { ...prev, title: e.target.value } : prev)}
                      className="w-full rounded-lg border border-white/10 bg-[#0a0a0f] px-3 py-2 text-sm text-white focus:border-amber-400/50 focus:outline-none"
                      placeholder="Title"
                    />
                    <textarea
                      value={editing.description}
                      onChange={(e) => setEditing((prev) => prev ? { ...prev, description: e.target.value } : prev)}
                      rows={2}
                      className="w-full resize-none rounded-lg border border-white/10 bg-[#0a0a0f] px-3 py-2 text-sm text-white focus:border-amber-400/50 focus:outline-none"
                      placeholder="Description"
                    />
                    <input
                      value={editing.tags}
                      onChange={(e) => setEditing((prev) => prev ? { ...prev, tags: e.target.value } : prev)}
                      className="w-full rounded-lg border border-white/10 bg-[#0a0a0f] px-3 py-2 text-sm text-white focus:border-amber-400/50 focus:outline-none"
                      placeholder="Tags (comma separated)"
                    />
                    <select
                      value={editing.visibility}
                      onChange={(e) => setEditing((prev) => prev ? { ...prev, visibility: e.target.value as EditState['visibility'] } : prev)}
                      className="rounded-lg border border-white/10 bg-[#0a0a0f] px-3 py-2 text-sm text-white focus:border-amber-400/50 focus:outline-none"
                    >
                      <option value="public">Public</option>
                      <option value="unlisted">Unlisted</option>
                      <option value="private">Private</option>
                    </select>
                    <div className="flex gap-2">
                      <button
                        onClick={saveEdit}
                        disabled={saving}
                        className="flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-400 to-pink-500 px-4 py-2 text-sm font-semibold text-black disabled:opacity-50"
                      >
                        {saving ? <Loader2 className="h-4 w-4 aupv-spin" /> : <Check className="h-4 w-4" />} Save
                      </button>
                      <button onClick={() => { setEditing(null); setSaveError(null); }} className="rounded-lg bg-white/5 px-4 py-2 text-sm text-slate-300 hover:bg-white/10">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    {saveError && (
                      <p className="text-xs text-rose-400">{saveError}</p>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-4">
                    <button
                      onClick={() => navigate({ name: 'watch', id: v.id })}
                      className="shrink-0"
                    >
                      {v.thumbnail_url ? (
                        <SecureThumbnail
                          src={v.thumbnail_url}
                          alt={v.title}
                          className="h-14 w-24 rounded-lg object-cover bg-black"
                          fallback={<div className="h-14 w-24 rounded-lg bg-slate-900" />}
                        />
                      ) : (
                        <SecureVideo
                          src={v.video_url}
                          muted
                          playsInline
                          preload="metadata"
                          className="h-14 w-24 rounded-lg object-cover bg-black"
                        />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          onClick={() => navigate({ name: 'watch', id: v.id })}
                          className="truncate text-sm font-semibold hover:text-amber-400 transition"
                        >
                          {v.title}
                        </button>
                        {visibilityBadge(v.visibility ?? 'public')}
                        {v.is_quickclip && (
                          <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-400">
                            QuickClip
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-3 text-xs text-slate-500">
                        <span className="flex items-center gap-1"><Eye className="h-3 w-3" /> {formatCount(v.view_count)}</span>
                        <span className="flex items-center gap-1 text-amber-400"><Zap className="h-3 w-3" fill="currentColor" /> {formatCount(v.boost_count)}</span>
                        <span>{timeAgo(v.created_at)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => startEdit(v)}
                        className="rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-white transition"
                        title="Edit"
                      >
                        <Edit2 className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => deleteVideo(v.id)}
                        disabled={deleting === v.id}
                        className="rounded-lg p-2 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400 transition disabled:opacity-50"
                        title="Delete"
                      >
                        {deleting === v.id ? <Loader2 className="h-4 w-4 aupv-spin" /> : <Trash2 className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

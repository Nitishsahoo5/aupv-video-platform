import { SecureVideo } from '@/components/SecureVideo';
import { SecureThumbnail } from '@/components/SecureThumbnail';
import { useEffect, useState } from 'react';
import { History, Trash2, X, Loader2 } from 'lucide-react';
import { supabase, type Video, type Profile } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import { Avatar, timeAgo } from '@/lib/ui';

type HistoryEntry = {
  id: string;
  video_id: string;
  watched_at: string;
  video: (Video & { profile?: Profile }) | null;
};

export function HistoryPage() {
  const { user } = useAuth();
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    (async () => {
      const { data, error } = await supabase
        .from('watch_history')
        .select('id, video_id, watched_at, video:videos(*, profile:aupv_video_profile(id, display_name, bio, avatar_url, created_at))')
        .eq('user_id', user.id)
        .order('watched_at', { ascending: false })
        .limit(100);
      if (!active) return;
      if (error) {
        const isMissing = error.code === '42P01' || error.code === 'PGRST116' ||
          error.message?.toLowerCase().includes('does not exist');
        if (isMissing) setUnavailable(true);
      } else {
        setEntries((data as unknown as HistoryEntry[]) ?? []);
      }
      setLoading(false);
    })();
    return () => { active = false; };
  }, [user]);

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-24 text-center">
        <p className="text-slate-300">Sign in to view your watch history.</p>
        <button onClick={() => navigate({ name: 'login' })} className="mt-4 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black">
          Sign in
        </button>
      </div>
    );
  }

  const removeEntry = async (id: string) => {
    await supabase.from('watch_history').delete().eq('id', id).eq('user_id', user.id);
    setEntries((e) => e.filter((x) => x.id !== id));
  };

  const clearAll = async () => {
    if (!confirm('Clear all watch history?')) return;
    await supabase.from('watch_history').delete().eq('user_id', user.id);
    setEntries([]);
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <div className="mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-slate-600 to-slate-800">
            <History className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold">Watch History</h1>
            <p className="text-sm text-slate-400">{entries.length} videos</p>
          </div>
        </div>
        {entries.length > 0 && (
          <button
            onClick={clearAll}
            className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-2 text-sm text-slate-300 hover:bg-rose-500/10 hover:text-rose-400 transition"
          >
            <Trash2 className="h-4 w-4" /> Clear all
          </button>
        )}
      </div>

      {loading ? (
        <div className="py-16 text-center text-slate-400">
          <Loader2 className="mx-auto h-6 w-6 aupv-spin" />
        </div>
      ) : unavailable ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <History className="h-10 w-10 text-slate-600" />
          <p className="mt-3 text-slate-400">Watch History is not available yet.</p>
          <p className="mt-1 text-sm text-slate-500">This feature requires a database update (Migration 002).</p>
        </div>
      ) : entries.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <History className="h-10 w-10 text-slate-600" />
          <p className="mt-3 text-slate-400">No watch history yet.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {entries.map((entry) => {
            const v = entry.video;
            if (!v) return null;
            return (
              <div key={entry.id} className="group flex items-center gap-3 rounded-xl border border-white/5 bg-[#14141c] p-3 hover:border-white/10 transition">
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
                  <button
                    onClick={() => navigate({ name: 'watch', id: v.id })}
                    className="block truncate text-sm font-semibold text-white hover:text-amber-400 transition text-left"
                  >
                    {v.title}
                  </button>
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                    {v.profile && <Avatar profile={v.profile} size={16} />}
                    <span>{v.profile?.display_name}</span>
                    <span>·</span>
                    <span>{timeAgo(entry.watched_at)}</span>
                  </div>
                </div>
                <button
                  onClick={() => removeEntry(entry.id)}
                  className="shrink-0 rounded-lg p-2 text-slate-500 opacity-0 group-hover:opacity-100 hover:text-rose-400 transition"
                  title="Remove from history"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

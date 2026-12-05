import { SecureVideo } from '@/components/SecureVideo';
import { SecureThumbnail } from '@/components/SecureThumbnail';
import { useCallback, useEffect, useState } from 'react';
import { FolderHeart, Plus, Trash2, Loader2, X } from 'lucide-react';
import { supabase, type Collection, type Profile } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import { Avatar, formatCount } from '@/lib/ui';

type CollectionWithProfile = Collection & {
  profile?: Profile;
  item_count?: number;
  collection_items?: Array<{ count: number }> | { count: number };
};

export function CollectionsPage() {
  const { user } = useAuth();
  const [collections, setCollections] = useState<CollectionWithProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const { data, error: queryError } = await supabase
        .from('collections')
        .select('*, profile:aupv_collection_profile(id, display_name, bio, avatar_url, created_at), collection_items(count)');
      if (queryError) {
        setError(true);
        setCollections([]);
        return;
      }
      const rows = (data as unknown as CollectionWithProfile[] ?? []).map((c) => {
        const ci = c.collection_items;
        const count = Array.isArray(ci) ? ci[0]?.count ?? 0 : ci?.count ?? 0;
        return { ...c, item_count: count };
      });
      setCollections(rows);
    } catch {
      setError(true);
      setCollections([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    if (!user) {
      navigate({ name: 'login' });
      return;
    }
    if (!name.trim()) return;
    setBusy(true);
    const { data } = await supabase
      .from('collections')
      .insert({ user_id: user.id, name: name.trim(), description: desc.trim(), is_public: true })
      .select('id')
      .maybeSingle();
    setBusy(false);
    if (data) {
      setShowCreate(false);
      setName('');
      setDesc('');
      load();
    }
  };

  const remove = async (cid: string) => {
    if (!user) return;
    await supabase.from('collections').delete().eq('id', cid).eq('user_id', user.id);
    setCollections((c) => c.filter((x) => x.id !== cid));
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div className="mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-rose-400 to-pink-600">
            <FolderHeart className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold">Collections</h1>
            <p className="text-sm text-slate-400">Curated video playlists from the community.</p>
          </div>
        </div>
        {user && (
          <button
            onClick={() => setShowCreate(true)}
            className="flex min-h-11 items-center gap-2 rounded-lg bg-gradient-to-r from-amber-400 to-pink-500 px-4 py-2 text-sm font-semibold text-black transition hover:scale-[1.03] active:scale-95"
          >
            <Plus className="h-4 w-4" /> New
          </button>
        )}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-32 rounded-2xl bg-white/5 aupv-shimmer relative overflow-hidden" />
          ))}
        </div>
      ) : error ? (
        <p role="alert" className="py-12 text-center text-rose-400">
          Unable to load collections. Please try again.
        </p>
      ) : collections.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <FolderHeart className="h-10 w-10 text-slate-600" />
          <p className="mt-3 text-slate-400">No collections yet.</p>
          {user && (
            <button onClick={() => setShowCreate(true)} className="mt-4 text-amber-400 hover:underline">
              Create the first one
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {collections.map((c) => (
            <div
              key={c.id}
              className="group relative rounded-2xl border border-white/5 bg-[#14141c] p-4 transition hover:border-white/15"
            >
              <button onClick={() => navigate({ name: 'collection', id: c.id })} className="block w-full text-left">
                <div className="mb-3 flex h-20 items-center justify-center rounded-xl bg-gradient-to-br from-slate-800 to-slate-900">
                  <FolderHeart className="h-8 w-8 text-rose-400/60" />
                </div>
                <h3 className="truncate font-semibold">{c.name}</h3>
                <p className="mt-1 line-clamp-2 text-xs text-slate-400">
                  {c.description || 'No description'}
                </p>
                <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
                  {c.profile && <Avatar profile={c.profile} size={20} />}
                  <span className="truncate">{c.profile?.display_name}</span>
                  <span>· {c.item_count ?? 0} videos</span>
                </div>
              </button>
              {user?.id === c.user_id && (
                <button
                  onClick={() => remove(c.id)}
                  className="absolute right-3 top-3 rounded-lg bg-black/50 p-1.5 text-slate-400 opacity-0 transition group-hover:opacity-100 hover:text-rose-400"
                  aria-label="Delete collection"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setShowCreate(false)}>
          <div
            className="max-h-[calc(100vh-2rem)] max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-white/10 bg-[#14141c] p-6 aupv-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold">New collection</h2>
              <button onClick={() => setShowCreate(false)} className="text-slate-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Collection name"
                maxLength={80}
                className="w-full rounded-lg border border-white/10 bg-[#0a0a0f] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400/50 focus:outline-none"
              />
              <textarea
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="Description (optional)"
                rows={3}
                className="w-full resize-none rounded-lg border border-white/10 bg-[#0a0a0f] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400/50 focus:outline-none"
              />
              <button
                onClick={create}
                disabled={busy || !name.trim()}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-amber-400 to-pink-500 px-4 py-2.5 text-sm font-semibold text-black disabled:opacity-50"
              >
                {busy && <Loader2 className="h-4 w-4 aupv-spin" />} Create
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function CollectionDetailPage({ id }: { id: string }) {
  const { user } = useAuth();
  const [collection, setCollection] = useState<Collection | null>(null);
  const [videos, setVideos] = useState<{ id: string; title: string; video_url: string; thumbnail_url?: string; boost_count: number; profile?: Profile }[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      const { data: col } = await supabase.from('collections').select('*').eq('id', id).maybeSingle();
      if (!active) return;
      setCollection(col as Collection);

      const { data: items } = await supabase
        .from('collection_items')
        .select('video_id')
        .eq('collection_id', id);
      const ids = (items ?? []).map((i) => i.video_id);
      if (ids.length) {
        const { data: vids } = await supabase
          .from('videos')
          .select('id, title, video_url, thumbnail_url, boost_count, profile:aupv_video_profile(id, display_name, bio, avatar_url, created_at)')
          .in('id', ids);
        if (active) setVideos((vids as unknown as typeof videos) ?? []);
      }
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [id]);

  const removeVideo = async (vid: string) => {
    if (!user) return;
    await supabase.from('collection_items').delete().eq('collection_id', id).eq('video_id', vid).eq('added_by', user.id);
    setVideos((v) => v.filter((x) => x.id !== vid));
  };

  if (loading) return <div className="mx-auto max-w-5xl px-4 py-6"><div className="h-24 rounded-2xl bg-white/5 aupv-shimmer relative overflow-hidden" /></div>;
  if (!collection) return <div className="py-24 text-center text-slate-400">Collection not found.</div>;

  const isOwner = user?.id === collection.user_id;

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <div className="mb-6 rounded-2xl border border-white/5 bg-[#14141c] p-5">
        <h1 className="text-2xl font-bold">{collection.name}</h1>
        {collection.description && <p className="mt-1 text-sm text-slate-400">{collection.description}</p>}
        <p className="mt-2 text-xs text-slate-500">{videos.length} videos</p>
      </div>

      {videos.length === 0 ? (
        <p className="py-16 text-center text-slate-400">This collection has no videos yet.</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {videos.map((v) => (
            <div key={v.id} className="group relative rounded-2xl overflow-hidden border border-white/5 bg-[#14141c]">
              <button onClick={() => navigate({ name: 'watch', id: v.id })} className="block w-full text-left">
                {v.thumbnail_url ? (
                  <SecureThumbnail
                    src={v.thumbnail_url}
                    alt={v.title}
                    className="aspect-video w-full bg-black object-cover"
                    fallback={<div className="aspect-video w-full bg-slate-900" />}
                  />
                ) : (
                  <SecureVideo src={v.video_url} muted loop playsInline preload="metadata" className="aspect-video w-full bg-black object-cover"
                    onMouseEnter={(e) => e.currentTarget.play().catch(() => {})}
                    onMouseLeave={(e) => { e.currentTarget.pause(); e.currentTarget.currentTime = 0; }}
                  />
                )}
                <div className="p-3">
                  <h3 className="line-clamp-2 text-sm font-semibold">{v.title}</h3>
                  <p className="mt-1 text-xs text-slate-400">{v.profile?.display_name}</p>
                  <p className="mt-1 text-xs text-amber-400">{formatCount(v.boost_count)} boosts</p>
                </div>
              </button>
              {isOwner && (
                <button
                  onClick={() => removeVideo(v.id)}
                  className="absolute right-2 top-2 rounded-lg bg-black/60 p-1.5 text-slate-300 opacity-0 transition group-hover:opacity-100 hover:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

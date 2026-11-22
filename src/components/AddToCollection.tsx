import { useState } from 'react';
import { Loader2, FolderHeart, Check, Plus, X } from 'lucide-react';
import { supabase, type Collection } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';

export function AddToCollection({ videoId }: { videoId: string }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  if (!user) return null;

  const openModal = async () => {
    setOpen(true);
    setLoading(true);
    const [{ data: cols }, { data: items }] = await Promise.all([
      supabase.from('collections').select('*').eq('user_id', user.id),
      supabase.from('collection_items').select('collection_id').eq('video_id', videoId),
    ]);
    setCollections((cols as Collection[]) ?? []);
    setAdded(new Set((items ?? []).map((i) => i.collection_id)));
    setLoading(false);
  };

  const toggle = async (col: Collection) => {
    if (added.has(col.id)) {
      await supabase.from('collection_items').delete().eq('collection_id', col.id).eq('video_id', videoId);
      setAdded((s) => {
        const n = new Set(s);
        n.delete(col.id);
        return n;
      });
    } else {
      await supabase.from('collection_items').insert({ collection_id: col.id, video_id: videoId, added_by: user.id });
      setAdded((s) => new Set(s).add(col.id));
    }
  };

  const createAndAdd = async () => {
    if (!newName.trim()) return;
    setCreating(true);
    const { data } = await supabase
      .from('collections')
      .insert({ user_id: user.id, name: newName.trim(), is_public: true })
      .select('*')
      .maybeSingle();
    if (data) {
      await supabase.from('collection_items').insert({ collection_id: data.id, video_id: videoId, added_by: user.id });
      setCollections((c) => [data as Collection, ...c]);
      setAdded((s) => new Set(s).add(data.id));
      setNewName('');
    }
    setCreating(false);
  };

  return (
    <>
      <button
        onClick={openModal}
        className="flex min-h-11 items-center gap-2 rounded-full bg-white/5 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-white/10 active:scale-95"
      >
        <FolderHeart className="h-4 w-4" /> Add to collection
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setOpen(false)}>
          <div
            className="max-h-[calc(100vh-2rem)] max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-white/10 bg-[#14141c] p-5 aupv-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold">Add to collection</h2>
              <button onClick={() => setOpen(false)} className="text-slate-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-4 flex gap-2">
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="New collection name"
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0a0a0f] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-amber-400/50 focus:outline-none"
              />
              <button
                onClick={createAndAdd}
                disabled={creating || !newName.trim()}
                className="flex items-center gap-1 rounded-lg bg-gradient-to-r from-amber-400 to-pink-500 px-3 py-2 text-sm font-semibold text-black disabled:opacity-50"
              >
                {creating ? <Loader2 className="h-4 w-4 aupv-spin" /> : <Plus className="h-4 w-4" />}
              </button>
            </div>

            {loading ? (
              <div className="py-8 text-center text-slate-400">
                <Loader2 className="mx-auto h-5 w-5 aupv-spin" />
              </div>
            ) : collections.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">Create a collection above to get started.</p>
            ) : (
              <div className="max-h-72 space-y-1 overflow-y-auto">
                {collections.map((c) => {
                  const inIt = added.has(c.id);
                  return (
                    <button
                      key={c.id}
                      onClick={() => toggle(c)}
                      className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm transition ${
                        inIt ? 'bg-emerald-500/10 text-white' : 'hover:bg-white/5 text-slate-200'
                      }`}
                    >
                      <span className="truncate">{c.name}</span>
                      {inIt ? <Check className="h-4 w-4 text-emerald-400" /> : <Plus className="h-4 w-4 text-slate-400" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

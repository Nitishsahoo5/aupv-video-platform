import { useEffect, useState } from 'react';
import { supabase, type VideoWithProfile, type Collection } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import { Avatar } from '@/lib/ui';
import { VideoCard, VideoCardSkeleton } from '@/components/VideoCard';
import { Loader2, Save } from 'lucide-react';

export function ProfilePage() {
  const { user, profile, signOut, refreshProfile } = useAuth();
  const [videos, setVideos] = useState<VideoWithProfile[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [followers, setFollowers] = useState(0);
  const [following, setFollowing] = useState(0);

  useEffect(() => {
    setDisplayName(profile?.display_name ?? '');
    setBio(profile?.bio ?? '');
  }, [profile]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    (async () => {
      const [{ data: vids }, { data: cols }, { count: f }, { count: fg }] = await Promise.all([
        supabase
          .from('videos')
          .select('*, profile:aupv_video_profile(id, display_name, bio, avatar_url, created_at)')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false }),
        supabase.from('collections').select('*').eq('user_id', user.id).order('created_at', { ascending: false }),
        supabase.from('follows').select('*', { count: 'exact', head: true }).eq('creator_id', user.id),
        supabase.from('follows').select('*', { count: 'exact', head: true }).eq('follower_id', user.id),
      ]);
      if (!active) return;
      setVideos((vids as unknown as VideoWithProfile[]) ?? []);
      setCollections((cols as Collection[]) ?? []);
      setFollowers(f ?? 0);
      setFollowing(fg ?? 0);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [user]);

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-24 text-center">
        <p className="text-slate-300">Sign in to view your channel.</p>
        <button onClick={() => navigate({ name: 'login' })} className="mt-4 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black">
          Sign in
        </button>
      </div>
    );
  }

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const { data, error } = await supabase.from('profiles').update({ display_name: displayName.trim(), bio: bio.trim() }).eq('id', user.id).select('id').maybeSingle();
      if (error || !data) { setSaveError('Profile save failed — please try again.'); return; }
      await refreshProfile();
      setEditing(false);
    } catch {
      setSaveError('Profile save failed — please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div className="relative h-32 sm:h-40 overflow-hidden rounded-2xl bg-gradient-to-br from-slate-800 via-slate-900 to-black">
        <div className="absolute inset-0 bg-gradient-to-r from-amber-500/10 to-pink-500/10" />
      </div>

      <div className="relative -mt-12 flex flex-col gap-4 px-4 sm:flex-row sm:items-end sm:gap-6">
        {profile && <Avatar profile={profile} size={96} className="ring-4 ring-[#0a0a0f]" />}
        <div className="flex-1 min-w-0">
          {editing ? (
            <div className="space-y-2">
              {saveError && <p role="alert" className="text-sm text-rose-400">{saveError}</p>}
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full max-w-xs rounded-lg border border-white/10 bg-[#0a0a0f] px-3 py-2 text-sm text-white focus:border-amber-400/50 focus:outline-none"
                placeholder="Display name"
              />
              <textarea
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                rows={2}
                className="w-full max-w-md resize-none rounded-lg border border-white/10 bg-[#0a0a0f] px-3 py-2 text-sm text-white focus:border-amber-400/50 focus:outline-none"
                placeholder="Bio"
              />
            </div>
          ) : (
            <>
              <h1 className="text-2xl font-bold">{profile?.display_name ?? 'Your channel'}</h1>
              <p className="mt-1 text-sm text-slate-400">{profile?.bio || 'No bio yet.'}</p>
              <div className="mt-2 flex items-center gap-4 text-sm text-slate-400">
                <span><span className="font-semibold text-white">{followers}</span> followers</span>
                <span><span className="font-semibold text-white">{following}</span> following</span>
                <span><span className="font-semibold text-white">{videos.length}</span> videos</span>
              </div>
            </>
          )}
        </div>
        <div className="flex gap-2">
          {editing ? (
            <>
              <button onClick={save} disabled={saving} className="flex items-center gap-2 rounded-full bg-gradient-to-r from-amber-400 to-pink-500 px-4 py-2 text-sm font-semibold text-black disabled:opacity-50">
                {saving ? <Loader2 className="h-4 w-4 aupv-spin" /> : <Save className="h-4 w-4" />} Save
              </button>
              <button onClick={() => setEditing(false)} className="rounded-full bg-white/5 px-4 py-2 text-sm text-slate-200 hover:bg-white/10">Cancel</button>
            </>
          ) : (
            <>
              <button onClick={() => setEditing(true)} className="rounded-full bg-white/5 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-white/10">Edit profile</button>
              <button onClick={() => navigate({ name: 'upload' })} className="rounded-full bg-gradient-to-r from-amber-400 to-pink-500 px-4 py-2 text-sm font-semibold text-black">Upload</button>
              <button disabled={signingOut} onClick={async () => {
                setLogoutError(null);
                setSigningOut(true);
                const { error } = await signOut();
                setSigningOut(false);
                if (error) { setLogoutError('Unable to sign out. Please try again.'); return; }
                navigate({ name: 'feed' });
              }} className="rounded-full bg-white/5 px-4 py-2 text-sm text-slate-300 hover:bg-white/10 hover:text-rose-400">Sign out</button>
              {logoutError && <p role="alert" className="text-sm text-rose-400">{logoutError}</p>}
            </>
          )}
        </div>
      </div>

      <div className="mt-8">
        <h2 className="mb-4 text-lg font-bold">Your videos</h2>
        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => <VideoCardSkeleton key={i} />)}
          </div>
        ) : videos.length === 0 ? (
          <div className="rounded-2xl border border-white/5 bg-[#14141c] p-10 text-center text-slate-400">
            You haven't uploaded any videos yet.
            <div className="mt-3">
              <button onClick={() => navigate({ name: 'upload' })} className="text-amber-400 hover:underline">Upload your first video</button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {videos.map((v) => <VideoCard key={v.id} video={v} />)}
          </div>
        )}
      </div>

      {collections.length > 0 && (
        <div className="mt-8">
          <h2 className="mb-4 text-lg font-bold">Your collections</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {collections.map((c) => (
              <button key={c.id} onClick={() => navigate({ name: 'collection', id: c.id })} className="rounded-2xl border border-white/5 bg-[#14141c] p-4 text-left hover:border-white/15 transition">
                <h3 className="truncate font-semibold">{c.name}</h3>
                <p className="mt-1 line-clamp-2 text-xs text-slate-400">{c.description || 'No description'}</p>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

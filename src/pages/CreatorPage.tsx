import { useEffect, useState } from 'react';
import { supabase, type Profile, type VideoWithProfile } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import { Avatar, formatCount } from '@/lib/ui';
import { VideoCard } from '@/components/VideoCard';

export function CreatorPage({ id }: { id: string }) {
  const { user } = useAuth();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [videos, setVideos] = useState<VideoWithProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [followers, setFollowers] = useState(0);
  const [isFollowing, setIsFollowing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    (async () => {
      const { data: prof } = await supabase
        .from('profiles')
        .select('id, display_name, bio, avatar_url, created_at')
        .eq('id', id)
        .maybeSingle();
      if (!active) return;
      if (!prof) {
        setError('Creator not found.');
        setLoading(false);
        return;
      }
      setProfile(prof as Profile);

      const [{ data: vids }, { count }] = await Promise.all([
        supabase
          .from('videos')
          .select('*, profile:aupv_video_profile(id, display_name, bio, avatar_url, created_at)')
          .eq('user_id', id)
          .order('created_at', { ascending: false }),
        supabase.from('follows').select('*', { count: 'exact', head: true }).eq('creator_id', id),
      ]);
      if (!active) return;
      const rawVideos = (vids as unknown as VideoWithProfile[]) ?? [];
      const isOwnProfile = user?.id === id;
      setVideos(isOwnProfile ? rawVideos : rawVideos.filter((v) => (v.visibility ?? 'public') === 'public'));
      setFollowers(count ?? 0);

      if (user) {
        const { data: f } = await supabase
          .from('follows')
          .select('id')
          .eq('follower_id', user.id)
          .eq('creator_id', id)
          .maybeSingle();
        if (active) setIsFollowing(!!f);
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [id, user]);

  const toggleFollow = async () => {
    if (!user) {
      navigate({ name: 'login' });
      return;
    }
    if (isFollowing) {
      await supabase.from('follows').delete().eq('follower_id', user.id).eq('creator_id', id);
      setIsFollowing(false);
      setFollowers((c) => c - 1);
    } else {
      await supabase.from('follows').insert({ follower_id: user.id, creator_id: id });
      setIsFollowing(true);
      setFollowers((c) => c + 1);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="h-32 rounded-2xl bg-white/5 aupv-shimmer relative overflow-hidden" />
      </div>
    );
  }
  if (error || !profile) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-24 text-center text-slate-400">
        {error ?? 'Creator not found.'}
      </div>
    );
  }

  const isOwn = user?.id === profile.id;
  const totalBoosts = videos.reduce((s, v) => s + v.boost_count, 0);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {/* Banner */}
      <div className="relative h-32 sm:h-40 overflow-hidden rounded-2xl bg-gradient-to-br from-slate-800 via-slate-900 to-black">
        <div className="absolute inset-0 bg-gradient-to-r from-amber-500/10 to-pink-500/10" />
      </div>

      <div className="relative -mt-12 flex flex-col gap-4 px-4 sm:flex-row sm:items-end sm:gap-6">
        <Avatar profile={profile} size={96} className="ring-4 ring-[#0a0a0f]" />
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold">{profile.display_name}</h1>
          <p className="mt-1 text-sm text-slate-400">{profile.bio || 'Creator on AUPV'}</p>
          <div className="mt-2 flex items-center gap-4 text-sm text-slate-400">
            <span>
              <span className="font-semibold text-white">{followers}</span> followers
            </span>
            <span>
              <span className="font-semibold text-white">{videos.length}</span> videos
            </span>
            <span>
              <span className="font-semibold text-amber-400">{formatCount(totalBoosts)}</span> boosts
            </span>
          </div>
        </div>
        {!isOwn && (
          <button
            onClick={toggleFollow}
            className={`rounded-full px-5 py-2.5 text-sm font-semibold transition active:scale-95 ${
              isFollowing
                ? 'bg-white/5 text-slate-200 hover:bg-white/10'
                : 'bg-white text-black hover:bg-slate-200'
            }`}
          >
            {isFollowing ? 'Following' : 'Follow'}
          </button>
        )}
        {isOwn && (
          <button
            onClick={() => navigate({ name: 'upload' })}
            className="rounded-full bg-gradient-to-r from-amber-400 to-pink-500 px-5 py-2.5 text-sm font-semibold text-black"
          >
            Upload video
          </button>
        )}
      </div>

      <div className="mt-8">
        <h2 className="mb-4 text-lg font-bold">Videos</h2>
        {videos.length === 0 ? (
          <p className="py-16 text-center text-slate-400">No videos uploaded yet.</p>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {videos.map((v) => (
              <VideoCard key={v.id} video={v} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

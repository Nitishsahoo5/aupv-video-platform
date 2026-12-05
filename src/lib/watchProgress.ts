import { supabase } from './supabase';

export interface WatchProgressRecord {
  video_id: string;
  progress_sec: number;
  duration_sec: number;
  watched_at: string;
  title?: string;
  thumbnail_url?: string;
  creator_name?: string;
}

const STORAGE_KEY = 'aupv_watch_progress';

function getLocalStore(): Record<string, WatchProgressRecord> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function setLocalStore(store: Record<string, WatchProgressRecord>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // localStorage full or restricted
  }
}

/**
 * Save watch progress for a video.
 * Always saves to localStorage (for instant resumption and anonymous viewers).
 * If user is authenticated, also syncs to Supabase public.watch_history.
 */
export async function saveWatchProgress(
  videoId: string,
  progressSec: number,
  durationSec: number,
  user?: { id: string } | null,
  metadata?: { title?: string; thumbnail_url?: string; creator_name?: string }
): Promise<void> {
  if (!videoId || progressSec < 0) return;

  const progress = Math.floor(progressSec);
  const duration = Math.floor(durationSec);
  const now = new Date().toISOString();

  // 1. Save to localStorage
  const store = getLocalStore();
  store[videoId] = {
    video_id: videoId,
    progress_sec: progress,
    duration_sec: duration,
    watched_at: now,
    ...(metadata?.title ? { title: metadata.title } : {}),
    ...(metadata?.thumbnail_url ? { thumbnail_url: metadata.thumbnail_url } : {}),
    ...(metadata?.creator_name ? { creator_name: metadata.creator_name } : {}),
  };
  setLocalStore(store);

  // 2. If authenticated, sync to Supabase watch_history (gracefully handle unapplied table)
  if (user?.id) {
    try {
      await supabase.from('watch_history').upsert(
        {
          user_id: user.id,
          video_id: videoId,
          progress_sec: progress,
          watched_at: now,
        },
        { onConflict: 'user_id,video_id' }
      );
    } catch {
      // Table may not exist yet or network error; localStorage ensures continuity
    }
  }
}

/**
 * Get saved watch progress for a video.
 * Returns saved seconds if within valid resumption window (5s < progress < duration - 10s), or null.
 */
export async function getWatchProgress(
  videoId: string,
  user?: { id: string } | null
): Promise<number | null> {
  if (!videoId) return null;

  // Check localStorage first
  const store = getLocalStore();
  const localRec = store[videoId];

  if (localRec && localRec.progress_sec >= 5) {
    if (localRec.duration_sec > 0 && localRec.progress_sec >= localRec.duration_sec - 10) {
      return null; // Completed or near the end
    }
    return localRec.progress_sec;
  }

  // If authenticated and no local record, check Supabase
  if (user?.id) {
    try {
      const { data, error } = await supabase
        .from('watch_history')
        .select('progress_sec, video:videos(duration_sec)')
        .eq('user_id', user.id)
        .eq('video_id', videoId)
        .maybeSingle();

      if (!error && data && typeof data.progress_sec === 'number' && data.progress_sec >= 5) {
        const videoData = (data as unknown as { video?: { duration_sec?: number } | null }).video;
        const duration = videoData?.duration_sec || 0;
        if (duration > 0 && data.progress_sec >= duration - 10) {
          return null;
        }
        return data.progress_sec;
      }
    } catch {
      // Ignore database errors
    }
  }

  return null;
}

/**
 * Get list of partially watched videos for the "Continue Watching" shelf.
 * Filtered to videos with at least 5s progress and not completed (< duration - 10s).
 */
export async function getContinueWatchingList(
  user?: { id: string } | null
): Promise<WatchProgressRecord[]> {
  const store = getLocalStore();
  const list: WatchProgressRecord[] = Object.values(store).filter(
    (item) => item.progress_sec >= 5 && (item.duration_sec <= 0 || item.progress_sec < item.duration_sec - 10)
  );

  // If authenticated, also try to fetch from Supabase to merge any from other devices
  if (user?.id) {
    try {
      const { data } = await supabase
        .from('watch_history')
        .select('video_id, progress_sec, watched_at, video:videos(id, title, thumbnail_url, duration_sec, profile:aupv_video_profile(display_name))')
        .eq('user_id', user.id)
        .order('watched_at', { ascending: false })
        .limit(10);

      if (data && Array.isArray(data)) {
        interface HistoryRow {
          video_id: string;
          progress_sec: number;
          watched_at?: string;
          video?: {
            id?: string;
            title?: string;
            thumbnail_url?: string;
            duration_sec?: number;
            profile?: { display_name?: string } | null;
          } | null;
        }
        for (const row of data as unknown as HistoryRow[]) {
          if (!row.video_id || !row.progress_sec || row.progress_sec < 5) continue;
          const v = row.video;
          const duration = v?.duration_sec || 0;
          if (duration > 0 && row.progress_sec >= duration - 10) continue;

          if (!store[row.video_id]) {
            list.push({
              video_id: row.video_id,
              progress_sec: row.progress_sec,
              duration_sec: duration,
              watched_at: row.watched_at || new Date().toISOString(),
              title: v?.title,
              thumbnail_url: v?.thumbnail_url,
              creator_name: v?.profile?.display_name,
            });
          }
        }
      }
    } catch {
      // Ignore DB errors
    }
  }

  // Sort by watched_at descending, limit to 8
  return list
    .sort((a, b) => new Date(b.watched_at).getTime() - new Date(a.watched_at).getTime())
    .slice(0, 8);
}

/**
 * Remove an item from Continue Watching.
 */
export async function removeContinueWatching(
  videoId: string,
  user?: { id: string } | null
): Promise<void> {
  const store = getLocalStore();
  delete store[videoId];
  setLocalStore(store);

  if (user?.id) {
    try {
      await supabase
        .from('watch_history')
        .delete()
        .eq('user_id', user.id)
        .eq('video_id', videoId);
    } catch {
      // Ignore DB errors
    }
  }
}

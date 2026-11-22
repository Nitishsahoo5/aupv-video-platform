import { supabase } from './supabase';

const STORAGE_KEY = 'aupv_watch_later';
const COLLECTION_NAME = 'Watch Later';

function getLocalWatchLater(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function setLocalWatchLater(ids: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage error
  }
}

/**
 * Cache for user's Watch Later collection ID
 */
let cachedCollectionId: { userId: string; collectionId: string } | null = null;

async function getOrCreateWatchLaterCollection(userId: string): Promise<string | null> {
  if (cachedCollectionId && cachedCollectionId.userId === userId) {
    return cachedCollectionId.collectionId;
  }

  try {
    // Check if collection exists
    const { data: existing } = await supabase
      .from('collections')
      .select('id')
      .eq('user_id', userId)
      .eq('name', COLLECTION_NAME)
      .maybeSingle();

    if (existing?.id) {
      cachedCollectionId = { userId, collectionId: existing.id };
      return existing.id;
    }

    // Create private Watch Later collection
    const { data: created } = await supabase
      .from('collections')
      .insert({
        user_id: userId,
        name: COLLECTION_NAME,
        description: 'Private collection of videos saved to watch later.',
        is_public: false,
      })
      .select('id')
      .maybeSingle();

    if (created?.id) {
      cachedCollectionId = { userId, collectionId: created.id };
      return created.id;
    }
  } catch {
    // DB error
  }

  return null;
}

/**
 * Check whether a video is saved in Watch Later.
 */
export async function isWatchLater(
  videoId: string,
  user?: { id: string } | null
): Promise<boolean> {
  if (!videoId) return false;

  const localIds = getLocalWatchLater();
  if (localIds.includes(videoId)) return true;

  if (user?.id) {
    try {
      const colId = await getOrCreateWatchLaterCollection(user.id);
      if (colId) {
        const { data } = await supabase
          .from('collection_items')
          .select('id')
          .eq('collection_id', colId)
          .eq('video_id', videoId)
          .maybeSingle();
        if (data?.id) return true;
      }
    } catch {
      // Ignore
    }
  }

  return false;
}

/**
 * Toggle a video in Watch Later.
 * Returns the new state (true if saved, false if removed).
 */
export async function toggleWatchLater(
  videoId: string,
  user?: { id: string } | null
): Promise<boolean> {
  if (!videoId) return false;

  const localIds = getLocalWatchLater();
  const currentlySaved = localIds.includes(videoId);

  let nowSaved: boolean;
  if (currentlySaved) {
    const updated = localIds.filter((id) => id !== videoId);
    setLocalWatchLater(updated);
    nowSaved = false;
  } else {
    const updated = [...localIds, videoId];
    setLocalWatchLater(updated);
    nowSaved = true;
  }

  // Sync with Supabase if logged in
  if (user?.id) {
    try {
      const colId = await getOrCreateWatchLaterCollection(user.id);
      if (colId) {
        if (nowSaved) {
          await supabase.from('collection_items').insert({
            collection_id: colId,
            video_id: videoId,
            added_by: user.id,
          });
        } else {
          await supabase
            .from('collection_items')
            .delete()
            .eq('collection_id', colId)
            .eq('video_id', videoId);
        }
      }
    } catch {
      // Ignore DB error
    }
  }

  // Dispatch custom window event so all cards / action bars update synchronously
  window.dispatchEvent(
    new CustomEvent('aupv_watch_later_change', {
      detail: { videoId, saved: nowSaved },
    })
  );

  return nowSaved;
}

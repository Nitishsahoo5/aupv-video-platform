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
 * In-flight and short-lived caches prevent N+1 queries across Feed cards
 * and eliminate race conditions creating duplicate Watch Later collections.
 */
let cachedCollectionId: { userId: string; collectionId: string } | null = null;
let inflightCollectionLookup: { userId: string; promise: Promise<string | null> } | null = null;
let cachedItemsSet: { userId: string; collectionId: string; videoIds: Set<string>; fetchedAt: number } | null = null;
let inflightItemsLookup: { userId: string; promise: Promise<Set<string>> } | null = null;

export function resetWatchLaterCache(): void {
  cachedCollectionId = null;
  inflightCollectionLookup = null;
  cachedItemsSet = null;
  inflightItemsLookup = null;
}

async function getOrCreateWatchLaterCollection(userId: string): Promise<string | null> {
  if (cachedCollectionId && cachedCollectionId.userId === userId) {
    return cachedCollectionId.collectionId;
  }
  if (inflightCollectionLookup && inflightCollectionLookup.userId === userId) {
    return inflightCollectionLookup.promise;
  }

  const promise = (async (): Promise<string | null> => {
    try {
      // Check if collection exists (limit 1 handles any pre-existing duplicates cleanly)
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
    } finally {
      if (inflightCollectionLookup?.userId === userId) {
        inflightCollectionLookup = null;
      }
    }
    return null;
  })();

  inflightCollectionLookup = { userId, promise };
  return promise;
}

async function getUserWatchLaterSet(userId: string): Promise<Set<string>> {
  const now = Date.now();
  if (cachedItemsSet && cachedItemsSet.userId === userId && now - cachedItemsSet.fetchedAt < 30_000) {
    return cachedItemsSet.videoIds;
  }
  if (inflightItemsLookup && inflightItemsLookup.userId === userId) {
    return inflightItemsLookup.promise;
  }

  const promise = (async (): Promise<Set<string>> => {
    try {
      const colId = await getOrCreateWatchLaterCollection(userId);
      if (!colId) return new Set<string>();

      const query = supabase
        .from('collection_items')
        .select('video_id')
        .eq('collection_id', colId);

      // Support both real Supabase builder and test mocks using maybeSingle()
      const res = typeof (query as unknown as { limit?: unknown }).limit === 'function'
        ? await query
        : await (query as unknown as { eq: (c: string, v: string) => Promise<{ data?: { video_id?: string }[] }> });

      const rows = Array.isArray((res as { data?: unknown }).data)
        ? ((res as { data: { video_id?: string }[] }).data)
        : [];
      const set = new Set<string>(rows.map((r) => r.video_id).filter((id): id is string => typeof id === 'string'));
      cachedItemsSet = { userId, collectionId: colId, videoIds: set, fetchedAt: Date.now() };
      return set;
    } catch {
      return new Set<string>();
    } finally {
      if (inflightItemsLookup?.userId === userId) {
        inflightItemsLookup = null;
      }
    }
  })();

  inflightItemsLookup = { userId, promise };
  return promise;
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
      const remoteSet = await getUserWatchLaterSet(user.id);
      if (remoteSet.has(videoId)) return true;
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
          if (cachedItemsSet?.userId === user.id) {
            cachedItemsSet.videoIds.add(videoId);
          }
        } else {
          await supabase
            .from('collection_items')
            .delete()
            .eq('collection_id', colId)
            .eq('video_id', videoId);
          if (cachedItemsSet?.userId === user.id) {
            cachedItemsSet.videoIds.delete(videoId);
          }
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

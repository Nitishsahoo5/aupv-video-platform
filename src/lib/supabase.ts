import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string;
const anonKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY) as string;

export const supabase = createClient(url, anonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

// ─── Live-schema types (migration 001 only) ───────────────────────────────────
// Columns added by migration 002 (role, tags, visibility, notifications,
// watch_history, video_reports) are marked optional so code written for the
// upgraded schema compiles and degrades gracefully against the live DB until
// the migration is applied.

export type Profile = {
  id: string;
  display_name: string;
  bio: string;
  avatar_url: string;
  created_at: string;
  // migration 002 — absent until applied
  role?: 'user' | 'moderator' | 'admin';
};

export type Video = {
  id: string;
  user_id: string;
  title: string;
  description: string;
  video_url: string;
  thumbnail_url: string;
  duration_sec: number;
  view_count: number;
  boost_count: number;
  downvote_count: number;
  is_quickclip: boolean;
  created_at: string;
  // migration 002 — absent until applied
  visibility?: 'public' | 'unlisted' | 'private';
  tags?: string[];
};

export type Comment = {
  id: string;
  user_id: string;
  video_id: string;
  body: string;
  created_at: string;
  profile?: Profile;
};

export type Collection = {
  id: string;
  user_id: string;
  name: string;
  description: string;
  is_public: boolean;
  created_at: string;
  profile?: Profile;
};

export type CollectionItem = {
  id: string;
  collection_id: string;
  video_id: string;
  added_by: string;
  created_at: string;
};

export type VideoWithProfile = Video & { profile?: Profile };

// migration 002 types — used by pages that are gated behind the migration
export type Notification = {
  id: string;
  user_id: string;
  type: 'new_follower' | 'new_video' | 'comment_reply' | 'system';
  title: string;
  body: string;
  link: string;
  is_read: boolean;
  created_at: string;
};

export type WatchHistoryEntry = {
  id: string;
  user_id: string;
  video_id: string;
  progress_sec: number;
  watched_at: string;
  video?: VideoWithProfile;
};

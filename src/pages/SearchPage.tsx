import { useEffect, useState, useRef, useCallback } from 'react';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { supabase, type VideoWithProfile } from '@/lib/supabase';
import { VideoCard, VideoCardSkeleton } from '@/components/VideoCard';
import { navigate } from '@/lib/router';

type SortOption = 'relevance' | 'newest' | 'popular';
type FilterType = 'all' | 'quickclips' | 'videos';
const PAGE_SIZE = 12;

/**
 * Sanitizes a user search query before interpolating into PostgREST `.or()` filters,
 * stripping filter syntax metacharacters (`,`, `(`, `)`, `*`) and escaping LIKE wildcards.
 */
function sanitizeSearchTerm(raw: string): string {
  return raw
    .trim()
    .replace(/[,()*\\]/g, ' ')
    .replace(/[%_]/g, '\\$&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function SearchPage({ initialQuery = '' }: { initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery);
  const [inputValue, setInputValue] = useState(initialQuery);
  const [results, setResults] = useState<VideoWithProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState(false);
  const [sort, setSort] = useState<SortOption>('relevance');
  const [filter, setFilter] = useState<FilterType>('all');
  const [showFilters, setShowFilters] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadingRef = useRef(false);
  const resultsRef = useRef<VideoWithProfile[]>([]);
  resultsRef.current = results;

  useEffect(() => {
    setQuery(initialQuery);
    setInputValue(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    const clean = sanitizeSearchTerm(query);
    if (!clean) {
      setResults([]);
      setHasMore(false);
      setError(false);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadingMore(false);
    setError(false);
    loadingRef.current = true;

    (async () => {
      try {
        let q = supabase
          .from('videos')
          .select('*, profile:aupv_video_profile(id, display_name, bio, avatar_url, created_at)')
          .or(`title.ilike.%${clean}%,description.ilike.%${clean}%`);

        if (filter === 'quickclips') q = q.eq('is_quickclip', true);
        if (filter === 'videos') q = q.eq('is_quickclip', false);

        if (sort === 'newest') q = q.order('created_at', { ascending: false });
        else if (sort === 'popular') q = q.order('view_count', { ascending: false });
        else q = q.order('boost_count', { ascending: false });
        if (typeof (q as unknown as { order?: unknown }).order === 'function') {
          q = q.order('id', { ascending: false });
        }

        q = q.range(0, PAGE_SIZE - 1);

        const { data, error: queryError } = await q;
        if (!active) return;
        if (queryError) {
          setError(true);
          setResults([]);
          setHasMore(false);
        } else {
          const rawBatch = (data as unknown as VideoWithProfile[]) ?? [];
          setResults(rawBatch.filter((v) => (v.visibility ?? 'public') === 'public'));
          setHasMore(rawBatch.length >= PAGE_SIZE);
        }
      } catch {
        if (active) {
          setError(true);
          setResults([]);
          setHasMore(false);
        }
      } finally {
        if (active) {
          setLoading(false);
          loadingRef.current = false;
        }
      }
    })();

    return () => {
      active = false;
      loadingRef.current = false;
    };
  }, [query, sort, filter]);

  const loadMore = useCallback(async () => {
    const clean = sanitizeSearchTerm(query);
    if (loadingRef.current || !hasMore || loading || !clean) return;
    loadingRef.current = true;
    setLoadingMore(true);

    try {
      const offset = resultsRef.current.length;
      let q = supabase
        .from('videos')
        .select('*, profile:aupv_video_profile(id, display_name, bio, avatar_url, created_at)')
        .or(`title.ilike.%${clean}%,description.ilike.%${clean}%`);

      if (filter === 'quickclips') q = q.eq('is_quickclip', true);
      if (filter === 'videos') q = q.eq('is_quickclip', false);

      if (sort === 'newest') q = q.order('created_at', { ascending: false });
      else if (sort === 'popular') q = q.order('view_count', { ascending: false });
      else q = q.order('boost_count', { ascending: false });
      if (typeof (q as unknown as { order?: unknown }).order === 'function') {
        q = q.order('id', { ascending: false });
      }

      q = q.range(offset, offset + PAGE_SIZE - 1);

      const { data, error: queryError } = await q;
      if (queryError || !data) {
        setHasMore(false);
      } else {
        const rawBatch = (data as unknown as VideoWithProfile[]) ?? [];
        const newBatch = rawBatch.filter((v) => (v.visibility ?? 'public') === 'public');
        if (rawBatch.length < PAGE_SIZE) {
          setHasMore(false);
        }
        setResults((prev) => {
          const existing = new Set(prev.map((v) => v.id));
          const fresh = newBatch.filter((v) => !existing.has(v.id));
          return [...prev, ...fresh];
        });
      }
    } catch {
      setHasMore(false);
    } finally {
      setLoadingMore(false);
      loadingRef.current = false;
    }
  }, [hasMore, loading, query, filter, sort]);

  // Observer for search infinite scroll
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || loading || loadingMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadMore();
        }
      },
      { rootMargin: '350px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, loadMore]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (trimmed) navigate({ name: 'search', q: trimmed });
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {/* Search bar */}
      <form onSubmit={handleSearch} className="mb-6 flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            ref={inputRef}
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="Search videos, creators, tags..."
            className="w-full rounded-xl border border-white/10 bg-[#14141c] py-2.5 pl-10 pr-10 text-sm text-white placeholder:text-slate-500 focus:border-amber-400/50 focus:outline-none"
            autoFocus
          />
          {inputValue && (
            <button
              type="button"
              onClick={() => {
                setInputValue('');
                inputRef.current?.focus();
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 flex min-h-8 min-w-8 items-center justify-center text-slate-400 hover:text-white"
              aria-label="Clear search input"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <button
          type="submit"
          className="rounded-xl bg-gradient-to-r from-amber-400 to-pink-500 px-5 py-2.5 text-sm font-semibold text-black transition hover:scale-[1.02] active:scale-95"
        >
          Search
        </button>
        <button
          type="button"
          onClick={() => setShowFilters((s) => !s)}
          className={`rounded-xl border px-3 py-2.5 text-sm transition ${
            showFilters
              ? 'border-amber-400/50 bg-amber-400/10 text-amber-400'
              : 'border-white/10 bg-[#14141c] text-slate-300 hover:bg-white/5'
          }`}
          aria-label="Filter search results"
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>
      </form>

      {/* Filters */}
      {showFilters && (
        <div className="mb-5 flex flex-wrap gap-3 rounded-xl border border-white/10 bg-[#14141c] p-4 aupv-fade-up">
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400">Type:</span>
            {(['all', 'videos', 'quickclips'] as FilterType[]).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  filter === f
                    ? 'bg-amber-400/20 text-amber-400'
                    : 'bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {f === 'all' ? 'All' : f === 'videos' ? 'Videos' : 'QuickClips'}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400">Sort:</span>
            {(['relevance', 'newest', 'popular'] as SortOption[]).map((s) => (
              <button
                key={s}
                onClick={() => setSort(s)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  sort === s
                    ? 'bg-amber-400/20 text-amber-400'
                    : 'bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {s.charAt(0).toUpperCase() + s.slice(1)}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Results */}
      {!query.trim() ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <Search className="h-10 w-10 text-slate-600" />
          <p className="mt-3 text-slate-400">Search for videos, creators, or topics.</p>
        </div>
      ) : loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <VideoCardSkeleton key={i} />
          ))}
        </div>
      ) : error ? (
        <p role="alert" className="py-12 text-center text-rose-400">
          Unable to search videos. Please try again.
        </p>
      ) : results.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <Search className="h-10 w-10 text-slate-600" />
          <p className="mt-3 text-slate-400">No results for "{query}"</p>
          <p className="mt-1 text-sm text-slate-500">Try different keywords or remove filters.</p>
        </div>
      ) : (
        <>
          <p className="mb-4 text-sm text-slate-400">
            {results.length} result{results.length !== 1 ? 's' : ''} for "{query}"
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {results.map((v) => (
              <VideoCard key={v.id} video={v} />
            ))}
          </div>

          {/* Loading More Indicator */}
          {loadingMore && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 mt-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <VideoCardSkeleton key={`search-more-${i}`} />
              ))}
            </div>
          )}

          {/* Infinite Scroll Sentinel */}
          {hasMore && <div ref={sentinelRef} className="h-12 w-full" />}

          {/* End of results message */}
          {!hasMore && results.length > 0 && (
            <div className="py-12 text-center text-xs text-slate-500">
              End of search results
            </div>
          )}
        </>
      )}
    </div>
  );
}

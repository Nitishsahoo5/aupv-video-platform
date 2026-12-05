import type { Profile } from '@/lib/supabase';

export function formatCount(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(n);
}

export function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  const now = Date.now();
  const s = Math.floor((now - then) / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo}mo ago`;
  return `${Math.floor(mo / 12)}y ago`;
}

export function formatDuration(sec: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

// Avatar: if avatar_url starts with "from-" treat as gradient classes, else treat as image url.
export function Avatar({
  profile,
  size = 40,
  className = '',
}: {
  profile: Pick<Profile, 'display_name' | 'avatar_url'>;
  size?: number;
  className?: string;
}) {
  const grad = profile.avatar_url?.startsWith('from-') ? profile.avatar_url : '';
  const style: React.CSSProperties = { width: size, height: size };
  if (grad) {
    return (
      <div
        className={`rounded-full bg-gradient-to-br ${grad} flex items-center justify-center text-white font-semibold shrink-0 ${className}`}
        style={style}
      >
        <span style={{ fontSize: size * 0.4 }}>{initials(profile.display_name)}</span>
      </div>
    );
  }
  if (profile.avatar_url) {
    return (
      <img
        src={profile.avatar_url}
        alt={profile.display_name}
        className={`rounded-full object-cover shrink-0 ${className}`}
        style={style}
      />
    );
  }
  return (
    <div
      className={`rounded-full bg-slate-700 flex items-center justify-center text-white font-semibold shrink-0 ${className}`}
      style={style}
    >
      <span style={{ fontSize: size * 0.4 }}>{initials(profile.display_name)}</span>
    </div>
  );
}

import { Zap, Upload, FolderHeart, User as UserIcon, LogIn, Flame, ListVideo, LogOut, Menu, X, Search, Clapperboard, Bell, History, Shield } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '@/lib/auth';
import { navigate, type Route } from '@/lib/router';
import { Avatar } from '@/lib/ui';

const NAV_ITEMS: { label: string; route: Route; icon: typeof Zap }[] = [
  { label: 'Feed', route: { name: 'feed' }, icon: ListVideo },
  { label: 'Trending', route: { name: 'trending' }, icon: Flame },
  { label: 'QuickClips', route: { name: 'quickclips' }, icon: Zap },
  { label: 'Collections', route: { name: 'collections' }, icon: FolderHeart },
];

export function Header({ current }: { current: Route }) {
  const { user, profile, signOut } = useAuth();
  const [navOpen, setNavOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const isActive = (r: Route) => r.name === current.name;

  return (
    <header className="sticky top-0 z-40 border-b border-white/5 bg-[#0a0a0f]/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6">
        <button
          onClick={() => navigate({ name: 'feed' })}
          aria-label="AUPV Home"
          className="flex min-h-11 min-w-11 shrink-0 items-center gap-2"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-pink-500 shadow-lg shadow-pink-500/20">
            <Zap className="h-5 w-5 text-black" fill="black" />
          </div>
          <span className="text-lg font-bold tracking-tight hidden sm:block">
            AUPV
          </span>
        </button>

        <nav className="ml-2 hidden lg:flex items-center gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.route);
            return (
              <button
                key={item.label}
                onClick={() => navigate(item.route)}
                className={`flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-white/10 text-white'
                    : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          {/* Search button — always visible */}
          <button
            onClick={() => navigate({ name: 'search', q: '' })}
            className={`flex min-h-11 min-w-11 items-center justify-center rounded-lg p-2 text-sm transition ${
              current.name === 'search' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white hover:bg-white/5'
            }`}
            aria-label="Search"
          >
            <Search className="h-4 w-4" />
          </button>

          {user && (
            <button
              onClick={() => navigate({ name: 'upload' })}
              className="hidden min-h-11 sm:flex items-center gap-2 rounded-lg bg-gradient-to-r from-amber-400 to-pink-500 px-3.5 py-2 text-sm font-semibold text-black transition-transform hover:scale-[1.03] active:scale-95"
            >
              <Upload className="h-4 w-4" />
              Upload
            </button>
          )}

          {user ? (
            <div className="relative">
              <button
                onClick={() => { setNavOpen(false); setProfileOpen((open) => !open); }}
                className="flex min-h-11 min-w-11 items-center justify-center rounded-full ring-2 ring-transparent transition hover:ring-white/20"
                aria-label="Account menu"
                aria-expanded={profileOpen}
              >
                {profile ? (
                  <Avatar profile={profile} size={36} />
                ) : (
                  <div className="h-9 w-9 rounded-full bg-slate-700" />
                )}
              </button>
              {profileOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setProfileOpen(false)} />
                  <div className="absolute right-0 mt-2 w-52 overflow-hidden rounded-xl border border-white/10 bg-[#14141c] shadow-xl z-50 aupv-fade-up">
                    <button
                      onClick={() => { setProfileOpen(false); navigate({ name: 'profile' }); }}
                      className="flex w-full items-center gap-3 px-4 py-3 text-sm text-slate-200 hover:bg-white/5"
                    >
                      <UserIcon className="h-4 w-4" /> Your channel
                    </button>
                    <button
                      onClick={() => { setProfileOpen(false); navigate({ name: 'studio' }); }}
                      className="flex w-full items-center gap-3 px-4 py-3 text-sm text-slate-200 hover:bg-white/5"
                    >
                      <Clapperboard className="h-4 w-4" /> Studio
                    </button>
                    <button
                      onClick={() => { setProfileOpen(false); navigate({ name: 'alerts' }); }}
                      className="flex w-full items-center gap-3 px-4 py-3 text-sm text-slate-200 hover:bg-white/5"
                    >
                      <Bell className="h-4 w-4" /> Alerts
                    </button>
                    <button
                      onClick={() => { setProfileOpen(false); navigate({ name: 'history' }); }}
                      className="flex w-full items-center gap-3 px-4 py-3 text-sm text-slate-200 hover:bg-white/5"
                    >
                      <History className="h-4 w-4" /> Watch History
                    </button>
                    {(profile?.role === 'admin' || profile?.role === 'moderator') && (
                      <button onClick={() => { setProfileOpen(false); navigate({ name: 'admin' }); }} className="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-sm text-slate-200 hover:bg-white/5">
                        <Shield className="h-4 w-4" /> Admin dashboard
                      </button>
                    )}
                    <button
                      onClick={() => { setProfileOpen(false); navigate({ name: 'upload' }); }}
                      className="flex w-full items-center gap-3 px-4 py-3 text-sm text-slate-200 hover:bg-white/5 sm:hidden"
                    >
                      <Upload className="h-4 w-4" /> Upload
                    </button>
                    <div className="my-1 border-t border-white/5" />
                    <button
                      disabled={signingOut}
                      onClick={async () => {
                        setLogoutError(null);
                        setSigningOut(true);
                        const { error } = await signOut();
                        setSigningOut(false);
                        if (error) { setLogoutError('Unable to sign out. Please try again.'); return; }
                        setProfileOpen(false);
                        navigate({ name: 'feed' });
                      }}
                      className="flex w-full items-center gap-3 px-4 py-3 text-sm text-rose-400 hover:bg-white/5"
                    >
                      <LogOut className="h-4 w-4" /> Sign out
                    </button>
                    {logoutError && <p role="alert" className="px-4 py-2 text-sm text-rose-400">{logoutError}</p>}
                  </div>
                </>
              )}
            </div>
          ) : (
            <button
              onClick={() => navigate({ name: 'login' })}
              aria-label="Sign in"
              className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg border border-white/10 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-white/5"
            >
              <LogIn className="h-4 w-4" />
              <span className="hidden sm:inline">Sign in</span>
            </button>
          )}

          <button
            className="lg:hidden flex min-h-11 min-w-11 items-center justify-center rounded-lg p-2 text-slate-300 hover:bg-white/5"
            onClick={() => { setProfileOpen(false); setNavOpen((open) => !open); }}
            aria-label="Menu"
            aria-expanded={navOpen}
          >
            {navOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {navOpen && (
        <nav className="lg:hidden border-t border-white/5 bg-[#0a0a0f] px-4 py-2">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.route);
            return (
              <button
                key={item.label}
                onClick={() => {
                  setNavOpen(false);
                  navigate(item.route);
                }}
                className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${
                  active ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/5'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>
      )}
    </header>
  );
}

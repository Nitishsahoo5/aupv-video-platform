import { lazy, Suspense } from 'react';
import { AuthProvider, useAuth } from '@/lib/auth';
import { useRoute } from '@/lib/router';
import { Header } from '@/components/Header';
import { FeedPage } from '@/pages/FeedPage';
import { WatchPage } from '@/pages/WatchPage';
import { Loader2 } from 'lucide-react';

const QuickClipsPage = lazy(() => import('@/pages/QuickClipsPage').then((m) => ({ default: m.QuickClipsPage })));
const CreatorPage = lazy(() => import('@/pages/CreatorPage').then((m) => ({ default: m.CreatorPage })));
const UploadPage = lazy(() => import('@/pages/UploadPage').then((m) => ({ default: m.UploadPage })));
const CollectionsPage = lazy(() => import('@/pages/CollectionsPage').then((m) => ({ default: m.CollectionsPage })));
const CollectionDetailPage = lazy(() => import('@/pages/CollectionsPage').then((m) => ({ default: m.CollectionDetailPage })));
const ProfilePage = lazy(() => import('@/pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const AuthPage = lazy(() => import('@/pages/AuthPage').then((m) => ({ default: m.AuthPage })));
const SearchPage = lazy(() => import('@/pages/SearchPage').then((m) => ({ default: m.SearchPage })));
const StudioPage = lazy(() => import('@/pages/StudioPage').then((m) => ({ default: m.StudioPage })));
const AlertsPage = lazy(() => import('@/pages/AlertsPage').then((m) => ({ default: m.AlertsPage })));
const AdminPage = lazy(() => import('@/pages/AdminPage').then((m) => ({ default: m.AdminPage })));
const HistoryPage = lazy(() => import('@/pages/HistoryPage').then((m) => ({ default: m.HistoryPage })));

function PageFallback() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <Loader2 className="h-7 w-7 aupv-spin text-amber-400" />
    </div>
  );
}

function Routes() {
  const [route] = useRoute();

  switch (route.name) {
    case 'feed':
      return <FeedPage initialTab="latest" />;
    case 'trending':
      return <FeedPage initialTab="trending" />;
    case 'watch':
      return <WatchPage id={route.id} />;
    default:
      return (
        <Suspense fallback={<PageFallback />}>
          {(() => {
            switch (route.name) {
              case 'quickclips':
                return <QuickClipsPage />;
              case 'creator':
                return <CreatorPage id={route.id} />;
              case 'upload':
                return <UploadPage />;
              case 'collections':
                return <CollectionsPage />;
              case 'collection':
                return <CollectionDetailPage id={route.id} />;
              case 'profile':
                return <ProfilePage />;
              case 'login':
                return <AuthPage key="login" mode="login" />;
              case 'signup':
                return <AuthPage key="signup" mode="signup" />;
              case 'search':
                return <SearchPage initialQuery={route.q} />;
              case 'studio':
                return <StudioPage />;
              case 'alerts':
                return <AlertsPage />;
              case 'history':
                return <HistoryPage />;
              case 'admin':
                return <AdminPage />;
              default:
                return <FeedPage initialTab="latest" />;
            }
          })()}
        </Suspense>
      );
  }
}

function Shell() {
  const { loading } = useAuth();
  const [route] = useRoute();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 aupv-spin text-amber-400" />
      </div>
    );
  }

  const hideHeader = route.name === 'login' || route.name === 'signup' || route.name === 'quickclips';

  return (
    <div className="min-h-screen bg-[#0a0a0f]">
      {!hideHeader && <Header current={route} />}
      <main>
        <Routes />
      </main>
      {!hideHeader && (
        <footer className="border-t border-white/5 py-8 text-center text-xs text-slate-600">
          AUPV · All Upload &amp; All Share · Built on Supabase free tier
        </footer>
      )}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}

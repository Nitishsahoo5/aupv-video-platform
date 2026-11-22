import { AuthProvider, useAuth } from '@/lib/auth';
import { useRoute } from '@/lib/router';
import { Header } from '@/components/Header';
import { FeedPage } from '@/pages/FeedPage';
import { QuickClipsPage } from '@/pages/QuickClipsPage';
import { WatchPage } from '@/pages/WatchPage';
import { CreatorPage } from '@/pages/CreatorPage';
import { UploadPage } from '@/pages/UploadPage';
import { CollectionsPage, CollectionDetailPage } from '@/pages/CollectionsPage';
import { ProfilePage } from '@/pages/ProfilePage';
import { AuthPage } from '@/pages/AuthPage';
import { SearchPage } from '@/pages/SearchPage';
import { StudioPage } from '@/pages/StudioPage';
import { AlertsPage } from '@/pages/AlertsPage';
import { AdminPage } from '@/pages/AdminPage';
import { HistoryPage } from '@/pages/HistoryPage';
import { Loader2 } from 'lucide-react';

function Routes() {
  const [route] = useRoute();

  switch (route.name) {
    case 'feed':
      return <FeedPage initialTab="latest" />;
    case 'trending':
      return <FeedPage initialTab="trending" />;
    case 'quickclips':
      return <QuickClipsPage />;
    case 'watch':
      return <WatchPage id={route.id} />;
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

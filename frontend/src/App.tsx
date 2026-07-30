import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useEffect } from 'react';
import { useAuthStore } from '@/stores/auth';
import { AppLayout } from '@/components/layout/AppLayout';
import LoginPage from '@/pages/Login';
import LibraryPage from '@/pages/Library';
import PlaylistsPage from '@/pages/Playlists';
import { RecommendPage } from '@/pages/Recommend';
import { RecommendHistoryPage } from '@/pages/RecommendHistory';
import ArtistsPage from '@/pages/Artists';
// import AlbumsPage from '@/pages/Albums';             // 暂时隐藏 — 2026-07-06
// import AlbumDetailPage from '@/pages/AlbumDetail';   // 暂时隐藏 — 2026-07-06
// import { OnlinePage } from '@/pages/Online';          // 暂时隐藏 — 2026-07-27（哥要求隐藏在线功能）
import SettingsPage from '@/pages/Settings';
import PluginsPage from '@/pages/Plugins';
import { NowPlayingPage } from '@/pages/NowPlaying';
import { NowPlayingOnlinePage } from '@/pages/NowPlayingOnline';
import UsersPage from '@/pages/admin/Users';

// 2026-07-27：哥要求隐藏「在线」功能。路由全部 redirect 到 / 避免死链，后端 API 不动。
const HiddenRedirect = () => <Navigate to="/" replace />;

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const isAuth = useAuthStore((s) => s.isAuthenticated);
  if (!isAuth) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export default function App() {
  useEffect(() => {
    document.title = 'Music Pro';
  }, []);

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          element={
            <ProtectedRoute>
              <AppLayout />
            </ProtectedRoute>
          }
        >
          <Route path="/" element={<LibraryPage />} />
          <Route path="/playlists" element={<PlaylistsPage />} />
          {/* <Route path="/albums" element={<AlbumsPage />} /> 暂时隐藏 — 2026-07-06 */}
          {/* <Route path="/albums/:name" element={<AlbumDetailPage />} /> 暂时隐藏 — 2026-07-06 */}
          {/* <Route path="/online" element={<OnlinePage />} /> 暂时隐藏 — 2026-07-27（哥要求隐藏在线功能） */}
          <Route path="/online" element={<HiddenRedirect />} />
          <Route path="/artists" element={<ArtistsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/plugins" element={<PluginsPage />} />
          <Route path="/recommend" element={<RecommendPage />} />
          <Route path="/recommend/history" element={<RecommendHistoryPage />} />
          <Route path="/admin/users" element={<UsersPage />} />
        </Route>
        <Route path="/now-playing" element={<ProtectedRoute><NowPlayingPage /></ProtectedRoute>} />
        {/* 2026-07-20 Step 3: dedicated full-page player for online songs (mirror of NowPlayingPage for online queue + cover + lyric). */}
	<Route path="/now-playing-online" element={<ProtectedRoute><NowPlayingOnlinePage /></ProtectedRoute>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

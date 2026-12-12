import React, { useState, useEffect } from 'react';
import { Routes, Route, useLocation } from 'react-router-dom';
import EhimeSubsidyPortal from './EhimeSubsidyPortal';
const AdminDashboard = React.lazy(() => import('./AdminDashboard'));
const AdminExperts = React.lazy(() => import('./AdminExperts'));
const AdminColumns = React.lazy(() => import('./AdminColumns'));
const AdminCrawler = React.lazy(() => import('./AdminCrawler'));
const AdminExpertArticles = React.lazy(() => import('./AdminExpertArticles'));
import ColumnArticle from './ColumnArticle'; 
import ExpertArticle from './ExpertArticle';
import ExpertArticles from './ExpertArticles';
import SubsidyDetail from './SubsidyDetail';
import Login from './Login';
import { supabase } from './lib/supabaseClient';

const AdminCollectionReviews = React.lazy(() => import('./AdminCollectionReviews'));

// 管理画面の振り分け用ラッパー（元のロジックをキープ）
function AdminRouter({ session }) {
  const { pathname, search } = useLocation();
  if (!session) return <Login />;
  if (session.user?.app_metadata?.portal_role !== 'admin' || session.user?.is_anonymous) {
    return (
      <main style={{ maxWidth: 640, margin: '64px auto', padding: '0 24px' }}>
        <h1>管理者権限が必要です</h1>
        <button onClick={() => supabase.auth.signOut()}>ログアウト</button>
      </main>
    );
  }
  const searchParams = new URLSearchParams(search);
  const tab = searchParams.get('tab');
  if (tab === 'collection-review' || pathname === '/admin/collection-review') {
    return (
      <React.Suspense fallback={<p role="status">収集レビューを読み込み中…</p>}>
        <AdminCollectionReviews accessToken={session.access_token} />
      </React.Suspense>
    );
  }
  if (tab === 'experts') return <AdminExperts />;
  if (tab === 'features') return <AdminColumns initialMode="features" />;
  if (tab === 'columns') return <AdminColumns initialMode="columns" />;
  if (tab === 'crawler') return <AdminCrawler />;
  if (tab === 'expert-articles') return <AdminExpertArticles />;
  return <AdminDashboard />;
}

function ScrollToTop() {
  const { pathname, search, hash } = useLocation();

  useEffect(() => {
    const target = hash && document.getElementById(hash.slice(1));
    if (target) target.scrollIntoView();
    else window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [pathname, search, hash]);

  return null;
}

function App() {
  const [session, setSession] = useState(null);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data: { session } }) => setSession(session));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => setSession(session));
    return () => subscription.unsubscribe();
  }, []);

  return (
    <>
      <ScrollToTop />
      <Routes>
        {/* 管理画面のルーティング */}
        <Route path="/admin/*" element={<React.Suspense fallback={<p role="status">管理画面を読み込み中…</p>}><AdminRouter session={session} /></React.Suspense>} />

        {/* 独立した詳細ページ */}
        <Route path="/subsidy/:id" element={<SubsidyDetail />} />
        <Route path="/column/:slug" element={<ColumnArticle />} />
        <Route path="/expert-articles" element={<ExpertArticles />} />
        <Route path="/expert-articles/:slug" element={<ExpertArticle />} />

        {/* ポータルサイト全体（/search, /simulator 等のルーティングは内部で処理） */}
        <Route path="*" element={<EhimeSubsidyPortal />} />
      </Routes>
    </>
  );
}

export default App;

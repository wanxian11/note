import { lazy, Suspense, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { ToastProvider } from './components/Toast';
import { AuthGate } from './components/AuthGate';
import { ReaderPage } from './pages/ReaderPage';

const Workspace = lazy(() => import('./pages/Workspace').then((module) => ({ default: module.Workspace })));
const CollectionPage = lazy(() => import('./pages/CollectionPage').then((module) => ({ default: module.CollectionPage })));

function ReaderRoute() {
  const { shareId } = useParams<{ shareId: string }>();
  return <ReaderPage shareId={shareId} />;
}

function PageFallback() {
  return (
    <div className="app-fallback">
      <span className="brand-mark">拾</span>
      <span>正在打开…</span>
    </div>
  );
}

export default function App() {
  const [legacyHash] = useState(() => (typeof window !== 'undefined' ? window.location.hash : ''));
  const isLegacy = /^#(s=|1\.|2\.|aidoge-tutorial$)/.test(legacyHash);
  const basename = import.meta.env.BASE_URL.replace(/\/$/, '') || '/';

  if (isLegacy) {
    return (
      <ToastProvider>
        <ReaderPage legacyHash={legacyHash} />
      </ToastProvider>
    );
  }

  return (
    <ToastProvider>
      <BrowserRouter basename={basename}>
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route
              path="/"
              element={
                <AuthGate>
                  <Workspace />
                </AuthGate>
              }
            />
            <Route path="/p/:shareId" element={<ReaderRoute />} />
            <Route path="/c/:collectionId" element={<CollectionPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ToastProvider>
  );
}

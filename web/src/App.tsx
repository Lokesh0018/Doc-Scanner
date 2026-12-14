import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import { AppLayout } from './components/layout';
import { Banner, Button, Spinner } from './components/ui';
import { Connect } from './pages/Connect';
import { DevicesPage, SettingsPage } from './pages/Devices';
import { DocumentPage } from './pages/DocumentView';
import { DeletedPage, FavoritesPage, HomePage, LibraryPage } from './pages/Library';
import { UsersPage } from './pages/Users';
import { SessionProvider, ToastProvider, UploadsProvider, useSession } from './state/app';

// Code-split: the viewer (and PDF.js) load only when a document is opened full screen.
const IdCardPage = lazy(() => import('./pages/IdCard').then(m => ({ default: m.IdCardPage })));
const PdfToolsPage = lazy(() => import('./pages/PdfTools').then(m => ({ default: m.PdfToolsPage })));
const pageFallback = (
  <div className="p-8">
    <Spinner />
  </div>
);
const DocumentViewerPage = lazy(() => import('./pages/DocumentViewer').then(m => ({ default: m.DocumentViewerPage })));

const router = createBrowserRouter([
  {
    // Full screen, outside the app chrome. A real route, so Back closes the viewer.
    path: '/documents/:id/view',
    element: (
      <Suspense
        fallback={
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-side-active text-side-text">
            <span role="status">Opening viewer…</span>
          </div>
        }>
        <DocumentViewerPage />
      </Suspense>
    ),
  },
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'library', element: <LibraryPage /> },
      { path: 'favorites', element: <FavoritesPage /> },
      { path: 'deleted', element: <DeletedPage /> },
      {
        path: 'id-card',
        element: (
          <Suspense fallback={pageFallback}>
            <IdCardPage />
          </Suspense>
        ),
      },
      {
        path: 'tools',
        element: (
          <Suspense fallback={pageFallback}>
            <PdfToolsPage />
          </Suspense>
        ),
      },
      { path: 'documents/:id', element: <DocumentPage /> },
      { path: 'devices', element: <DevicesPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'users', element: <UsersPage /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

function Gate() {
  const { session, refresh } = useSession();
  if (session.state === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (session.state === 'error') {
    return (
      <div className="mx-auto max-w-md p-10">
        <Banner tone="danger" title="Can’t reach your server" action={<Button size="sm" variant="ghost" onClick={refresh}>Retry</Button>}>
          {session.message}
        </Banner>
      </div>
    );
  }
  if (session.state === 'signedOut') {
    return <Connect auth={session.auth} notice={session.notice} />;
  }
  return (
    <UploadsProvider>
      <RouterProvider router={router} />
    </UploadsProvider>
  );
}

export function App() {
  return (
    <SessionProvider>
      <ToastProvider>
        <Gate />
      </ToastProvider>
    </SessionProvider>
  );
}

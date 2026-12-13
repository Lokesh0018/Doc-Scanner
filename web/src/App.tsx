import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import { AppLayout } from './components/layout';
import { Banner, Button, Spinner } from './components/ui';
import { Connect } from './pages/Connect';
import { DevicesPage, SettingsPage } from './pages/Devices';
import { DocumentPage } from './pages/DocumentView';
import { DeletedPage, HomePage, LibraryPage } from './pages/Library';
import { SessionProvider, ToastProvider, UploadsProvider, useSession } from './state/app';

const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'library', element: <LibraryPage /> },
      { path: 'deleted', element: <DeletedPage /> },
      { path: 'documents/:id', element: <DocumentPage /> },
      { path: 'devices', element: <DevicesPage /> },
      { path: 'settings', element: <SettingsPage /> },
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
  if (session.state === 'unpaired' || session.state === 'revoked') {
    return <Connect bootstrapped={session.state === 'revoked' ? true : session.bootstrapped} revoked={session.state === 'revoked'} />;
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

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Api, ApiError } from '../api/client';
import type { Workspace } from '../api/types';
import { UploadQueue, type UploadItem } from '../lib/upload';

// ---------- session ----------

type Session =
  | { state: 'loading' }
  | { state: 'unpaired'; bootstrapped: boolean }
  | { state: 'paired'; workspace: Workspace }
  | { state: 'revoked' }
  | { state: 'error'; message: string };

type SessionCtx = {
  session: Session;
  refresh: () => Promise<void>;
  /** Bumped whenever documents change locally (upload committed, rename, delete) so lists reload. */
  version: number;
  bump: () => void;
};

const SessionContext = createContext<SessionCtx | null>(null);
export const useSession = () => useContext(SessionContext)!;

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>({ state: 'loading' });
  const [version, setVersion] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const workspace = await Api.workspace();
      setSession({ state: 'paired', workspace });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DEVICE_REVOKED') {
        setSession({ state: 'revoked' });
      } else if (e instanceof ApiError && e.status === 401) {
        const { bootstrapped } = await Api.bootstrapStatus().catch(() => ({ bootstrapped: true }));
        setSession({ state: 'unpaired', bootstrapped });
      } else {
        setSession({ state: 'error', message: e instanceof ApiError ? e.message : 'Can’t reach the server.' });
      }
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const bump = useCallback(() => {
    setVersion(v => v + 1);
    Api.workspace()
      .then(workspace => setSession(s => (s.state === 'paired' ? { state: 'paired', workspace } : s)))
      .catch(() => {});
  }, []);

  const value = useMemo(() => ({ session, refresh, version, bump }), [session, refresh, version, bump]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

// ---------- uploads ----------

type UploadsCtx = { queue: UploadQueue; items: UploadItem[]; online: boolean };
const UploadsContext = createContext<UploadsCtx | null>(null);
export const useUploads = () => useContext(UploadsContext)!;

export function UploadsProvider({ children }: { children: ReactNode }) {
  const { bump } = useSession();
  const queueRef = useRef<UploadQueue | null>(null);
  if (!queueRef.current) {
    queueRef.current = new UploadQueue();
  }
  const queue = queueRef.current;
  queue.onCommitted = () => bump();
  const items = useSyncExternalStore(
    cb => queue.subscribe(cb),
    () => queue.list(),
  );
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    queue.restore();
  }, [queue]);

  useEffect(() => {
    const on = () => {
      setOnline(true);
      queue.resume();
    };
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    // Warn before closing the tab mid-upload (the queue would resume next time, but the user should know).
    const leave = (e: BeforeUnloadEvent) => {
      if (queue.busy) {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', leave);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      window.removeEventListener('beforeunload', leave);
    };
  }, [queue]);

  return <UploadsContext.Provider value={{ queue, items, online }}>{children}</UploadsContext.Provider>;
}

// ---------- toasts ----------

type Toast = { id: number; message: string; action?: { label: string; run: () => void } };
const ToastContext = createContext<(t: Omit<Toast, 'id'>) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const show = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now();
    setToast({ ...t, id });
    setTimeout(() => setToast(cur => (cur?.id === id ? null : cur)), 5000);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2">
        {toast ? (
          <div className="pointer-events-auto flex items-center gap-4 rounded-md bg-navy px-4 py-3 text-sm text-white shadow-e2">
            <span>{toast.message}</span>
            {toast.action ? (
              <button
                className="font-semibold text-blue-bright hover:underline"
                onClick={() => {
                  toast.action!.run();
                  setToast(null);
                }}>
                {toast.action.label}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </ToastContext.Provider>
  );
}

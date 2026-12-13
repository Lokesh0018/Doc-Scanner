import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Api, ApiError, onSessionLost } from '../api/client';
import type { AuthStatus, User, Workspace } from '../api/types';
import { sessionLostText } from '../lib/account';
import { UploadQueue, type UploadItem } from '../lib/upload';

// ---------- session ----------

export type SignedOutNotice = { tone: 'info' | 'warning' | 'success'; text: string };

type Session =
  | { state: 'loading' }
  | { state: 'signedOut'; auth: AuthStatus; notice?: SignedOutNotice }
  | { state: 'paired'; user: User; workspace: Workspace }
  | { state: 'error'; message: string };

type SessionCtx = {
  session: Session;
  /** Re-reads /api/me (after sign-in, or to refresh the user and workspace). */
  refresh: () => Promise<void>;
  /** Shows the signed-out screens, optionally with a short explanation. */
  signedOut: (notice?: SignedOutNotice) => Promise<void>;
  /** Bumped whenever documents change locally (upload committed, rename, delete) so lists reload. */
  version: number;
  bump: () => void;
};

const SessionContext = createContext<SessionCtx | null>(null);
export const useSession = () => useContext(SessionContext)!;

/** The signed-in user (only valid inside the signed-in app). */
export function useUser(): User | null {
  const { session } = useSession();
  return session.state === 'paired' ? session.user : null;
}

const FALLBACK_AUTH: AuthStatus = { hasAdmin: true, passwordResetByEmail: false };

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>({ state: 'loading' });
  const [version, setVersion] = useState(0);
  const stateRef = useRef(session.state);
  stateRef.current = session.state;

  const signedOut = useCallback(async (notice?: SignedOutNotice) => {
    try {
      const auth = await Api.authStatus();
      setSession({ state: 'signedOut', auth, notice });
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) {
        setSession({ state: 'error', message: e.message });
      } else {
        setSession({ state: 'signedOut', auth: FALLBACK_AUTH, notice });
      }
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const { user, workspace } = await Api.me();
      setSession({ state: 'paired', user, workspace });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        // No cookie yet is the normal first visit (UNAUTHENTICATED): no notice then.
        const text = e.code === 'UNAUTHENTICATED' ? null : sessionLostText(e.code);
        await signedOut(text ? { tone: 'warning', text } : undefined);
      } else {
        setSession({ state: 'error', message: e instanceof ApiError ? e.message : 'Can’t reach the server.' });
      }
    }
  }, [signedOut]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Any signed-in request that comes back 401 (removed, disabled, expired) drops to the sign-in screen.
  useEffect(() => {
    onSessionLost(code => {
      if (stateRef.current !== 'paired') return;
      stateRef.current = 'loading';
      const text = sessionLostText(code);
      void signedOut(text ? { tone: 'warning', text } : undefined);
    });
    return () => onSessionLost(null);
  }, [signedOut]);

  const bump = useCallback(() => {
    setVersion(v => v + 1);
    Api.workspace()
      .then(workspace => setSession(s => (s.state === 'paired' ? { ...s, workspace } : s)))
      .catch(() => {});
  }, []);

  const value = useMemo(() => ({ session, refresh, signedOut, version, bump }), [session, refresh, signedOut, version, bump]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

/**
 * Signs this browser out: cancels queued uploads (so a later sign-in on this browser can't
 * upload them into someone else's workspace), ends the server session and shows the sign-in screen.
 */
export function useSignOut() {
  const { signedOut } = useSession();
  const { queue } = useUploads();
  const [busy, setBusy] = useState(false);
  const signOut = useCallback(async () => {
    setBusy(true);
    try {
      await queue.clearAll();
      await Api.logout().catch(() => {}); // already signed out server-side is fine
      await signedOut({ tone: 'success', text: 'You’re signed out.' });
    } finally {
      setBusy(false);
    }
  }, [queue, signedOut]);
  return { signOut, busy, uploading: queue.busy };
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

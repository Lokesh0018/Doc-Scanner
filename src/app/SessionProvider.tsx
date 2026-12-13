import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import {
  defaultDocumentTitle,
  initialSessionState,
  sessionReducer,
  type SessionAction,
} from '../domain/session';
import type { ScanPage, ScanSession } from '../domain/types';
import {
  deleteStagedFile,
  startCompose,
  type ComposedPdf,
  type ComposeJob,
  type PdfLayoutOptions,
} from '../services/pdf';
import { parseStoredSession } from '../domain/persistence';
import { clearTemp, fileExists, readState, writeState } from '../services/platform';
import { newId } from '../utils/format';
import { usePreferences } from './PreferencesProvider';

type Ctx = {
  session: ScanSession | null;
  dispatch: React.Dispatch<SessionAction>;
  /** Starts a session if none exists; returns its id. */
  ensureSession: () => void;
  addPages: (pages: ScanPage[]) => void;
  /** Ends the session and deletes its app-private working files. */
  discard: () => Promise<void>;
  layout: PdfLayoutOptions;
  setLayout: (o: PdfLayoutOptions) => void;
  /**
   * Returns the PDF for the current pages + layout: reuses a finished one, joins a build already
   * in progress, or starts a new job (progress + cancel). Older staged PDFs are deleted.
   */
  buildPdf: () => ComposeJob;
};

const SessionContext = createContext<Ctx | null>(null);
const SESSION_KEY = 'session';

export function useSession(): Ctx {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error('useSession must be used inside SessionProvider');
  }
  return ctx;
}

/** Uri used to build the PDF for a page: processed output when available, else the source. */
export const pageImageUri = (p: ScanPage) => p.processedUri ?? p.croppedUri ?? p.sourceUri;

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(sessionReducer, initialSessionState);
  const { prefs } = usePreferences();
  const [layoutOverride, setLayout] = useState<PdfLayoutOptions | null>(null);
  const pdfCache = useRef<{ key: string; pdf: ComposedPdf } | null>(null);
  const inflight = useRef<{ key: string; job: ComposeJob } | null>(null);

  const layout = useMemo<PdfLayoutOptions>(
    () =>
      layoutOverride ?? {
        pageSize: prefs.defaultPageSize,
        quality: prefs.defaultQuality,
        orientation: 'auto',
      },
    [layoutOverride, prefs.defaultPageSize, prefs.defaultQuality],
  );

  const session = state.session;

  // Restore an unfinished scan after the app was closed or killed. Pages whose files are gone
  // (e.g. after "Clear temporary files") are dropped instead of being shown broken.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const stored = parseStoredSession(await readState(SESSION_KEY));
        if (stored) {
          const exists = await Promise.all(stored.pages.map(p => fileExists(p.sourceUri)));
          const pages = stored.pages.filter((_, i) => exists[i]);
          if (alive && pages.length > 0) {
            dispatch({ type: 'session/restore', session: { ...stored, pages } });
          }
        }
      } catch {
        // Unreadable state is ignored; the user simply starts fresh.
      } finally {
        if (alive) {
          setRestored(true);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Persist after every change (debounced). Written atomically on the native side.
  useEffect(() => {
    if (!restored) {
      return;
    }
    const t = setTimeout(() => {
      const json = session && session.pages.length ? JSON.stringify(session) : '';
      writeState(SESSION_KEY, json).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [session, restored]);

  const ensureSession = useCallback(() => {
    if (!session) {
      const now = Date.now();
      dispatch({
        type: 'session/start',
        id: newId(),
        title: defaultDocumentTitle(new Date(now)),
        now,
      });
    }
  }, [session]);

  const addPages = useCallback((pages: ScanPage[]) => dispatch({ type: 'pages/add', pages }), []);

  const discard = useCallback(async () => {
    dispatch({ type: 'session/discard' });
    setLayout(null);
    inflight.current?.job.cancel();
    inflight.current = null;
    pdfCache.current = null;
    try {
      await clearTemp([]);
    } catch {
      // Cleanup is best-effort; leftovers are removed on the next "Clear temporary files".
    }
  }, []);

  const buildPdf = useCallback((): ComposeJob => {
    const pages = session?.pages ?? [];
    if (pages.length === 0) {
      const promise = Promise.reject(new Error('No pages to export'));
      return { promise, cancel: () => {}, onProgress: () => () => {} };
    }
    const uris = pages.map(pageImageUri);
    const key = JSON.stringify([uris, layout]);
    const cached = pdfCache.current;
    if (cached?.key === key) {
      const done: ComposedPdf = cached.pdf;
      const n = done.pageCount;
      return {
        promise: Promise.resolve(done),
        cancel: () => {},
        onProgress: cb => {
          cb({ done: n, total: n });
          return () => {};
        },
      };
    }
    if (inflight.current?.key === key) {
      return inflight.current.job;
    }
    // A different build is now irrelevant: stop it.
    inflight.current?.job.cancel();
    const job = startCompose(uris, layout);
    inflight.current = { key, job };
    job.promise
      .then(pdf => {
        const previous = pdfCache.current;
        pdfCache.current = { key, pdf };
        if (previous && previous.pdf.uri !== pdf.uri) {
          deleteStagedFile(previous.pdf.uri); // stale staged PDF (L-11)
        }
      })
      .catch(() => {})
      .finally(() => {
        if (inflight.current?.job === job) {
          inflight.current = null;
        }
      });
    return job;
  }, [session, layout]);

  const value = useMemo(
    () => ({ session, dispatch, ensureSession, addPages, discard, layout, setLayout, buildPdf }),
    [session, ensureSession, addPages, discard, layout, buildPdf],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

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
import { defaultIdCardTitle, usesIdCardLayout } from '../domain/idcard';
import type { ScanPage, ScanSession } from '../domain/types';
import {
  deleteStagedFile,
  startCompose,
  startIdCardCompose,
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
  /**
   * Starts a fresh ID card session (front + back → one true-size sheet), replacing the current
   * session state. Callers discard any unfinished scan first.
   */
  startIdCardSession: () => void;
  /** True when export will combine the session's 1–2 pages into the ID card sheet. */
  idCardLayout: boolean;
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

  const session = state.session;
  const isIdSession = session?.kind === 'idcard';
  const idCardLayout = usesIdCardLayout(session);

  const layout = useMemo<PdfLayoutOptions>(
    () =>
      layoutOverride ?? {
        // ID copies are what offices ask for on A4; the user can still change it on Export.
        pageSize: isIdSession ? 'A4' : prefs.defaultPageSize,
        quality: prefs.defaultQuality,
        orientation: 'auto',
      },
    [layoutOverride, isIdSession, prefs.defaultPageSize, prefs.defaultQuality],
  );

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

  const startIdCardSession = useCallback(() => {
    const now = Date.now();
    setLayout(null);
    dispatch({
      type: 'session/start',
      id: newId(),
      title: defaultIdCardTitle(new Date(now)),
      now,
      kind: 'idcard',
    });
  }, []);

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
    const key = JSON.stringify([uris, layout, idCardLayout]);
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
    const job = idCardLayout ? startIdCardCompose(uris, layout) : startCompose(uris, layout);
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
  }, [session, layout, idCardLayout]);

  const value = useMemo(
    () => ({
      session,
      dispatch,
      ensureSession,
      startIdCardSession,
      idCardLayout,
      addPages,
      discard,
      layout,
      setLayout,
      buildPdf,
    }),
    [session, ensureSession, startIdCardSession, idCardLayout, addPages, discard, layout, buildPdf],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

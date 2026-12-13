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
  libraryReducer,
  parseLibrary,
  serializeLibrary,
  sortedDocs,
  type LibraryDoc,
} from '../domain/library';
import { deleteLibraryFile, fileExists, readState, writeState } from '../services/platform';

type Ctx = {
  docs: LibraryDoc[];
  loaded: boolean;
  add: (doc: LibraryDoc) => void;
  rename: (id: string, title: string) => void;
  patch: (id: string, patch: Partial<LibraryDoc>) => void;
  replaceAll: (docs: LibraryDoc[]) => void;
  /** Removes the entry and deletes its local file (if any). */
  remove: (id: string) => Promise<void>;
  get: (id: string) => LibraryDoc | undefined;
  /** Latest docs without waiting for a re-render (used by the sync engine). */
  current: () => LibraryDoc[];
};

const LibraryContext = createContext<Ctx | null>(null);
const KEY = 'library';

export function useLibrary(): Ctx {
  const ctx = useContext(LibraryContext);
  if (!ctx) {
    throw new Error('useLibrary must be used inside LibraryProvider');
  }
  return ctx;
}

export function LibraryProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(libraryReducer, { docs: [] });
  const [loaded, setLoaded] = useState(false);
  const latest = useRef<LibraryDoc[]>([]);
  latest.current = state.docs;

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const docs = parseLibrary(await readState(KEY));
        // Drop local entries whose file is gone (cloud entries have no file by design).
        const exists = await Promise.all(docs.map(d => (d.fileUri ? fileExists(d.fileUri) : true)));
        const kept = docs
          .map((d, i) =>
            exists[i]
              ? d
              : d.remoteId
              ? { ...d, fileUri: undefined, sync: 'cloud' as const }
              : null,
          )
          .filter((d): d is LibraryDoc => !!d);
        if (alive) {
          dispatch({ type: 'library/load', docs: kept });
        }
      } catch {
        // Unreadable index: start empty; files remain on disk and are not deleted.
      } finally {
        if (alive) {
          setLoaded(true);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (loaded) {
      writeState(KEY, serializeLibrary(state.docs)).catch(() => {});
    }
  }, [state.docs, loaded]);

  const add = useCallback((doc: LibraryDoc) => dispatch({ type: 'library/add', doc }), []);
  const rename = useCallback(
    (id: string, title: string) => dispatch({ type: 'library/rename', id, title, now: Date.now() }),
    [],
  );
  const patch = useCallback(
    (id: string, p: Partial<LibraryDoc>) => dispatch({ type: 'library/patch', id, patch: p }),
    [],
  );
  const replaceAll = useCallback(
    (docs: LibraryDoc[]) => dispatch({ type: 'library/replaceAll', docs }),
    [],
  );
  const remove = useCallback(async (id: string) => {
    const doc = latest.current.find(d => d.id === id);
    dispatch({ type: 'library/remove', id });
    if (doc?.fileUri) {
      await deleteLibraryFile(doc.fileUri).catch(() => {});
    }
  }, []);

  const docs = useMemo(() => sortedDocs(state.docs), [state.docs]);
  const get = useCallback((id: string) => state.docs.find(d => d.id === id), [state.docs]);
  const current = useCallback(() => latest.current, []);

  const value = useMemo(
    () => ({ docs, loaded, add, rename, patch, replaceAll, remove, get, current }),
    [docs, loaded, add, rename, patch, replaceAll, remove, get, current],
  );
  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

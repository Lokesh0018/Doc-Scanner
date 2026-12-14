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
  /**
   * Points a document at a new, already-saved library file (PDF tools "Save as new version").
   * The old file is deleted only after the updated index has been written, so a crash in between
   * can leave an orphaned file but never a document without its file.
   */
  replaceFile: (
    id: string,
    next: { fileUri: string; byteSize: number; pageCount: number; sync: LibraryDoc['sync'] },
  ) => void;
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
  /** Replaced files waiting for the index that no longer references them to be written. */
  const pendingDeletes = useRef<string[]>([]);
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
      // Only files the index being written no longer references (an older state may be written
      // first; its files stay pending until a write without them succeeds).
      const referenced = new Set(state.docs.map(d => d.fileUri));
      const toDelete = pendingDeletes.current.filter(u => !referenced.has(u));
      pendingDeletes.current = pendingDeletes.current.filter(u => referenced.has(u));
      writeState(KEY, serializeLibrary(state.docs))
        .then(() => toDelete.forEach(uri => deleteLibraryFile(uri).catch(() => {})))
        .catch(() => {
          pendingDeletes.current.push(...toDelete); // retried after the next successful write
        });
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
  const replaceFile = useCallback<Ctx['replaceFile']>((id, next) => {
    const old = latest.current.find(d => d.id === id)?.fileUri;
    if (old && old !== next.fileUri) {
      pendingDeletes.current.push(old);
    }
    dispatch({
      type: 'library/patch',
      id,
      patch: {
        fileUri: next.fileUri,
        byteSize: next.byteSize,
        pageCount: next.pageCount,
        sync: next.sync,
        sha256: undefined,
        syncError: undefined,
        updatedAt: Date.now(),
      },
    });
  }, []);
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
    () => ({ docs, loaded, add, rename, patch, replaceAll, replaceFile, remove, get, current }),
    [docs, loaded, add, rename, patch, replaceAll, replaceFile, remove, get, current],
  );
  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

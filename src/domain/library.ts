/**
 * In-app document library. PDFs/images live in app-private files/folio/library; this is metadata.
 * v2 (Phase 9) adds cloud sync state. v1 entries parse as local-only PDFs.
 */
export type SyncState =
  /** Only on this phone (not connected, or not yet queued). */
  | 'local'
  /** Waiting in the outbox to upload (offline, or queued behind others). */
  | 'pending'
  /** Server confirmed the exact bytes (sha256) we have locally. */
  | 'synced'
  /** Exists on the server; not downloaded to this phone. */
  | 'cloud'
  /** Last sync attempt failed; retried automatically. */
  | 'error';

export type LibraryDoc = {
  id: string;
  title: string;
  kind: 'pdf' | 'image';
  mimeType: string;
  /** file:// URI of the local copy; absent for cloud-only documents. */
  fileUri?: string;
  pageCount: number;
  byteSize: number;
  createdAt: number;
  updatedAt: number;
  sync: SyncState;
  /** Server document id (UUID). Same as `id` for documents created on another device. */
  remoteId?: string;
  remoteRevision?: number;
  remoteVersionId?: string;
  sha256?: string;
  syncError?: string;
  /** Starred (Favourites). Synced to the user's other devices when signed in. */
  favorite?: boolean;
};

export type LibraryState = { docs: LibraryDoc[] };

export type LibraryAction =
  | { type: 'library/load'; docs: LibraryDoc[] }
  | { type: 'library/add'; doc: LibraryDoc }
  | { type: 'library/rename'; id: string; title: string; now: number }
  | { type: 'library/remove'; id: string }
  | { type: 'library/patch'; id: string; patch: Partial<LibraryDoc> }
  | { type: 'library/replaceAll'; docs: LibraryDoc[] };

export function libraryReducer(state: LibraryState, a: LibraryAction): LibraryState {
  switch (a.type) {
    case 'library/load':
    case 'library/replaceAll':
      return { docs: a.docs };
    case 'library/add':
      return state.docs.some(d => d.id === a.doc.id) ? state : { docs: [a.doc, ...state.docs] };
    case 'library/rename':
      return {
        docs: state.docs.map(d => (d.id === a.id ? { ...d, title: a.title, updatedAt: a.now } : d)),
      };
    case 'library/remove':
      return { docs: state.docs.filter(d => d.id !== a.id) };
    case 'library/patch':
      return { docs: state.docs.map(d => (d.id === a.id ? { ...d, ...a.patch } : d)) };
  }
}

/** Most recently changed first. */
export const sortedDocs = (docs: LibraryDoc[]) =>
  [...docs].sort((a, b) => b.updatedAt - a.updatedAt);

/** Case-insensitive title filter. Titles only — there is no content search (no OCR, by design). */
export const filterByTitle = (docs: LibraryDoc[], q: string) => {
  const needle = q.trim().toLocaleLowerCase();
  return needle ? docs.filter(d => d.title.toLocaleLowerCase().includes(needle)) : docs;
};

export type Scope = 'all' | 'favorites' | 'phone' | 'cloud';
/** "On this phone" = has a local file; "In cloud" = known to the server; "Favourites" = starred. */
export const filterByScope = (docs: LibraryDoc[], scope: Scope) =>
  scope === 'phone'
    ? docs.filter(d => !!d.fileUri)
    : scope === 'cloud'
    ? docs.filter(d => !!d.remoteId)
    : scope === 'favorites'
    ? docs.filter(d => !!d.favorite)
    : docs;

/** Starred documents, most recently changed first. */
export const favoriteDocs = (docs: LibraryDoc[]) => sortedDocs(docs.filter(d => !!d.favorite));

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const STATES: SyncState[] = ['local', 'pending', 'synced', 'cloud', 'error'];

export function parseLibrary(raw: string | null | undefined): LibraryDoc[] {
  if (!raw) {
    return [];
  }
  try {
    const v = JSON.parse(raw) as { docs?: unknown };
    if (!Array.isArray(v.docs)) {
      return [];
    }
    const out: LibraryDoc[] = [];
    for (const d of v.docs as Partial<LibraryDoc>[]) {
      if (
        !d ||
        typeof d.id !== 'string' ||
        typeof d.title !== 'string' ||
        !isNum(d.byteSize) ||
        !isNum(d.createdAt) ||
        !isNum(d.updatedAt)
      ) {
        continue;
      }
      const fileUri =
        typeof d.fileUri === 'string' && d.fileUri.startsWith('file://') ? d.fileUri : undefined;
      const remoteId = typeof d.remoteId === 'string' ? d.remoteId : undefined;
      if (!fileUri && !remoteId) {
        continue; // nothing to show
      }
      const sync: SyncState = STATES.includes(d.sync as SyncState)
        ? (d.sync as SyncState)
        : 'local';
      out.push({
        id: d.id,
        title: d.title,
        kind: d.kind === 'image' ? 'image' : 'pdf',
        mimeType: typeof d.mimeType === 'string' ? d.mimeType : 'application/pdf',
        fileUri,
        pageCount: isNum(d.pageCount) ? d.pageCount : 0,
        byteSize: d.byteSize,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
        sync: !fileUri ? 'cloud' : sync === 'cloud' ? 'synced' : sync,
        remoteId,
        remoteRevision: isNum(d.remoteRevision) ? d.remoteRevision : undefined,
        remoteVersionId: typeof d.remoteVersionId === 'string' ? d.remoteVersionId : undefined,
        sha256: typeof d.sha256 === 'string' ? d.sha256 : undefined,
        syncError: typeof d.syncError === 'string' ? d.syncError : undefined,
        // Optional (added after v2 shipped): absent or anything but `true` means not starred.
        ...(d.favorite === true ? { favorite: true } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export const serializeLibrary = (docs: LibraryDoc[]) => JSON.stringify({ version: 2, docs });

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import type { AccountUser } from '../domain/account';
import type { LibraryDoc } from '../domain/library';
import {
  backoffMs,
  detachFromCloud,
  enqueue,
  favoriteToSend,
  mergeRemote,
  revisionAfterFavorite,
  uuidv7,
  type OutboxOp,
  type RemoteDoc,
} from '../domain/sync';
import {
  CloudClient,
  CloudError,
  downloadFile,
  getNetworkState,
  isNetworkError,
  onNetworkChange,
  putFile,
  secure,
  sha256File,
  uploadChunk,
  type AuthStatus,
  type PairResult,
  type User,
} from '../services/cloud';
import { renderPdfPage } from '../services/pdf';
import { deleteLibraryFile, readState, writeState } from '../services/platform';
import { useLibrary } from './LibraryProvider';

const TOKEN_KEY = 'deviceToken';
const STATE_KEY = 'cloud';
const OUTBOX_KEY = 'outbox';
const INTERVAL_MS = 60_000;

export type Connection = {
  serverUrl: string;
  deviceId: string;
  deviceName: string;
  workspaceName: string;
  /** Signed-in account; absent in state saved by app versions before accounts. */
  user?: AccountUser;
};

/** How to sign in: email + password, first-admin setup, or pairing (QR / short code). */
export type SignIn =
  | { email: string; password: string }
  | { setupKey: string; name: string; email: string; password: string }
  | { sessionId: string; secret: string }
  | { shortCode: string };

const SIGNED_OUT = 'You were signed out. Sign in again.';

/** Session ended by the server: revoked device, disabled account, or any other 401. */
const isSignedOut = (e: unknown) =>
  e instanceof CloudError &&
  (e.code === 'DEVICE_REVOKED' || e.code === 'ACCOUNT_DISABLED' || e.status === 401);

const toAccountUser = (u: User): AccountUser => ({ name: u.name, email: u.email, role: u.role });

type Persisted = Connection & {
  cursor: number;
  lastSyncAt: number | null;
  uploadOnMobileData: boolean;
};

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'waitingWifi' | 'error' | 'revoked';

type OpWithMeta = OutboxOp & { versionId?: string; nextAt?: number };

type Ctx = {
  connection: Connection | null;
  ready: boolean;
  status: SyncStatus;
  lastSyncAt: number | null;
  lastError: string | null;
  online: boolean;
  outbox: OpWithMeta[];
  notices: string[];
  uploadOnMobileData: boolean;
  setUploadOnMobileData: (v: boolean) => void;
  client: () => CloudClient | null;
  /**
   * Signs this phone in. On success the phone's earlier cloud metadata, outbox and cursor are
   * reset (local files are kept) before the first sync of the new session.
   */
  connect: (serverUrl: string, how: SignIn, deviceName: string) => Promise<Connection>;
  /** Ends this session (best effort on the server) and keeps every local file. */
  signOut: () => Promise<void>;
  // Account helpers that don't need a session.
  authStatus: (serverUrl: string) => Promise<AuthStatus>;
  register: (
    serverUrl: string,
    a: { name: string; email: string; password: string },
  ) => Promise<void>;
  forgotPassword: (serverUrl: string, email: string) => Promise<void>;
  resetPassword: (
    serverUrl: string,
    email: string,
    code: string,
    password: string,
  ) => Promise<void>;
  /** Needs a session; signs out every other device of this account. */
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  syncNow: () => Promise<void>;
  /** Queue the local document for upload (no-op when not connected). */
  queueUpload: (docId: string) => void;
  /**
   * The local file of `docId` was replaced (PDF tools "Save as new version"): upload it as a new
   * version of the same cloud document (If-Match on the known revision). Local-only documents are
   * simply uploaded. `baseTitle` = the document's title when the edit was saved.
   */
  queueNewVersion: (docId: string, baseTitle: string) => void;
  queueRename: (doc: LibraryDoc, title: string) => void;
  queueDelete: (doc: LibraryDoc) => void;
  /** Stars/unstars locally at once; queued for the cloud when signed in and uploaded. */
  setFavorite: (doc: LibraryDoc, favorite: boolean) => void;
  download: (doc: LibraryDoc, onProgress?: (p: number) => void) => Promise<LibraryDoc>;
  dismissNotice: (i: number) => void;
  thumbnailSource: (doc: LibraryDoc) => { uri: string; headers: Record<string, string> } | null;
};

const CloudContext = createContext<Ctx | null>(null);
export const useCloud = () => {
  const c = useContext(CloudContext);
  if (!c) {
    throw new Error('useCloud must be used inside CloudProvider');
  }
  return c;
};

const extOf = (mime: string) =>
  mime === 'application/pdf'
    ? 'pdf'
    : mime === 'image/png'
    ? 'png'
    : mime === 'image/webp'
    ? 'webp'
    : 'jpg';

/**
 * Sync engine (ARCHITECTURE §4.1/§6): persistent outbox (push) + change feed (pull). Runs while the
 * app is in the foreground: on open/resume, on connectivity regain, after local changes and every 60 s.
 */
export function CloudProvider({ children }: { children: React.ReactNode }) {
  const library = useLibrary();
  const [persisted, setPersisted] = useState<Persisted | null>(null);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<SyncStatus>('idle');
  const [lastError, setLastError] = useState<string | null>(null);
  const [outbox, setOutbox] = useState<OpWithMeta[]>([]);
  const [online, setOnline] = useState(true);
  const [metered, setMetered] = useState(false);
  const [notices, setNotices] = useState<string[]>([]);
  const tokenRef = useRef<string | null>(null);
  const outboxRef = useRef<OpWithMeta[]>([]);
  const persistedRef = useRef<Persisted | null>(null);
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  persistedRef.current = persisted;
  outboxRef.current = outbox;

  // ---------- load persisted state ----------
  useEffect(() => {
    (async () => {
      try {
        const [raw, rawOutbox, token] = await Promise.all([
          readState(STATE_KEY),
          readState(OUTBOX_KEY),
          secure.get(TOKEN_KEY),
        ]);
        const p = raw ? (JSON.parse(raw) as Persisted) : null;
        if (p && token) {
          tokenRef.current = token;
          setPersisted(p);
          setOutbox(rawOutbox ? (JSON.parse(rawOutbox) as OpWithMeta[]) : []);
        }
      } catch {
        // Corrupt state: behave as not connected (local data untouched).
      }
      const n = await getNetworkState().catch(() => ({ online: true, metered: false }));
      setOnline(n.online);
      setMetered(n.metered);
      setReady(true);
    })();
    return onNetworkChange(n => {
      setOnline(n.online);
      setMetered(n.metered);
    });
  }, []);

  const savePersisted = useCallback((p: Persisted | null) => {
    persistedRef.current = p;
    setPersisted(p);
    writeState(STATE_KEY, p ? JSON.stringify(p) : '').catch(() => {});
  }, []);

  const saveOutbox = useCallback((ops: OpWithMeta[]) => {
    outboxRef.current = ops;
    setOutbox(ops);
    writeState(OUTBOX_KEY, ops.length ? JSON.stringify(ops) : '').catch(() => {});
  }, []);

  const client = useCallback(() => {
    const p = persistedRef.current;
    return p && tokenRef.current ? new CloudClient(p.serverUrl, tokenRef.current) : null;
  }, []);

  // ---------- operations ----------

  const setOpVersion = useCallback(
    (opId: string, versionId: string | undefined) =>
      saveOutbox(outboxRef.current.map(o => (o.opId === opId ? { ...o, versionId } : o))),
    [saveOutbox],
  );

  /**
   * Sends the file's bytes to an existing version (resumable), then confirms the server holds
   * exactly `sha` and records the result. Shared by first uploads and new versions.
   */
  const transferAndConfirm = useCallback(
    async (
      c: CloudClient,
      op: OpWithMeta,
      doc: LibraryDoc & { fileUri: string },
      remoteId: string,
      versionId: string,
      version: { status: string; bytesReceived: number },
      chunk: number,
      sha: string,
    ) => {
      let offset = version.bytesReceived ?? 0;
      let committed = version.status === 'committed';
      const url = c.url(`/documents/${remoteId}/versions/${versionId}/content`);
      while (!committed && offset < doc.byteSize) {
        const len = Math.min(chunk, doc.byteSize - offset);
        const r = await uploadChunk(url, tokenRef.current!, doc.fileUri, offset, len, doc.byteSize);
        const body = (() => {
          try {
            return JSON.parse(r.body) as {
              status?: string;
              offset?: number;
              error?: { code?: string; message?: string; offset?: number };
            };
          } catch {
            return {};
          }
        })();
        if (r.status === 409 && body.error?.code === 'UPLOAD_OFFSET_MISMATCH') {
          offset = body.error.offset ?? 0;
          continue;
        }
        if (r.status === 409 && body.error?.code === 'UPLOAD_CLOSED') {
          // Forget this version so the next attempt creates a new one.
          setOpVersion(op.opId, undefined);
        }
        if (r.status >= 400) {
          throw new CloudError(
            r.status,
            body.error?.code ?? `HTTP_${r.status}`,
            body.error?.message ?? 'Upload failed',
          );
        }
        offset += len;
        committed = body.status === 'committed';
      }
      // Confirm with the server before marking synced.
      const { document } = await c.document(remoteId);
      if (!document.current || document.current.sha256 !== sha) {
        throw new CloudError(500, 'NOT_COMMITTED', 'The server did not confirm this upload');
      }
      // Only mark synced if the local file wasn't replaced again while this was uploading.
      const now = library.current().find(d => d.id === doc.id);
      const same = now?.fileUri === doc.fileUri;
      library.patch(doc.id, {
        ...(same ? { sync: 'synced' as const, sha256: sha, syncError: undefined } : {}),
        remoteId,
        remoteRevision: document.revision,
        remoteVersionId: document.current.id,
      });
      if (!same && now?.fileUri) {
        // Replaced again (PDF tools) while this upload ran: send the newer file as a new version.
        saveOutbox(
          enqueue(
            outboxRef.current.filter(o => o.opId !== op.opId),
            {
              opId: uuidv7(),
              type: 'upload',
              docId: doc.id,
              attempts: 0,
              newVersion: true,
              baseTitle: now.title,
            },
          ),
        );
        again.current = true;
      }
      let revision = document.revision;
      // New version: a rename made on this phone after the edit was saved was folded into this
      // upload (see enqueue); send it now. A title changed elsewhere is left alone.
      if (op.type === 'upload' && op.newVersion && op.baseTitle != null) {
        const title = library.current().find(d => d.id === doc.id)?.title;
        if (title && title !== op.baseTitle && title !== document.title) {
          try {
            const r = await c.rename(remoteId, title, revision);
            revision = r.document.revision;
            library.patch(doc.id, { remoteRevision: revision });
          } catch (e) {
            if (
              !(e instanceof CloudError && (e.code === 'REVISION_CONFLICT' || e.status === 404))
            ) {
              throw e; // retried with the upload op (version create and commit are idempotent)
            }
          }
        }
      }
      // The upload carries the star: read it now (it may have been toggled during the upload).
      const star = favoriteToSend(
        library.current().find(d => d.id === doc.id)?.favorite,
        document.favorite,
      );
      if (star !== null) {
        try {
          const r = await c.setFavorite(remoteId, star);
          library.patch(doc.id, {
            remoteRevision: revisionAfterFavorite(revision, r.document.revision),
          });
        } catch (e) {
          if (!(e instanceof CloudError && e.status === 404)) {
            throw e; // retried with the upload op (create and commit are idempotent)
          }
        }
      }
      // Best-effort thumbnail for the laptop library (first page, rendered from the real PDF).
      if (doc.kind === 'pdf') {
        try {
          const t = await renderPdfPage(doc.fileUri, 0, 512);
          await putFile(
            c.url(`/documents/${remoteId}/versions/${document.current.id}/thumbnail`),
            tokenRef.current!,
            t.uri,
            'image/jpeg',
          );
        } catch {
          // Thumbnail is optional.
        }
      }
    },
    [library, saveOutbox, setOpVersion],
  );

  /**
   * New content for a document already in the cloud (PDF tools "Save as new version"):
   * POST /documents/:id/versions with If-Match = the revision this phone knows. On a revision
   * conflict the server's document decides: if only its metadata changed (same content version as
   * our edit started from) we retry against the new revision; if its content changed elsewhere,
   * our edit is never forced over it — it becomes a separate document and the original goes back
   * to cloud-only.
   */
  const runVersionUpload = useCallback(
    async (
      c: CloudClient,
      op: OpWithMeta & { type: 'upload' },
      doc: LibraryDoc & { fileUri: string; remoteId: string; remoteRevision: number },
    ) => {
      const remoteId = doc.remoteId;
      let versionId = op.versionId ?? uuidv7();
      if (!op.versionId) {
        library.patch(doc.id, { sync: 'pending' });
        setOpVersion(op.opId, versionId);
      }
      const sha = doc.sha256 && doc.sync !== 'local' ? doc.sha256 : await sha256File(doc.fileUri);
      const input = () => ({
        id: versionId,
        mimeType: doc.mimeType,
        byteSize: doc.byteSize,
        sha256: sha,
        pageCount: doc.pageCount || undefined,
      });
      let revision = doc.remoteRevision;
      let created: Awaited<ReturnType<CloudClient['createVersion']>> | null = null;
      for (let attempt = 0; attempt < 2 && !created; attempt++) {
        try {
          created = await c.createVersion(remoteId, revision, input());
        } catch (e) {
          const gone = e instanceof CloudError && e.status === 404;
          if (
            !gone &&
            (!(e instanceof CloudError && e.code === 'REVISION_CONFLICT') || attempt > 0)
          ) {
            throw e;
          }
          const theirs = gone ? undefined : (e as CloudError).body;
          const remote = (theirs as { document?: RemoteDoc } | undefined)?.document;
          if (!remote || remote.deletedAt) {
            // Deleted elsewhere: keep the edit on this phone and upload it as a new document.
            library.patch(doc.id, {
              remoteId: undefined,
              remoteRevision: undefined,
              remoteVersionId: undefined,
              sha256: undefined,
              sync: 'pending',
            });
            saveOutbox(
              enqueue(
                outboxRef.current.filter(o => o.opId !== op.opId),
                { opId: uuidv7(), type: 'upload', docId: doc.id, attempts: 0 },
              ),
            );
            setNotices(n => [
              ...n,
              `“${doc.title}” was deleted on another device; your edited copy was kept.`,
            ]);
            again.current = true;
            return 'done' as const;
          }
          if (remote.current && remote.current.id === doc.remoteVersionId) {
            // Only metadata (name, star) changed elsewhere: build on the newer revision.
            revision = remote.revision;
            library.patch(doc.id, { remoteRevision: remote.revision });
            if (doc.title === op.baseTitle && remote.title !== doc.title) {
              library.patch(doc.id, { title: remote.title }); // their rename wins over no rename
            }
            continue;
          }
          // Its content changed elsewhere: keep both. Our edit becomes a new document.
          const copyId = uuidv7();
          const now = Date.now();
          library.add({
            ...doc,
            id: copyId,
            title: `${doc.title} (edited)`.slice(0, 120),
            remoteId: undefined,
            remoteRevision: undefined,
            remoteVersionId: undefined,
            sha256: undefined,
            sync: 'pending',
            syncError: undefined,
            createdAt: now,
            updatedAt: now,
          });
          library.patch(doc.id, {
            fileUri: undefined,
            title: remote.title,
            sync: 'cloud',
            remoteRevision: remote.revision,
            remoteVersionId: remote.current?.id,
            sha256: remote.current?.sha256,
            byteSize: remote.current?.byteSize ?? doc.byteSize,
            pageCount: remote.pageCount ?? doc.pageCount,
          });
          saveOutbox(
            enqueue(
              outboxRef.current.filter(o => o.opId !== op.opId),
              { opId: uuidv7(), type: 'upload', docId: copyId, attempts: 0 },
            ),
          );
          setNotices(n => [
            ...n,
            `“${doc.title}” was changed on another device, so your edited pages were saved as a separate document.`,
          ]);
          again.current = true; // upload the copy in this sync run
          return 'done' as const;
        }
      }
      const version = created!.version;
      if (version.status === 'failed' || version.status === 'purged') {
        // A dead upload of this version id: start a fresh version on the next attempt.
        versionId = uuidv7();
        setOpVersion(op.opId, versionId);
        throw new CloudError(409, 'UPLOAD_CLOSED', 'The upload was interrupted. Retrying.');
      }
      await transferAndConfirm(
        c,
        op,
        doc,
        remoteId,
        versionId,
        version,
        created!.upload.chunkSize,
        sha,
      );
      return 'done' as const;
    },
    [library, saveOutbox, setOpVersion, transferAndConfirm],
  );

  const runUpload = useCallback(
    async (c: CloudClient, op: OpWithMeta & { type: 'upload' }) => {
      const doc = library.current().find(d => d.id === op.docId);
      if (!doc) {
        // Not visible yet (just saved) -- keep the op; deletes remove queued uploads explicitly.
        return 'skip' as const;
      }
      const fileUri = doc.fileUri;
      if (!fileUri) {
        return 'done' as const; // cloud-only: nothing to upload
      }
      if (op.newVersion && doc.remoteId && doc.remoteRevision != null) {
        return runVersionUpload(c, op, {
          ...doc,
          fileUri,
          remoteId: doc.remoteId,
          remoteRevision: doc.remoteRevision,
        });
      }
      const remoteId = doc.remoteId ?? uuidv7();
      let versionId = op.versionId ?? uuidv7();
      if (!doc.remoteId || !op.versionId) {
        library.patch(doc.id, { remoteId, sync: 'pending' });
        setOpVersion(op.opId, versionId);
      }
      const sha = doc.sha256 && doc.sync !== 'local' ? doc.sha256 : await sha256File(fileUri);
      const created = await c.createDocument({
        id: remoteId,
        title: doc.title,
        kind: doc.kind,
        version: {
          id: versionId,
          mimeType: doc.mimeType,
          byteSize: doc.byteSize,
          sha256: sha,
          pageCount: doc.pageCount || undefined,
        },
      });
      let version = created.version;
      if (!version || version.status === 'failed' || version.status === 'purged') {
        // The server closed (or never had) this upload, e.g. abandoned after 7 days offline:
        // start a fresh version of the same document instead of retrying a dead one.
        versionId = uuidv7();
        setOpVersion(op.opId, versionId);
        const fresh = await c.createVersion(remoteId, created.document.revision, {
          id: versionId,
          mimeType: doc.mimeType,
          byteSize: doc.byteSize,
          sha256: sha,
          pageCount: doc.pageCount || undefined,
        });
        version = fresh.version;
      }
      await transferAndConfirm(
        c,
        op,
        { ...doc, fileUri },
        remoteId,
        versionId,
        version,
        created.upload.chunkSize,
        sha,
      );
      return 'done' as const;
    },
    [library, runVersionUpload, setOpVersion, transferAndConfirm],
  );

  const runRename = useCallback(
    async (c: CloudClient, op: Extract<OutboxOp, { type: 'rename' }>) => {
      const doc = library.current().find(d => d.id === op.docId);
      if (!doc?.remoteId || doc.remoteRevision == null) {
        return;
      }
      try {
        const r = await c.rename(doc.remoteId, op.title, doc.remoteRevision);
        library.patch(doc.id, {
          remoteRevision: r.document.revision,
          sync: doc.fileUri ? 'synced' : 'cloud',
        });
      } catch (e) {
        if (e instanceof CloudError && e.code === 'REVISION_CONFLICT') {
          // Changed elsewhere first: show the newer name and tell the user (never silent).
          const theirs = (e.body as { document?: RemoteDoc }).document;
          if (theirs) {
            library.patch(doc.id, {
              title: theirs.title,
              remoteRevision: theirs.revision,
              sync: doc.fileUri ? 'synced' : 'cloud',
            });
          }
          setNotices(n => [
            ...n,
            `“${op.title}” wasn’t renamed: it was changed on another device first.`,
          ]);
          return;
        }
        throw e;
      }
    },
    [library],
  );

  const runFavorite = useCallback(
    async (c: CloudClient, op: Extract<OutboxOp, { type: 'favorite' }>) => {
      const doc = library.current().find(d => d.id === op.docId);
      if (!doc?.remoteId) {
        return; // not uploaded yet: the upload sends the star
      }
      try {
        const r = await c.setFavorite(doc.remoteId, op.favorite);
        library.patch(doc.id, {
          remoteRevision: revisionAfterFavorite(doc.remoteRevision, r.document.revision),
        });
      } catch (e) {
        if (e instanceof CloudError && e.status === 404) {
          return; // gone on the server; the next pull tells us
        }
        throw e;
      }
    },
    [library],
  );

  const runDelete = useCallback(
    async (c: CloudClient, op: Extract<OutboxOp, { type: 'delete' }>) => {
      try {
        await c.remove(op.remoteId, op.revision);
      } catch (e) {
        if (e instanceof CloudError && e.code === 'REVISION_CONFLICT') {
          setNotices(n => [
            ...n,
            'A document you deleted was changed on another device, so it was kept in the cloud.',
          ]);
          return; // next pull brings the newer version back as a cloud document
        }
        if (e instanceof CloudError && e.status === 404) {
          return;
        }
        throw e;
      }
    },
    [],
  );

  // ---------- engine ----------

  const pull = useCallback(
    async (c: CloudClient) => {
      let p = persistedRef.current!;
      for (;;) {
        const ch = await c.changes(p.cursor);
        if (persistedRef.current?.deviceId !== p.deviceId) {
          return; // signed out or into another session meanwhile: drop this page
        }
        const pending = new Set(outboxRef.current.map(o => o.docId));
        const merged = mergeRemote(library.current(), Object.values(ch.documents), pending);
        for (const eff of merged.effects) {
          if (eff.kind === 'deleteLocalFile') {
            deleteLibraryFile(eff.uri).catch(() => {});
          } else {
            setNotices(n => [...n, eff.message]);
          }
        }
        library.replaceAll(merged.docs);
        p = { ...p, cursor: ch.nextCursor };
        if (!ch.hasMore) {
          break;
        }
      }
      savePersisted({ ...p, lastSyncAt: Date.now() });
    },
    [library, savePersisted],
  );

  const runOnce = useCallback(async () => {
    const c = client();
    if (!c) {
      return;
    }
    const net = await getNetworkState().catch(() => ({ online: true, metered: false }));
    if (!net.online) {
      setStatus('offline');
      return;
    }
    setStatus('syncing');
    setLastError(null);
    let waitingWifi = false;
    try {
      // Push: FIFO, each op independently retried with backoff.
      for (const op of [...outboxRef.current]) {
        if (op.nextAt && op.nextAt > Date.now()) {
          continue;
        }
        if (
          op.type === 'upload' &&
          net.metered &&
          !(persistedRef.current?.uploadOnMobileData ?? true)
        ) {
          waitingWifi = true;
          continue;
        }
        try {
          if (op.type === 'upload') {
            if ((await runUpload(c, op)) === 'skip') {
              continue; // retried on the next trigger (queueUpload schedules one)
            }
          } else if (op.type === 'rename') {
            await runRename(c, op);
          } else if (op.type === 'favorite') {
            await runFavorite(c, op);
          } else {
            await runDelete(c, op);
          }
          saveOutbox(outboxRef.current.filter(o => o.opId !== op.opId));
        } catch (e) {
          if (isNetworkError(e) || isSignedOut(e)) {
            throw e;
          }
          const attempts = op.attempts + 1;
          const msg = e instanceof Error ? e.message : 'Sync failed';
          saveOutbox(
            outboxRef.current.map(o =>
              o.opId === op.opId
                ? { ...o, attempts, lastError: msg, nextAt: Date.now() + backoffMs(attempts) }
                : o,
            ),
          );
          library.patch(op.docId, { sync: 'error', syncError: msg });
        }
      }
      await pull(c);
      setStatus(waitingWifi ? 'waitingWifi' : 'idle');
    } catch (e) {
      if (isSignedOut(e)) {
        setStatus('revoked');
        setLastError(SIGNED_OUT);
      } else if (isNetworkError(e)) {
        setStatus('offline');
      } else {
        setStatus('error');
        setLastError(e instanceof Error ? e.message : 'Sync failed');
      }
    }
  }, [client, library, pull, runDelete, runFavorite, runRename, runUpload, saveOutbox]);

  const syncNow = useCallback(async () => {
    if (running.current) {
      again.current = true; // coalesce: run once more after the current pass
      return running.current;
    }
    running.current = (async () => {
      do {
        again.current = false;
        await runOnce();
      } while (again.current);
    })().finally(() => {
      running.current = null;
    });
    return running.current;
  }, [runOnce]);

  // Triggers: connected, foreground, connectivity regained, every 60 s while active.
  useEffect(() => {
    if (!persisted || status === 'revoked') {
      return;
    }
    syncNow();
    const t = setInterval(() => AppState.currentState === 'active' && syncNow(), INTERVAL_MS);
    const sub = AppState.addEventListener('change', s => s === 'active' && syncNow());
    return () => {
      clearInterval(t);
      sub.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persisted?.deviceId]);

  useEffect(() => {
    if (online && persistedRef.current) {
      syncNow();
    }
  }, [online, syncNow]);

  // ---------- public API ----------

  /** Forget the cloud side on this phone; every local file stays. */
  const resetCloudState = useCallback(() => {
    saveOutbox([]);
    library.replaceAll(detachFromCloud(library.current()));
    setLastError(null);
  }, [library, saveOutbox]);

  const connect = useCallback<Ctx['connect']>(
    async (serverUrl, how, deviceName) => {
      const c = new CloudClient(serverUrl, null);
      let r: PairResult & { user?: User };
      if ('setupKey' in how) {
        r = await c.setup(how, deviceName);
      } else if ('email' in how) {
        r = await c.login(how.email, how.password, deviceName);
      } else if ('sessionId' in how) {
        r = await c.exchangeQr(how.sessionId, how.secret, deviceName);
      } else {
        r = await c.exchangeCode(how.shortCode, deviceName);
      }
      let user = r.user ? toAccountUser(r.user) : undefined;
      if (!user) {
        // Pairing signs in as the user who created the code; learn who that is (best effort).
        user = await new CloudClient(serverUrl, r.deviceToken)
          .me()
          .then(m => toAccountUser(m.user))
          .catch(() => undefined);
      }
      // End the previous session, if any (best effort; it is usually already invalid).
      const old = client();
      if (old) {
        old.logout().catch(() => {});
      }
      await secure.set(TOKEN_KEY, r.deviceToken);
      tokenRef.current = r.deviceToken;
      // The server doesn't know this phone's earlier document ids: start clean before the first
      // sync. Local files stay and can be uploaded into the new workspace ("Upload all").
      resetCloudState();
      const conn: Connection = {
        serverUrl,
        deviceId: r.device.id,
        deviceName: r.device.name,
        workspaceName: r.workspace.name,
        ...(user ? { user } : {}),
      };
      savePersisted({ ...conn, cursor: 0, lastSyncAt: null, uploadOnMobileData: true });
      setStatus('idle');
      return conn;
    },
    [client, resetCloudState, savePersisted],
  );

  const signOut = useCallback(async () => {
    const c = client();
    if (c && status !== 'revoked') {
      // Best effort: end this device session on the server.
      await c.logout().catch(() => {});
    }
    await secure.delete(TOKEN_KEY);
    tokenRef.current = null;
    savePersisted(null);
    resetCloudState();
    setStatus('idle');
  }, [client, resetCloudState, savePersisted, status]);

  const authStatus = useCallback<Ctx['authStatus']>(
    serverUrl => new CloudClient(serverUrl, null).authStatus(),
    [],
  );
  const register = useCallback<Ctx['register']>(async (serverUrl, a) => {
    await new CloudClient(serverUrl, null).register(a);
  }, []);
  const forgotPassword = useCallback<Ctx['forgotPassword']>(async (serverUrl, email) => {
    await new CloudClient(serverUrl, null).forgot(email);
  }, []);
  const resetPassword = useCallback<Ctx['resetPassword']>(
    async (serverUrl, email, code, password) => {
      await new CloudClient(serverUrl, null).reset(email, code, password);
    },
    [],
  );
  const changePassword = useCallback<Ctx['changePassword']>(
    async (currentPassword, newPassword) => {
      const c = client();
      if (!c) {
        throw new CloudError(0, 'NOT_CONNECTED', 'Sign in first.');
      }
      await c.changePassword(currentPassword, newPassword);
    },
    [client],
  );

  const queueUpload = useCallback(
    (docId: string) => {
      if (!persistedRef.current) {
        return;
      }
      library.patch(docId, { sync: 'pending', syncError: undefined });
      saveOutbox(
        enqueue(outboxRef.current, { opId: uuidv7(), type: 'upload', docId, attempts: 0 }),
      );
      setTimeout(syncNow, 0); // after React has committed the new library entry
    },
    [library, saveOutbox, syncNow],
  );

  const queueNewVersion = useCallback(
    (docId: string, baseTitle: string) => {
      if (!persistedRef.current) {
        return;
      }
      library.patch(docId, { sync: 'pending', syncError: undefined });
      saveOutbox(
        enqueue(outboxRef.current, {
          opId: uuidv7(),
          type: 'upload',
          docId,
          attempts: 0,
          newVersion: true,
          baseTitle,
        }),
      );
      setTimeout(syncNow, 0); // after React has committed the patched library entry
    },
    [library, saveOutbox, syncNow],
  );

  const queueRename = useCallback(
    (doc: LibraryDoc, title: string) => {
      if (!persistedRef.current || !doc.remoteId) {
        return;
      }
      saveOutbox(
        enqueue(outboxRef.current, {
          opId: uuidv7(),
          type: 'rename',
          docId: doc.id,
          title,
          attempts: 0,
        }),
      );
      syncNow();
    },
    [saveOutbox, syncNow],
  );

  const queueDelete = useCallback(
    (doc: LibraryDoc) => {
      if (!persistedRef.current || !doc.remoteId || doc.remoteRevision == null) {
        // Never uploaded: just drop any queued upload.
        saveOutbox(outboxRef.current.filter(o => o.docId !== doc.id));
        return;
      }
      saveOutbox(
        enqueue(outboxRef.current, {
          opId: uuidv7(),
          type: 'delete',
          docId: doc.id,
          remoteId: doc.remoteId,
          revision: doc.remoteRevision,
          attempts: 0,
        }),
      );
      syncNow();
    },
    [saveOutbox, syncNow],
  );

  const setFavorite = useCallback<Ctx['setFavorite']>(
    (doc, favorite) => {
      // Optimistic: the star shows at once, offline or not.
      library.patch(doc.id, { favorite });
      if (!persistedRef.current || !doc.remoteId) {
        return; // local-only: sent with the upload
      }
      saveOutbox(
        enqueue(outboxRef.current, {
          opId: uuidv7(),
          type: 'favorite',
          docId: doc.id,
          favorite,
          attempts: 0,
        }),
      );
      syncNow();
    },
    [library, saveOutbox, syncNow],
  );

  const download = useCallback<Ctx['download']>(
    async (doc, onProgress) => {
      const c = client();
      if (!c || !doc.remoteId || !doc.sha256) {
        throw new CloudError(0, 'NOT_CONNECTED', 'Not connected to your workspace');
      }
      const r = await downloadFile(
        c.url(`/documents/${doc.remoteId}/download`),
        tokenRef.current!,
        extOf(doc.mimeType),
        doc.byteSize,
        doc.sha256,
        uuidv7(),
        (d, t) => onProgress?.(t ? d / t : 0),
      );
      const patch: Partial<LibraryDoc> = { fileUri: r.uri, sync: 'synced', sha256: r.sha256 };
      library.patch(doc.id, patch);
      return { ...doc, ...patch };
    },
    [client, library],
  );

  const thumbnailSource = useCallback<Ctx['thumbnailSource']>(
    doc => {
      const c = client();
      return c && doc.remoteId
        ? {
            uri: c.url(`/documents/${doc.remoteId}/thumbnail?v=${doc.remoteVersionId ?? ''}`),
            headers: c.authHeader(),
          }
        : null;
    },
    [client],
  );

  const setUploadOnMobileData = useCallback(
    (v: boolean) => {
      const p = persistedRef.current;
      if (p) {
        savePersisted({ ...p, uploadOnMobileData: v });
        syncNow();
      }
    },
    [savePersisted, syncNow],
  );

  const value = useMemo<Ctx>(
    () => ({
      connection: persisted
        ? {
            serverUrl: persisted.serverUrl,
            deviceId: persisted.deviceId,
            deviceName: persisted.deviceName,
            workspaceName: persisted.workspaceName,
            user: persisted.user,
          }
        : null,
      ready,
      status: !online && persisted && status !== 'revoked' ? 'offline' : status,
      lastSyncAt: persisted?.lastSyncAt ?? null,
      lastError,
      online,
      outbox,
      notices,
      uploadOnMobileData: persisted?.uploadOnMobileData ?? true,
      setUploadOnMobileData,
      client,
      connect,
      signOut,
      authStatus,
      register,
      forgotPassword,
      resetPassword,
      changePassword,
      syncNow,
      queueUpload,
      queueNewVersion,
      queueRename,
      queueDelete,
      setFavorite,
      download,
      dismissNotice: (i: number) => setNotices(n => n.filter((_, j) => j !== i)),
      thumbnailSource,
    }),
    [
      persisted,
      ready,
      status,
      online,
      lastError,
      outbox,
      notices,
      setUploadOnMobileData,
      client,
      connect,
      signOut,
      authStatus,
      register,
      forgotPassword,
      resetPassword,
      changePassword,
      syncNow,
      queueUpload,
      queueNewVersion,
      queueRename,
      queueDelete,
      setFavorite,
      download,
      thumbnailSource,
    ],
  );
  void metered;
  return <CloudContext.Provider value={value}>{children}</CloudContext.Provider>;
}

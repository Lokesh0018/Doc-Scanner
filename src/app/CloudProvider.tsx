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
  mergeRemote,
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
  queueRename: (doc: LibraryDoc, title: string) => void;
  queueDelete: (doc: LibraryDoc) => void;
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

  const runUpload = useCallback(
    async (c: CloudClient, op: OpWithMeta) => {
      const doc = library.current().find(d => d.id === op.docId);
      if (!doc) {
        // Not visible yet (just saved) -- keep the op; deletes remove queued uploads explicitly.
        return 'skip' as const;
      }
      if (!doc.fileUri) {
        return 'done' as const; // cloud-only: nothing to upload
      }
      const remoteId = doc.remoteId ?? uuidv7();
      let versionId = op.versionId ?? uuidv7();
      if (!doc.remoteId || !op.versionId) {
        library.patch(doc.id, { remoteId, sync: 'pending' });
        saveOutbox(outboxRef.current.map(o => (o.opId === op.opId ? { ...o, versionId } : o)));
      }
      const sha = doc.sha256 && doc.sync !== 'local' ? doc.sha256 : await sha256File(doc.fileUri);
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
        saveOutbox(outboxRef.current.map(o => (o.opId === op.opId ? { ...o, versionId } : o)));
        const fresh = await c.createVersion(remoteId, created.document.revision, {
          id: versionId,
          mimeType: doc.mimeType,
          byteSize: doc.byteSize,
          sha256: sha,
          pageCount: doc.pageCount || undefined,
        });
        version = fresh.version;
      }
      let offset = version.bytesReceived ?? 0;
      let committed = version.status === 'committed';
      const chunk = created.upload.chunkSize;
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
          // Forget this version so the next attempt creates a new one (see above).
          saveOutbox(
            outboxRef.current.map(o => (o.opId === op.opId ? { ...o, versionId: undefined } : o)),
          );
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
      library.patch(doc.id, {
        sync: 'synced',
        sha256: sha,
        remoteRevision: document.revision,
        remoteVersionId: document.current.id,
        syncError: undefined,
      });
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
      return 'done' as const;
    },
    [library, saveOutbox],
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
  }, [client, library, pull, runDelete, runRename, runUpload, saveOutbox]);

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
      queueRename,
      queueDelete,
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
      queueRename,
      queueDelete,
      download,
      thumbnailSource,
    ],
  );
  void metered;
  return <CloudContext.Provider value={value}>{children}</CloudContext.Provider>;
}

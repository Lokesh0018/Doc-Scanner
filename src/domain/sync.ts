import type { LibraryDoc } from './library';

/**
 * Sync rules (ARCHITECTURE §6), kept pure so they can be unit-tested without a phone or a server.
 *  - Never show "synced" before the server confirms the exact sha256.
 *  - Never silently overwrite a newer document.
 *  - Never delete a local file because an upload failed.
 */

/** Server document snapshot as returned by GET /api/sync/changes (API_DOCUMENTATION.md). */
export type RemoteDoc = {
  id: string;
  title: string;
  kind: 'pdf' | 'image';
  revision: number;
  pageCount: number | null;
  /** Absent from servers older than migration 003_favorites. */
  favorite?: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  current: {
    id: string;
    mimeType: string;
    byteSize: number;
    sha256: string;
    hasThumbnail: boolean;
  } | null;
};

export type OutboxOp =
  | {
      opId: string;
      type: 'upload';
      docId: string;
      attempts: number;
      lastError?: string;
      /**
       * New content for a document that is already in the cloud (PDF tools "Save as new version"):
       * uploaded with POST /documents/:id/versions + If-Match instead of creating a document.
       * `baseTitle` = title when the edit was saved, to tell a later local rename from a remote one.
       */
      newVersion?: boolean;
      baseTitle?: string;
    }
  | {
      opId: string;
      type: 'rename';
      docId: string;
      title: string;
      attempts: number;
      lastError?: string;
    }
  | {
      opId: string;
      type: 'favorite';
      docId: string;
      favorite: boolean;
      attempts: number;
      lastError?: string;
    }
  | {
      opId: string;
      type: 'delete';
      docId: string;
      remoteId: string;
      revision: number;
      attempts: number;
      lastError?: string;
    };

export type MergeEffect =
  | { kind: 'deleteLocalFile'; uri: string }
  | { kind: 'notice'; message: string };

export type MergeResult = { docs: LibraryDoc[]; effects: MergeEffect[] };

const ms = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : Date.now();
};

/**
 * Applies server snapshots to the local library.
 * `pendingIds` = local doc ids with queued outbox operations (their local edits win until pushed;
 * conflicts are resolved by the server with If-Match when the op is sent).
 */
export function mergeRemote(
  local: LibraryDoc[],
  remote: RemoteDoc[],
  pendingIds: Set<string>,
): MergeResult {
  const effects: MergeEffect[] = [];
  const byRemote = new Map<string, LibraryDoc>();
  for (const d of local) {
    if (d.remoteId) {
      byRemote.set(d.remoteId, d);
    }
  }
  const out = [...local];
  const index = new Map(out.map((d, i) => [d.id, i]));
  const removed = new Set<number>();

  for (const r of remote) {
    const mine = byRemote.get(r.id);

    if (r.deletedAt) {
      if (!mine) {
        continue;
      }
      if (pendingIds.has(mine.id)) {
        // A local change is waiting: the server decides with If-Match; do not drop user data here.
        continue;
      }
      // Deleted on another device. Remove the copy we hold only if it is identical to what the
      // server had (synced or cloud-only) — anything else is kept as a local-only document.
      const i = index.get(mine.id)!;
      if (mine.sync === 'synced' || mine.sync === 'cloud') {
        if (mine.fileUri) {
          effects.push({ kind: 'deleteLocalFile', uri: mine.fileUri });
        }
        removed.add(i);
      } else {
        out[i] = { ...mine, remoteId: undefined, remoteRevision: undefined, sync: 'local' };
        effects.push({
          kind: 'notice',
          message: `“${mine.title}” was deleted on another device; your edited copy stays on this phone.`,
        });
      }
      continue;
    }

    if (!r.current) {
      continue; // still uploading on the other device
    }

    if (!mine) {
      // New from another device (e.g. laptop upload): show it as cloud-only until downloaded.
      out.push({
        id: r.id,
        remoteId: r.id,
        title: r.title,
        kind: r.kind,
        mimeType: r.current.mimeType,
        pageCount: r.pageCount ?? 0,
        byteSize: r.current.byteSize,
        createdAt: ms(r.createdAt),
        updatedAt: ms(r.updatedAt),
        sync: 'cloud',
        remoteRevision: r.revision,
        remoteVersionId: r.current.id,
        sha256: r.current.sha256,
        ...(r.favorite ? { favorite: true } : {}),
      });
      continue;
    }

    const i = index.get(mine.id)!;
    if (pendingIds.has(mine.id)) {
      // Keep the pending local edit (title, star); the server decides when the op is sent.
      continue;
    }
    const contentChanged = mine.sha256 !== r.current.sha256;
    const next: LibraryDoc = {
      ...mine,
      title: r.title,
      favorite: r.favorite ?? mine.favorite,
      remoteRevision: r.revision,
      remoteVersionId: r.current.id,
      pageCount: r.pageCount ?? mine.pageCount,
      updatedAt: Math.max(mine.updatedAt, ms(r.updatedAt)),
    };
    if (contentChanged) {
      // New content elsewhere: the local copy is outdated. Keep it on disk only until the new
      // version is downloaded; mark as cloud so the UI offers the download.
      if (mine.fileUri) {
        effects.push({ kind: 'deleteLocalFile', uri: mine.fileUri });
      }
      out[i] = {
        ...next,
        fileUri: undefined,
        sha256: r.current.sha256,
        byteSize: r.current.byteSize,
        mimeType: r.current.mimeType,
        sync: 'cloud',
      };
    } else {
      out[i] = { ...next, sync: mine.fileUri ? 'synced' : 'cloud' };
    }
  }
  return { docs: out.filter((_, i) => !removed.has(i)), effects };
}

/**
 * After an upload is confirmed: the star value to send, or null when the server already agrees.
 * A brand-new document is never starred on the server, so this sends `true` for starred ones.
 */
export function favoriteToSend(
  local: boolean | undefined,
  server: boolean | undefined,
): boolean | null {
  return !!local === !!server ? null : !!local;
}

/**
 * Revision to remember after a star was accepted. A star bumps the revision by at most one; a
 * bigger jump means someone else changed the document meanwhile, so the known revision is kept
 * and a queued rename/delete is checked by the server (409) instead of overwriting their change.
 */
export function revisionAfterFavorite(
  known: number | undefined,
  returned: number,
): number | undefined {
  if (known == null) {
    return known;
  }
  return returned === known || returned === known + 1 ? returned : known;
}

/** Exponential backoff with cap, for failed ops (attempts = previous failures). */
export const backoffMs = (attempts: number) =>
  Math.min(5 * 60_000, 2000 * 2 ** Math.max(0, attempts - 1));

/** Adds an op, collapsing redundant ones (e.g. a rename of a doc whose upload is still queued). */
export function enqueue(outbox: OutboxOp[], op: OutboxOp): OutboxOp[] {
  if (op.type === 'rename') {
    // Upload carries the current title anyway; and only the latest rename matters.
    if (outbox.some(o => o.type === 'upload' && o.docId === op.docId)) {
      return outbox;
    }
    return [...outbox.filter(o => !(o.type === 'rename' && o.docId === op.docId)), op];
  }
  if (op.type === 'delete') {
    // Deleting makes queued uploads/renames/stars of that doc pointless.
    return [...outbox.filter(o => o.docId !== op.docId), op];
  }
  if (op.type === 'favorite') {
    // A queued upload sends the star itself; a queued delete makes it pointless.
    if (outbox.some(o => (o.type === 'upload' || o.type === 'delete') && o.docId === op.docId)) {
      return outbox;
    }
    // Only the latest star state matters.
    return [...outbox.filter(o => !(o.type === 'favorite' && o.docId === op.docId)), op];
  }
  const queued = outbox.find(o => o.type === 'upload' && o.docId === op.docId);
  if (queued) {
    // One upload per document: it reads the current file when it runs. A later "new version"
    // request marks a queued plain upload so it goes through the versions endpoint.
    if (op.newVersion && queued.type === 'upload' && !queued.newVersion) {
      return outbox.map(o =>
        o === queued ? { ...queued, newVersion: true, baseTitle: op.baseTitle } : o,
      );
    }
    return outbox;
  }
  return [...outbox, op];
}

/** Locally generated UUIDv7 (ids are not secrets; uniqueness comes from time + randomness). */
export function uuidv7(now = Date.now()): string {
  const hex: string[] = [];
  let t = now;
  const ts: number[] = [];
  for (let i = 0; i < 6; i++) {
    ts.unshift(t % 256);
    t = Math.floor(t / 256);
  }
  const rnd = Array.from({ length: 10 }, () => Math.floor(Math.random() * 256));
  const b = [...ts, ...rnd];
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  for (const x of b) {
    hex.push(x.toString(16).padStart(2, '0'));
  }
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Parses the QR payload shown by another device: shmdoc://pair?u=<server>&s=<session>&k=<secret>. */
export function parsePairingQr(
  value: string,
): { serverUrl: string; sessionId: string; secret: string } | null {
  const m = /^shmdoc:\/\/pair\?(.+)$/.exec(value.trim());
  if (!m) {
    return null;
  }
  const params: Record<string, string> = {};
  for (const part of m[1]!.split('&')) {
    const [k, v] = part.split('=');
    if (k && v !== undefined) {
      params[k] = decodeURIComponent(v);
    }
  }
  const { u, s, k } = params;
  if (!u || !s || !k || !/^https:\/\/[^\s/]+/.test(u) || !/^[0-9a-f-]{36}$/i.test(s)) {
    return null;
  }
  return { serverUrl: u.replace(/\/+$/, ''), sessionId: s, secret: k };
}

/** Normalises a typed server address; HTTPS only (except local development hosts). */
export function normalizeServerUrl(input: string): string | null {
  let v = input.trim();
  if (!v) {
    return null;
  }
  if (!/^https?:\/\//i.test(v)) {
    v = `https://${v}`;
  }
  try {
    const u = new URL(v);
    const local = ['localhost', '127.0.0.1', '10.0.2.2'].includes(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) {
      return null;
    }
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

/**
 * Forgets everything this phone knew about a cloud workspace, keeping every local file:
 * cloud-only entries (no local file) are dropped, the rest become local-only documents.
 * Used on sign-out and on every new sign-in (the server's ids from an earlier session are not
 * valid in the new workspace, so local documents must be uploaded again).
 */
export function detachFromCloud(docs: LibraryDoc[]): LibraryDoc[] {
  return docs
    .filter(d => !!d.fileUri)
    .map(d => ({
      ...d,
      sync: 'local' as const,
      remoteId: undefined,
      remoteRevision: undefined,
      remoteVersionId: undefined,
      syncError: undefined,
    }));
}

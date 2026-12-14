import { Api, ApiError } from '../api/client';
import { idbAll, idbDelete, idbPut } from './idb';
import { makeThumbnail } from './thumbs';
import { uuidv7 } from './uuid';

export const ACCEPTED: Record<string, 'pdf' | 'image'> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
};
export const ACCEPT_ATTR = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp';
export const MAX_BYTES = 50 * 1024 * 1024;

export type UploadStatus =
  | 'queued'
  | 'hashing'
  | 'uploading'
  | 'verifying'
  | 'done'
  | 'failed'
  | 'rejected'
  | 'waiting'; // offline: resumes automatically

export type UploadItem = {
  key: string;
  name: string;
  title: string;
  size: number;
  mime: string;
  kind: 'pdf' | 'image';
  status: UploadStatus;
  sent: number;
  error?: string;
  docId?: string;
  versionId?: string;
  sha256?: string;
  pageCount?: number;
  addedAt: number;
  /** Set when this upload replaces the content of an existing document (POST /documents/:id/versions). */
  newVersionOf?: { docId: string; revision: number };
};

type Stored = UploadItem & { file: Blob };

/** Pure validation, unit-tested. Returns a user-facing reason or null. */
export function rejectReason(name: string, type: string, size: number): string | null {
  const lower = name.toLowerCase();
  if (/\.(heic|heif)$/.test(lower) || /heic|heif/.test(type)) {
    return 'HEIC photos can’t be read in the browser. Export them as JPEG, or import them on your phone.';
  }
  if (!mimeOf(name, type)) {
    return 'Only PDF, JPG, PNG and WebP files can be uploaded.';
  }
  if (size === 0) {
    return 'This file is empty.';
  }
  if (size > MAX_BYTES) {
    return `Files can be up to ${MAX_BYTES / 1048576} MB.`;
  }
  return null;
}

/** Browsers sometimes report an empty MIME type; fall back to the extension. */
export function mimeOf(name: string, type: string): string | null {
  if (ACCEPTED[type]) {
    return type;
  }
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return (
    { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as Record<string, string>
  )[ext] ?? null;
}

export const titleFromName = (name: string) => name.replace(/\.[^.]+$/, '').trim().slice(0, 160) || 'Untitled';

async function sha256Hex(blob: Blob): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * Sequential, resumable upload queue persisted in IndexedDB. Never reports "done" before the server
 * returns `committed` for the exact SHA-256 computed here.
 */
export class UploadQueue {
  private items = new Map<string, Stored>();
  private listeners = new Set<() => void>();
  private running = false;
  private snapshot: UploadItem[] = [];
  onCommitted: (docId: string) => void = () => {};

  async restore() {
    for (const s of await idbAll<Stored>()) {
      // An interrupted run continues; a "done" item is not kept across reloads.
      if (s.status === 'done') {
        await idbDelete(s.key);
        continue;
      }
      if (s.status === 'hashing' || s.status === 'uploading' || s.status === 'verifying') {
        s.status = 'queued';
      }
      this.items.set(s.key, s);
    }
    this.emit();
    this.kick();
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  list(): UploadItem[] {
    return this.snapshot;
  }

  get busy() {
    return [...this.items.values()].some(i => ['queued', 'hashing', 'uploading', 'verifying', 'waiting'].includes(i.status));
  }

  /** Uploads `file` as a new version of an existing document (If-Match: `revision`). */
  async addVersion(file: File, docId: string, revision: number) {
    await this.add([file], { docId, revision });
  }

  async add(files: File[], newVersionOf?: { docId: string; revision: number }) {
    for (const f of files) {
      const mime = mimeOf(f.name, f.type) ?? f.type;
      const reason = rejectReason(f.name, f.type, f.size);
      const item: Stored = {
        key: uuidv7(),
        name: f.name,
        title: titleFromName(f.name),
        size: f.size,
        mime,
        kind: ACCEPTED[mime] ?? 'image',
        status: reason ? 'rejected' : 'queued',
        sent: 0,
        error: reason ?? undefined,
        addedAt: Date.now(),
        file: f,
        newVersionOf,
      };
      this.items.set(item.key, item);
      if (!reason) {
        await idbPut(item);
      }
    }
    this.emit();
    this.kick();
  }

  async dismiss(key: string) {
    const it = this.items.get(key);
    if (it && ['done', 'failed', 'rejected'].includes(it.status)) {
      this.items.delete(key);
      await idbDelete(key);
      this.emit();
    }
  }

  /** Cancel keeps nothing on the server except an unused "uploading" version, cleaned up server-side. */
  async cancel(key: string) {
    const it = this.items.get(key);
    if (it && it.status !== 'done') {
      this.items.delete(key);
      await idbDelete(key);
      this.emit();
    }
  }

  /** Drops every item, including the copies kept in IndexedDB (used on sign-out). */
  async clearAll() {
    const keys = [...this.items.keys()];
    this.items.clear();
    this.emit();
    await Promise.all(keys.map(k => idbDelete(k)));
  }

  retry(key: string) {
    const it = this.items.get(key);
    if (it && it.status === 'failed') {
      it.status = 'queued';
      it.error = undefined;
      this.emit();
      this.kick();
    }
  }

  /** Called when the browser regains connectivity. */
  resume() {
    for (const it of this.items.values()) {
      if (it.status === 'waiting') {
        it.status = 'queued';
      }
    }
    this.emit();
    this.kick();
  }

  private emit() {
    this.snapshot = [...this.items.values()]
      .map(({ file: _f, ...rest }) => rest)
      .sort((a, b) => a.addedAt - b.addedAt);
    this.listeners.forEach(l => l());
  }

  private async save(it: Stored) {
    this.emit();
    if (this.items.has(it.key)) {
      await idbPut(it);
    }
  }

  private async kick() {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      for (;;) {
        const next = [...this.items.values()].find(i => i.status === 'queued');
        if (!next) {
          break;
        }
        await this.process(next);
      }
    } finally {
      this.running = false;
    }
  }

  private async process(it: Stored) {
    try {
      if (!it.sha256) {
        it.status = 'hashing';
        await this.save(it);
        it.sha256 = await sha256Hex(it.file);
      }
      let thumb: Blob | null = null;
      if (!it.docId || !it.versionId) {
        const t = await makeThumbnail(it.file, it.kind).catch(() => null);
        thumb = t?.jpeg ?? null;
        it.pageCount = t?.pageCount;
        it.docId = it.newVersionOf?.docId ?? uuidv7();
        it.versionId = uuidv7();
        await this.save(it);
      }
      it.status = 'uploading';
      await this.save(it);
      // Idempotent: a retry after a crash gets the same document (or version) back.
      const created = it.newVersionOf
        ? await Api.createVersion(it.docId!, it.newVersionOf.revision, { id: it.versionId!, mimeType: it.mime, byteSize: it.size, sha256: it.sha256 })
        : await Api.createDocument({
            id: it.docId!,
            title: it.title,
            kind: it.kind,
            version: { id: it.versionId!, mimeType: it.mime, byteSize: it.size, sha256: it.sha256, pageCount: it.pageCount },
          });
      const chunk = created.upload.chunkSize;
      if (created.version?.status === 'committed') {
        await this.finish(it, thumb);
        return;
      }
      let offset = created.version?.bytesReceived ?? 0;
      while (offset < it.size) {
        if (!this.items.has(it.key)) {
          return; // cancelled
        }
        const end = Math.min(offset + chunk, it.size) - 1;
        const result = await this.putChunk(it, offset, end);
        if (result.kind === 'offset') {
          offset = result.offset;
          continue;
        }
        offset = end + 1;
        it.sent = offset;
        if (result.committed) {
          break;
        }
        await this.save(it);
      }
      it.status = 'verifying';
      await this.save(it);
      await this.finish(it, thumb);
    } catch (e) {
      if (!this.items.has(it.key)) {
        return;
      }
      if (e instanceof ApiError && e.code === 'OFFLINE') {
        it.status = 'waiting';
        it.error = 'Waiting for connection';
      } else {
        it.status = 'failed';
        it.error = e instanceof ApiError ? e.message : 'Upload failed';
        if (e instanceof ApiError && (e.code === 'CHECKSUM_MISMATCH' || e.code === 'UPLOAD_CLOSED')) {
          // The server rejected this version: start over with a fresh one on retry.
          it.docId = it.newVersionOf?.docId;
          it.versionId = undefined;
          it.sent = 0;
        }
      }
      await this.save(it);
    }
  }

  /** One chunk with retry/backoff for transient failures. */
  private async putChunk(
    it: Stored,
    start: number,
    end: number,
  ): Promise<{ kind: 'ok'; committed: boolean } | { kind: 'offset'; offset: number }> {
    let attempt = 0;
    for (;;) {
      let res: Response;
      try {
        res = await fetch(`/api/documents/${it.docId}/versions/${it.versionId}/content`, {
          method: 'PUT',
          credentials: 'same-origin',
          headers: {
            'X-SHM-Client': 'web',
            'Content-Type': 'application/octet-stream',
            'Content-Range': `bytes ${start}-${end}/${it.size}`,
          },
          body: it.file.slice(start, end + 1),
        });
      } catch {
        if (++attempt > 4) {
          throw new ApiError(0, 'OFFLINE', 'Can’t reach the server');
        }
        await sleep(Math.min(30000, 1000 * 2 ** attempt + Math.random() * 500));
        continue;
      }
      const body = (await res.json().catch(() => ({}))) as {
        status?: string;
        error?: { code?: string; message?: string; offset?: number };
      };
      if (res.ok) {
        return { kind: 'ok', committed: body.status === 'committed' };
      }
      if (res.status === 409 && body.error?.code === 'UPLOAD_OFFSET_MISMATCH') {
        return { kind: 'offset', offset: body.error.offset ?? 0 };
      }
      if ((res.status >= 500 || res.status === 429) && ++attempt <= 4) {
        await sleep(Math.min(30000, 1000 * 2 ** attempt));
        continue;
      }
      throw new ApiError(res.status, body.error?.code ?? 'HTTP', body.error?.message ?? 'Upload failed');
    }
  }

  private async finish(it: Stored, thumb: Blob | null) {
    // Confirm with the server before showing "Synced".
    const { document } = await Api.document(it.docId!);
    if (!document.current || document.current.sha256 !== it.sha256) {
      throw new ApiError(500, 'NOT_COMMITTED', 'The server did not confirm this upload. Retry.');
    }
    if (thumb) {
      await fetch(`/api/documents/${it.docId}/versions/${it.versionId}/thumbnail`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'X-SHM-Client': 'web', 'Content-Type': 'image/jpeg' },
        body: thumb,
      }).catch(() => {});
    }
    it.status = 'done';
    it.sent = it.size;
    it.error = undefined;
    await this.save(it);
    await idbDelete(it.key);
    this.onCommitted(it.docId!);
  }
}

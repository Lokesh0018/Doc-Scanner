import { purgeDocument, RESTORE_DAYS } from '../housekeeping.js';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, rm, stat, truncate } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { Router, raw, type Request, type Response } from 'express';
import { z } from 'zod';
import { audit } from '../audit.js';
import { deviceOf, requireDevice } from '../auth.js';
import type { Deps } from '../context.js';
import { binToUuid, isUuid, tx, uuidToBin, type Row, type Tx } from '../db.js';
import { AppError, notFound } from '../errors.js';
import { idParam } from './identity.js';

export const CHUNK_BYTES = 4 * 1024 * 1024;
const THUMB_MAX = 200 * 1024;

const MIME = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
type Mime = (typeof MIME)[number];

/** Magic-byte check: the declared type must match the actual content. */
async function sniff(path: string): Promise<Mime | null> {
  const fh = await open(path, 'r');
  try {
    const head = Buffer.alloc(16);
    await fh.read(head, 0, 16, 0);
    if (head.subarray(0, 5).toString('latin1') === '%PDF-') {
      // A complete PDF ends with %%EOF (allowing trailing whitespace).
      const size = (await fh.stat()).size;
      const tail = Buffer.alloc(Math.min(1024, size));
      await fh.read(tail, 0, tail.length, size - tail.length);
      return tail.toString('latin1').includes('%%EOF') ? 'application/pdf' : null;
    }
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
      return 'image/jpeg';
    }
    if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      return 'image/png';
    }
    if (head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP') {
      return 'image/webp';
    }
    return null;
  } finally {
    await fh.close();
  }
}

async function sha256File(path: string): Promise<Buffer> {
  const h = createHash('sha256');
  await pipeline(createReadStream(path), new Transform({ transform(c, _e, cb) { h.update(c); cb(); } }));
  return h.digest();
}

/** Serialises chunk writes per version (single Node process on Hostinger). */
const locks = new Map<string, Promise<unknown>>();
async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>(r => (release = r));
  const chained = prev.then(() => next);
  locks.set(key, chained);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(key) === chained) {
      locks.delete(key);
    }
  }
}

function docJson(d: Row, v?: Row | null) {
  return {
    id: binToUuid(d.id),
    title: d.title as string,
    kind: d.kind as 'pdf' | 'image',
    revision: Number(d.revision),
    pageCount: d.page_count == null ? null : Number(d.page_count),
    favorite: Number(d.favorite ?? 0) === 1,
    originDeviceId: binToUuid(d.origin_device),
    deletedAt: d.deleted_at ?? null,
    createdAt: d.created_at,
    updatedAt: d.updated_at,
    current: v
      ? {
          id: binToUuid(v.id),
          versionNo: Number(v.version_no),
          mimeType: v.mime_type,
          byteSize: Number(v.byte_size),
          sha256: (v.sha256 as Buffer).toString('hex'),
          hasThumbnail: !!v.thumb_storage_key,
          committedAt: v.committed_at,
        }
      : null,
  };
}

function versionJson(v: Row) {
  return {
    id: binToUuid(v.id),
    versionNo: Number(v.version_no),
    status: v.status as string,
    mimeType: v.mime_type as string,
    byteSize: Number(v.byte_size),
    bytesReceived: Number(v.bytes_received),
    sha256: (v.sha256 as Buffer).toString('hex'),
    committedAt: v.committed_at ?? null,
  };
}

async function loadDoc(t: Pick<Tx, 'query'>, ws: Buffer, id: string, lock = false) {
  const [rows] = await t.query<Row[]>(
    `SELECT * FROM documents WHERE id = ? AND workspace_id = ?${lock ? ' FOR UPDATE' : ''}`,
    [uuidToBin(id), ws],
  );
  const d = rows[0];
  if (!d) {
    throw notFound();
  }
  return d;
}

async function currentVersion(t: Pick<Tx, 'query'>, d: Row): Promise<Row | null> {
  if (!d.current_version_id) {
    return null;
  }
  const [rows] = await t.query<Row[]>('SELECT * FROM document_versions WHERE id = ?', [d.current_version_id]);
  return rows[0] ?? null;
}

async function event(t: Tx, ws: Buffer, doc: Buffer, type: string, revision: number, device: Buffer) {
  await t.query(
    'INSERT INTO sync_events (workspace_id, document_id, type, revision, device_id) VALUES (?, ?, ?, ?, ?)',
    [ws, doc, type, revision, device],
  );
}

function ifMatch(req: Request): number {
  const raw = req.headers['if-match'];
  const n = Number(typeof raw === 'string' ? raw.replace(/"/g, '') : NaN);
  if (!Number.isInteger(n) || n < 1) {
    throw new AppError(428, 'PRECONDITION_REQUIRED', 'If-Match with the document revision is required');
  }
  return n;
}

async function conflict(t: Pick<Tx, 'query'>, d: Row): Promise<never> {
  throw new AppError(409, 'REVISION_CONFLICT', 'This document was changed on another device', {
    document: docJson(d, await currentVersion(t, d)),
  });
}

const versionInput = z.object({
  id: z.uuid(),
  mimeType: z.enum(MIME),
  byteSize: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/i),
  pageCount: z.number().int().min(1).max(10000).optional(),
});

/** A deleted document whose files still exist (not yet purged). */
const NOT_PURGED = "EXISTS (SELECT 1 FROM document_versions pv WHERE pv.document_id = d.id AND pv.status <> 'purged')";

export function documentRoutes(deps: Deps): Router {
  const r = Router();
  r.use(requireDevice(deps));
  const { store, cfg } = deps;

  const checkVersionInput = (v: z.infer<typeof versionInput>, kind: 'pdf' | 'image') => {
    if (v.byteSize > cfg.MAX_FILE_BYTES) {
      throw new AppError(413, 'FILE_TOO_LARGE', `Files can be up to ${Math.floor(cfg.MAX_FILE_BYTES / 1048576)} MB`);
    }
    if ((kind === 'pdf') !== (v.mimeType === 'application/pdf')) {
      throw new AppError(415, 'UNSUPPORTED_TYPE', 'File type does not match the document kind');
    }
  };

  const checkQuota = async (t: Tx, ws: Buffer, extra: number) => {
    const [rows] = await t.query<Row[]>('SELECT storage_used, storage_quota FROM workspaces WHERE id = ? FOR UPDATE', [ws]);
    const w = rows[0]!;
    if (Number(w.storage_used) + extra > Number(w.storage_quota)) {
      throw new AppError(413, 'QUOTA_EXCEEDED', 'Workspace storage is full. Delete documents to free space.');
    }
  };

  // ---------- list / create / read ----------

  r.get('/documents', async (req, res) => {
    const me = deviceOf(res);
    const q = z
      .object({
        limit: z.coerce.number().int().min(1).max(200).default(50),
        cursor: z.string().optional(),
        kind: z.enum(['pdf', 'image']).optional(),
        deleted: z.enum(['0', '1']).default('0'),
        q: z.string().trim().max(160).optional(),
        favorite: z.enum(['0', '1']).optional(),
      })
      .parse(req.query);
    const where = ['d.workspace_id = ?', q.deleted === '1' ? `d.deleted_at IS NOT NULL AND d.deleted_at > CURRENT_TIMESTAMP(3) - INTERVAL ${RESTORE_DAYS} DAY AND ${NOT_PURGED}` : 'd.deleted_at IS NULL'];
    const args: unknown[] = [me.workspaceBin];
    if (q.kind) {
      where.push('d.kind = ?');
      args.push(q.kind);
    }
    if (q.favorite) {
      where.push('d.favorite = ?');
      args.push(q.favorite === '1' ? 1 : 0);
    }
    if (q.q) {
      // Titles only — no content search by design.
      where.push('d.title LIKE ?');
      args.push(`%${q.q.replace(/[\\%_]/g, m => `\\${m}`)}%`);
    }
    if (q.cursor) {
      const [ts, id] = Buffer.from(q.cursor, 'base64url').toString().split('|');
      if (!ts || !id || !isUuid(id)) {
        throw new AppError(400, 'VALIDATION_FAILED', 'Invalid cursor');
      }
      where.push('(d.updated_at < ? OR (d.updated_at = ? AND d.id < ?))');
      args.push(new Date(ts), new Date(ts), uuidToBin(id));
    }
    const [rows] = await deps.db.query<Row[]>(
      `SELECT d.*, v.id AS v_id, v.version_no, v.mime_type, v.byte_size, v.sha256, v.thumb_storage_key, v.committed_at
         FROM documents d LEFT JOIN document_versions v ON v.id = d.current_version_id
        WHERE ${where.join(' AND ')}
        ORDER BY d.updated_at DESC, d.id DESC LIMIT ?`,
      [...args, q.limit + 1],
    );
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    res.json({
      items: page.map(d =>
        docJson(d, d.v_id ? ({ ...d, id: d.v_id } as Row) : null),
      ),
      nextCursor:
        rows.length > q.limit && last
          ? Buffer.from(`${(last.updated_at as Date).toISOString()}|${binToUuid(last.id)}`).toString('base64url')
          : null,
    });
  });

  r.post('/documents', async (req, res) => {
    const me = deviceOf(res);
    const body = z
      .object({ id: z.uuid(), title: z.string().trim().min(1).max(160), kind: z.enum(['pdf', 'image']), version: versionInput })
      .parse(req.body);
    checkVersionInput(body.version, body.kind);
    const out = await tx(deps.db, async t => {
      const [existing] = await t.query<Row[]>('SELECT * FROM documents WHERE id = ? FOR UPDATE', [uuidToBin(body.id)]);
      if (existing[0]) {
        // Idempotent retry of the same create (client-generated id).
        const d = existing[0];
        if (!(d.workspace_id as Buffer).equals(me.workspaceBin)) {
          throw new AppError(409, 'ID_CONFLICT', 'Document id already in use');
        }
        const [vs] = await t.query<Row[]>('SELECT * FROM document_versions WHERE id = ?', [uuidToBin(body.version.id)]);
        return { d, v: vs[0] ?? null, created: false };
      }
      await checkQuota(t, me.workspaceBin, body.version.byteSize);
      await t.query(
        'INSERT INTO documents (id, workspace_id, title, kind, origin_device, page_count) VALUES (?, ?, ?, ?, ?, ?)',
        [uuidToBin(body.id), me.workspaceBin, body.title, body.kind, me.idBin, body.version.pageCount ?? null],
      );
      await t.query(
        `INSERT INTO document_versions (id, document_id, version_no, mime_type, byte_size, sha256, uploaded_by)
         VALUES (?, ?, 1, ?, ?, ?, ?)`,
        [uuidToBin(body.version.id), uuidToBin(body.id), body.version.mimeType, body.version.byteSize, Buffer.from(body.version.sha256, 'hex'), me.idBin],
      );
      const d = await loadDoc(t, me.workspaceBin, body.id);
      const [vs] = await t.query<Row[]>('SELECT * FROM document_versions WHERE id = ?', [uuidToBin(body.version.id)]);
      return { d, v: vs[0]!, created: true };
    });
    res.status(out.created ? 201 : 200).json({
      document: docJson(out.d, null),
      version: out.v ? versionJson(out.v) : null,
      upload: { chunkSize: CHUNK_BYTES, maxBytes: cfg.MAX_FILE_BYTES },
    });
  });

  r.get('/documents/:id', async (req, res) => {
    const me = deviceOf(res);
    const d = await loadDoc(deps.db, me.workspaceBin, idParam(req, 'id'));
    const [versions] = await deps.db.query<Row[]>(
      'SELECT * FROM document_versions WHERE document_id = ? ORDER BY version_no DESC',
      [d.id],
    );
    res.json({ document: docJson(d, await currentVersion(deps.db, d)), versions: versions.map(versionJson) });
  });

  r.patch('/documents/:id', async (req, res) => {
    const me = deviceOf(res);
    const id = idParam(req, 'id');
    const expected = ifMatch(req);
    const { title } = z.object({ title: z.string().trim().min(1).max(160) }).parse(req.body);
    const d = await tx(deps.db, async t => {
      const cur = await loadDoc(t, me.workspaceBin, id, true);
      if (Number(cur.revision) !== expected || cur.deleted_at) {
        await conflict(t, cur);
      }
      await t.query('UPDATE documents SET title = ?, revision = revision + 1 WHERE id = ?', [title, cur.id]);
      await event(t, me.workspaceBin, cur.id, 'renamed', expected + 1, me.idBin);
      return loadDoc(t, me.workspaceBin, id);
    });
    res.json({ document: docJson(d, await currentVersion(deps.db, d)) });
  });

  // A star is idempotent and never conflicts with renames, so no If-Match. The revision and
  // the sync feed move only when the value actually changes.
  r.put('/documents/:id/favorite', async (req, res) => {
    const me = deviceOf(res);
    const id = idParam(req, 'id');
    const { favorite } = z.object({ favorite: z.boolean() }).parse(req.body);
    const d = await tx(deps.db, async t => {
      const cur = await loadDoc(t, me.workspaceBin, id, true);
      if ((Number(cur.favorite) === 1) !== favorite) {
        await t.query('UPDATE documents SET favorite = ?, revision = revision + 1 WHERE id = ?', [favorite ? 1 : 0, cur.id]);
        await event(t, me.workspaceBin, cur.id, 'updated', Number(cur.revision) + 1, me.idBin);
        return loadDoc(t, me.workspaceBin, id);
      }
      return cur;
    });
    res.json({ document: docJson(d, await currentVersion(deps.db, d)) });
  });

  r.delete('/documents/:id', async (req, res) => {
    const me = deviceOf(res);
    const id = idParam(req, 'id');
    const expected = ifMatch(req);
    await tx(deps.db, async t => {
      const cur = await loadDoc(t, me.workspaceBin, id, true);
      if (cur.deleted_at) {
        return; // idempotent
      }
      if (Number(cur.revision) !== expected) {
        await conflict(t, cur);
      }
      await t.query(
        'UPDATE documents SET deleted_at = CURRENT_TIMESTAMP(3), deleted_by = ?, revision = revision + 1 WHERE id = ?',
        [me.idBin, cur.id],
      );
      await event(t, me.workspaceBin, cur.id, 'deleted', expected + 1, me.idBin);
      await audit(t, deps, req, 'doc.delete', { workspace: me.workspaceBin, device: me.idBin });
    });
    res.status(204).end();
  });

  r.post('/documents/:id/restore', async (req, res) => {
    const me = deviceOf(res);
    const id = idParam(req, 'id');
    const d = await tx(deps.db, async t => {
      const cur = await loadDoc(t, me.workspaceBin, id, true);
      const [live] = cur.deleted_at
        ? await t.query<Row[]>("SELECT 1 FROM document_versions WHERE document_id = ? AND status <> 'purged' LIMIT 1", [cur.id])
        : [[{}] as Row[]];
      if (cur.deleted_at && (!live.length || Date.now() - new Date(cur.deleted_at as string).getTime() > RESTORE_DAYS * 86_400_000)) {
        throw new AppError(410, 'GONE', `Deleted documents can only be restored within ${RESTORE_DAYS} days.`);
      }
      if (cur.deleted_at) {
        await t.query('UPDATE documents SET deleted_at = NULL, deleted_by = NULL, revision = revision + 1 WHERE id = ?', [cur.id]);
        await event(t, me.workspaceBin, cur.id, 'restored', Number(cur.revision) + 1, me.idBin);
      }
      return loadDoc(t, me.workspaceBin, id);
    });
    res.json({ document: docJson(d, await currentVersion(deps.db, d)) });
  });

  /** "Delete forever" from Recently deleted: only already-deleted documents; destroys the files now. */
  r.delete('/documents/:id/permanent', async (req, res) => {
    const me = deviceOf(res);
    const id = idParam(req, 'id');
    const d = await loadDoc(deps.db, me.workspaceBin, id); // 404 for other workspaces
    if (!d.deleted_at) {
      throw new AppError(409, 'NOT_DELETED', 'Move the document to Recently deleted first.');
    }
    await purgeDocument(deps.db, deps.store, d.id as Buffer, me.idBin);
    await audit(deps.db, deps, req, 'doc.purge', { workspace: me.workspaceBin, device: me.idBin });
    res.status(204).end();
  });

  /** "Empty" Recently deleted: purges every deleted document of this workspace. */
  r.post('/documents/purge-deleted', async (req, res) => {
    const me = deviceOf(res);
    const [rows] = await deps.db.query<Row[]>(
      `SELECT d.id FROM documents d WHERE d.workspace_id = ? AND d.deleted_at IS NOT NULL AND ${NOT_PURGED} LIMIT 1000`,
      [me.workspaceBin],
    );
    let purged = 0;
    let freedBytes = 0;
    for (const { id } of rows) {
      const r = await purgeDocument(deps.db, deps.store, id as Buffer, me.idBin);
      if (r) {
        purged += 1;
        freedBytes += r.freedBytes;
      }
    }
    await audit(deps.db, deps, req, 'doc.purge_all', { workspace: me.workspaceBin, device: me.idBin, detail: { purged } });
    res.json({ purged, freedBytes });
  });

  r.post('/documents/:id/versions', async (req, res) => {
    const me = deviceOf(res);
    const id = idParam(req, 'id');
    const expected = ifMatch(req);
    const v = versionInput.parse(req.body);
    const out = await tx(deps.db, async t => {
      const cur = await loadDoc(t, me.workspaceBin, id, true);
      checkVersionInput(v, cur.kind);
      const [existing] = await t.query<Row[]>('SELECT * FROM document_versions WHERE id = ?', [uuidToBin(v.id)]);
      if (existing[0]) {
        return existing[0];
      }
      if (Number(cur.revision) !== expected || cur.deleted_at) {
        await conflict(t, cur);
      }
      await checkQuota(t, me.workspaceBin, v.byteSize);
      const [n] = await t.query<Row[]>('SELECT COALESCE(MAX(version_no), 0) + 1 AS n FROM document_versions WHERE document_id = ?', [cur.id]);
      await t.query(
        `INSERT INTO document_versions (id, document_id, version_no, mime_type, byte_size, sha256, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [uuidToBin(v.id), cur.id, Number(n[0]!.n), v.mimeType, v.byteSize, Buffer.from(v.sha256, 'hex'), me.idBin],
      );
      const [vs] = await t.query<Row[]>('SELECT * FROM document_versions WHERE id = ?', [uuidToBin(v.id)]);
      return vs[0]!;
    });
    res.status(201).json({ version: versionJson(out), upload: { chunkSize: CHUNK_BYTES, maxBytes: cfg.MAX_FILE_BYTES } });
  });

  // ---------- resumable upload ----------

  const loadVersion = async (req: Request, res: Response) => {
    const me = deviceOf(res);
    const d = await loadDoc(deps.db, me.workspaceBin, idParam(req, 'id'));
    const [vs] = await deps.db.query<Row[]>('SELECT * FROM document_versions WHERE id = ? AND document_id = ?', [
      uuidToBin(idParam(req, 'vid')),
      d.id,
    ]);
    const v = vs[0];
    if (!v) {
      throw notFound();
    }
    return { me, d, v };
  };

  r.head('/documents/:id/versions/:vid/content', async (req, res) => {
    const { v } = await loadVersion(req, res);
    res.setHeader('Upload-Offset', String(Number(v.bytes_received)));
    res.setHeader('Upload-Status', String(v.status));
    res.status(200).end();
  });

  r.put('/documents/:id/versions/:vid/content', async (req, res) => {
    const { me, d, v } = await loadVersion(req, res);
    const vid = binToUuid(v.id)!;
    const result = await withLock(vid, async () => {
      // Re-read under the lock: another chunk may have just landed.
      const [fresh] = await deps.db.query<Row[]>('SELECT * FROM document_versions WHERE id = ?', [v.id]);
      const ver = fresh[0]!;
      if (ver.status === 'committed') {
        req.resume();
        return { status: 200 as const, body: { status: 'committed', version: versionJson(ver) } };
      }
      if (ver.status !== 'uploading') {
        req.resume();
        throw new AppError(409, 'UPLOAD_CLOSED', 'This upload failed verification. Start a new version.');
      }
      const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(req.headers['content-range'] ?? ''));
      if (!m) {
        req.resume();
        throw new AppError(400, 'VALIDATION_FAILED', 'Content-Range: bytes start-end/total is required');
      }
      const start = Number(m[1]);
      const end = Number(m[2]);
      const total = Number(m[3]);
      const size = Number(ver.byte_size);
      if (total !== size || end < start || end >= size || end - start + 1 > CHUNK_BYTES) {
        req.resume();
        throw new AppError(400, 'VALIDATION_FAILED', 'Content-Range does not match this upload');
      }
      const offset = Number(ver.bytes_received);
      if (start !== offset) {
        req.resume();
        throw new AppError(409, 'UPLOAD_OFFSET_MISMATCH', 'Resume from the server offset', { offset });
      }

      const tmp = store.tmpPath(`${vid}.part`);
      if (offset === 0) {
        await rm(tmp, { force: true });
      } else {
        // Drop any bytes past the committed offset (an earlier request may have died mid-write).
        await truncate(tmp, offset).catch(async () => {
          throw new AppError(409, 'UPLOAD_OFFSET_MISMATCH', 'Upload must restart', { offset: 0 });
        });
      }
      const expected = end - start + 1;
      let received = 0;
      const counter = new Transform({
        transform(chunk: Buffer, _e, cb) {
          received += chunk.length;
          if (received > expected) {
            cb(new AppError(400, 'VALIDATION_FAILED', 'Chunk is larger than Content-Range'));
            return;
          }
          cb(null, chunk);
        },
      });
      await pipeline(req, counter, createWriteStream(tmp, { flags: offset === 0 ? 'w' : 'a', mode: 0o600 }));
      if (received !== expected) {
        await truncate(tmp, offset).catch(() => {});
        throw new AppError(400, 'VALIDATION_FAILED', 'Chunk was incomplete; resend it');
      }
      const newOffset = offset + received;
      await deps.db.query('UPDATE document_versions SET bytes_received = ? WHERE id = ?', [newOffset, ver.id]);
      if (newOffset < size) {
        return { status: 200 as const, body: { status: 'uploading', offset: newOffset } };
      }
      return { status: 200 as const, body: await commit(ver, d, me, tmp, req) };
    });
    res.status(result.status).json(result.body);
  });

  /** Verify size + SHA-256 + magic bytes, encrypt into place, then commit atomically. */
  const commit = async (ver: Row, d: Row, me: ReturnType<typeof deviceOf>, tmp: string, req: Request) => {
    const size = (await stat(tmp)).size;
    const hash = await sha256File(tmp);
    const type = await sniff(tmp);
    const fail = async (code: string, msg: string, status: number) => {
      await deps.db.query("UPDATE document_versions SET status = 'failed' WHERE id = ?", [ver.id]);
      await rm(tmp, { force: true });
      throw new AppError(status, code, msg);
    };
    if (size !== Number(ver.byte_size) || !hash.equals(ver.sha256 as Buffer)) {
      await fail('CHECKSUM_MISMATCH', 'The uploaded file is damaged (checksum mismatch). Upload it again.', 422);
    }
    if (type !== ver.mime_type) {
      await fail('UNSUPPORTED_TYPE', 'The file content does not match its type.', 415);
    }
    const key = `blobs/${binToUuid(d.workspace_id)}/${binToUuid(d.id)}/${binToUuid(ver.id)}.enc`;
    await store.putFromFile(tmp, key);
    try {
      const doc = await tx(deps.db, async t => {
        const cur = await loadDoc(t, me.workspaceBin, binToUuid(d.id)!, true);
        await checkQuota(t, me.workspaceBin, size);
        await t.query(
          "UPDATE document_versions SET status = 'committed', storage_key = ?, committed_at = CURRENT_TIMESTAMP(3) WHERE id = ?",
          [key, ver.id],
        );
        // Only move "current" forward: an older version finishing late never replaces a newer one.
        const curVer = await currentVersion(t, cur);
        const isNewer = !curVer || Number(ver.version_no) > Number(curVer.version_no);
        if (isNewer) {
          await t.query('UPDATE documents SET current_version_id = ?, revision = revision + 1 WHERE id = ?', [ver.id, cur.id]);
          await event(t, me.workspaceBin, cur.id, Number(ver.version_no) === 1 ? 'created' : 'version_committed', Number(cur.revision) + 1, me.idBin);
        }
        await t.query('UPDATE workspaces SET storage_used = storage_used + ? WHERE id = ?', [size, me.workspaceBin]);
        return loadDoc(t, me.workspaceBin, binToUuid(d.id)!);
      });
      await rm(tmp, { force: true });
      const [vs] = await deps.db.query<Row[]>('SELECT * FROM document_versions WHERE id = ?', [ver.id]);
      return { status: 'committed', document: docJson(doc, await currentVersion(deps.db, doc)), version: versionJson(vs[0]!) };
    } catch (e) {
      await store.remove(key).catch(() => {});
      void req;
      throw e;
    }
  };

  r.put(
    '/documents/:id/versions/:vid/thumbnail',
    raw({ type: 'image/jpeg', limit: THUMB_MAX }),
    async (req, res) => {
      const { v, d } = await loadVersion(req, res);
      const body = req.body as Buffer;
      if (!Buffer.isBuffer(body) || body.length < 3 || body[0] !== 0xff || body[1] !== 0xd8) {
        throw new AppError(415, 'UNSUPPORTED_TYPE', 'Thumbnail must be a JPEG');
      }
      const key = `blobs/${binToUuid(d.workspace_id)}/${binToUuid(d.id)}/${binToUuid(v.id)}.thumb.enc`;
      await store.putBuffer(body, key);
      await deps.db.query('UPDATE document_versions SET thumb_storage_key = ? WHERE id = ?', [`${key}|${body.length}`, v.id]);
      res.status(204).end();
    },
  );

  // ---------- download ----------

  r.get('/documents/:id/download', async (req, res) => {
    const me = deviceOf(res);
    const d = await loadDoc(deps.db, me.workspaceBin, idParam(req, 'id'));
    const versionId = typeof req.query.version === 'string' ? req.query.version : null;
    let v: Row | null;
    if (versionId) {
      if (!isUuid(versionId)) {
        throw notFound();
      }
      const [vs] = await deps.db.query<Row[]>('SELECT * FROM document_versions WHERE id = ? AND document_id = ?', [uuidToBin(versionId), d.id]);
      v = vs[0] ?? null;
    } else {
      v = await currentVersion(deps.db, d);
    }
    if (!v || v.status !== 'committed' || !v.storage_key) {
      throw notFound();
    }
    const size = Number(v.byte_size);
    const etag = `"${(v.sha256 as Buffer).toString('hex')}"`;
    let start = 0;
    let end = size - 1;
    let status = 200;
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!m || (!m[1] && !m[2])) {
        res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
        return;
      }
      if (m[1]) {
        start = Number(m[1]);
        end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      } else {
        start = Math.max(0, size - Number(m[2]));
      }
      if (start > end || start >= size) {
        res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
        return;
      }
      status = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    const ext = v.mime_type === 'application/pdf' ? 'pdf' : String(v.mime_type).split('/')[1];
    const filename = `${String(d.title).replace(/[\\/:*?"<>|\r\n]/g, '_')}.${ext}`;
    res.status(status);
    if (req.query.inline === '1') {
      // In-app preview: this response may be framed by our own pages only (the global policy
      // says frame-ancestors 'none'). Same-origin + cookie auth: nothing is exposed publicly.
      res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    }
    res.setHeader('Content-Type', v.mime_type);
    res.setHeader('Content-Length', String(end - start + 1));
    res.setHeader('ETag', etag);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader(
      'Content-Disposition',
      `${req.query.inline === '1' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    try {
      for await (const chunk of store.read(v.storage_key, size, start, end)) {
        if (!res.write(chunk)) {
          await new Promise(r2 => res.once('drain', r2));
        }
      }
      res.end();
    } catch (e) {
      // Integrity failure mid-stream: abort the connection so a truncated file is never accepted.
      console.error(JSON.stringify({ level: 'error', msg: 'blob read failed', err: (e as Error).message }));
      res.destroy();
    }
  });

  r.get('/documents/:id/thumbnail', async (req, res) => {
    const me = deviceOf(res);
    const d = await loadDoc(deps.db, me.workspaceBin, idParam(req, 'id'));
    const v = await currentVersion(deps.db, d);
    if (!v?.thumb_storage_key) {
      throw notFound();
    }
    const [key, len] = String(v.thumb_storage_key).split('|');
    const chunks: Buffer[] = [];
    for await (const c of store.read(key!, Number(len))) {
      chunks.push(c);
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.end(Buffer.concat(chunks));
  });

  // ---------- sync feed ----------

  r.get('/sync/changes', async (req, res) => {
    const me = deviceOf(res);
    const q = z
      .object({ cursor: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(500).default(200) })
      .parse(req.query);
    const [events] = await deps.db.query<Row[]>(
      'SELECT id, document_id, type, revision, device_id, created_at FROM sync_events WHERE workspace_id = ? AND id > ? ORDER BY id LIMIT ?',
      [me.workspaceBin, q.cursor, q.limit + 1],
    );
    const page = events.slice(0, q.limit);
    const ids = [...new Set(page.map(e => binToUuid(e.document_id)!))];
    const documents: Record<string, unknown> = {};
    if (ids.length) {
      const [docs] = await deps.db.query<Row[]>(
        `SELECT d.*, v.id AS v_id, v.version_no, v.mime_type, v.byte_size, v.sha256, v.thumb_storage_key, v.committed_at
           FROM documents d LEFT JOIN document_versions v ON v.id = d.current_version_id
          WHERE d.workspace_id = ? AND d.id IN (?)`,
        [me.workspaceBin, ids.map(uuidToBin)],
      );
      for (const d of docs) {
        documents[binToUuid(d.id)!] = docJson(d, d.v_id ? ({ ...d, id: d.v_id } as Row) : null);
      }
    }
    await deps.db.query('UPDATE paired_devices SET last_sync_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [me.idBin]);
    const lastEvt = page[page.length - 1];
    res.json({
      events: page.map(e => ({
        cursor: Number(e.id),
        type: e.type,
        documentId: binToUuid(e.document_id),
        revision: Number(e.revision),
        deviceId: binToUuid(e.device_id),
        at: e.created_at,
      })),
      documents,
      nextCursor: lastEvt ? Number(lastEvt.id) : q.cursor,
      hasMore: events.length > q.limit,
    });
  });

  return r;
}

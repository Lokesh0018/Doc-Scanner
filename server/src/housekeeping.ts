import { binToUuid, tx, type Db, type Row } from './db.js';
import type { ResultSetHeader } from 'mysql2';
import type { EncryptedStore } from './storage.js';

/** Deleted documents can be restored for this long, then their files are destroyed. */
export const RESTORE_DAYS = 30;
/** Uploads that make no progress for this long are abandoned and their partial file removed. */
export const ABANDONED_UPLOAD_DAYS = 7;

export type HousekeepingReport = { purgedDocuments: number; freedBytes: number; abandonedUploads: number; expiredPairings: number; orphanWorkspaces: number };

const keyOf = (stored: unknown) => (typeof stored === 'string' && stored ? stored.split('|')[0]! : null);

/**
 * Retention jobs (DATABASE_SCHEMA "Retention jobs"). Idempotent and safe to run concurrently with
 * requests: each document is purged in its own transaction with a row lock, and files are removed
 * only after the database no longer references them.
 */
export async function runHousekeeping(db: Db, store: EncryptedStore): Promise<HousekeepingReport> {
  const report: HousekeepingReport = { purgedDocuments: 0, freedBytes: 0, abandonedUploads: 0, expiredPairings: 0, orphanWorkspaces: 0 };

  // 1. Purge documents deleted more than RESTORE_DAYS ago. The row stays as a tombstone so every
  //    device learns about it through the sync feed ('purged' event).
  const [due] = await db.query<Row[]>(
    `SELECT DISTINCT d.id FROM documents d JOIN document_versions v ON v.document_id = d.id
      WHERE d.deleted_at IS NOT NULL AND d.deleted_at < CURRENT_TIMESTAMP(3) - INTERVAL ${RESTORE_DAYS} DAY
        AND v.status <> 'purged'
      LIMIT 500`,
  );
  for (const { id } of due) {
    const r = await purgeDocument(db, store, id as Buffer);
    if (r) {
      report.purgedDocuments += 1;
      report.freedBytes += r.freedBytes;
    }
  }

  // 2. Abandon uploads with no progress for ABANDONED_UPLOAD_DAYS (quota is only charged at commit).
  const [stale] = await db.query<Row[]>(
    `SELECT id FROM document_versions WHERE status = 'uploading' AND updated_at < CURRENT_TIMESTAMP(3) - INTERVAL ${ABANDONED_UPLOAD_DAYS} DAY LIMIT 500`,
  );
  for (const { id } of stale) {
    const [r] = await db.query<ResultSetHeader>("UPDATE document_versions SET status = 'failed' WHERE id = ? AND status = 'uploading'", [id]);
    if (r.affectedRows) {
      report.abandonedUploads += 1;
      await store.removeTmp(`${binToUuid(id as Buffer)}.part`).catch(() => {});
    }
  }

  // 3. Pairing sessions are useless once expired; keep a day for the audit/devices view.
  const [p] = await db.query<ResultSetHeader>('DELETE FROM pairing_sessions WHERE expires_at < CURRENT_TIMESTAMP(3) - INTERVAL 1 DAY');
  report.expiredPairings = p.affectedRows;

  // 4. Spent or expired password-reset codes.
  await db.query('DELETE FROM password_resets WHERE expires_at < CURRENT_TIMESTAMP(3) - INTERVAL 1 DAY');

  // 5. Files of workspaces that no longer exist (e.g. the pre-accounts data removed by migration 002).
  const dirs = await store.workspaceDirs();
  if (dirs.length) {
    const [live] = await db.query<Row[]>('SELECT id FROM workspaces');
    const keep = new Set(live.map(w => binToUuid(w.id as Buffer)));
    for (const d of dirs) {
      if (!keep.has(d)) {
        await store.removeWorkspaceDir(d).catch(() => {});
        report.orphanWorkspaces += 1;
      }
    }
  }

  return report;
}

/** Runs shortly after boot, then every 6 hours. Never keeps the process alive on its own. */
export function scheduleHousekeeping(db: Db, store: EncryptedStore, log: (m: string) => void) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runHousekeeping(db, store);
      if (r.purgedDocuments || r.abandonedUploads || r.expiredPairings || r.orphanWorkspaces) {
        log(`housekeeping: purged ${r.purgedDocuments} docs (${r.freedBytes} bytes), abandoned ${r.abandonedUploads} uploads, removed ${r.expiredPairings} pairings, ${r.orphanWorkspaces} orphaned workspace folders`);
      }
    } catch (e) {
      log(`housekeeping failed: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  setTimeout(run, 60_000).unref();
  setInterval(run, 6 * 60 * 60_000).unref();
}

/**
 * Permanently destroys a soft-deleted document's files (every version and thumbnail), frees its quota and
 * emits a 'purged' sync event. The row stays as a tombstone so other devices learn about it. Returns null
 * when the document isn't deleted (e.g. restored meanwhile) or was already purged.
 */
export async function purgeDocument(db: Db, store: EncryptedStore, id: Buffer, device: Buffer | null = null): Promise<{ freedBytes: number } | null> {
  const result = await tx(db, async t => {
    const [docs] = await t.query<Row[]>('SELECT * FROM documents WHERE id = ? FOR UPDATE', [id]);
    const d = docs[0];
    if (!d?.deleted_at) {
      return null;
    }
    const [vers] = await t.query<Row[]>("SELECT * FROM document_versions WHERE document_id = ? AND status <> 'purged' FOR UPDATE", [id]);
    if (!vers.length) {
      return null;
    }
    const freed = vers.filter(v => v.status === 'committed').reduce((n, v) => n + Number(v.byte_size), 0);
    await t.query(
      "UPDATE document_versions SET status = 'purged', storage_key = NULL, thumb_storage_key = NULL, bytes_received = 0 WHERE document_id = ? AND status <> 'purged'",
      [id],
    );
    await t.query('UPDATE workspaces SET storage_used = GREATEST(CAST(storage_used AS SIGNED) - ?, 0) WHERE id = ?', [freed, d.workspace_id]);
    await t.query('UPDATE documents SET revision = revision + 1 WHERE id = ?', [id]);
    await t.query('INSERT INTO sync_events (workspace_id, document_id, type, revision, device_id) VALUES (?, ?, ?, ?, ?)', [
      d.workspace_id,
      id,
      'purged',
      Number(d.revision) + 1,
      device,
    ]);
    return {
      freedBytes: freed,
      files: vers.map(v => ({ keys: [keyOf(v.storage_key), keyOf(v.thumb_storage_key)], part: `${binToUuid(v.id as Buffer)}.part` })),
    };
  });
  if (!result) {
    return null;
  }
  // Files go only after the database no longer references them.
  for (const v of result.files) {
    for (const k of v.keys) {
      if (k) {
        await store.remove(k).catch(() => {});
      }
    }
    await store.removeTmp(v.part).catch(() => {});
  }
  return { freedBytes: result.freedBytes };
}

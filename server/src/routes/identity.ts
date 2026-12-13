import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { audit } from '../audit.js';
import { clearDeviceCookie, deviceOf, requireDevice, setDeviceCookie } from '../auth.js';
import type { Deps } from '../context.js';
import {
  formatShortCode,
  newShortCode,
  normalizeShortCode,
  randomToken,
  safeEqual,
  sha256,
  uuidv7,
} from '../crypto.js';
import { binToUuid, isUuid, tx, uuidToBin, type Row, type Tx } from '../db.js';
import { AppError, notFound } from '../errors.js';

const PAIRING_TTL_MS = 5 * 60 * 1000;
const MAX_ACTIVE_SESSIONS = 3;
const MAX_FAILED_ATTEMPTS = 5;

const deviceInput = {
  deviceName: z.string().trim().min(1).max(80),
  platform: z.enum(['android', 'web']),
};

/** Creates a device row and returns its plaintext token (shown once; only the hash is stored). */
async function createDevice(t: Tx, workspace: Buffer, name: string, platform: 'android' | 'web') {
  const token = randomToken(32);
  const id = uuidv7();
  await t.query(
    `INSERT INTO paired_devices (id, workspace_id, name, platform, token_hash, token_prefix)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [uuidToBin(id), workspace, name, platform, sha256(token), token.slice(0, 8)],
  );
  return { id, token };
}

async function workspaceJson(t: Pick<Tx, 'query'>, ws: Buffer) {
  const [rows] = await t.query<Row[]>(
    `SELECT w.id, w.name, w.storage_used, w.storage_quota,
            (SELECT COUNT(*) FROM documents d WHERE d.workspace_id = w.id AND d.deleted_at IS NULL) AS doc_count
       FROM workspaces w WHERE w.id = ?`,
    [ws],
  );
  const w = rows[0];
  if (!w) {
    throw notFound();
  }
  return {
    id: binToUuid(w.id),
    name: w.name as string,
    storageUsed: Number(w.storage_used),
    storageQuota: Number(w.storage_quota),
    documentCount: Number(w.doc_count),
    serverTime: new Date().toISOString(),
  };
}

/** Android receives the token in the body; the web app only ever gets the HttpOnly cookie. */
function deliverToken(deps: Deps, res: Response, platform: 'android' | 'web', token: string) {
  if (platform === 'web') {
    setDeviceCookie(res, token, deps.cfg.isProd);
    return {};
  }
  return { deviceToken: token };
}

export function identityRoutes(deps: Deps): Router {
  const r = Router();
  const auth = requireDevice(deps);
  const test = deps.cfg.NODE_ENV === 'test';

  const bootstrapLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: test ? 1000 : 5, standardHeaders: 'draft-8', legacyHeaders: false, handler: limited });
  const exchangeLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: test ? 1000 : 10, standardHeaders: 'draft-8', legacyHeaders: false, handler: limited });

  // ---------- bootstrap ----------

  r.get('/bootstrap/status', async (_req, res) => {
    const [rows] = await deps.db.query<Row[]>('SELECT COUNT(*) AS n FROM workspaces');
    res.json({ bootstrapped: Number(rows[0]?.n) > 0 });
  });

  r.post('/bootstrap', bootstrapLimit, async (req, res) => {
    const body = z
      .object({ setupKey: z.string().min(16).max(200), ...deviceInput })
      .parse(req.body);
    if (!safeEqual(sha256(body.setupKey), Buffer.from(deps.cfg.SETUP_KEY_HASH, 'hex'))) {
      await audit(deps.db, deps, req, 'bootstrap.fail');
      throw new AppError(401, 'UNAUTHENTICATED', 'The setup key is not correct');
    }
    const out = await tx(deps.db, async t => {
      const [existing] = await t.query<Row[]>('SELECT id FROM workspaces LIMIT 1 FOR UPDATE');
      if (existing.length) {
        throw new AppError(409, 'ALREADY_BOOTSTRAPPED', 'This server already has a workspace. Pair this device from an existing one.');
      }
      const ws = uuidToBin(uuidv7());
      try {
        await t.query('INSERT INTO workspaces (id, storage_quota) VALUES (?, ?)', [ws, deps.cfg.STORAGE_QUOTA_BYTES]);
      } catch (e) {
        // uq_single_workspace: a concurrent bootstrap won the race.
        if ((e as { code?: string }).code === 'ER_DUP_ENTRY') {
          throw new AppError(409, 'ALREADY_BOOTSTRAPPED', 'This server already has a workspace.');
        }
        throw e;
      }
      const device = await createDevice(t, ws, body.deviceName, body.platform);
      await audit(t, deps, req, 'bootstrap', { workspace: ws, device: uuidToBin(device.id) });
      return { device, workspace: await workspaceJson(t, ws) };
    });
    res.status(201).json({
      ...deliverToken(deps, res, body.platform, out.device.token),
      device: { id: out.device.id, name: body.deviceName, platform: body.platform },
      workspace: out.workspace,
    });
  });

  // ---------- pairing ----------

  r.post('/pairing', auth, async (req, res) => {
    const me = deviceOf(res);
    const result = await tx(deps.db, async t => {
      const [active] = await t.query<Row[]>(
        `SELECT COUNT(*) AS n FROM pairing_sessions
          WHERE workspace_id = ? AND consumed_at IS NULL AND expires_at > CURRENT_TIMESTAMP(3)`,
        [me.workspaceBin],
      );
      if (Number(active[0]?.n) >= MAX_ACTIVE_SESSIONS) {
        throw new AppError(429, 'RATE_LIMITED', 'Too many open pairing codes. Cancel one or wait a few minutes.');
      }
      const id = uuidv7();
      const secret = randomToken(16);
      const shortCode = newShortCode();
      const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
      await t.query(
        `INSERT INTO pairing_sessions (id, workspace_id, created_by, secret_hash, short_code_hash, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [uuidToBin(id), me.workspaceBin, me.idBin, sha256(secret), sha256(shortCode), expiresAt],
      );
      await audit(t, deps, req, 'pair.create', { workspace: me.workspaceBin, device: me.idBin });
      return { id, secret, shortCode, expiresAt };
    });
    const qr = new URL('shmdoc://pair');
    qr.searchParams.set('u', deps.cfg.PUBLIC_URL);
    qr.searchParams.set('s', result.id);
    qr.searchParams.set('k', result.secret);
    res.status(201).json({
      sessionId: result.id,
      secret: result.secret,
      shortCode: formatShortCode(result.shortCode),
      qrPayload: qr.toString(),
      expiresAt: result.expiresAt.toISOString(),
    });
  });

  r.get('/pairing/:sessionId', auth, async (req, res) => {
    const me = deviceOf(res);
    const id = idParam(req, 'sessionId');
    const [rows] = await deps.db.query<Row[]>(
      `SELECT s.consumed_at, s.expires_at, d.id AS dev_id, d.name AS dev_name, d.platform AS dev_platform
         FROM pairing_sessions s LEFT JOIN paired_devices d ON d.id = s.consumed_device
        WHERE s.id = ? AND s.workspace_id = ?`,
      [uuidToBin(id), me.workspaceBin],
    );
    const s = rows[0];
    if (!s) {
      throw notFound();
    }
    const status = s.consumed_at ? 'consumed' : new Date(s.expires_at) < new Date() ? 'expired' : 'pending';
    res.json({
      status,
      device: s.dev_id ? { id: binToUuid(s.dev_id), name: s.dev_name, platform: s.dev_platform } : undefined,
    });
  });

  r.delete('/pairing/:sessionId', auth, async (req, res) => {
    const me = deviceOf(res);
    await deps.db.query(
      'DELETE FROM pairing_sessions WHERE id = ? AND workspace_id = ? AND consumed_at IS NULL',
      [uuidToBin(idParam(req, 'sessionId')), me.workspaceBin],
    );
    res.status(204).end();
  });

  r.post('/pairing/exchange', exchangeLimit, async (req, res) => {
    const body = z
      .union([
        z.object({ sessionId: z.uuid(), secret: z.string().min(10).max(64), ...deviceInput }),
        z.object({ shortCode: z.string().min(8).max(12), ...deviceInput }),
      ])
      .parse(req.body);

    const out = await tx(deps.db, async t => {
      let rows: Row[];
      if ('sessionId' in body) {
        [rows] = await t.query<Row[]>('SELECT * FROM pairing_sessions WHERE id = ? FOR UPDATE', [uuidToBin(body.sessionId)]);
      } else {
        [rows] = await t.query<Row[]>('SELECT * FROM pairing_sessions WHERE short_code_hash = ? FOR UPDATE', [
          sha256(normalizeShortCode(body.shortCode)),
        ]);
      }
      const s = rows[0];
      if (!s) {
        await audit(t, deps, req, 'pair.fail', { detail: { reason: 'unknown' } });
        return { fail: new AppError(401, 'UNAUTHENTICATED', 'That pairing code is not valid') };
      }
      if (s.consumed_at || new Date(s.expires_at) < new Date()) {
        return { fail: new AppError(410, 'PAIRING_EXPIRED', 'This pairing code has expired or was already used. Create a new one.') };
      }
      if (Number(s.failed_attempts) >= MAX_FAILED_ATTEMPTS) {
        return { fail: new AppError(410, 'PAIRING_EXPIRED', 'Too many wrong attempts. Create a new pairing code.') };
      }
      if ('sessionId' in body && !safeEqual(sha256(body.secret), s.secret_hash as Buffer)) {
        await t.query('UPDATE pairing_sessions SET failed_attempts = failed_attempts + 1 WHERE id = ?', [s.id]);
        await audit(t, deps, req, 'pair.fail', { workspace: s.workspace_id, detail: { reason: 'secret' } });
        return { fail: new AppError(401, 'UNAUTHENTICATED', 'That pairing code is not valid') };
      }
      const device = await createDevice(t, s.workspace_id, body.deviceName, body.platform);
      await t.query('UPDATE pairing_sessions SET consumed_at = CURRENT_TIMESTAMP(3), consumed_device = ? WHERE id = ?', [
        uuidToBin(device.id),
        s.id,
      ]);
      await audit(t, deps, req, 'pair.exchange', { workspace: s.workspace_id, device: uuidToBin(device.id) });
      return { device, workspace: await workspaceJson(t, s.workspace_id) };
    });
    // Failed-attempt counters must persist, so failures are returned (committed) then thrown.
    if ('fail' in out) {
      throw out.fail;
    }
    res.status(201).json({
      ...deliverToken(deps, res, body.platform, out.device.token),
      device: { id: out.device.id, name: body.deviceName, platform: body.platform },
      workspace: out.workspace,
    });
  });

  // ---------- workspace & devices ----------

  r.get('/workspace', auth, async (_req, res) => {
    res.json(await workspaceJson(deps.db, deviceOf(res).workspaceBin));
  });

  r.patch('/workspace', auth, async (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(120) }).parse(req.body);
    await deps.db.query('UPDATE workspaces SET name = ? WHERE id = ?', [name, deviceOf(res).workspaceBin]);
    res.json(await workspaceJson(deps.db, deviceOf(res).workspaceBin));
  });

  r.get('/devices', auth, async (_req, res) => {
    const me = deviceOf(res);
    const [rows] = await deps.db.query<Row[]>(
      `SELECT id, name, platform, last_seen_at, last_sync_at, revoked_at, created_at
         FROM paired_devices WHERE workspace_id = ? ORDER BY revoked_at IS NOT NULL, created_at`,
      [me.workspaceBin],
    );
    res.json(
      rows.map(d => ({
        id: binToUuid(d.id),
        name: d.name,
        platform: d.platform,
        lastSeenAt: d.last_seen_at,
        lastSyncAt: d.last_sync_at,
        revokedAt: d.revoked_at,
        createdAt: d.created_at,
        isCurrent: binToUuid(d.id) === me.id,
      })),
    );
  });

  r.patch('/devices/:id', auth, async (req, res) => {
    const me = deviceOf(res);
    const { name } = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
    const [result] = await deps.db.query<Row[]>(
      'UPDATE paired_devices SET name = ? WHERE id = ? AND workspace_id = ? AND revoked_at IS NULL',
      [name, uuidToBin(idParam(req, 'id')), me.workspaceBin],
    );
    if ((result as unknown as { affectedRows: number }).affectedRows === 0) {
      throw notFound();
    }
    res.status(204).end();
  });

  r.delete('/devices/:id', auth, async (req, res) => {
    const me = deviceOf(res);
    const target = uuidToBin(idParam(req, 'id'));
    await tx(deps.db, async t => {
      const [rows] = await t.query<Row[]>(
        'SELECT id FROM paired_devices WHERE workspace_id = ? AND revoked_at IS NULL FOR UPDATE',
        [me.workspaceBin],
      );
      if (!rows.some(d => (d.id as Buffer).equals(target))) {
        throw notFound();
      }
      if (rows.length <= 1) {
        throw new AppError(409, 'LAST_DEVICE', 'You can’t remove the last paired device — you would lose access.');
      }
      await t.query('UPDATE paired_devices SET revoked_at = CURRENT_TIMESTAMP(3), revoked_by = ? WHERE id = ?', [
        me.idBin,
        target,
      ]);
      await audit(t, deps, req, 'device.revoke', { workspace: me.workspaceBin, device: me.idBin });
    });
    if (target.equals(me.idBin) && me.viaCookie) {
      clearDeviceCookie(res);
    }
    res.status(204).end();
  });

  return r;
}

export function idParam(req: Request, name: string): string {
  const v = req.params[name];
  if (typeof v !== 'string' || !isUuid(v)) {
    throw notFound();
  }
  return v;
}

function limited(_req: Request, res: Response) {
  res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait and try again.' } });
}

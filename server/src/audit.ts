import type { Request } from 'express';
import type { Deps } from './context.js';
import { hmac } from './crypto.js';
import type { Db, Tx } from './db.js';

/** Security audit trail. Never stores titles, file names, tokens, codes or raw IP addresses. */
export async function audit(
  conn: Db | Tx,
  deps: Deps,
  req: Request,
  action: string,
  opts: { workspace?: Buffer | null; device?: Buffer | null; detail?: Record<string, unknown> } = {},
): Promise<void> {
  const ip = req.ip ?? '';
  await conn.query(
    'INSERT INTO audit_events (workspace_id, device_id, action, ip_hash, detail) VALUES (?, ?, ?, ?, ?)',
    [
      opts.workspace ?? null,
      opts.device ?? null,
      action,
      ip ? hmac(deps.cfg.AUDIT_SALT, ip) : null,
      opts.detail ? JSON.stringify(opts.detail) : null,
    ],
  );
}

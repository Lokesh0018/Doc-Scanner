import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AuthedDevice, Deps } from './context.js';
import { sha256 } from './crypto.js';
import { binToUuid, type Row } from './db.js';
import { AppError } from './errors.js';

export const COOKIE = 'shm_dt';

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) {
    return undefined;
  }
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) {
      return decodeURIComponent(v.join('='));
    }
  }
  return undefined;
}

/** HttpOnly + Secure (in prod) + SameSite=Strict cookie for the web app. JS can never read it. */
export function setDeviceCookie(res: Response, token: string, secure: boolean): void {
  res.cookie(COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/api',
    maxAge: 400 * 24 * 3600 * 1000,
  });
}

export const clearDeviceCookie = (res: Response) => res.clearCookie(COOKIE, { path: '/api' });

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Authenticates the paired device (Bearer for Android, cookie for web). Revocation applies on the
 * very next request (no token caching). Cookie-authenticated state changes additionally require the
 * X-SHM-Client header and a same-origin Origin (CSRF defence in depth on top of SameSite=Strict).
 */
export function requireDevice(deps: Deps): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = req.headers.authorization;
      let token: string | undefined;
      let viaCookie = false;
      if (auth?.startsWith('Bearer ')) {
        token = auth.slice(7).trim();
      } else {
        token = readCookie(req, COOKIE);
        viaCookie = !!token;
      }
      if (!token || token.length < 20 || token.length > 200) {
        throw new AppError(401, 'UNAUTHENTICATED', 'This device is not paired');
      }
      if (viaCookie && UNSAFE.has(req.method)) {
        const origin = req.headers.origin;
        const expected = new URL(deps.cfg.PUBLIC_URL).origin;
        if (req.headers['x-shm-client'] !== 'web' || (origin && origin !== expected)) {
          throw new AppError(403, 'FORBIDDEN', 'Request blocked');
        }
      }
      const [rows] = await deps.db.query<Row[]>(
        `SELECT id, workspace_id, name, platform, revoked_at FROM paired_devices WHERE token_hash = ?`,
        [sha256(token)],
      );
      const d = rows[0];
      if (!d) {
        throw new AppError(401, 'UNAUTHENTICATED', 'This device is not paired');
      }
      if (d.revoked_at) {
        throw new AppError(401, 'DEVICE_REVOKED', 'This device was removed from the workspace');
      }
      const device: AuthedDevice = {
        id: binToUuid(d.id as Buffer)!,
        idBin: d.id as Buffer,
        workspaceId: binToUuid(d.workspace_id as Buffer)!,
        workspaceBin: d.workspace_id as Buffer,
        name: d.name as string,
        platform: d.platform as 'android' | 'web',
        viaCookie,
      };
      res.locals.device = device;
      // Best-effort; never blocks the request.
      deps.db
        .query('UPDATE paired_devices SET last_seen_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [d.id])
        .catch(() => {});
      next();
    } catch (e) {
      next(e);
    }
  };
}

export const deviceOf = (res: Response): AuthedDevice => res.locals.device as AuthedDevice;

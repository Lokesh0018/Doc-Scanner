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
        throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in');
      }
      if (viaCookie && UNSAFE.has(req.method)) {
        const origin = req.headers.origin;
        const expected = new URL(deps.cfg.PUBLIC_URL).origin;
        if (req.headers['x-shm-client'] !== 'web' || (origin && origin !== expected)) {
          throw new AppError(403, 'FORBIDDEN', 'Request blocked');
        }
      }
      const [rows] = await deps.db.query<Row[]>(
        `SELECT d.id, d.workspace_id, d.name, d.platform, d.revoked_at, d.user_id, u.role, u.status
           FROM paired_devices d JOIN users u ON u.id = d.user_id WHERE d.token_hash = ?`,
        [sha256(token)],
      );
      const d = rows[0];
      if (!d) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in');
      }
      if (d.revoked_at) {
        throw new AppError(401, 'DEVICE_REVOKED', 'You were signed out on this device. Sign in again.');
      }
      if (d.status !== 'approved') {
        throw new AppError(401, 'ACCOUNT_DISABLED', 'This account is not active. Contact your administrator.');
      }
      const device: AuthedDevice = {
        id: binToUuid(d.id as Buffer)!,
        idBin: d.id as Buffer,
        workspaceId: binToUuid(d.workspace_id as Buffer)!,
        workspaceBin: d.workspace_id as Buffer,
        name: d.name as string,
        platform: d.platform as 'android' | 'web',
        viaCookie,
        userId: binToUuid(d.user_id as Buffer)!,
        userBin: d.user_id as Buffer,
        role: d.role as 'user' | 'admin',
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

/** Use after requireDevice. Admins manage accounts; they never get access to other users' documents. */
export const requireAdmin: RequestHandler = (_req, res, next) => {
  if (deviceOf(res).role !== 'admin') {
    next(new AppError(403, 'FORBIDDEN', 'Administrator access is required'));
    return;
  }
  next();
};

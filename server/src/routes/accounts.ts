import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { audit } from '../audit.js';
import { clearDeviceCookie, deviceOf, requireAdmin, requireDevice } from '../auth.js';
import type { Deps } from '../context.js';
import { hashPassword, newOtp, safeEqual, sha256, tempPassword, uuidv7, verifyPassword } from '../crypto.js';
import { binToUuid, tx, uuidToBin, type Row, type Tx } from '../db.js';
import { AppError, notFound } from '../errors.js';
import { createDevice, deliverToken, idParam, workspaceJson } from './identity.js';

const MAX_FAILED_LOGINS = 10;
const LOCK_MINUTES = 15;
const OTP_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const OTP_PER_HOUR = 3;

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ message: 'Enter a valid email address' }));
const password = z
  .string()
  .min(8, 'Use at least 8 characters')
  .max(128, 'Use at most 128 characters')
  .refine(p => /[A-Za-z]/.test(p) && /[0-9]/.test(p), 'Use letters and at least one number');
const name = z.string().trim().min(1, 'Enter your name').max(80);
const device = { deviceName: z.string().trim().min(1).max(80), platform: z.enum(['android', 'web']) };

export type UserRow = Row & { id: Buffer; email: string; name: string; role: string; status: string; workspace_id: Buffer | null };

export function userJson(u: Row) {
  return {
    id: binToUuid(u.id as Buffer),
    email: u.email as string,
    name: u.name as string,
    role: u.role as 'user' | 'admin',
    status: u.status as 'pending' | 'approved' | 'rejected' | 'disabled',
  };
}

async function createWorkspace(t: Tx, ownerName: string, quota: number): Promise<Buffer> {
  const ws = uuidToBin(uuidv7());
  await t.query('INSERT INTO workspaces (id, name, storage_quota) VALUES (?, ?, ?)', [ws, `${ownerName.slice(0, 100)}’s documents`, quota]);
  return ws;
}

/** Signs a user in on a device: creates the device session and returns the client payload. */
async function signIn(deps: Deps, t: Tx, req: Request, res: Response, u: Row, deviceName: string, platform: 'android' | 'web') {
  const dev = await createDevice(t, u.workspace_id as Buffer, u.id as Buffer, deviceName, platform);
  await t.query('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [u.id]);
  await audit(t, deps, req, 'auth.login', { workspace: u.workspace_id as Buffer, device: uuidToBin(dev.id) });
  return {
    ...deliverToken(deps, res, platform, dev.token),
    device: { id: dev.id, name: deviceName, platform },
    user: userJson(u),
    workspace: await workspaceJson(t, u.workspace_id as Buffer),
  };
}

export function accountRoutes(deps: Deps): Router {
  const r = Router();
  const auth = requireDevice(deps);
  const test = deps.cfg.NODE_ENV === 'test';
  const limiter = (windowMin: number, limit: number) =>
    rateLimit({ windowMs: windowMin * 60_000, limit: test ? 1000 : limit, standardHeaders: 'draft-8', legacyHeaders: false, handler: limited });
  const setupLimit = limiter(60, 5);
  const registerLimit = limiter(60, 10);
  const loginLimit = limiter(15, 20);
  const resetLimit = limiter(60, 10);

  // ---------- status & first admin ----------

  r.get('/auth/status', async (_req, res) => {
    const [rows] = await deps.db.query<Row[]>("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'");
    res.json({ hasAdmin: Number(rows[0]?.n) > 0, passwordResetByEmail: deps.mailer.enabled });
  });
  // Compatibility with app versions before accounts.
  r.get('/bootstrap/status', async (_req, res) => {
    const [rows] = await deps.db.query<Row[]>("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'");
    res.json({ bootstrapped: Number(rows[0]?.n) > 0 });
  });

  /** Creates the first administrator with the server's one-time setup key. */
  r.post('/auth/setup', setupLimit, async (req, res) => {
    const body = z.object({ setupKey: z.string().min(16).max(200), name, email, password, ...device }).parse(req.body);
    if (!safeEqual(sha256(body.setupKey), Buffer.from(deps.cfg.SETUP_KEY_HASH, 'hex'))) {
      await audit(deps.db, deps, req, 'setup.fail');
      throw new AppError(401, 'UNAUTHENTICATED', 'The setup key is not correct');
    }
    const hash = await hashPassword(body.password);
    const out = await tx(deps.db, async t => {
      const [admins] = await t.query<Row[]>("SELECT id FROM users WHERE role = 'admin' LIMIT 1 FOR UPDATE");
      if (admins.length) {
        throw new AppError(409, 'ALREADY_BOOTSTRAPPED', 'An administrator already exists. Sign in instead.');
      }
      const [dupe] = await t.query<Row[]>('SELECT id FROM users WHERE email = ? FOR UPDATE', [body.email]);
      if (dupe.length) {
        await t.query('DELETE FROM users WHERE id = ?', [dupe[0]!.id]); // a pending sign-up with the admin's email
      }
      const ws = await createWorkspace(t, body.name, deps.cfg.DEFAULT_USER_QUOTA_BYTES);
      const id = uuidToBin(uuidv7());
      await t.query(
        `INSERT INTO users (id, email, name, password_hash, role, status, workspace_id, decided_at, password_changed_at)
         VALUES (?, ?, ?, ?, 'admin', 'approved', ?, CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3))`,
        [id, body.email, body.name, hash, ws],
      );
      await audit(t, deps, req, 'setup', { workspace: ws });
      const [u] = await t.query<Row[]>('SELECT * FROM users WHERE id = ?', [id]);
      return signIn(deps, t, req, res, u[0]!, body.deviceName, body.platform);
    });
    res.status(201).json(out);
  });

  // ---------- register / sign in / sign out ----------

  r.post('/auth/register', registerLimit, async (req, res) => {
    const body = z.object({ name, email, password }).parse(req.body);
    const hash = await hashPassword(body.password);
    const created = await tx(deps.db, async t => {
      const [existing] = await t.query<Row[]>('SELECT id FROM users WHERE email = ? FOR UPDATE', [body.email]);
      if (existing.length) {
        return false;
      }
      await t.query('INSERT INTO users (id, email, name, password_hash, password_changed_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP(3))', [
        uuidToBin(uuidv7()),
        body.email,
        body.name,
        hash,
      ]);
      await audit(t, deps, req, 'auth.register');
      return true;
    });
    // Same answer whether or not the email exists (no account enumeration).
    void created;
    res.status(202).json({ status: 'pending', message: 'Your account request was sent. You can sign in once an administrator approves it.' });
  });

  r.post('/auth/login', loginLimit, async (req, res) => {
    const body = z.object({ email, password: z.string().min(1).max(128), ...device }).parse(req.body);
    const [rows] = await deps.db.query<Row[]>('SELECT * FROM users WHERE email = ?', [body.email]);
    const u = rows[0];
    const invalid = new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
    if (!u) {
      await verifyPassword(body.password, DUMMY_HASH); // keep timing similar for unknown emails
      throw invalid;
    }
    if (u.locked_until && new Date(u.locked_until as string) > new Date()) {
      throw new AppError(429, 'ACCOUNT_LOCKED', `Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes or reset your password.`);
    }
    if (!(await verifyPassword(body.password, u.password_hash as string))) {
      const fails = Number(u.failed_logins) + 1;
      await deps.db.query('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?', [
        fails >= MAX_FAILED_LOGINS ? 0 : fails,
        fails >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
        u.id,
      ]);
      await audit(deps.db, deps, req, 'auth.fail', { workspace: (u.workspace_id as Buffer) ?? null });
      throw invalid;
    }
    // Account state is only revealed to someone who knows the password.
    if (u.status === 'pending') {
      throw new AppError(403, 'ACCOUNT_PENDING', 'Your account is waiting for administrator approval.');
    }
    if (u.status === 'rejected') {
      throw new AppError(403, 'ACCOUNT_REJECTED', 'Your account request was not approved. Contact the administrator.');
    }
    if (u.status === 'disabled' || !u.workspace_id) {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been disabled. Contact the administrator.');
    }
    const out = await tx(deps.db, t => signIn(deps, t, req, res, u, body.deviceName, body.platform));
    res.status(201).json(out);
  });

  r.post('/auth/logout', auth, async (req, res) => {
    const me = deviceOf(res);
    await deps.db.query('UPDATE paired_devices SET revoked_at = CURRENT_TIMESTAMP(3), revoked_by = ? WHERE id = ?', [me.idBin, me.idBin]);
    await audit(deps.db, deps, req, 'auth.logout', { workspace: me.workspaceBin, device: me.idBin });
    if (me.viaCookie) {
      clearDeviceCookie(res);
    }
    res.status(204).end();
  });

  // ---------- forgot password (one-time code by email) ----------

  r.post('/auth/forgot', resetLimit, async (req, res) => {
    const body = z.object({ email }).parse(req.body);
    if (!deps.mailer.enabled) {
      throw new AppError(503, 'RESET_UNAVAILABLE', 'Password reset by email isn’t set up on this server. Ask your administrator to reset your password.');
    }
    const [rows] = await deps.db.query<Row[]>("SELECT * FROM users WHERE email = ? AND status IN ('approved', 'pending')", [body.email]);
    const u = rows[0];
    if (u) {
      const [recent] = await deps.db.query<Row[]>(
        'SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ? AND created_at > CURRENT_TIMESTAMP(3) - INTERVAL 1 HOUR',
        [u.id],
      );
      if (Number(recent[0]?.n) < OTP_PER_HOUR) {
        const code = newOtp();
        // Only the newest code works.
        await deps.db.query('UPDATE password_resets SET consumed_at = CURRENT_TIMESTAMP(3) WHERE user_id = ? AND consumed_at IS NULL', [u.id]);
        await deps.db.query('INSERT INTO password_resets (id, user_id, code_hash, expires_at) VALUES (?, ?, ?, ?)', [
          uuidToBin(uuidv7()),
          u.id,
          sha256(`${binToUuid(u.id as Buffer)}:${code}`),
          new Date(Date.now() + OTP_MINUTES * 60_000),
        ]);
        await audit(deps.db, deps, req, 'auth.reset_requested', { workspace: (u.workspace_id as Buffer) ?? null });
        try {
          await deps.mailer.send({
            to: u.email as string,
            subject: `${code} is your My Doc Scanner reset code`,
            text: `Hello ${u.name},\n\nYour password reset code is: ${code}\n\nIt expires in ${OTP_MINUTES} minutes and works once. If you didn't ask for this, ignore this email; your password stays the same.\n\nMy Doc Scanner · ${deps.cfg.PUBLIC_URL}`,
          });
        } catch (e) {
          console.error('reset mail failed:', (e as Error).message);
          throw new AppError(502, 'MAIL_FAILED', 'We couldn’t send the email right now. Try again in a few minutes.');
        }
      }
    }
    res.status(202).json({ message: 'If that email belongs to an account, a reset code is on its way.' });
  });

  r.post('/auth/reset', resetLimit, async (req, res) => {
    const body = z.object({ email, code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'), password }).parse(req.body);
    const hash = await hashPassword(body.password);
    const bad = new AppError(400, 'INVALID_CODE', 'That code is wrong or has expired. Request a new one.');
    const result = await tx(deps.db, async t => {
      const [users] = await t.query<Row[]>('SELECT * FROM users WHERE email = ? FOR UPDATE', [body.email]);
      const u = users[0];
      if (!u) {
        return { fail: bad };
      }
      const [resets] = await t.query<Row[]>(
        'SELECT * FROM password_resets WHERE user_id = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE',
        [u.id],
      );
      const rs = resets[0];
      if (!rs || new Date(rs.expires_at as string) < new Date() || Number(rs.attempts) >= OTP_MAX_ATTEMPTS) {
        return { fail: bad };
      }
      if (!safeEqual(sha256(`${binToUuid(u.id as Buffer)}:${body.code}`), rs.code_hash as Buffer)) {
        await t.query('UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?', [rs.id]);
        return { fail: bad };
      }
      await t.query('UPDATE password_resets SET consumed_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [rs.id]);
      await t.query(
        'UPDATE users SET password_hash = ?, password_changed_at = CURRENT_TIMESTAMP(3), failed_logins = 0, locked_until = NULL WHERE id = ?',
        [hash, u.id],
      );
      // Everyone signed in with the old password is signed out.
      await t.query('UPDATE paired_devices SET revoked_at = CURRENT_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL', [u.id]);
      await audit(t, deps, req, 'auth.reset', { workspace: (u.workspace_id as Buffer) ?? null });
      return { ok: true };
    });
    if ('fail' in result) {
      throw result.fail; // attempt counter already committed
    }
    res.json({ message: 'Password changed. Sign in with your new password.' });
  });

  // ---------- my account ----------

  r.get('/me', auth, async (_req, res) => {
    const me = deviceOf(res);
    const [rows] = await deps.db.query<Row[]>('SELECT * FROM users WHERE id = ?', [me.userBin]);
    res.json({ user: userJson(rows[0]!), workspace: await workspaceJson(deps.db, me.workspaceBin) });
  });

  r.post('/me/password', auth, async (req, res) => {
    const me = deviceOf(res);
    const body = z.object({ currentPassword: z.string().min(1).max(128), newPassword: password }).parse(req.body);
    const [rows] = await deps.db.query<Row[]>('SELECT password_hash FROM users WHERE id = ?', [me.userBin]);
    if (!(await verifyPassword(body.currentPassword, rows[0]!.password_hash as string))) {
      throw new AppError(400, 'INVALID_CREDENTIALS', 'Your current password is incorrect');
    }
    await deps.db.query('UPDATE users SET password_hash = ?, password_changed_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [
      await hashPassword(body.newPassword),
      me.userBin,
    ]);
    // Sign out everywhere else.
    await deps.db.query('UPDATE paired_devices SET revoked_at = CURRENT_TIMESTAMP(3) WHERE user_id = ? AND id <> ? AND revoked_at IS NULL', [
      me.userBin,
      me.idBin,
    ]);
    await audit(deps.db, deps, req, 'auth.password_change', { workspace: me.workspaceBin, device: me.idBin });
    res.status(204).end();
  });

  // ---------- administration ----------

  const admin = [auth, requireAdmin];

  r.get('/admin/users', ...admin, async (req, res) => {
    const { status } = z.object({ status: z.enum(['pending', 'approved', 'rejected', 'disabled']).optional() }).parse(req.query);
    const [rows] = await deps.db.query<Row[]>(
      `SELECT u.*, w.storage_used, w.storage_quota,
              (SELECT COUNT(*) FROM paired_devices d WHERE d.user_id = u.id AND d.revoked_at IS NULL) AS devices,
              (SELECT COUNT(*) FROM documents x WHERE x.workspace_id = u.workspace_id AND x.deleted_at IS NULL) AS documents
         FROM users u LEFT JOIN workspaces w ON w.id = u.workspace_id
        ${status ? 'WHERE u.status = ?' : ''}
        ORDER BY u.status = 'pending' DESC, u.created_at DESC
        LIMIT 500`,
      status ? [status] : [],
    );
    res.json(
      rows.map(u => ({
        ...userJson(u),
        createdAt: u.created_at,
        lastLoginAt: u.last_login_at,
        decidedAt: u.decided_at,
        storageUsed: u.storage_used == null ? 0 : Number(u.storage_used),
        storageQuota: u.storage_quota == null ? deps.cfg.DEFAULT_USER_QUOTA_BYTES : Number(u.storage_quota),
        activeDevices: Number(u.devices),
        documentCount: Number(u.documents),
      })),
    );
  });

  const loadUser = async (t: Tx, req: Request) => {
    const [rows] = await t.query<Row[]>('SELECT * FROM users WHERE id = ? FOR UPDATE', [uuidToBin(idParam(req, 'id'))]);
    if (!rows[0]) {
      throw notFound();
    }
    return rows[0];
  };
  const adminCount = async (t: Tx) => {
    const [rows] = await t.query<Row[]>("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'approved'");
    return Number(rows[0]?.n);
  };
  const quotaInput = z.number().int().min(50 * 1024 ** 2).max(1024 ** 4);

  r.post('/admin/users/:id/approve', ...admin, async (req, res) => {
    const me = deviceOf(res);
    const body = z.object({ storageQuota: quotaInput.optional() }).parse(req.body ?? {});
    const u = await tx(deps.db, async t => {
      const u = await loadUser(t, req);
      if (u.status === 'approved') {
        return u;
      }
      if (u.status === 'disabled') {
        throw new AppError(409, 'INVALID_STATE', 'Use “Enable” for a disabled account.');
      }
      const ws = (u.workspace_id as Buffer | null) ?? (await createWorkspace(t, u.name as string, body.storageQuota ?? deps.cfg.DEFAULT_USER_QUOTA_BYTES));
      await t.query("UPDATE users SET status = 'approved', workspace_id = ?, decided_at = CURRENT_TIMESTAMP(3), decided_by = ? WHERE id = ?", [
        ws,
        me.userBin,
        u.id,
      ]);
      await audit(t, deps, req, 'admin.approve', { workspace: me.workspaceBin, device: me.idBin });
      return { ...u, status: 'approved' };
    });
    if (deps.mailer.enabled) {
      deps.mailer
        .send({
          to: u.email as string,
          subject: 'Your My Doc Scanner account is ready',
          text: `Hello ${u.name},\n\nYour account was approved. Sign in at ${deps.cfg.PUBLIC_URL} or in the Android app with ${u.email}.\n\nMy Doc Scanner`,
        })
        .catch(e => console.error('approval mail failed:', (e as Error).message));
    }
    res.json(userJson(u));
  });

  r.post('/admin/users/:id/reject', ...admin, async (req, res) => {
    const me = deviceOf(res);
    const u = await tx(deps.db, async t => {
      const u = await loadUser(t, req);
      if (u.status !== 'pending') {
        throw new AppError(409, 'INVALID_STATE', 'Only pending requests can be rejected.');
      }
      await t.query("UPDATE users SET status = 'rejected', decided_at = CURRENT_TIMESTAMP(3), decided_by = ? WHERE id = ?", [me.userBin, u.id]);
      await audit(t, deps, req, 'admin.reject', { workspace: me.workspaceBin, device: me.idBin });
      return { ...u, status: 'rejected' };
    });
    res.json(userJson(u));
  });

  r.post('/admin/users/:id/disable', ...admin, async (req, res) => {
    const me = deviceOf(res);
    const u = await tx(deps.db, async t => {
      const u = await loadUser(t, req);
      if ((u.id as Buffer).equals(me.userBin)) {
        throw new AppError(409, 'INVALID_STATE', 'You can’t disable your own account.');
      }
      if (u.role === 'admin' && (await adminCount(t)) <= 1) {
        throw new AppError(409, 'LAST_ADMIN', 'There must be at least one active administrator.');
      }
      await t.query("UPDATE users SET status = 'disabled', decided_at = CURRENT_TIMESTAMP(3), decided_by = ? WHERE id = ?", [me.userBin, u.id]);
      await t.query('UPDATE paired_devices SET revoked_at = CURRENT_TIMESTAMP(3), revoked_by = ? WHERE user_id = ? AND revoked_at IS NULL', [
        me.idBin,
        u.id,
      ]);
      await audit(t, deps, req, 'admin.disable', { workspace: me.workspaceBin, device: me.idBin });
      return { ...u, status: 'disabled' };
    });
    res.json(userJson(u));
  });

  r.post('/admin/users/:id/enable', ...admin, async (req, res) => {
    const me = deviceOf(res);
    const u = await tx(deps.db, async t => {
      const u = await loadUser(t, req);
      if (u.status !== 'disabled') {
        throw new AppError(409, 'INVALID_STATE', 'Only disabled accounts can be enabled.');
      }
      const ws = (u.workspace_id as Buffer | null) ?? (await createWorkspace(t, u.name as string, deps.cfg.DEFAULT_USER_QUOTA_BYTES));
      await t.query("UPDATE users SET status = 'approved', workspace_id = ?, decided_at = CURRENT_TIMESTAMP(3), decided_by = ? WHERE id = ?", [
        ws,
        me.userBin,
        u.id,
      ]);
      await audit(t, deps, req, 'admin.enable', { workspace: me.workspaceBin, device: me.idBin });
      return { ...u, status: 'approved' };
    });
    res.json(userJson(u));
  });

  r.patch('/admin/users/:id', ...admin, async (req, res) => {
    const me = deviceOf(res);
    const body = z.object({ storageQuota: quotaInput.optional(), role: z.enum(['user', 'admin']).optional() }).parse(req.body);
    const u = await tx(deps.db, async t => {
      const u = await loadUser(t, req);
      if (body.role && body.role !== u.role) {
        if (u.status !== 'approved') {
          throw new AppError(409, 'INVALID_STATE', 'Approve the account first.');
        }
        if (body.role === 'user' && (await adminCount(t)) <= 1) {
          throw new AppError(409, 'LAST_ADMIN', 'There must be at least one active administrator.');
        }
        await t.query('UPDATE users SET role = ? WHERE id = ?', [body.role, u.id]);
      }
      if (body.storageQuota != null) {
        if (!u.workspace_id) {
          throw new AppError(409, 'INVALID_STATE', 'Approve the account first.');
        }
        await t.query('UPDATE workspaces SET storage_quota = ? WHERE id = ?', [body.storageQuota, u.workspace_id]);
      }
      await audit(t, deps, req, 'admin.update_user', { workspace: me.workspaceBin, device: me.idBin, detail: { role: body.role ?? null, quota: body.storageQuota ?? null } });
      const [rows] = await t.query<Row[]>('SELECT * FROM users WHERE id = ?', [u.id]);
      return rows[0]!;
    });
    res.json(userJson(u));
  });

  /** Fallback when email isn't available: a temporary password shown once to the admin. */
  r.post('/admin/users/:id/reset-password', ...admin, async (req, res) => {
    const me = deviceOf(res);
    const temp = tempPassword() + '7';
    const hash = await hashPassword(temp);
    await tx(deps.db, async t => {
      const u = await loadUser(t, req);
      await t.query('UPDATE users SET password_hash = ?, password_changed_at = CURRENT_TIMESTAMP(3), failed_logins = 0, locked_until = NULL WHERE id = ?', [
        hash,
        u.id,
      ]);
      await t.query('UPDATE paired_devices SET revoked_at = CURRENT_TIMESTAMP(3), revoked_by = ? WHERE user_id = ? AND revoked_at IS NULL', [
        me.idBin,
        u.id,
      ]);
      await audit(t, deps, req, 'admin.reset_password', { workspace: me.workspaceBin, device: me.idBin });
    });
    res.json({ temporaryPassword: temp });
  });

  /** Removes a request that was never approved (no workspace, no files). */
  r.delete('/admin/users/:id', ...admin, async (req, res) => {
    const me = deviceOf(res);
    await tx(deps.db, async t => {
      const u = await loadUser(t, req);
      if (u.workspace_id || u.status === 'approved') {
        throw new AppError(409, 'INVALID_STATE', 'Only pending or rejected requests can be deleted. Disable active accounts instead.');
      }
      await t.query('DELETE FROM users WHERE id = ?', [u.id]);
      await audit(t, deps, req, 'admin.delete_request', { workspace: me.workspaceBin, device: me.idBin });
    });
    res.status(204).end();
  });

  return r;
}

// A valid hash of a random password, used to equalise timing for unknown emails.
const DUMMY_HASH = 'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

function limited(_req: Request, res: Response) {
  res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait and try again.' } });
}

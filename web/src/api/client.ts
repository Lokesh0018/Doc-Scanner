import { SESSION_LOST_CODES } from '../lib/account';
import type { AdminUser, AuthStatus, Device, Doc, PairingSession, SignInResponse, User, UserRole, UserStatus, Version, Workspace } from './types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Codes that mean the session behind the cookie is gone (signed out, removed, or account disabled). */
const SESSION_LOST = new Set<string>(SESSION_LOST_CODES);
let sessionLostHandler: ((code: string) => void) | null = null;

/** Registers the single listener told when an authenticated request returns 401 with a session-lost code. */
export function onSessionLost(fn: ((code: string) => void) | null) {
  sessionLostHandler = fn;
}

/**
 * Same-origin JSON client. Auth is the HttpOnly device cookie (never readable from JS).
 * State-changing requests carry X-SHM-Client, which the server requires for cookie auth (CSRF).
 */
export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (UNSAFE.has(method)) {
    headers.set('X-SHM-Client', 'web');
  }
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.json);
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, method, headers, body, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'Can’t reach the server. Check your internet connection.');
  }
  if (res.status === 204) {
    return undefined as T;
  }
  const text = await res.text();
  const data = text ? safeJson(text) : {};
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } }).error ?? {};
    // /auth/* answers 401 for wrong credentials or setup key; only signed-in calls mean the session ended.
    if (res.status === 401 && err.code && SESSION_LOST.has(err.code) && !path.startsWith('/auth/')) {
      sessionLostHandler?.(err.code);
    }
    throw new ApiError(res.status, err.code ?? 'HTTP_' + res.status, err.message ?? 'Something went wrong', err as Record<string, unknown>);
  }
  return data as T;
}

function safeJson(t: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    return {};
  }
}

export const Api = {
  // ---- accounts ----
  authStatus: () => api<AuthStatus>('/auth/status'),
  setup: (b: { setupKey: string; name: string; email: string; password: string; deviceName: string }) =>
    api<SignInResponse>('/auth/setup', { method: 'POST', json: { ...b, platform: 'web' } }),
  register: (b: { name: string; email: string; password: string }) =>
    api<{ status: 'pending'; message: string }>('/auth/register', { method: 'POST', json: b }),
  login: (b: { email: string; password: string; deviceName: string }) =>
    api<SignInResponse>('/auth/login', { method: 'POST', json: { ...b, platform: 'web' } }),
  logout: () => api<void>('/auth/logout', { method: 'POST' }),
  forgot: (email: string) => api<{ message: string }>('/auth/forgot', { method: 'POST', json: { email } }),
  reset: (b: { email: string; code: string; password: string }) => api<{ message: string }>('/auth/reset', { method: 'POST', json: b }),
  me: () => api<{ user: User; workspace: Workspace }>('/me'),
  changePassword: (currentPassword: string, newPassword: string) =>
    api<void>('/me/password', { method: 'POST', json: { currentPassword, newPassword } }),

  // ---- administration ----
  adminUsers: (status?: UserStatus) => api<AdminUser[]>(`/admin/users${status ? `?status=${status}` : ''}`),
  approveUser: (id: string, storageQuota?: number) =>
    api<User>(`/admin/users/${id}/approve`, { method: 'POST', json: storageQuota ? { storageQuota } : {} }),
  rejectUser: (id: string) => api<User>(`/admin/users/${id}/reject`, { method: 'POST' }),
  disableUser: (id: string) => api<User>(`/admin/users/${id}/disable`, { method: 'POST' }),
  enableUser: (id: string) => api<User>(`/admin/users/${id}/enable`, { method: 'POST' }),
  updateUser: (id: string, b: { storageQuota?: number; role?: UserRole }) => api<User>(`/admin/users/${id}`, { method: 'PATCH', json: b }),
  resetUserPassword: (id: string) => api<{ temporaryPassword: string }>(`/admin/users/${id}/reset-password`, { method: 'POST' }),
  deleteUser: (id: string) => api<void>(`/admin/users/${id}`, { method: 'DELETE' }),

  // ---- pairing & workspace ----
  exchange: (shortCode: string, deviceName: string) =>
    api<{ workspace: Workspace }>('/pairing/exchange', { method: 'POST', json: { shortCode, deviceName, platform: 'web' } }),
  workspace: () => api<Workspace>('/workspace'),
  renameWorkspace: (name: string) => api<Workspace>('/workspace', { method: 'PATCH', json: { name } }),

  devices: () => api<Device[]>('/devices'),
  renameDevice: (id: string, name: string) => api<void>(`/devices/${id}`, { method: 'PATCH', json: { name } }),
  revokeDevice: (id: string) => api<void>(`/devices/${id}`, { method: 'DELETE' }),
  createPairing: () => api<PairingSession>('/pairing', { method: 'POST' }),
  pairingStatus: (id: string) =>
    api<{ status: 'pending' | 'consumed' | 'expired'; device?: { name: string; platform: string } }>(`/pairing/${id}`),
  cancelPairing: (id: string) => api<void>(`/pairing/${id}`, { method: 'DELETE' }),

  documents: (q: { cursor?: string | null; kind?: string; deleted?: boolean; favorite?: boolean; q?: string; limit?: number }) => {
    const p = new URLSearchParams();
    if (q.cursor) p.set('cursor', q.cursor);
    if (q.kind) p.set('kind', q.kind);
    if (q.deleted) p.set('deleted', '1');
    if (q.favorite) p.set('favorite', '1');
    if (q.q) p.set('q', q.q);
    p.set('limit', String(q.limit ?? 48));
    return api<{ items: Doc[]; nextCursor: string | null }>(`/documents?${p}`);
  },
  document: (id: string) => api<{ document: Doc; versions: Version[] }>(`/documents/${id}`),
  createDocument: (body: {
    id: string;
    title: string;
    kind: 'pdf' | 'image';
    version: { id: string; mimeType: string; byteSize: number; sha256: string; pageCount?: number };
  }) => api<{ document: Doc; version: Version | null; upload: { chunkSize: number; maxBytes: number } }>('/documents', { method: 'POST', json: body }),
  /** New content for an existing document; `revision` is sent as If-Match (409 REVISION_CONFLICT when stale). */
  createVersion: (docId: string, revision: number, version: { id: string; mimeType: string; byteSize: number; sha256: string }) =>
    api<{ version: Version | null; upload: { chunkSize: number; maxBytes: number } }>(`/documents/${docId}/versions`, {
      method: 'POST',
      json: version,
      headers: { 'If-Match': String(revision) },
    }),
  rename: (id: string, title: string, revision: number) =>
    api<{ document: Doc }>(`/documents/${id}`, { method: 'PATCH', json: { title }, headers: { 'If-Match': String(revision) } }),
  remove: (id: string, revision: number) =>
    api<void>(`/documents/${id}`, { method: 'DELETE', headers: { 'If-Match': String(revision) } }),
  /** Star / unstar. No If-Match: idempotent, never conflicts with a rename. */
  setFavorite: (id: string, favorite: boolean) =>
    api<{ document: Doc }>(`/documents/${id}/favorite`, { method: 'PUT', json: { favorite } }),
  restore: (id: string) => api<{ document: Doc }>(`/documents/${id}/restore`, { method: 'POST' }),
  deleteForever: (id: string) => api<void>(`/documents/${id}/permanent`, { method: 'DELETE' }),
  emptyDeleted: () => api<{ purged: number; freedBytes: number }>('/documents/purge-deleted', { method: 'POST' }),
};

export const downloadUrl = (id: string, inline = false) => `/api/documents/${id}/download${inline ? '?inline=1' : ''}`;
export const thumbnailUrl = (d: Doc) => `/api/documents/${d.id}/thumbnail?v=${d.current?.id ?? ''}`;

/** Human-readable error text for UI. */
export function errorText(e: unknown, fallback = 'Something went wrong. Try again.'): string {
  return e instanceof ApiError ? e.message : fallback;
}

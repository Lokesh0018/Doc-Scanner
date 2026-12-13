import type { Device, Doc, PairingSession, Version, Workspace } from './types';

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
  bootstrapStatus: () => api<{ bootstrapped: boolean }>('/bootstrap/status'),
  bootstrap: (setupKey: string, deviceName: string) =>
    api<{ workspace: Workspace }>('/bootstrap', { method: 'POST', json: { setupKey, deviceName, platform: 'web' } }),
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

  documents: (q: { cursor?: string | null; kind?: string; deleted?: boolean; q?: string; limit?: number }) => {
    const p = new URLSearchParams();
    if (q.cursor) p.set('cursor', q.cursor);
    if (q.kind) p.set('kind', q.kind);
    if (q.deleted) p.set('deleted', '1');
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
  rename: (id: string, title: string, revision: number) =>
    api<{ document: Doc }>(`/documents/${id}`, { method: 'PATCH', json: { title }, headers: { 'If-Match': String(revision) } }),
  remove: (id: string, revision: number) =>
    api<void>(`/documents/${id}`, { method: 'DELETE', headers: { 'If-Match': String(revision) } }),
  restore: (id: string) => api<{ document: Doc }>(`/documents/${id}/restore`, { method: 'POST' }),
};

export const downloadUrl = (id: string, inline = false) => `/api/documents/${id}/download${inline ? '?inline=1' : ''}`;
export const thumbnailUrl = (d: Doc) => `/api/documents/${d.id}/thumbnail?v=${d.current?.id ?? ''}`;

/** Human-readable error text for UI. */
export function errorText(e: unknown, fallback = 'Something went wrong. Try again.'): string {
  return e instanceof ApiError ? e.message : fallback;
}

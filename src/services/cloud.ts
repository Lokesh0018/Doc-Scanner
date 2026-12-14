import { DeviceEventEmitter } from 'react-native';
import NativeSync, { type NetworkState } from '../native/specs/NativeFolioSync';
import type { RemoteDoc } from '../domain/sync';

export class CloudError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const isNetworkError = (e: unknown) => e instanceof CloudError && e.code === 'OFFLINE';

/** Authenticated REST client for the user's own server (API_DOCUMENTATION.md). */
export class CloudClient {
  constructor(readonly baseUrl: string, private readonly token: string | null) {}

  async json<T>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/api${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new CloudError(
        0,
        'OFFLINE',
        'Can’t reach your server. Check your internet connection.',
      );
    }
    if (res.status === 204) {
      return undefined as T;
    }
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      // Non-JSON error page (proxy, captive portal…).
    }
    if (!res.ok) {
      const err = (data.error ?? {}) as { code?: string; message?: string };
      throw new CloudError(
        res.status,
        err.code ?? `HTTP_${res.status}`,
        err.message ?? `Server error (${res.status})`,
        err as Record<string, unknown>,
      );
    }
    return data as T;
  }

  // ---------- accounts (API_DOCUMENTATION.md → Accounts) ----------
  authStatus = () => this.json<AuthStatus>('GET', '/auth/status');
  /** Creates the first administrator with the server's one-time setup key. */
  setup = (
    a: { setupKey: string; name: string; email: string; password: string },
    deviceName: string,
  ) => this.json<SignInResult>('POST', '/auth/setup', { ...a, deviceName, platform: 'android' });
  register = (a: { name: string; email: string; password: string }) =>
    this.json<{ status: 'pending'; message?: string }>('POST', '/auth/register', a);
  login = (email: string, password: string, deviceName: string) =>
    this.json<SignInResult>('POST', '/auth/login', {
      email,
      password,
      deviceName,
      platform: 'android',
    });
  /** Ends this device session on the server. */
  logout = () => this.json<void>('POST', '/auth/logout');
  forgot = (email: string) => this.json<unknown>('POST', '/auth/forgot', { email });
  reset = (email: string, code: string, password: string) =>
    this.json<unknown>('POST', '/auth/reset', { email, code, password });
  me = () => this.json<{ user: User; workspace: Workspace }>('GET', '/me');
  /** Signs out every other device of this account. */
  changePassword = (currentPassword: string, newPassword: string) =>
    this.json<void>('POST', '/me/password', { currentPassword, newPassword });

  // ---------- pairing ----------
  exchangeQr = (sessionId: string, secret: string, deviceName: string) =>
    this.json<PairResult>('POST', '/pairing/exchange', {
      sessionId,
      secret,
      deviceName,
      platform: 'android',
    });
  exchangeCode = (shortCode: string, deviceName: string) =>
    this.json<PairResult>('POST', '/pairing/exchange', {
      shortCode,
      deviceName,
      platform: 'android',
    });

  workspace = () => this.json<Workspace>('GET', '/workspace');
  changes = (cursor: number) =>
    this.json<{
      events: { cursor: number; type: string; documentId: string }[];
      documents: Record<string, RemoteDoc>;
      nextCursor: number;
      hasMore: boolean;
    }>('GET', `/sync/changes?cursor=${cursor}&limit=200`);
  devices = () => this.json<Device[]>('GET', '/devices');
  revokeDevice = (id: string) => this.json<void>('DELETE', `/devices/${id}`);
  createPairing = () => this.json<PairingSession>('POST', '/pairing');
  pairingStatus = (id: string) =>
    this.json<{ status: string; device?: { name: string } }>('GET', `/pairing/${id}`);
  cancelPairing = (id: string) => this.json<void>('DELETE', `/pairing/${id}`);

  createVersion = (
    id: string,
    revision: number,
    v: { id: string; mimeType: string; byteSize: number; sha256: string; pageCount?: number },
  ) =>
    this.json<{
      version: { status: string; bytesReceived: number };
      upload: { chunkSize: number };
    }>('POST', `/documents/${id}/versions`, v, { 'If-Match': String(revision) });
  createDocument = (b: {
    id: string;
    title: string;
    kind: 'pdf' | 'image';
    version: { id: string; mimeType: string; byteSize: number; sha256: string; pageCount?: number };
  }) =>
    this.json<{
      document: RemoteDoc;
      version: { status: string; bytesReceived: number } | null;
      upload: { chunkSize: number };
    }>('POST', '/documents', b);
  document = (id: string) => this.json<{ document: RemoteDoc }>('GET', `/documents/${id}`);
  rename = (id: string, title: string, revision: number) =>
    this.json<{ document: RemoteDoc }>(
      'PATCH',
      `/documents/${id}`,
      { title },
      { 'If-Match': String(revision) },
    );
  /** Star / unstar. No If-Match: idempotent, never conflicts with a rename. */
  setFavorite = (id: string, favorite: boolean) =>
    this.json<{ document: RemoteDoc }>('PUT', `/documents/${id}/favorite`, { favorite });
  remove = (id: string, revision: number) =>
    this.json<void>('DELETE', `/documents/${id}`, undefined, { 'If-Match': String(revision) });

  url = (path: string) => `${this.baseUrl}/api${path}`;
  authHeader = (): Record<string, string> =>
    this.token ? { Authorization: `Bearer ${this.token}` } : {};
}

export type PairResult = {
  deviceToken: string;
  device: { id: string; name: string };
  workspace: Workspace;
};
export type User = {
  id: string;
  email: string;
  name: string;
  role: 'user' | 'admin';
  status: 'pending' | 'approved' | 'rejected' | 'disabled';
};
/** Sign-in response for `platform: "android"` (always carries the device token). */
export type SignInResult = PairResult & { user: User };
export type AuthStatus = { hasAdmin: boolean; passwordResetByEmail: boolean };
export type Workspace = {
  id: string;
  name: string;
  storageUsed: number;
  storageQuota: number;
  documentCount: number;
};
export type Device = {
  id: string;
  name: string;
  platform: 'android' | 'web';
  lastSeenAt: string | null;
  lastSyncAt: string | null;
  revokedAt: string | null;
  isCurrent: boolean;
};
export type PairingSession = {
  sessionId: string;
  shortCode: string;
  qrPayload: string;
  expiresAt: string;
};

// ---------- native plumbing ----------

export const secure = {
  get: (k: string) => NativeSync.secureGet(k),
  set: (k: string, v: string) => NativeSync.secureSet(k, v),
  delete: (k: string) => NativeSync.secureDelete(k),
};

export const sha256File = (uri: string) => NativeSync.sha256File(uri);
export const fileSize = (uri: string) => NativeSync.fileSize(uri);

/** Native chunk PUT; maps transport failures to OFFLINE. */
export async function uploadChunk(
  url: string,
  token: string,
  fileUri: string,
  offset: number,
  length: number,
  total: number,
) {
  try {
    return await NativeSync.uploadChunk(url, token, fileUri, offset, length, total);
  } catch (e) {
    if ((e as { code?: string }).code === 'E_NETWORK') {
      throw new CloudError(0, 'OFFLINE', 'Network error');
    }
    throw e;
  }
}

export const putFile = (url: string, token: string, fileUri: string, contentType: string) =>
  NativeSync.putFile(url, token, fileUri, contentType);

export async function downloadFile(
  url: string,
  token: string,
  ext: string,
  size: number,
  sha256: string,
  jobId: string,
  onProgress?: (done: number, total: number) => void,
) {
  const sub = DeviceEventEmitter.addListener(
    'FolioTransferProgress',
    (e: { jobId: string; done: number; total: number }) => {
      if (e.jobId === jobId) {
        onProgress?.(e.done, e.total);
      }
    },
  );
  try {
    return await NativeSync.download(url, token, ext, size, sha256, jobId);
  } catch (e) {
    const code = (e as { code?: string }).code ?? '';
    if (code === 'E_NETWORK') {
      throw new CloudError(0, 'OFFLINE', 'Network error');
    }
    if (code.startsWith('E_HTTP_')) {
      throw new CloudError(Number(code.slice(7)), code, 'Download failed');
    }
    throw e;
  } finally {
    sub.remove();
  }
}

export const getNetworkState = () => NativeSync.getNetworkState();

let listening = false;
export function onNetworkChange(cb: (s: NetworkState) => void) {
  if (!listening) {
    NativeSync.addListener('FolioNetwork');
    listening = true;
  }
  const sub = DeviceEventEmitter.addListener('FolioNetwork', cb);
  return () => sub.remove();
}

/** Mirrors API_DOCUMENTATION.md v1. */
export type Workspace = {
  id: string;
  name: string;
  storageUsed: number;
  storageQuota: number;
  documentCount: number;
  serverTime: string;
};

export type DocVersionRef = {
  id: string;
  versionNo: number;
  mimeType: string;
  byteSize: number;
  sha256: string;
  hasThumbnail: boolean;
  committedAt: string;
};

export type Doc = {
  id: string;
  title: string;
  kind: 'pdf' | 'image';
  revision: number;
  pageCount: number | null;
  originDeviceId: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  current: DocVersionRef | null;
};

export type Version = {
  id: string;
  versionNo: number;
  status: 'uploading' | 'committed' | 'failed' | 'purged';
  mimeType: string;
  byteSize: number;
  bytesReceived: number;
  sha256: string;
  committedAt: string | null;
};

export type Device = {
  id: string;
  name: string;
  platform: 'android' | 'web';
  lastSeenAt: string | null;
  lastSyncAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  isCurrent: boolean;
};

export type PairingSession = {
  sessionId: string;
  secret: string;
  shortCode: string;
  qrPayload: string;
  expiresAt: string;
};

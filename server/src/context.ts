import type { Config } from './config.js';
import type { Db } from './db.js';
import type { Mailer } from './mailer.js';
import type { EncryptedStore } from './storage.js';

export type Deps = { cfg: Config; db: Db; store: EncryptedStore; mailer: Mailer; /** Override for tests. */ releasesDir?: string };

/** Authenticated device attached to res.locals.device by the auth middleware. */
export type AuthedDevice = {
  id: string;
  idBin: Buffer;
  workspaceId: string;
  workspaceBin: Buffer;
  name: string;
  platform: 'android' | 'web';
  viaCookie: boolean;
  userId: string;
  userBin: Buffer;
  role: 'user' | 'admin';
};

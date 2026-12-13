import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * Encrypted-at-rest file storage (SECURITY_NOTES "Storage at rest").
 *
 * Format: "SHMENC1\n" (8 bytes) | base nonce (12) | chunk size u32 BE | chunks…
 * Each chunk = AES-256-GCM ciphertext of ≤ CHUNK plaintext bytes + 16-byte tag.
 * Nonce = base nonce with the last 4 bytes XOR chunk index. AAD = chunk index (u32 BE) + final flag,
 * so reordering, truncation and extension are all detected. Chunking allows HTTP Range reads
 * without decrypting the whole file.
 */
const MAGIC = Buffer.from('SHMENC1\n');
const CHUNK = 64 * 1024;
const TAG = 16;
const HEADER = MAGIC.length + 12 + 4;

export class StorageError extends Error {}

function nonceFor(base: Buffer, index: number): Buffer {
  const n = Buffer.from(base);
  n.writeUInt32BE((n.readUInt32BE(8) ^ index) >>> 0, 8);
  return n;
}

function aad(index: number, final: boolean): Buffer {
  const a = Buffer.alloc(5);
  a.writeUInt32BE(index, 0);
  a[4] = final ? 1 : 0;
  return a;
}

export class EncryptedStore {
  constructor(
    private readonly root: string,
    private readonly key: Buffer,
  ) {
    if (key.length !== 32) {
      throw new StorageError('Storage key must be 32 bytes');
    }
  }

  /** Absolute path for a relative storage key; rejects anything escaping the root. */
  resolve(key: string): string {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(path.resolve(this.root) + path.sep)) {
      throw new StorageError('Invalid storage key');
    }
    return p;
  }

  tmpPath(name: string): string {
    return this.resolve(path.join('tmp', name));
  }

  async init(): Promise<void> {
    await mkdir(this.resolve('tmp'), { recursive: true, mode: 0o700 });
    await mkdir(this.resolve('blobs'), { recursive: true, mode: 0o700 });
  }

  /**
   * Encrypts the plaintext file `src` into storage under `key`. Writes to a temp file, fsyncs, then
   * renames, so a crash never leaves a half-written blob under the final name.
   * Returns the SHA-256 and size of the plaintext actually read.
   */
  async putFromFile(src: string, key: string): Promise<{ sha256: Buffer; size: number }> {
    const dest = this.resolve(key);
    await mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
    const tmp = `${dest}.${randomBytes(6).toString('hex')}.tmp`;
    const base = randomBytes(12);
    const hash = createHash('sha256');
    const input = await open(src, 'r');
    const output = await open(tmp, 'w', 0o600);
    let size = 0;
    try {
      const header = Buffer.alloc(HEADER);
      MAGIC.copy(header, 0);
      base.copy(header, MAGIC.length);
      header.writeUInt32BE(CHUNK, MAGIC.length + 12);
      await output.write(header);
      const total = (await input.stat()).size;
      const chunks = Math.max(1, Math.ceil(total / CHUNK));
      const buf = Buffer.alloc(CHUNK);
      for (let i = 0; i < chunks; i++) {
        const { bytesRead } = await input.read(buf, 0, CHUNK, i * CHUNK);
        const plain = buf.subarray(0, bytesRead);
        hash.update(plain);
        size += bytesRead;
        const c = createCipheriv('aes-256-gcm', this.key, nonceFor(base, i));
        c.setAAD(aad(i, i === chunks - 1));
        const enc = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
        await output.write(enc);
      }
      await output.sync();
    } catch (e) {
      await output.close().catch(() => {});
      await rm(tmp, { force: true });
      throw e;
    } finally {
      await input.close();
    }
    await output.close();
    await rename(tmp, dest);
    return { sha256: hash.digest(), size };
  }

  /** Encrypts an in-memory buffer (small items such as thumbnails). */
  async putBuffer(data: Buffer, key: string): Promise<void> {
    const tmpSrc = this.tmpPath(`${randomBytes(8).toString('hex')}.plain`);
    const fh = await open(tmpSrc, 'w', 0o600);
    try {
      await fh.write(data);
    } finally {
      await fh.close();
    }
    try {
      await this.putFromFile(tmpSrc, key);
    } finally {
      await rm(tmpSrc, { force: true });
    }
  }

  /**
   * Decrypts plaintext bytes [start, end] (inclusive) of `key`, chunk by chunk.
   * Throws StorageError if any chunk fails authentication (tampering / wrong key).
   */
  async *read(key: string, plainSize: number, start = 0, end = plainSize - 1): AsyncGenerator<Buffer> {
    if (plainSize === 0) {
      return;
    }
    const file = await open(this.resolve(key), 'r');
    try {
      const header = Buffer.alloc(HEADER);
      await file.read(header, 0, HEADER, 0);
      if (!header.subarray(0, MAGIC.length).equals(MAGIC)) {
        throw new StorageError('Not an encrypted blob');
      }
      const base = header.subarray(MAGIC.length, MAGIC.length + 12);
      const chunkSize = header.readUInt32BE(MAGIC.length + 12);
      const chunks = Math.ceil(plainSize / chunkSize);
      const first = Math.floor(start / chunkSize);
      const last = Math.floor(end / chunkSize);
      const buf = Buffer.alloc(chunkSize + TAG);
      for (let i = first; i <= last; i++) {
        const plainLen = Math.min(chunkSize, plainSize - i * chunkSize);
        const offset = HEADER + i * (chunkSize + TAG);
        const { bytesRead } = await file.read(buf, 0, plainLen + TAG, offset);
        if (bytesRead !== plainLen + TAG) {
          throw new StorageError('Blob is truncated');
        }
        const d = createDecipheriv('aes-256-gcm', this.key, nonceFor(base, i));
        d.setAAD(aad(i, i === chunks - 1));
        d.setAuthTag(buf.subarray(plainLen, plainLen + TAG));
        let plain: Buffer;
        try {
          plain = Buffer.concat([d.update(buf.subarray(0, plainLen)), d.final()]);
        } catch {
          throw new StorageError('Blob failed integrity check');
        }
        const from = i === first ? start - i * chunkSize : 0;
        const to = i === last ? end - i * chunkSize + 1 : plain.length;
        yield plain.subarray(from, to);
      }
    } finally {
      await file.close();
    }
  }

  /** Workspace ids that have a folder under blobs/ (for the orphan sweep). */
  async workspaceDirs(): Promise<string[]> {
    try {
      return (await readdir(this.resolve('blobs'), { withFileTypes: true })).filter(d => d.isDirectory()).map(d => d.name);
    } catch {
      return [];
    }
  }

  /** Deletes every file of a workspace that no longer exists in the database. */
  async removeWorkspaceDir(workspaceId: string): Promise<void> {
    if (!/^[0-9a-f-]{36}$/.test(workspaceId)) {
      throw new StorageError('Invalid workspace id');
    }
    await rm(this.resolve(path.join('blobs', workspaceId)), { recursive: true, force: true });
  }

  /** Removes a scratch file (e.g. a partial upload) by its plain name. */
  async removeTmp(name: string): Promise<void> {
    if (!/^[0-9a-f-]+\.part$/.test(name)) {
      throw new Error('invalid tmp name');
    }
    await rm(this.tmpPath(name), { force: true });
  }

  async remove(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.resolve(key));
      return true;
    } catch {
      return false;
    }
  }
}

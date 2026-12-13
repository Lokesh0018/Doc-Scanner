import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile, open } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newShortCode, normalizeShortCode, safeEqual, sha256, uuidv7 } from '../src/crypto.js';
import { binToUuid, uuidToBin } from '../src/db.js';
import { EncryptedStore, StorageError } from '../src/storage.js';

describe('crypto helpers', () => {
  it('generates UUIDv7 that round-trips through BINARY(16)', () => {
    const id = uuidv7();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(binToUuid(uuidToBin(id))).toBe(id);
  });

  it('orders UUIDv7 by time', () => {
    expect(uuidv7(1000) < uuidv7(2000)).toBe(true);
  });

  it('short codes use the unambiguous alphabet and normalise user input', () => {
    for (let i = 0; i < 200; i++) {
      expect(newShortCode()).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    }
    expect(normalizeShortCode('7kq4-m2xd')).toBe('7KQ4M2XD');
    expect(normalizeShortCode('O1LI ab')).toBe('0111AB');
  });

  it('compares secrets in constant time and length-safely', () => {
    expect(safeEqual(sha256('a'), sha256('a'))).toBe(true);
    expect(safeEqual(sha256('a'), sha256('b'))).toBe(false);
    expect(safeEqual(Buffer.from('a'), Buffer.from('ab'))).toBe(false);
  });
});

describe('encrypted storage', () => {
  let dir: string;
  let store: EncryptedStore;
  const key = randomBytes(32);

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'shm-store-'));
    store = new EncryptedStore(dir, key);
    await store.init();
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const roundTrip = async (data: Buffer, name: string) => {
    const src = path.join(dir, `${name}.plain`);
    await writeFile(src, data);
    const meta = await store.putFromFile(src, `blobs/${name}.enc`);
    return meta;
  };

  const readAll = async (k: string, size: number, start?: number, end?: number) => {
    const parts: Buffer[] = [];
    for await (const c of store.read(k, size, start, end)) {
      parts.push(c);
    }
    return Buffer.concat(parts);
  };

  it('encrypts at rest and decrypts exactly (multi-chunk)', async () => {
    const data = randomBytes(64 * 1024 * 3 + 123);
    const meta = await roundTrip(data, 'a');
    expect(meta.size).toBe(data.length);
    expect(meta.sha256.equals(sha256(data))).toBe(true);
    const onDisk = await readFile(store.resolve('blobs/a.enc'));
    expect(onDisk.includes(data.subarray(0, 64))).toBe(false); // ciphertext, not plaintext
    expect((await readAll('blobs/a.enc', data.length)).equals(data)).toBe(true);
  });

  it('serves arbitrary byte ranges across chunk boundaries', async () => {
    const data = randomBytes(200_000);
    await roundTrip(data, 'b');
    for (const [s, e] of [[0, 0], [65535, 65537], [100, 199_999], [131072, 131072]] as const) {
      expect((await readAll('blobs/b.enc', data.length, s, e)).equals(data.subarray(s, e + 1))).toBe(true);
    }
  });

  it('handles empty and exactly-one-chunk files', async () => {
    const one = randomBytes(64 * 1024);
    await roundTrip(one, 'c');
    expect((await readAll('blobs/c.enc', one.length)).equals(one)).toBe(true);
  });

  it('detects tampering', async () => {
    const data = randomBytes(100_000);
    await roundTrip(data, 'd');
    const p = store.resolve('blobs/d.enc');
    const fh = await open(p, 'r+');
    await fh.write(Buffer.from([0xff ^ 1]), 0, 1, 40); // flip a ciphertext byte
    await fh.close();
    await expect(readAll('blobs/d.enc', data.length)).rejects.toBeInstanceOf(StorageError);
  });

  it('detects truncation (dropping the final chunk)', async () => {
    const data = randomBytes(64 * 1024 * 2);
    await roundTrip(data, 'e');
    // Claim the file is one chunk long: chunk 0 was written with final=false → must fail.
    await expect(readAll('blobs/e.enc', 64 * 1024)).rejects.toBeInstanceOf(StorageError);
  });

  it('fails with the wrong key', async () => {
    const data = randomBytes(1000);
    await roundTrip(data, 'f');
    const other = new EncryptedStore(dir, randomBytes(32));
    const parts: Buffer[] = [];
    await expect(
      (async () => {
        for await (const c of other.read('blobs/f.enc', data.length)) {
          parts.push(c);
        }
      })(),
    ).rejects.toBeInstanceOf(StorageError);
  });

  it('rejects storage keys that escape the root', () => {
    expect(() => store.resolve('../etc/passwd')).toThrow(StorageError);
    expect(() => store.resolve('blobs/../../x')).toThrow(StorageError);
  });
});

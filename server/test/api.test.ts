/**
 * End-to-end API tests against a REAL MySQL/MariaDB test database (TEST_DATABASE_URL).
 * The schema is dropped and re-created for every run — never point this at real data.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../src/app.js';
import type { Config } from '../src/config.js';
import { uuidv7 } from '../src/crypto.js';
import { createPool, type Db } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { EncryptedStore } from '../src/storage.js';
import { runHousekeeping } from '../src/housekeeping.js';
import { readdir } from 'node:fs/promises';

const DB_URL = process.env.TEST_DATABASE_URL;
const SETUP_KEY = 'test-setup-key-0123456789abcdef';

describe.skipIf(!DB_URL)('API (integration, real database)', () => {
  let db: Db;
  let app: Express;
  let dir: string;
  let android: string; // bootstrap device token
  let androidId: string;
  let store: EncryptedStore;
  const mail: { to: string; subject: string; text: string }[] = [];
  const ADMIN = { name: 'Asha Admin', email: 'admin@example.test', password: 'correct-horse-42' };

  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  const fakePdf = (bytes: number) => {
    const head = Buffer.from('%PDF-1.4\n');
    const tail = Buffer.from('\n%%EOF\n');
    return Buffer.concat([head, randomBytes(bytes - head.length - tail.length), tail]);
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'shm-api-'));
    db = createPool({ DATABASE_URL: DB_URL }, { connectionLimit: 4 });
    const [tables] = await db.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()");
    await db.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const { t } of tables as { t: string }[]) {
      await db.query(`DROP TABLE \`${t}\``);
    }
    await db.query('SET FOREIGN_KEY_CHECKS = 1');
    await migrate(db);
    const cfg = {
      NODE_ENV: 'test',
      PORT: 0,
      PUBLIC_URL: 'https://docs.example.test',
      TRUST_PROXY: false,
      DATABASE_URL: DB_URL,
      STORAGE_DIR: dir,
      STORAGE_KEY: randomBytes(32).toString('base64'),
      SETUP_KEY_HASH: createHash('sha256').update(SETUP_KEY).digest('hex'),
      AUDIT_SALT: 'test-audit-salt-0123456789',
      STORAGE_QUOTA_BYTES: 200 * 1024 * 1024,
      DEFAULT_USER_QUOTA_BYTES: 200 * 1024 * 1024,
      MAX_FILE_BYTES: 50 * 1024 * 1024,
      isProd: false,
    } as unknown as Config;
    cfg.storageKey = Buffer.from(cfg.STORAGE_KEY, 'base64');
    store = new EncryptedStore(dir, cfg.storageKey);
    await store.init();
    app = createApp({ cfg, db, store, mailer: { enabled: true, send: async m => void mail.push(m) } });
  });

  afterAll(async () => {
    await db?.end();
    await rm(dir, { recursive: true, force: true });
  });

  // ---------- bootstrap ----------

  it('reports health', async () => {
    const r = await request(app).get('/api/health');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'ok', db: 'ok', storage: 'ok' });
  });

  it('creates the first administrator with the setup key, exactly once', async () => {
    expect((await request(app).get('/api/auth/status')).body).toEqual({ hasAdmin: false, passwordResetByEmail: true });
    const bad = await request(app).post('/api/auth/setup').send({ setupKey: 'wrong-key-wrong-key-123', ...ADMIN, deviceName: 'Pixel', platform: 'android' });
    expect(bad.status).toBe(401);
    const weak = await request(app).post('/api/auth/setup').send({ setupKey: SETUP_KEY, ...ADMIN, password: 'short', deviceName: 'Pixel', platform: 'android' });
    expect(weak.status).toBe(400);
    const ok = await request(app).post('/api/auth/setup').send({ setupKey: SETUP_KEY, ...ADMIN, email: ' Admin@Example.TEST ', deviceName: 'Pixel', platform: 'android' });
    expect(ok.status).toBe(201);
    expect(ok.body.deviceToken).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(ok.body.user).toMatchObject({ email: ADMIN.email, role: 'admin', status: 'approved' });
    android = ok.body.deviceToken;
    androidId = ok.body.device.id;
    const again = await request(app).post('/api/auth/setup').send({ setupKey: SETUP_KEY, ...ADMIN, email: 'x@example.test', deviceName: 'X', platform: 'android' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_BOOTSTRAPPED');
    expect((await request(app).get('/api/bootstrap/status')).body).toEqual({ bootstrapped: true });
  });

  it('stores passwords only as scrypt hashes', async () => {
    const [rows] = await db.query('SELECT password_hash FROM users');
    for (const r of rows as { password_hash: string }[]) {
      expect(r.password_hash).toMatch(/^scrypt\$32768\$8\$1\$/);
      expect(r.password_hash).not.toContain(ADMIN.password);
    }
  });

  it('never stores tokens in plaintext', async () => {
    const [rows] = await db.query('SELECT token_hash, token_prefix FROM paired_devices');
    for (const r of rows as { token_hash: Buffer }[]) {
      expect(r.token_hash.length).toBe(32);
      expect(r.token_hash.toString('utf8')).not.toContain(android);
    }
  });

  it('rejects missing and unknown tokens', async () => {
    expect((await request(app).get('/api/workspace')).status).toBe(401);
    expect((await request(app).get('/api/workspace').set(bearer('x'.repeat(43)))).status).toBe(401);
    expect((await request(app).get('/api/workspace').set(bearer(android))).status).toBe(200);
  });

  // ---------- pairing ----------

  let webCookie = '';
  let webId = '';

  it('pairs a browser by QR secret: cookie only, single use', async () => {
    const s = await request(app).post('/api/pairing').set(bearer(android));
    expect(s.status).toBe(201);
    expect(s.body.shortCode).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(s.body.qrPayload).toContain('shmdoc://pair');
    const ex = await request(app)
      .post('/api/pairing/exchange')
      .send({ sessionId: s.body.sessionId, secret: s.body.secret, deviceName: 'Laptop', platform: 'web' });
    expect(ex.status).toBe(201);
    expect(ex.body.deviceToken).toBeUndefined(); // web never sees the token
    const cookie = String(ex.headers['set-cookie']);
    expect(cookie).toMatch(/shm_dt=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    webCookie = cookie.split(';')[0]!;
    webId = ex.body.device.id;
    const status = await request(app).get(`/api/pairing/${s.body.sessionId}`).set(bearer(android));
    expect(status.body).toMatchObject({ status: 'consumed', device: { name: 'Laptop' } });
    const reuse = await request(app)
      .post('/api/pairing/exchange')
      .send({ sessionId: s.body.sessionId, secret: s.body.secret, deviceName: 'Evil', platform: 'android' });
    expect(reuse.status).toBe(410);
  });

  it('pairs by short code with sloppy input', async () => {
    const s = await request(app).post('/api/pairing').set(bearer(android));
    const ex = await request(app)
      .post('/api/pairing/exchange')
      .send({ shortCode: ` ${String(s.body.shortCode).toLowerCase()} `, deviceName: 'Tablet', platform: 'android' });
    expect(ex.status).toBe(201);
    expect(ex.body.deviceToken).toBeTruthy();
  });

  it('locks a session after 5 wrong secrets', async () => {
    const s = await request(app).post('/api/pairing').set(bearer(android));
    for (let i = 0; i < 5; i++) {
      const r = await request(app)
        .post('/api/pairing/exchange')
        .send({ sessionId: s.body.sessionId, secret: 'wrong-secret-xx', deviceName: 'x', platform: 'android' });
      expect(r.status).toBe(401);
    }
    const right = await request(app)
      .post('/api/pairing/exchange')
      .send({ sessionId: s.body.sessionId, secret: s.body.secret, deviceName: 'x', platform: 'android' });
    expect(right.status).toBe(410);
  });

  it('rejects expired pairing codes', async () => {
    const s = await request(app).post('/api/pairing').set(bearer(android));
    await db.query('UPDATE pairing_sessions SET expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 MINUTE)');
    const r = await request(app).post('/api/pairing/exchange').send({ shortCode: s.body.shortCode, deviceName: 'x', platform: 'android' });
    expect(r.status).toBe(410);
  });

  it('blocks cookie-authenticated writes without the CSRF header or with a foreign Origin', async () => {
    const noHeader = await request(app).patch('/api/workspace').set('Cookie', webCookie).send({ name: 'X' });
    expect(noHeader.status).toBe(403);
    const foreign = await request(app)
      .patch('/api/workspace')
      .set('Cookie', webCookie)
      .set('X-SHM-Client', 'web')
      .set('Origin', 'https://evil.example')
      .send({ name: 'X' });
    expect(foreign.status).toBe(403);
    const ok = await request(app)
      .patch('/api/workspace')
      .set('Cookie', webCookie)
      .set('X-SHM-Client', 'web')
      .set('Origin', 'https://docs.example.test')
      .send({ name: 'My Documents' });
    expect(ok.status).toBe(200);
  });

  // ---------- documents, uploads, sync ----------

  const pdf = fakePdf(5 * 1024 * 1024 + 321); // 2 chunks of 4 MB max
  const docId = uuidv7();
  const verId = uuidv7();

  it('uploads resumably, verifies, encrypts and commits only at the end', async () => {
    const create = await request(app)
      .post('/api/documents')
      .set(bearer(android))
      .send({ id: docId, title: 'Lease agreement', kind: 'pdf', version: { id: verId, mimeType: 'application/pdf', byteSize: pdf.length, sha256: sha(pdf), pageCount: 3 } });
    expect(create.status).toBe(201);
    const chunk = create.body.upload.chunkSize as number;

    // Idempotent retry of the create.
    const retry = await request(app)
      .post('/api/documents')
      .set(bearer(android))
      .send({ id: docId, title: 'Lease agreement', kind: 'pdf', version: { id: verId, mimeType: 'application/pdf', byteSize: pdf.length, sha256: sha(pdf) } });
    expect(retry.status).toBe(200);

    const url = `/api/documents/${docId}/versions/${verId}/content`;
    const first = await request(app)
      .put(url)
      .set(bearer(android))
      .set('Content-Type', 'application/octet-stream')
      .set('Content-Range', `bytes 0-${chunk - 1}/${pdf.length}`)
      .send(pdf.subarray(0, chunk));
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ status: 'uploading', offset: chunk });

    // Not visible as synced before commit.
    const mid = await request(app).get(`/api/documents/${docId}`).set(bearer(android));
    expect(mid.body.document.current).toBeNull();

    // Wrong offset is refused with the server's offset.
    const wrong = await request(app)
      .put(url)
      .set(bearer(android))
      .set('Content-Type', 'application/octet-stream')
      .set('Content-Range', `bytes 0-9/${pdf.length}`)
      .send(pdf.subarray(0, 10));
    expect(wrong.status).toBe(409);
    expect(wrong.body.error.offset).toBe(chunk);

    const head = await request(app).head(url).set(bearer(android));
    expect(head.headers['upload-offset']).toBe(String(chunk));

    const last = await request(app)
      .put(url)
      .set(bearer(android))
      .set('Content-Type', 'application/octet-stream')
      .set('Content-Range', `bytes ${chunk}-${pdf.length - 1}/${pdf.length}`)
      .send(pdf.subarray(chunk));
    expect(last.status).toBe(200);
    expect(last.body.status).toBe('committed');
    expect(last.body.document.current.sha256).toBe(sha(pdf));
  });

  it('downloads the exact bytes, and byte ranges', async () => {
    const full = await request(app)
      .get(`/api/documents/${docId}/download`)
      .set(bearer(android))
      .buffer(true)
      .parse((res, cb) => {
        const parts: Buffer[] = [];
        res.on('data', (c: Buffer) => parts.push(c));
        res.on('end', () => cb(null, Buffer.concat(parts)));
      });
    expect(full.status).toBe(200);
    expect(sha(full.body as Buffer)).toBe(sha(pdf));
    expect(full.headers.etag).toBe(`"${sha(pdf)}"`);
    expect(full.headers['cache-control']).toContain('no-store');

    const part = await request(app)
      .get(`/api/documents/${docId}/download`)
      .set(bearer(android))
      .set('Range', 'bytes=100-199')
      .buffer(true)
      .parse((res, cb) => {
        const parts: Buffer[] = [];
        res.on('data', (c: Buffer) => parts.push(c));
        res.on('end', () => cb(null, Buffer.concat(parts)));
      });
    expect(part.status).toBe(206);
    expect((part.body as Buffer).equals(pdf.subarray(100, 200))).toBe(true);
  });

  it('stores ciphertext on disk, never plaintext', async () => {
    const [rows] = await db.query("SELECT storage_key FROM document_versions WHERE status = 'committed'");
    const key = (rows as { storage_key: string }[])[0]!.storage_key;
    const { readFile } = await import('node:fs/promises');
    const onDisk = await readFile(path.join(dir, key));
    expect(onDisk.includes(pdf.subarray(0, 64))).toBe(false);
  });

  it('rejects a corrupted upload (checksum mismatch) and commits nothing', async () => {
    const id = uuidv7();
    const vid = uuidv7();
    const good = fakePdf(2000);
    await request(app)
      .post('/api/documents')
      .set(bearer(android))
      .send({ id, title: 'Broken', kind: 'pdf', version: { id: vid, mimeType: 'application/pdf', byteSize: good.length, sha256: sha(good) } });
    const tampered = Buffer.from(good);
    tampered[500] ^= 0xff;
    const r = await request(app)
      .put(`/api/documents/${id}/versions/${vid}/content`)
      .set(bearer(android))
      .set('Content-Type', 'application/octet-stream')
      .set('Content-Range', `bytes 0-${good.length - 1}/${good.length}`)
      .send(tampered);
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('CHECKSUM_MISMATCH');
    const d = await request(app).get(`/api/documents/${id}`).set(bearer(android));
    expect(d.body.document.current).toBeNull();
    expect(d.body.versions[0].status).toBe('failed');
  });

  it('rejects content that does not match its declared type', async () => {
    const id = uuidv7();
    const vid = uuidv7();
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(500)]);
    await request(app)
      .post('/api/documents')
      .set(bearer(android))
      .send({ id, title: 'Fake', kind: 'pdf', version: { id: vid, mimeType: 'application/pdf', byteSize: png.length, sha256: sha(png) } });
    const r = await request(app)
      .put(`/api/documents/${id}/versions/${vid}/content`)
      .set(bearer(android))
      .set('Content-Type', 'application/octet-stream')
      .set('Content-Range', `bytes 0-${png.length - 1}/${png.length}`)
      .send(png);
    expect(r.status).toBe(415);
  });

  it('enforces the storage quota before accepting bytes', async () => {
    await db.query('UPDATE workspaces SET storage_quota = storage_used + 1000');
    const big = fakePdf(5000);
    const r = await request(app)
      .post('/api/documents')
      .set(bearer(android))
      .send({ id: uuidv7(), title: 'Too big', kind: 'pdf', version: { id: uuidv7(), mimeType: 'application/pdf', byteSize: big.length, sha256: sha(big) } });
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe('QUOTA_EXCEEDED');
    await db.query('UPDATE workspaces SET storage_quota = 209715200');
  });

  it('never silently overwrites: stale renames get 409 with the current state', async () => {
    const d = await request(app).get(`/api/documents/${docId}`).set(bearer(android));
    const rev = d.body.document.revision as number;
    const ok = await request(app).patch(`/api/documents/${docId}`).set(bearer(android)).set('If-Match', String(rev)).send({ title: 'Lease 2026' });
    expect(ok.status).toBe(200);
    const stale = await request(app).patch(`/api/documents/${docId}`).set(bearer(android)).set('If-Match', String(rev)).send({ title: 'Older edit' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.document.title).toBe('Lease 2026');
    const noPre = await request(app).patch(`/api/documents/${docId}`).set(bearer(android)).send({ title: 'x' });
    expect(noPre.status).toBe(428);
  });

  it('propagates changes through the sync feed in order', async () => {
    const r = await request(app).get('/api/sync/changes?cursor=0').set(bearer(android));
    expect(r.status).toBe(200);
    const types = (r.body.events as { type: string; documentId: string }[]).filter(e => e.documentId === docId).map(e => e.type);
    expect(types).toEqual(['created', 'renamed']);
    expect(r.body.documents[docId].title).toBe('Lease 2026');
    const after = await request(app).get(`/api/sync/changes?cursor=${r.body.nextCursor}`).set(bearer(android));
    expect(after.body.events).toEqual([]);
  });

  it('stars and unstars a document without If-Match, idempotently, and syncs it', async () => {
    const before = await request(app).get(`/api/documents/${docId}`).set(bearer(android));
    expect(before.body.document.favorite).toBe(false);
    const rev = before.body.document.revision as number;
    const feed0 = await request(app).get('/api/sync/changes?cursor=0&limit=500').set(bearer(android));
    const cursor = feed0.body.nextCursor as number;

    const star = await request(app).put(`/api/documents/${docId}/favorite`).set(bearer(android)).send({ favorite: true });
    expect(star.status).toBe(200);
    expect(star.body.document.favorite).toBe(true);
    expect(star.body.document.revision).toBe(rev + 1);
    expect(star.body.document.title).toBe('Lease 2026');

    // Same value again: no revision bump, no extra event.
    const again = await request(app).put(`/api/documents/${docId}/favorite`).set(bearer(android)).send({ favorite: true });
    expect(again.status).toBe(200);
    expect(again.body.document.revision).toBe(rev + 1);

    const feed = await request(app).get(`/api/sync/changes?cursor=${cursor}`).set(bearer(android));
    const evts = (feed.body.events as { type: string; documentId: string; revision: number }[]).filter(e => e.documentId === docId);
    expect(evts.map(e => e.type)).toEqual(['updated']);
    expect(evts[0]!.revision).toBe(rev + 1);
    expect(feed.body.documents[docId].favorite).toBe(true);

    const favs = await request(app).get('/api/documents?favorite=1').set(bearer(android));
    expect((favs.body.items as { id: string; favorite: boolean }[]).map(i => i.id)).toEqual([docId]);
    const notFavs = await request(app).get('/api/documents?favorite=0').set(bearer(android));
    expect((notFavs.body.items as { id: string }[]).some(i => i.id === docId)).toBe(false);

    const bad = await request(app).put(`/api/documents/${docId}/favorite`).set(bearer(android)).send({ favorite: 'yes' });
    expect(bad.status).toBe(400);

    const unstar = await request(app).put(`/api/documents/${docId}/favorite`).set(bearer(android)).send({ favorite: false });
    expect(unstar.body.document.favorite).toBe(false);
    expect(unstar.body.document.revision).toBe(rev + 2);
    const favs2 = await request(app).get('/api/documents?favorite=1').set(bearer(android));
    expect(favs2.body.items).toEqual([]);
    const feed2 = await request(app).get(`/api/sync/changes?cursor=${cursor}`).set(bearer(android));
    expect((feed2.body.events as { type: string; documentId: string }[]).filter(e => e.documentId === docId).map(e => e.type)).toEqual(['updated', 'updated']);
    expect(feed2.body.documents[docId].favorite).toBe(false);

    expect((await request(app).put(`/api/documents/${uuidv7()}/favorite`).set(bearer(android)).send({ favorite: true })).status).toBe(404);
  });

  it('soft-deletes with If-Match, hides from the list, and restores', async () => {
    const d = await request(app).get(`/api/documents/${docId}`).set(bearer(android));
    const del = await request(app).delete(`/api/documents/${docId}`).set(bearer(android)).set('If-Match', String(d.body.document.revision));
    expect(del.status).toBe(204);
    const list = await request(app).get('/api/documents').set(bearer(android));
    expect((list.body.items as { id: string }[]).some(i => i.id === docId)).toBe(false);
    const trash = await request(app).get('/api/documents?deleted=1').set(bearer(android));
    expect((trash.body.items as { id: string }[]).some(i => i.id === docId)).toBe(true);
    const res = await request(app).post(`/api/documents/${docId}/restore`).set(bearer(android));
    expect(res.body.document.deletedAt).toBeNull();
  });

  it('purges documents deleted more than 30 days ago, frees quota, and blocks restore', async () => {
    const id = uuidv7();
    const vid = uuidv7();
    const file = fakePdf(5000);
    await request(app).post('/api/documents').set(bearer(android))
      .send({ id, title: 'Old receipt', kind: 'pdf', version: { id: vid, mimeType: 'application/pdf', byteSize: file.length, sha256: sha(file) } });
    const up = await request(app).put(`/api/documents/${id}/versions/${vid}/content`).set(bearer(android))
      .set('Content-Type', 'application/octet-stream').set('Content-Range', `bytes 0-${file.length - 1}/${file.length}`).send(file);
    expect(up.body.status).toBe('committed');
    const before = await request(app).get('/api/workspace').set(bearer(android));
    const blobs = async () => (await readdir(dir, { recursive: true })).filter(f => String(f).includes(id) && String(f).endsWith('.enc')).length;
    expect(await blobs()).toBeGreaterThan(0);

    const d = await request(app).get(`/api/documents/${id}`).set(bearer(android));
    await request(app).delete(`/api/documents/${id}`).set(bearer(android)).set('If-Match', String(d.body.document.revision));
    // Not yet due: nothing happens.
    expect((await runHousekeeping(db, store)).purgedDocuments).toBe(0);

    await db.query('UPDATE documents SET deleted_at = CURRENT_TIMESTAMP(3) - INTERVAL 31 DAY WHERE id = UNHEX(REPLACE(?, "-", ""))', [id]);
    const r = await runHousekeeping(db, store);
    expect(r.purgedDocuments).toBe(1);
    expect(r.freedBytes).toBe(file.length);
    expect(await blobs()).toBe(0);
    const after = await request(app).get('/api/workspace').set(bearer(android));
    expect(after.body.storageUsed).toBe(before.body.storageUsed - file.length);

    const restore = await request(app).post(`/api/documents/${id}/restore`).set(bearer(android));
    expect(restore.status).toBe(410);
    const trash = await request(app).get('/api/documents?deleted=1').set(bearer(android));
    expect((trash.body.items as { id: string }[]).some(i => i.id === id)).toBe(false);
    const feed = await request(app).get('/api/sync/changes?cursor=0&limit=500').set(bearer(android));
    expect((feed.body.events as { type: string; documentId: string }[]).some(e => e.documentId === id && e.type === 'purged')).toBe(true);
    // Idempotent.
    expect((await runHousekeeping(db, store)).purgedDocuments).toBe(0);
  });

  it('deletes forever from Recently deleted, and empties it', async () => {
    const make = async (title: string) => {
      const id = uuidv7();
      const vid = uuidv7();
      const file = fakePdf(3000);
      await request(app).post('/api/documents').set(bearer(android))
        .send({ id, title, kind: 'pdf', version: { id: vid, mimeType: 'application/pdf', byteSize: file.length, sha256: sha(file) } });
      await request(app).put(`/api/documents/${id}/versions/${vid}/content`).set(bearer(android))
        .set('Content-Type', 'application/octet-stream').set('Content-Range', `bytes 0-${file.length - 1}/${file.length}`).send(file);
      return { id, size: file.length };
    };
    const blobs = async (id: string) => (await readdir(dir, { recursive: true })).filter(f => String(f).includes(id) && String(f).endsWith('.enc')).length;
    const a = await make('Trash A');
    const b = await make('Trash B');
    // Not deleted yet: refused.
    const early = await request(app).delete(`/api/documents/${a.id}/permanent`).set(bearer(android));
    expect(early.status).toBe(409);
    for (const d of [a, b]) {
      const cur = await request(app).get(`/api/documents/${d.id}`).set(bearer(android));
      await request(app).delete(`/api/documents/${d.id}`).set(bearer(android)).set('If-Match', String(cur.body.document.revision));
    }
    const before = (await request(app).get('/api/workspace').set(bearer(android))).body.storageUsed;
    const del = await request(app).delete(`/api/documents/${a.id}/permanent`).set(bearer(android));
    expect(del.status).toBe(204);
    expect(await blobs(a.id)).toBe(0);
    const trash = await request(app).get('/api/documents?deleted=1').set(bearer(android));
    expect((trash.body.items as { id: string }[]).some(i => i.id === a.id)).toBe(false);
    expect((trash.body.items as { id: string }[]).some(i => i.id === b.id)).toBe(true);
    expect((await request(app).post(`/api/documents/${a.id}/restore`).set(bearer(android))).status).toBe(410);
    const empty = await request(app).post('/api/documents/purge-deleted').set(bearer(android));
    expect(empty.status).toBe(200);
    expect(empty.body.purged).toBeGreaterThanOrEqual(1);
    expect(await blobs(b.id)).toBe(0);
    const after = (await request(app).get('/api/workspace').set(bearer(android))).body.storageUsed;
    expect(after).toBeLessThanOrEqual(before - a.size - b.size);
    const trash2 = await request(app).get('/api/documents?deleted=1').set(bearer(android));
    expect(trash2.body.items).toEqual([]);
  });

  it('abandons stalled uploads and removes their partial file', async () => {
    const id = uuidv7();
    const vid = uuidv7();
    const file = fakePdf(6 * 1024 * 1024);
    const c = await request(app).post('/api/documents').set(bearer(android))
      .send({ id, title: 'Stalled', kind: 'pdf', version: { id: vid, mimeType: 'application/pdf', byteSize: file.length, sha256: sha(file) } });
    const chunk = c.body.upload.chunkSize as number;
    await request(app).put(`/api/documents/${id}/versions/${vid}/content`).set(bearer(android))
      .set('Content-Type', 'application/octet-stream').set('Content-Range', `bytes 0-${chunk - 1}/${file.length}`).send(file.subarray(0, chunk));
    const parts = async () => (await readdir(dir, { recursive: true })).filter(f => String(f).endsWith(`${vid}.part`)).length;
    expect(await parts()).toBe(1);
    await db.query('UPDATE document_versions SET updated_at = CURRENT_TIMESTAMP(3) - INTERVAL 8 DAY WHERE id = UNHEX(REPLACE(?, "-", ""))', [vid]);
    expect((await runHousekeeping(db, store)).abandonedUploads).toBe(1);
    expect(await parts()).toBe(0);
    const resume = await request(app).put(`/api/documents/${id}/versions/${vid}/content`).set(bearer(android))
      .set('Content-Type', 'application/octet-stream').set('Content-Range', `bytes ${chunk}-${chunk}/${file.length}`).send(file.subarray(chunk, chunk + 1));
    expect(resume.status).toBe(409);

    // What the phone does next: the create retry reports the closed version, so it starts a new one.
    const retry = await request(app).post('/api/documents').set(bearer(android))
      .send({ id, title: 'Stalled', kind: 'pdf', version: { id: vid, mimeType: 'application/pdf', byteSize: file.length, sha256: sha(file) } });
    expect(retry.body.version.status).toBe('failed');
    const vid2 = uuidv7();
    const nv = await request(app).post(`/api/documents/${id}/versions`).set(bearer(android)).set('If-Match', String(retry.body.document.revision))
      .send({ id: vid2, mimeType: 'application/pdf', byteSize: file.length, sha256: sha(file) });
    expect(nv.status).toBe(201);
    for (let off = 0; off < file.length; off += chunk) {
      const end = Math.min(off + chunk, file.length) - 1;
      const put = await request(app).put(`/api/documents/${id}/versions/${vid2}/content`).set(bearer(android))
        .set('Content-Type', 'application/octet-stream').set('Content-Range', `bytes ${off}-${end}/${file.length}`).send(file.subarray(off, end + 1));
      expect(put.status).toBe(200);
    }
    const done = await request(app).get(`/api/documents/${id}`).set(bearer(android));
    expect(done.body.document.current.sha256).toBe(sha(file));
  });

  it('returns 404 for unknown ids (no existence leaks)', async () => {
    expect((await request(app).get(`/api/documents/${uuidv7()}`).set(bearer(android))).status).toBe(404);
    expect((await request(app).get('/api/documents/not-a-uuid').set(bearer(android))).status).toBe(404);
  });

  // ---------- devices ----------

  it('revokes a device immediately, and a user can sign out their own device', async () => {
    const list = await request(app).get('/api/devices').set(bearer(android));
    expect((list.body as { id: string }[]).some(d => d.id === webId)).toBe(true);
    const rev = await request(app).delete(`/api/devices/${webId}`).set(bearer(android));
    expect(rev.status).toBe(204);
    const after = await request(app).get('/api/workspace').set('Cookie', webCookie);
    expect(after.status).toBe(401);
    expect(after.body.error.code).toBe('DEVICE_REVOKED');

    // Revoke everything except the bootstrap device, then try to revoke it too.
    const all = await request(app).get('/api/devices').set(bearer(android));
    for (const d of all.body as { id: string; revokedAt: string | null }[]) {
      if (!d.revokedAt && d.id !== androidId) {
        await request(app).delete(`/api/devices/${d.id}`).set(bearer(android));
      }
    }
    // Signing in again gives a fresh session; signing out ends it.
    const again = await request(app).post('/api/auth/login').send({ email: ADMIN.email, password: ADMIN.password, deviceName: 'Pixel', platform: 'android' });
    expect(again.status).toBe(201);
    const out = await request(app).post('/api/auth/logout').set(bearer(again.body.deviceToken));
    expect(out.status).toBe(204);
    expect((await request(app).get('/api/me').set(bearer(again.body.deviceToken))).status).toBe(401);
  });


  // ---------- accounts ----------

  const USER = { name: 'Ravi', email: 'ravi@example.test', password: 'scanner-2026' };
  const login = (email: string, password: string, platform: 'android' | 'web' = 'android') =>
    request(app).post('/api/auth/login').send({ email, password, deviceName: 'Phone', platform });

  it('registers a user as pending; they cannot sign in until approved', async () => {
    const reg = await request(app).post('/api/auth/register').send(USER);
    expect(reg.status).toBe(202);
    // Same answer for a duplicate (no enumeration), and the original password still applies.
    const dupe = await request(app).post('/api/auth/register').send({ ...USER, password: 'other-pass-99' });
    expect(dupe.status).toBe(202);
    const wrong = await login(USER.email, 'nope-nope-1');
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    const unknown = await login('nobody@example.test', USER.password);
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');
    const pending = await login(USER.email, USER.password);
    expect(pending.status).toBe(403);
    expect(pending.body.error.code).toBe('ACCOUNT_PENDING');
  });

  let adminTok = '';
  let userId = '';
  let userTok = '';

  it('lets only admins list and approve users, with a per-user quota', async () => {
    adminTok = (await login(ADMIN.email, ADMIN.password)).body.deviceToken;
    const asUserForbidden = await request(app).get('/api/admin/users');
    expect(asUserForbidden.status).toBe(401);
    const list = await request(app).get('/api/admin/users?status=pending').set(bearer(adminTok));
    expect(list.status).toBe(200);
    const pending = (list.body as { id: string; email: string; status: string }[]).find(u => u.email === USER.email)!;
    expect(pending.status).toBe('pending');
    userId = pending.id;
    const ok = await request(app).post(`/api/admin/users/${userId}/approve`).set(bearer(adminTok)).send({ storageQuota: 100 * 1024 * 1024 });
    expect(ok.status).toBe(200);
    expect(mail.some(m => m.to === USER.email && /approved/i.test(m.text))).toBe(true);

    const signedIn = await login(USER.email, USER.password);
    expect(signedIn.status).toBe(201);
    userTok = signedIn.body.deviceToken;
    expect(signedIn.body.workspace.storageQuota).toBe(100 * 1024 * 1024);
    const notAdmin = await request(app).get('/api/admin/users').set(bearer(userTok));
    expect(notAdmin.status).toBe(403);
  });

  it('keeps each user’s documents private to their own workspace', async () => {
    const mine = await request(app).get('/api/documents').set(bearer(userTok));
    expect(mine.body.items).toEqual([]);
    const adminDocs = await request(app).get('/api/documents').set(bearer(adminTok));
    const someAdminDoc = (adminDocs.body.items as { id: string }[])[0];
    if (someAdminDoc) {
      expect((await request(app).get(`/api/documents/${someAdminDoc.id}`).set(bearer(userTok))).status).toBe(404);
    }
    // Stars are private too: another workspace's id is a 404, and nothing changes.
    if (someAdminDoc) {
      const star = await request(app).put(`/api/documents/${someAdminDoc.id}/favorite`).set(bearer(userTok)).send({ favorite: true });
      expect(star.status).toBe(404);
      const still = await request(app).get(`/api/documents/${someAdminDoc.id}`).set(bearer(adminTok));
      expect(still.body.document.favorite).toBe(false);
    }
    // Same login on web shares the same workspace.
    const web = await login(USER.email, USER.password, 'web');
    expect(web.body.deviceToken).toBeUndefined();
    expect(web.body.workspace.id).toBe((await request(app).get('/api/me').set(bearer(userTok))).body.workspace.id);
  });

  it('resets a forgotten password with a one-time emailed code', async () => {
    mail.length = 0;
    const f = await request(app).post('/api/auth/forgot').send({ email: USER.email });
    expect(f.status).toBe(202);
    const sent = mail.find(m => m.to === USER.email)!;
    const code = /\b(\d{6})\b/.exec(sent.subject)![1]!;
    const unknown = await request(app).post('/api/auth/forgot').send({ email: 'nobody@example.test' });
    expect(unknown.status).toBe(202);
    expect(mail.filter(m => m.to === 'nobody@example.test')).toHaveLength(0);

    const wrong = await request(app).post('/api/auth/reset').send({ email: USER.email, code: code === '000000' ? '111111' : '000000', password: 'new-pass-2027' });
    expect(wrong.body.error.code).toBe('INVALID_CODE');
    const ok = await request(app).post('/api/auth/reset').send({ email: USER.email, code, password: 'new-pass-2027' });
    expect(ok.status).toBe(200);
    // Single use, old sessions signed out, old password gone.
    expect((await request(app).post('/api/auth/reset').send({ email: USER.email, code, password: 'another-1-pass' })).status).toBe(400);
    expect((await request(app).get('/api/me').set(bearer(userTok))).status).toBe(401);
    expect((await login(USER.email, USER.password)).status).toBe(401);
    userTok = (await login(USER.email, 'new-pass-2027')).body.deviceToken;
    expect(userTok).toBeTruthy();
  });

  it('locks the code after 5 wrong attempts', async () => {
    mail.length = 0;
    await request(app).post('/api/auth/forgot').send({ email: USER.email });
    const code = /\b(\d{6})\b/.exec(mail[0]!.subject)![1]!;
    const other = code === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++) {
      await request(app).post('/api/auth/reset').send({ email: USER.email, code: other, password: 'x-pass-12345' });
    }
    const right = await request(app).post('/api/auth/reset').send({ email: USER.email, code, password: 'x-pass-12345' });
    expect(right.body.error.code).toBe('INVALID_CODE');
  });

  it('disabling an account signs it out everywhere; enabling restores the same workspace', async () => {
    const ws = (await request(app).get('/api/me').set(bearer(userTok))).body.workspace.id;
    expect((await request(app).post(`/api/admin/users/${userId}/disable`).set(bearer(adminTok))).status).toBe(200);
    const me = await request(app).get('/api/me').set(bearer(userTok));
    expect(me.status).toBe(401);
    expect((await login(USER.email, 'new-pass-2027')).body.error.code).toBe('ACCOUNT_DISABLED');
    expect((await request(app).post(`/api/admin/users/${userId}/enable`).set(bearer(adminTok))).status).toBe(200);
    const back = await login(USER.email, 'new-pass-2027');
    expect(back.body.workspace.id).toBe(ws);
  });

  it('protects the last administrator and lets admins issue a temporary password', async () => {
    const adminId = (await request(app).get('/api/me').set(bearer(adminTok))).body.user.id;
    const demote = await request(app).patch(`/api/admin/users/${adminId}`).set(bearer(adminTok)).send({ role: 'user' });
    expect(demote.body.error.code).toBe('LAST_ADMIN');
    const tmp = await request(app).post(`/api/admin/users/${userId}/reset-password`).set(bearer(adminTok));
    expect(tmp.body.temporaryPassword).toMatch(/^[A-Za-z0-9_-]{12,}$/);
    expect((await login(USER.email, tmp.body.temporaryPassword)).status).toBe(201);
  });

  it('rejects and deletes requests that were never approved', async () => {
    await request(app).post('/api/auth/register').send({ name: 'Spam', email: 'spam@example.test', password: 'spam-spam-1' });
    const list = await request(app).get('/api/admin/users?status=pending').set(bearer(adminTok));
    const spam = (list.body as { id: string; email: string }[]).find(u => u.email === 'spam@example.test')!;
    expect((await request(app).post(`/api/admin/users/${spam.id}/reject`).set(bearer(adminTok))).status).toBe(200);
    expect((await login('spam@example.test', 'spam-spam-1')).body.error.code).toBe('ACCOUNT_REJECTED');
    expect((await request(app).delete(`/api/admin/users/${spam.id}`).set(bearer(adminTok))).status).toBe(204);
    expect((await request(app).delete(`/api/admin/users/${userId}`).set(bearer(adminTok))).status).toBe(409);
  });

  it('locks an account after 10 wrong passwords', async () => {
    for (let i = 0; i < 10; i++) {
      await login(USER.email, 'wrong-pass-0');
    }
    const locked = await login(USER.email, 'new-pass-2027');
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('writes an audit trail without secrets or raw IPs', async () => {
    const [rows] = await db.query('SELECT action, detail, ip_hash FROM audit_events');
    const actions = (rows as { action: string }[]).map(r => r.action);
    expect(actions).toEqual(expect.arrayContaining(['setup', 'pair.create', 'pair.exchange', 'pair.fail', 'device.revoke', 'auth.register', 'auth.login', 'auth.fail', 'admin.approve', 'auth.reset', 'admin.disable']));
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain(SETUP_KEY);
    expect(dump).not.toContain('127.0.0.1');
    expect(dump).not.toContain(ADMIN.password);
    expect(dump).not.toContain('new-pass-2027');
    expect(dump).not.toContain(USER.email);
  });
});

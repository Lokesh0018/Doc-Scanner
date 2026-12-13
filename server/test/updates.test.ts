import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorHandler } from '../src/errors.js';
import { appUpdateRoutes } from '../src/routes/app-updates.js';

describe('self-hosted app updates', () => {
  let dir: string;
  const apk = randomBytes(300_000);
  const app = (d: string) => express().use('/api', appUpdateRoutes(d)).use(errorHandler);

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'shm-rel-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('404s until a release is published', async () => {
    const r = await request(app(dir)).get('/api/app/android/latest');
    expect(r.status).toBe(404);
  });

  it('serves the manifest with size and SHA-256 computed from the real file', async () => {
    await writeFile(path.join(dir, 'app-1.2.0.apk'), apk);
    await writeFile(path.join(dir, 'latest.json'), JSON.stringify({ versionCode: 3, versionName: '1.2.0', file: 'app-1.2.0.apk', notes: 'Fixes' }));
    const r = await request(app(dir)).get('/api/app/android/latest');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      versionCode: 3,
      versionName: '1.2.0',
      byteSize: apk.length,
      sha256: createHash('sha256').update(apk).digest('hex'),
      url: '/api/app/android/apk',
    });
  });

  it('streams the exact APK bytes', async () => {
    const r = await request(app(dir)).get('/api/app/android/apk').buffer(true).parse((res, cb) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => cb(null, Buffer.concat(parts)));
    });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/vnd.android.package-archive');
    expect(Buffer.compare(r.body as Buffer, apk)).toBe(0);
  });

  it('rejects a manifest that points outside the releases folder', async () => {
    await writeFile(path.join(dir, 'latest.json'), JSON.stringify({ versionCode: 4, versionName: '1.3.0', file: '../../etc/passwd' }));
    const r = await request(app(dir)).get('/api/app/android/latest');
    expect(r.status).toBeGreaterThanOrEqual(400);
  });
});

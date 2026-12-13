import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors.js';

/**
 * Self-hosted Android updates (DEPLOYMENT_GUIDE §8). Public on purpose: the APK holds no user data, and a new
 * phone must be able to install the app before it is paired. Integrity: HTTPS + SHA-256 in the manifest
 * (checked by the app before installing) + Android only accepts updates signed with the SHM release key.
 */
export const RELEASES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../releases/android');

const manifestSchema = z.object({
  versionCode: z.number().int().positive(),
  versionName: z.string().min(1).max(32),
  file: z.string().regex(/^[A-Za-z0-9._-]+\.apk$/),
  notes: z.string().max(2000).default(''),
  publishedAt: z.string().optional(),
});

type Release = z.infer<typeof manifestSchema> & { byteSize: number; sha256: string; mtimeMs: number };

let cached: Release | null = null;

export async function loadRelease(dir = RELEASES_DIR): Promise<Release | null> {
  const mf = path.join(dir, 'latest.json');
  if (!existsSync(mf)) {
    return null;
  }
  const m = manifestSchema.parse(JSON.parse(await readFile(mf, 'utf8')));
  const apk = path.join(dir, m.file);
  const st = await stat(apk);
  if (cached && cached.file === m.file && cached.mtimeMs === st.mtimeMs && cached.versionCode === m.versionCode) {
    return cached;
  }
  const h = createHash('sha256');
  for await (const chunk of createReadStream(apk)) {
    h.update(chunk as Buffer);
  }
  cached = { ...m, byteSize: st.size, sha256: h.digest('hex'), mtimeMs: st.mtimeMs };
  return cached;
}

export function appUpdateRoutes(dir = RELEASES_DIR) {
  const r = Router();

  r.get('/app/android/latest', async (_req, res) => {
    const rel = await loadRelease(dir);
    if (!rel) {
      throw new AppError(404, 'NOT_FOUND', 'No app release has been published');
    }
    res.json({
      versionCode: rel.versionCode,
      versionName: rel.versionName,
      notes: rel.notes,
      publishedAt: rel.publishedAt ?? null,
      byteSize: rel.byteSize,
      sha256: rel.sha256,
      url: '/api/app/android/apk',
    });
  });

  r.get('/app/android/apk', async (_req, res) => {
    const rel = await loadRelease(dir);
    if (!rel) {
      throw new AppError(404, 'NOT_FOUND', 'No app release has been published');
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Length', String(rel.byteSize));
    res.setHeader('Content-Disposition', `attachment; filename="SHM-My-Doc-Scanner-${rel.versionName}.apk"`);
    res.setHeader('X-Content-SHA256', rel.sha256);
    createReadStream(path.join(dir, rel.file)).pipe(res);
  });

  return r;
}

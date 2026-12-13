// Publishes a signed release APK as the server's "latest" app update (DEPLOYMENT_GUIDE §8).
// Usage: node scripts/publish-android.mjs [path/to/app-release.apk] ["Release notes"]
// Reads versionCode/versionName from android/app/build.gradle so they can't drift from the APK.
// Then redeploy the server (the releases/ folder ships inside the deploy archive).
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const apk = path.resolve(process.argv[2] || path.join(root, 'android/app/build/outputs/apk/release/app-release.apk'));
const notes = process.argv[3] ?? '';

const gradle = await readFile(path.join(root, 'android/app/build.gradle'), 'utf8');
const versionCode = Number(/versionCode\s+(\d+)/.exec(gradle)?.[1]);
const versionName = /versionName\s+"([^"]+)"/.exec(gradle)?.[1];
if (!versionCode || !versionName) {
  throw new Error('Could not read versionCode/versionName from build.gradle');
}

const bytes = await readFile(apk);
if (bytes.subarray(0, 2).toString() !== 'PK') {
  throw new Error(`${apk} is not an APK`);
}
const dir = path.join(here, '../releases/android');
await mkdir(dir, { recursive: true });
const file = `SHM-My-Doc-Scanner-${versionName}.apk`;
// Keep only the release being published.
for (const f of await readdir(dir)) {
  if (f.endsWith('.apk') && f !== file) {
    await rm(path.join(dir, f));
  }
}
await copyFile(apk, path.join(dir, file));
const manifest = { versionCode, versionName, file, notes, publishedAt: new Date().toISOString() };
await writeFile(path.join(dir, 'latest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`published ${file} (code ${versionCode}, ${bytes.length} bytes, sha256 ${createHash('sha256').update(bytes).digest('hex')})`);

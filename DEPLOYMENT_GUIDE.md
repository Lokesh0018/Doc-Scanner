# Deployment Guide — Hostinger

## 1. Live deployment (verified 2026-12-12)
| Item | Value |
|---|---|
| URL | **https://docs.shmtech.in** (HTTPS works, HTTP → 301 to HTTPS) |
| Hostinger account | the account that owns shmtech.in (switched 2026-12-12) |
| Plan / hosting user | `hostinger_unlimited_v6`, order 1010100486, user `u587963808` |
| App | Node.js 22, Express, entry `dist/index.js`, built on Hostinger (`npm install` + `npm run build`, 0 vulnerabilities) |
| Deploy layout | Hostinger keeps each build in `~/domains/docs.shmtech.in/hbuilds/versions/<build>/` and switches "current" |
| Database | `u587963808_docscan` (user `u587963808_docscan`) on 127.0.0.1:3306. Migration `001_init` was applied on first boot. |
| Private storage | `/home/u587963808/shm-docscan-storage` (outside every web root and the build folders), created by the app on boot. `/api/health` reports `storage: ok`. |
| Env vars | `NODE_ENV PUBLIC_URL TRUST_PROXY DB_HOST DB_PORT DB_NAME DB_USER DB_PASSWORD STORAGE_DIR STORAGE_KEY SETUP_KEY_HASH AUDIT_SALT STORAGE_QUOTA_BYTES(10 GB) MAX_FILE_BYTES(50 MB)` |
| Secrets | in `server/production-secrets.local` on the dev laptop (git-ignored). **Move them to a password manager.** |
| Smoke test | health ok · no/fake token → 401 · wrong setup key → rejected · HSTS + CSP + nosniff + no-referrer present |

### How it was deployed (repeatable)
1. Build the web app (`cd web && npm run build`), then stage a clean copy: `package.json package-lock.json tsconfig.json src migrations scripts releases`, with `public/` = the contents of `web/dist`. Never include secrets or test data. Before uploading, reproduce Hostinger's build locally with `NODE_ENV=production npm install && npm run build` (devDependencies are not installed there).
2. Zip it with forward-slash paths (`tar -a -c -f x.zip …` on Windows, not PowerShell 5.1 `Compress-Archive`).
3. Upload the zip to `public_html` (`hosting_files_generate-upload-url` + TUS `curl`), then `hosting_nodejs_start-build` (archive, Node 22, express, `dist/index.js`).
4. Env vars: `hosting_nodejs_replace-environment-variables` **replaces the whole set**. Values can't be read back, so the full set (including `DB_PASSWORD`) is always sent from the secrets file. That's why the DB password is set by us (`hosting_databases_change-password`), not by Hostinger.
5. Verify: `GET /api/health`, runtime logs (`applied …`, `listening on …`).

## 2. NOT yet verified — must be confirmed before go-live
| Unknown | Why it matters | How to verify |
|---|---|---|
| Max number of Node.js apps on this plan; 6 already exist | A new app may not be allowed | hPanel → Websites → Node.js apps, or Hostinger plan page |
| Disk quota and current usage (shared by 19 sites) | Sets `STORAGE_QUOTA_BYTES` | hPanel → Hosting → Resources usage |
| ~~Writable by the Node process~~ **verified** (health: storage ok). **Survives redeploys**: very likely (outside `hbuilds/versions`), to be verified by uploading a test document, redeploying, and downloading it again (Phase 9 E2E) | Document storage durability | E2E test |
| Proxy max request body and request timeout for Node apps | Chunk size (4 MB planned) and download streaming | Probe: upload 1/4/8/16 MB bodies, stream a 60 s response |
| Process memory / CPU (LVE) limits and idle sleep behaviour | Encryption + hashing streams; cold starts | hPanel resource usage graphs during the probe |
| Cron availability for retention jobs | Purge of tombstones and stale uploads | `hosting_cron-jobs_list` / hPanel (cron exists on Business; the command format still needs a check) |

## 3. Planned production setup
1. **Subdomain** (to be chosen), e.g. `docs.shmtechnologies.com`, set up as a Node.js website with SSL.
2. **MySQL:** a dedicated database via `hosting_databases_setup-website`. Run migrations with `npm run migrate` as the deploy's post-build step.
3. **Storage directory** outside every `public_html` and the app dir: `/home/<user>/shm-docscan-storage` (`chmod 700`).
4. **Environment variables.** Set them through hPanel or the API; never commit them.

   | Variable | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `PUBLIC_URL` | `https://<subdomain>` |
   | `TRUST_PROXY` | `1` |
   | `DATABASE_URL` | set by Hostinger |
   | `STORAGE_DIR` | the storage directory from step 3 |
   | `STORAGE_KEY` | 32 random bytes, base64 |
   | `SETUP_KEY_HASH` | SHA-256 of your setup key |
   | `AUDIT_SALT` | random |
   | `STORAGE_QUOTA_BYTES` | sized to the disk quota |
   | `MAX_FILE_BYTES` | per-file upload limit |
5. **Build:** `server` builds TypeScript to `dist/` and copies `web/dist` into `server/dist/public`. The entry file is `dist/index.js`.
6. **Android release:** set the API base URL from build config, sign with your own keystore (not the debug keystore), and give the network security config HTTPS-only with no user CAs.
7. **First run:** open the web app, enter the setup key (bootstrap), then pair the phone by scanning the QR code.

## 4. Operations
- **Backups:** Hostinger backups cover MySQL and the encrypted storage directory. **Keep `STORAGE_KEY` and the setup key in your password manager**; without `STORAGE_KEY` the backed-up files can't be decrypted.
- **Lost every device:** SSH → `cd <app> && npm run recovery:pairing-code` prints a one-time pairing code valid for 5 minutes.
- **Key rotation:** `npm run storage:rotate-key` re-encrypts the files (Phase 11 deliverable).
- **Health:** `GET /api/health`.

## 5. Android release signing (Phase 11)
- Release APKs are signed with the SHM key `android/app/shm-release.keystore` (RSA 4096, alias `shm-docscan`, valid ~27 years). Its password is in `android/keystore.properties`. **Both files are git-ignored and exist only on this laptop.**
- SHA-256 certificate fingerprint: `84:E0:F4:A6:B5:6E:92:46:99:8B:7D:20:4F:7B:7E:86:12:51:20:86:23:EC:55:6E:73:2A:D0:62:EF:23:F9:76`
- **Back up both files now** (password manager + an offline copy). If they are lost, no installed copy of the app can ever be updated; users would have to uninstall (losing on-phone-only documents) and install a newly-keyed app.
- A release build refuses to run without `keystore.properties`, so a debug-signed "release" can't be produced by accident.
- Build: `cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a`, then copy `app/build/outputs/apk/release/app-release.apk` to `SHM-My-Doc-Scanner.apk`. Bump `versionCode` for every release.
- Installs signed with the old debug key (versions before 1.1.0) cannot be upgraded in place: Android rejects a different signature. Sync documents first, uninstall, then install 1.1.0.

## 6. Phase 11 production checks (2026-12-13)
| Check | Result |
|---|---|
| Proxy request-body limit | 1, 4, 8, 16 and 50 MB bodies all reached the app (401 from auth, not 413 from the proxy). 4 MB chunks and the 50 MB file limit are safe. |
| Node.js dependency scan (Hostinger) | No vulnerabilities reported |
| Redeploy keeps data | Redeployed 2026-12-13: workspace still bootstrapped, DB and storage `ok`. (Document-level check needs a paired device: see §7.) |
| Retention | In-process housekeeping deployed (DATABASE_SCHEMA "Retention jobs"); cron not needed |

## 7. Still to verify by hand (needs the phone)
1. Install `SHM-My-Doc-Scanner.apk` 1.1.0, pair it (QR from the laptop).
2. Scan → save → appears on the laptop. Laptop upload → "In cloud" on the phone → Download.
3. Airplane mode: save a scan, rename another, then reconnect: both sync.
4. Same on mobile data with "Upload over mobile data" off (waits) and on (uploads).
5. Remove the phone from the laptop's Devices page: the phone shows "removed" and keeps its files.
6. Redeploy-persistence: after the next deploy, open a document uploaded before it.

## 8. App updates (self-hosted, from 1.2.0)
**How phones get updates:** the app checks `https://docs.shmtech.in/api/app/android/latest` on launch (at most every 6 h) and from Settings → "Check for updates". When a newer `versionCode` exists, Home shows "Update available" → **Install**: the APK is downloaded, its size and SHA-256 are checked against the manifest, and Android's installer opens. The first time, Android asks to allow "Install unknown apps" for My Doc Scanner. Android itself refuses any APK not signed with the SHM release key, so a tampered or wrong APK can't replace the app.

**New phones:** open `https://docs.shmtech.in/download` in the phone's browser to get the latest APK.

**Publishing a release:**
1. Bump `versionCode` (+1) and `versionName` in `android/app/build.gradle`.
2. Build: `cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a`
3. Publish: `cd server && npm run publish:android -- "" "What changed"` (copies the APK into `server/releases/android/` and writes `latest.json`).
4. Deploy the server as in §1, **including `releases/`** in the archive. Check `GET /api/app/android/latest`.

Endpoints are public on purpose (no user data; a new phone must install before pairing). Only one release is kept on the server.

## Test database on Hostinger
- `u587963808_doctest` (user `u587963808_doctest`) on `srv1953.hstgr.io:3306` is a **separate, disposable** database for the API integration tests. The tests wipe and recreate its tables. Production (`u587963808_docscan`) is never used; the script refuses any name containing `docscan`.
- Remote access is allowed only for this laptop's IPv4 address (hPanel → Databases → Remote MySQL); the test script connects over IPv4 because home IPv6 addresses rotate. The ISP assigns a **dynamic** IPv4 (it changed overnight on 2026-12-13): when tests fail with "Access denied … @<new IP>", add that IP for `u587963808_doctest` only. Old rules for previous IPs can be removed in hPanel.
- Credentials: `server/test-db.local` (git-ignored).
- Run: `cd server && npm run test:hostinger`

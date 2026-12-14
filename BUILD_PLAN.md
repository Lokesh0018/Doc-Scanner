# BUILD_PLAN — SHM My Doc Scanner (hybrid online + offline)

**Spec:** SHM master prompt (2026-12-12), which supersedes the offline-only `Offline_Document_Scanner_Phase_Wise_Plan.md`.

| Document | Path |
|---|---|
| Architecture | `docs/ARCHITECTURE.md` |
| Design | `docs/DESIGN_SPEC.md` |
| Database | `DATABASE_SCHEMA.md` |
| API | `API_DOCUMENTATION.md` |
| Security | `SECURITY_NOTES.md` |
| Deployment | `DEPLOYMENT_GUIDE.md` |
| Decisions | `TECHNICAL_DECISIONS.md` |
| Limitations | `KNOWN_LIMITATIONS.md` |

**Legend:** `[x]` done **and verified** · `[~]` partly done or not yet verified (see note) · `[ ]` not started

## Verification commands
```
npm run typecheck && npm run lint && npm test     # mobile (repo root)
npm run android:build && npm run android:test      # mobile native + instrumented (device required)
cd server && npm test                              # Phase 7+: API + MySQL integration tests
cd web && npm run build && npm test                # Phase 8+
```

---

## Phase 0 — Architecture & technical validation
- [x] Repository inspected. The existing RN 0.89 app is kept at the root; `server/`, `web/` and `shared/` are planned.
- [x] Architecture, DB schema, API, security model, deployment plan drafted (**awaiting your review**)
- [x] Hostinger account inspected via API: Business plan, shared hosting, 6 Node apps already present
- [ ] Hostinger limits verified (Node app slots, disk, body size/timeouts, storage persistence): **blocked on your hPanel check or probe approval**
- [x] Domain chosen: docs.shmtech.in (new Hostinger account, Unlimited plan)
- [~] Mobile scanner PoCs (from the v1 plan): OpenCV detect/warp, streaming PDF writer and SAF save are built and compile. **On-device instrumented tests not yet run** (waiting for a connected phone).
- [ ] Server dependency versions verified and pinned (start of Phase 7)

## Phase 1 — UI/UX design & foundation
- [x] Design system v2 in SHM brand colours, specified with contrast verified numerically (`docs/DESIGN_SPEC.md`)
- [x] All mobile and web screens specified (layouts, states, interactions)
- [x] Mobile re-themed to SHM tokens (palette, radii, brand mark on Home). Contrast tests updated and passing (62 JS tests).
- [→] Bottom navigation + Documents tab **moved to Phase 6**: the Documents tab needs the local library, and an empty tab would be a dead end.
- [→] Web foundation **moved to Phase 8**: every web screen depends on the API, and building it earlier would need mock data, which the brief forbids.
- [ ] Verified on a physical Android device and in desktop Chrome/Edge/Firefox

## Phase 2 — Camera & gallery
- [x] Camera decision: own CameraX 1.7.0 Fabric component (D-25)
- [~] `FolioCameraView`: preview, native live OpenCV outline overlay (~6 fps, smoothed, "steady" state), full-quality capture to app-private storage, flash off/auto/on, interruption errors. **Compiles; device test pending.**
- [~] Permission flow: in-context explainer → system prompt → denied / permanently denied (Open settings) → auto re-check on return
- [~] Batch capture → captured pages join the scan → crop review queue. Closing with captures lands on Pages.
- [x] Picked photos copied byte-exact into app-private storage before validation (fixes L-05)
- [x] Unfinished scan persisted atomically and restored after restart. Missing files are dropped, and parsing is unit-tested.
- [~] EXIF orientation honoured in decode/detect/warp (instrumented test written, not yet run)
- [ ] Verified on two physical devices (pending)

## Phase 3 — OpenCV engine
- [~] Detector + perspective warp in Kotlin (instrumented tests written, not yet run)
- [x] Crop editor: EXIF-correct native preview, auto-detect on open (confidence ≥ 0.5, otherwise a full-image fallback with a warning and never a silent crop), 48dp handles + 28dp rings, magnifier loupe, crossed/concave/too-small guard disables Apply, "Auto" re-detect, "Full image", screen-reader move actions. Geometry unit-tested (8 tests).
- [x] Apply → native OpenCV warp → cropped master (original never modified). Re-edit starts from the saved corners.
- [→] Rotation lives in the Enhance step, where the output is visible.
- [ ] Real-photo test set evaluation (needs device photos)

## Phase 4 — Image enhancement
- [x] OpenCV filters (`PageFilters.kt`):
  - Original
  - Auto (illumination flattening + CLAHE on lightness)
  - Grayscale
  - B&W (flattened + adaptive threshold + speck removal)
- [x] Non-destructive: always computed from the cropped master; `processedKey` detects stale outputs; races from rapid taps discarded
- [x] Enhance screen: per-page live chip thumbnails, hold-to-compare, rotate 90°, apply-to-all with real progress + cancel; "Default filter" setting
- [~] Instrumented filter tests (shadow removal, binary B&W, non-destructive, rotation) compile, but haven't run yet: no device

## Phase 5 — Multi-page PDF engine
- [x] Page manager: long-press drag reorder (`ReorderableGrid`, live preview order, edge auto-scroll; maths unit-tested) plus accessible Move earlier/later, duplicate, delete with undo
- [x] PDF build: native per-page progress events + real cancellation (partial file deleted). Preview and Save share one in-flight job, and the previous staged PDF is deleted when the layout or pages change (fixes L-11).
- [x] Streaming JPEG→PDF writer; preview renders the real PDF
- [ ] External-viewer checks (needs device)

## Phase 6 — Local storage & export
- [x] Bottom navigation: Home · Documents · Settings (scanner flow and detail as full-screen stacks)
- [x] In-app library: PDFs in `files/folio/library` (never removed by "Clear temporary files"). The index is an atomic JSON state file (D-26); entries whose file is missing are dropped. The model is unit-tested.
- [x] Save screen: "Keep in My Doc Scanner" and/or "Also save a copy to a folder" (SAF), with an honest outcome for each, so a folder-picker cancel isn't a failure
- [x] Documents tab (title-only search, real first-page thumbnails), Document detail (all pages, rename, share, open, save copy, delete with confirmation), Home "Recent" row, storage usage split in Settings
- [x] Share/Open through a scoped FileProvider (library + staged folders only, read-only per-intent grants), plus a `<queries>` entry for PDF viewers on Android 11+; "no PDF viewer" handled
- [ ] Device verification

## Phase 7 — Backend
- [x] `server/`: Express 5.3 + TS 6, portable SQL migrations (MySQL 8 / MariaDB), setup-key bootstrap (singleton workspace enforced by DB), QR/short-code pairing (5 min, single-use, 5-attempt lockout, rate limits), devices (rename / revoke / last-device guard), documents (keyset pagination, title-only search, If-Match concurrency → 409 with current state, tombstones + restore), resumable 4 MB chunk uploads with SHA-256 + magic-byte + %%EOF verification, AES-256-GCM chunked encryption at rest with Range downloads, sync change feed, audit log (HMAC'd IPs), helmet CSP/HSTS, privacy-safe access log
- [x] **32 tests pass**: 11 unit (crypto, encryption incl. tamper / truncation / wrong key / path escape) + 21 end-to-end API tests on a real MySQL 8.0.43 instance (auth, pairing, CSRF, upload / verify / commit, ranges, ciphertext on disk, checksum / type rejection, quota, conflicts, sync order, delete / restore, revocation, audit privacy)
- [x] A real bug found by the tests was fixed: DB sessions are now forced to UTC (pairing expiry was off by the server's time-zone offset)
- [x] Deployed to **https://docs.shmtech.in** (see DEPLOYMENT_GUIDE §1); production smoke test passed

## Phase 8 — Web application
- [x] `web/`: Vite 8.4 + React 19.3 + TS 6 + Tailwind 4.3 (SHM tokens) + React Router 8.5 + lucide-react; Inter bundled, no CDN
- [x] Screens: First-time setup / Pair this browser, Home (dropzone + recent), Library (grid/list, title search, type filter, keyset "load more"), Document view (real preview, details, SHA-256, versions, rename with conflict handling, download, delete + undo), Recently deleted (restore), Devices (add device: QR + short code + countdown + live "joined", rename / remove), Settings (workspace name, storage meter, privacy)
- [x] Upload engine: type/size validation (HEIC guidance), WebCrypto SHA-256, client thumbnails (canvas / PDF.js) + page count, resumable 4 MB chunks with offset recovery and backoff, IndexedDB-persisted queue (survives reload/offline), "Synced" only after the server confirms the SHA-256
- [x] Web unit tests (5) + **browser E2E on a local server with real MySQL** (setup, upload of PDF + PNG, HEIC rejection, thumbnails, PDF and image preview, rename, delete / undo / restore, pairing a second device via short code, revoking it)
- [x] Bug found by E2E and fixed: PDF preview blank after in-app navigation (revoked blob URL). Previews now load from the cookie-authenticated same-origin URL, with `frame-ancestors 'self'` on that response only.
- [x] Deployed to https://docs.shmtech.in. The first attempt failed safely because production `npm install` skips devDependencies; build-time deps were moved to dependencies, and production-mode install + build were reproduced locally before redeploying.

## Phase 9 — Synchronisation engine (implemented; device E2E pending)
- [x] `src/domain/sync.ts` (pure, unit-tested): `mergeRemote` (new remote → cloud-only; pending local edits never overwritten; changed content → re-download; remote delete of an edited copy keeps it locally with a notice), outbox collapsing (`enqueue`), backoff, UUIDv7, pairing-QR parsing (https only)
- [x] `CloudProvider` engine: persisted outbox (upload / rename / delete) pushed FIFO with per-op backoff; resumable native chunk upload with offset recovery; **"Synced" only after `GET /documents/:id` returns the same SHA-256**; If-Match on rename/delete with 409 handling (newer name shown + notice, never silent); change-feed pull with cursor; triggers on open/resume, connectivity regain, local change and every 60 s while foregrounded; "upload over mobile data" switch; revoked-device state
- [x] Local files are never deleted because an upload failed; disconnect keeps every local file
- [x] Library v2 (sync state, remote ids, sha256); v1 data migrates as local-only
- [x] 97 mobile unit tests pass (incl. new sync suite)

## Phase 10 — Android cloud integration (implemented; device E2E pending)
- [x] Native `FolioSync` TurboModule: Android Keystore AES-GCM token storage, streaming SHA-256, chunk PUT / file PUT, verified download (size + SHA-256, temp → atomic move), network state + change events; https enforced (debug allows localhost only)
- [x] Camera view QR mode (OpenCV `QRCodeDetector`) for pairing
- [x] Screens: Connect (scan QR / enter code / first-time setup with setup key; server defaults to https://docs.shmtech.in), Settings → Cloud sync (status, last synced, Sync now, Devices, Add a device, mobile-data switch, Disconnect), Devices (list / remove), Add a device (QR + short code + countdown + live "joined")
- [x] Documents tab: All / On this phone / In cloud, sync badges, offline / Wi-Fi / revoked banners, "upload local docs" banner, pull-to-sync; cloud thumbnails fetched with the device token
- [x] Document detail: Download to phone with progress, image documents, Share / Open with the right MIME type, sync status + retry, rename/delete propagate
- [x] Saving a scan auto-queues the upload when connected
- [ ] **Not yet verified on a physical phone against the live server** (pairing, upload/download over Wi-Fi and mobile data, offline queue, revocation)

## Phase 11 — Production deployment
- [x] Subdomain `docs.shmtech.in` + SSL, MySQL, private storage dir, env vars, migrations on boot (done early, together with Phase 7)
- [x] Release signing with a dedicated SHM key (git-ignored; release builds refuse to run without it); app version 1.1.0 (code 2)
- [x] Retention jobs implemented and deployed: 30-day purge of deleted documents (files, thumbnails, quota, `purged` event, restore → 410), abandoned-upload cleanup (7 days), expired pairing cleanup. 2 new real-database tests; **34/34 server tests pass** on the Hostinger test database
- [x] Separate Hostinger test database for the integration tests (`npm run test:hostinger`), production DB never touched
- [x] Production checks: proxy accepts bodies up to 50 MB; Hostinger dependency scan clean; redeploy kept the workspace and DB/storage health
- [x] Redeployed 2026-12-13 (Phase 11 build) and verified healthy
- [x] Phone recovers from an upload the server abandoned (starts a new version instead of retrying a closed one); covered by the server recovery test
- [x] `SHM-My-Doc-Scanner.apk` 1.1.0 (code 2) built 2026-12-13, signature verified: SHM release key (SHA-256 `84e0f4a6…ef23f976`); 97 mobile + 34 server tests pass
- [x] Self-hosted app updates: `/api/app/android/latest` + `/apk` (+ `/download` short link), publish script, in-app update check (Home banner + Settings), verified download (size + SHA-256) and system installer; 4 route tests
- [x] App 1.2.0 (code 3) published and deployed 2026-12-13: `/api/app/android/latest` live, `/download` redirects to the APK, downloaded bytes match the published SHA-256 (`26991512…a759a8ee2`)
- [ ] **Phone end-to-end over Wi-Fi and mobile data, revocation, document-level redeploy persistence** (DEPLOYMENT_GUIDE §7; needs the physical phone)
- [ ] Back up the release keystore + password and the server secrets to a password manager (owner action)

---

## Repository map (target)
```
/ (React Native app)   src/ android/ __tests__/
/shared                API types + zod schemas shared by all three
/server                Express API + migrations + tests
/web                   React web app
/docs                  ARCHITECTURE.md, DESIGN_SPEC.md, licenses/
```

## Phase 12 — User accounts with admin approval (2026-12-13)
- [x] Server: migration `002_accounts` (users, per-user workspaces, password resets; pre-account data removed — "start fresh"), scrypt passwords, register → pending → admin approve/reject/disable/enable, per-user quota (default 2 GB), login lockout, emailed 6-digit reset codes (needs SMTP), admin temporary passwords, admin recovery script, orphaned-file sweep
- [x] Web: sign in / create account / forgot password / first-admin setup, Users admin page, account settings, sign out
- [x] App 1.3.0: sign in / create account / forgot password / admin setup, QR sign-in kept, sign out, change password; local files kept and detached from the old server data on sign-in
- [x] Tests: 48 server (incl. 9 account tests) on the Hostinger test DB, 108 mobile, 15 web; API flow checked end to end on a local server; migration rehearsed on a populated copy of the old schema
- [x] Deployed 2026-12-13; app 1.3.0 published
- [ ] Not yet clicked through in a browser or on the phone
- [ ] Email for reset codes: no mailbox exists for shmtech.in yet (`SMTP_*` env vars)

## Phase 13 — Productivity features (2026-12-14), app 1.4.0
- [x] Favourites: star on phone and web, synced (`PUT /documents/:id/favorite`, migration 003), Home/Documents/web sidebar sections
- [x] ID card scan mode: front + back on one A4 page at true ID-1 size (85.6 × 54 mm)
- [x] PDF viewer (phone: swipe/pinch/jump; web: zoom, fit, rotate, thumbnails, keyboard) and PDF tools: merge, extract/split, edit pages (rotate/reorder/delete), compress; save as copy or new version (synced)
- [x] Signatures: scan or import, background removal to transparent PNG, ink colour, place on any PDF page (drag/resize), save and export
- [x] QR scanner (camera or image, typed results, safe link opening, history) and QR generator (text, URL, Wi-Fi, contact, email, phone; PNG save/share)
- [x] Save scans as images (JPG) as well as PDF; images sync like PDFs
- [x] Web "Recently deleted": Delete forever and Empty (`DELETE /documents/:id/permanent`, `POST /documents/purge-deleted`)
- [x] Tests: 217 mobile, 50 server, 30 web
- [ ] Not yet tried on a phone or in a browser

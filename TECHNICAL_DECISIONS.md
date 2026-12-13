# Technical Decisions (ADR log)

> **2026-12-12: scope change.** The product became *SHM My Doc Scanner*: a hybrid online and offline app with an Android client, a
> web app and a Hostinger backend. Decisions D-01 to D-13 and D-15 to D-16 still apply to the mobile scanner. **D-14 is retired** (see D-17).

Versions were verified against the npm registry, Maven Central and Google Maven on **2026-12-12**.
Every dependency is pinned to an exact version.

## Environment

| Item | Value | Notes |
|---|---|---|
| Node | 24.16.0 | RN 0.89 requires ≥ 22.11 |
| JDK for Gradle | Android Studio JBR 25.0.4 | Only JDK on this machine. Gradle 9.4.1 supports running on Java 25. |
| Gradle / AGP | 9.4.1 / from RN Gradle plugin | Template defaults |
| Kotlin | 2.3.21 | Template default |
| compileSdk / targetSdk / minSdk | 37 / 37 / 24 | Template defaults. minSdk 24 = Android 7.0 |
| NDK | 28.2.13676358 | Auto-installed by Gradle |
| ABIs | arm64-v8a, x86_64 | See D-05 |

---

## D-01 · React Native 0.89 + TypeScript, New Architecture only
- **Decision:** React Native 0.89.0 (latest stable), TypeScript 6, Hermes, New Architecture (the only architecture in 0.89).
- **Why:** This is the plan's preferred stack. 0.89 is the current release and all chosen libraries declare support for it.
- **Trade-off:** Very recent major versions. Some libraries still emit AGP 9 "built-in Kotlin" deprecation warnings at configure time. These are warnings only.

## D-02 · Native code as first-party TurboModules (codegen)
- **Decision:** The imaging, PDF and platform layers are three Kotlin TurboModules (`FolioImaging`, `FolioPdf`, `FolioPlatform`) with typed JS specs in `src/native/specs`. Codegen is configured in `package.json → codegenConfig`.
- **Why:** The plan prefers "small native modules over fragile workarounds". Each module is a thin adapter over plain Kotlin classes (`DocumentDetector`, `PerspectiveWarper`, `JpegPdfWriter`, `PdfComposer`, `BitmapIO`, `TempStore`), and those classes are covered by instrumented tests. Heavy work runs on dedicated single-thread executors and never on the JS thread.
- **Alternatives rejected:** `react-native-fast-opencv` (1.0.1, last published 2026-08) exposes raw OpenCV objects to JS. That moves full-resolution pixel buffers across JSI and puts image-processing logic in JS, against the plan's "keep imaging out of UI / avoid full-res copies in RN memory".

## D-03 · Navigation: React Navigation 7 native stack
- `@react-navigation/native` 7.5.3, `@react-navigation/native-stack` 7.21.2, `react-native-screens` 4.31.0, `react-native-safe-area-context` 5.11.1.
- **Why:** These are the de-facto standard, actively maintained (all published in Dec 2026), and give native Android back and gesture handling. There are no tabs, per the design.

## D-04 · OpenCV: official `org.opencv:opencv:4.14.0` from Maven Central
- **Decision:** The official OpenCV Android release AAR, loaded with `OpenCVLoader.initLocal()`. It is used for grayscale and blur, Canny, Otsu, morphology, contours, convex hull, `approxPolyDP`, `getPerspectiveTransform` and `warpPerspective`.
- **Why:** It's the official, maintained distribution, and the 4.x Java API is mature. 5.1.0 is available, but 4.14 was chosen for API stability. Upgrading later should be mechanical.
- **Trade-off:** The AAR contains every OpenCV module (123 MB download, ~20+ MB native library per ABI). A custom minimal build (`core` + `imgproc` only) could cut APK size substantially. That is tracked as a Phase 8 optimisation in KNOWN_LIMITATIONS.

## D-05 · ABI filter: arm64-v8a + x86_64
- **Why:** These cover essentially all current Android phones (arm64) and the emulator (x86_64). Dropping armeabi-v7a and x86 halves native size, given OpenCV.
- **Trade-off:** 32-bit-only ARM devices are not supported. See KNOWN_LIMITATIONS.

## D-06 · PDF generation: custom streaming JPEG→PDF writer (no dependency)
- **Decision:** `JpegPdfWriter` writes a standards-conformant PDF 1.4. Each page embeds one JPEG as an Image XObject with `/DCTDecode`, the bytes are streamed in 64 KB chunks, and the file ends with a complete xref table.
- **Why:**
  - **Bounded memory:** only one page image is decoded at a time, and the PDF is written incrementally.
  - **Exact quality and size control:** pages are downsampled to the target DPI (300/200/130) and JPEG-encoded at the chosen quality.
  - **Size:** the JPEG data is embedded verbatim. Android's `PdfDocument` exposes no image-compression setting, so scans come out large. It may re-encode bitmaps losslessly; that is unverified and tracked as a Phase 5 check.
  - **No third-party PDF library**, so nothing to license.
- **Validation:** Instrumented tests open the output with Android's own `PdfRenderer` and assert page count, page sizes in points, and centered no-stretch placement. Phase 5 adds checks in external viewers.
- **Preview:** `android.graphics.pdf.PdfRenderer` renders the *actual* generated PDF, page by page, to JPEGs in cache.

## D-07 · Gallery import: Android Photo Picker via AndroidX Activity 1.13.0
- **Decision:** `ActivityResultContracts.PickMultipleVisualMedia` and `PickVisualMedia`, with images only, started from the TurboModule.
- **Why:** No storage permission is needed. AndroidX back-ports the picker through Google Play services and falls back to `ACTION_OPEN_DOCUMENT` on old devices.
- **Note:** Returned `content://` URIs carry temporary read grants. Phase 2 copies or normalises them into app-private storage so pages survive process death. Phase 1 uses them directly, as recorded in KNOWN_LIMITATIONS.

## D-08 · Save: Storage Access Framework (`ACTION_CREATE_DOCUMENT`)
- The user chooses the folder and name in the system UI. The staged PDF is copied with `openOutputStream(uri, "wt")`, and the promise resolves **only after the stream is closed**. If the write fails, `DocumentsContract.deleteDocument` removes the partial document. No storage permissions are used.

## D-09 · Preferences: SharedPreferences through `FolioPlatform` (AsyncStorage removed)
- **Context:** `@react-native-async-storage/async-storage` 3.1.1 was installed first. Its Android build applies the KSP plugin for Room and supports Kotlin only up to 2.2.20. With RN 0.89's Kotlin 2.3.21 the build fails (`kspDebugKotlin ... getUseClasspathSnapshot`).
- **Decision:** Remove it. The three settings are stored as one JSON string in app-private `SharedPreferences` (`commit()` on an IO thread). Parsing is defensive: unknown values fall back to defaults (`src/domain/preferences.ts`, unit-tested).
- **Why:** One dependency less, and no Room database just to hold three enum values.

## D-10 · Icons: custom SVG line set on `react-native-svg` 15.16.2
- **Why:** One consistent stroke style (1.75 px, round caps), only the glyphs the app needs, and no icon-font dependency.
- **Audit note:** `npm audit` reports a moderate advisory in `css-what` (GHSA-9j36-46c5-8qff), which reaches us through react-native-svg's CSS parser. My Doc Scanner never parses SVG or CSS from untrusted input; all icons are static JSX. Accepted risk, to be re-checked in Phase 8.

## D-11 · Typeface: Inter (SIL OFL 1.1), bundled
- The 400/500/600/700 TTFs come from `@expo-google-fonts/inter@0.4.3` and are copied into `android/app/src/main/assets/fonts`. There is no runtime font download. The licence is in `docs/licenses/Inter-OFL.txt`.

## D-12 · Splash: AndroidX `core-splashscreen` 1.2.0
- The native splash is shown only until the first frame; there is no JS splash screen and no artificial delay. The window background matches the app canvas, so there is no white flash.

## D-13 · Gestures & animation: `react-native-gesture-handler` 3.5.1, `react-native-reanimated` 4.8.1 (+ `react-native-worklets` 0.14.1)
- **Why:** They'll be needed for the crop handles and magnifier (Phase 3) and drag-to-reorder (Phase 5). Reanimated 4.8.1 declares `react-native: 0.87 - 0.89`.
- **Rejected:** `react-native-draggable-flatlist` (last publish 2025-05, stale). Reorder will be built on gesture-handler and reanimated directly, with accessible "Move earlier / later" actions (already in place).

## D-14 · Offline guarantee in the manifest — **RETIRED by D-17**
- The main manifest declares **no** `INTERNET` permission. `src/debug/AndroidManifest.xml` adds it for debug builds only, because Metro needs it. `src/release/AndroidManifest.xml` removes `INTERNET` and `ACCESS_NETWORK_STATE` with `tools:node="remove"`, even if a library tries to merge them in. Phase 8 verifies the merged release manifest.

## D-15 · Camera library — deferred to Phase 2
- Candidate: `react-native-vision-camera` 5.2.5 (Nov 2026). It is Nitro-based and requires `react-native-nitro-modules` ≥ 0.37.2 and `react-native-nitro-image`. The alternative is a small CameraX TurboModule. The decision will be made at the start of Phase 2, after a compatibility spike.

## D-16 · App icon & splash from `/logo.png`
- **Decision:** The launcher icon comes from the supplied brand artwork. The artwork's light backdrop and drop shadow are cut away with a rounded-rect mask, giving a single tile that is used three ways:
  - **Adaptive icon (API 26+):** the tile is the foreground at **64dp of the 108dp layer** on a white background. The farthest artwork ("SHM", "Scanner") sits ~0.53 tile-widths from center, so a circular launcher mask (radius 36dp) never clips it.
  - **Legacy square and round icons:** for API 24–25.
  - **Splash icon:** the same foreground. Its proportions also fit the SplashScreen safe circle.
- **Generator:** `scripts/make_icons.py` (Pillow). Re-run it if the logo changes.
- **Note:** The red curled glyph on the PDF badge resembles Adobe Acrobat's trademark. That's fine for personal use, but it should be reviewed before any public store listing.

## D-17 · Scope change: hybrid sync replaces the offline-only rule
- **Decision:** The Android app gets `INTERNET` and `ACCESS_NETWORK_STATE` in all builds. Release builds enforce HTTPS-only through a network security config with no cleartext and no user CAs. Scanning, PDF creation and the local library keep working fully offline; network use is limited to the user's own server.
- **Why:** This is the new product requirement: cross-device sync through a self-hosted backend.

## D-18 · Topology: one Node.js app serves API + web on Hostinger Business
- **Decision:** A single Express process serves `/api/*` and the built web app, from the same origin.
- **Why:**
  - It uses one Node app slot; the plan already runs 6.
  - Same-origin means no CORS, and a `SameSite=Strict` cookie works for the web.
  - It fits shared hosting, where there is no Docker and no separate object store.
- **Storage:** Encrypted files go in `STORAGE_DIR` outside the web roots, behind a storage interface, so an S3-compatible store can be added later without API changes. That would be a paid service and needs approval.

## D-19 · Single-owner workspace with setup-key bootstrap (approved by you, 2026-12-12)
- **Decision:** One workspace per deployment. The first device proves ownership with a setup key, whose hash is stored in server env. Further devices join only by pairing from an already-paired device. Recovery works through a server-side CLI.

## D-20 · Sync over REST: change feed + outbox + immutable versions
- **Decision:**
  - A monotonic `sync_events` cursor feed (pull).
  - A client outbox of idempotent operations with client-generated UUIDv7 (push).
  - Resumable chunked uploads (4 MB) with SHA-256 verification.
  - Optimistic concurrency (`If-Match` revision); conflicts produce "keep both" copies.
  - No WebSockets.
- **Why:** This follows the brief: no silent overwrites, and no "synced" state before the server confirms. Chunking also sidesteps unknown proxy body and timeout limits on shared hosting.

## D-21 · Encryption at rest on the server, not end-to-end
- **Decision:** AES-256-GCM in 64 KB chunks with a server-held key.
- **Why not E2E:**
  - The brief requires the backend to *validate* uploaded files (type and integrity), which needs plaintext access.
  - E2E would also make the data unrecoverable if every device were lost.
- **Residual risk:** It protects backups and storage dumps, not a compromised running server. This is documented in SECURITY_NOTES.

## D-22 · Thumbnails rendered on clients
- **Decision:**
  - Android renders thumbnails with `PdfRenderer` or the decoded image.
  - The web renders them with canvas, and with `pdfjs-dist` for PDF page 1.
  - Thumbnails upload alongside the version.
- **Why:** Shared hosting can't be relied on for native image or PDF tooling such as sharp, poppler or pdfium builds.

## D-23 · Repository layout: mobile stays at root; `server/`, `web/`, `shared/` alongside
- **Why:** Moving the verified RN app into a workspace subfolder risks breaking Gradle and Metro paths for no functional gain. Metro will block-list `server/` and `web/`.

## D-24 · SHM brand palette replaces v1 indigo
- The brand colours come from the brief. `#1499D5` fails AA contrast as text on white (3.2:1), so it is restricted to graphics and to text on navy. `#0670A8` is derived for blue text on light backgrounds. See DESIGN_SPEC §2.

## D-25 · Camera: own CameraX 1.7.0 Fabric component (not VisionCamera 5)
- **Decision:** `FolioCameraView`, an app-level Fabric component through codegen `type: "all"` (registered automatically by RN's app CMake), wraps CameraX `Preview`, `ImageCapture` and `ImageAnalysis`. Live edge detection runs **in Kotlin** on RGBA analysis frames using the existing, tested `DocumentDetector`, and the overlay is drawn natively. JS gets only state changes (`found`/`stable`) and calls `FolioCamera.capture()`.
- **Why:**
  - VisionCamera 5.2.5 would add `react-native-nitro-modules` and `react-native-nitro-image`, and needs a worklet frame-processor bridge to reach our OpenCV code.
  - The CameraX approach has fewer dependencies, no per-frame JS work, and a detector shared with gallery import.
- **Trade-off:** We maintain the camera code ourselves (about 400 lines of Kotlin).

## D-26 · Local library index: atomic JSON state file (not SQLite), for now
- **Decision:** Library metadata (and, in Phase 9, the sync outbox) lives in small JSON files, written with write-to-temp + fsync + rename via `FolioPlatform.writeState`. Parsing is defensive and unit-tested.
- **Why:**
  - A personal library holds hundreds of documents, not tens of thousands.
  - This avoids adding a native SQLite dependency and its compatibility risk on RN 0.89.
  - The data shapes stay plain and testable.
- **Revisit if:** the library exceeds about 2,000 documents, or the sync engine needs indexed queries. Then move to a maintained SQLite binding, verified at that time.

## D-27 · Bottom tabs: `@react-navigation/bottom-tabs` 7.22.1
- **Why:** It's the official package of the navigation family we already use (peer-compatible with native 7.5.3 and screens 4.x), and keeps the design's "minimal bottom navigation" with three destinations.

## D-28 · Drag reorder on core PanResponder
- **Why:** It avoids depending on the gesture-handler v3 hooks API for a single screen. The pure maths (`indexAt`, `previewOrder`) are unit-tested, and an accessible non-gesture alternative exists.

## D-29 · Portable SQL (MySQL 8 and MariaDB) + UTC sessions
- **Decision:** No MySQL-8-only features (`UUID_TO_BIN`, `utf8mb4_0900_ai_ci`, JSON functions). UUIDs are converted to `BINARY(16)` in Node, and the collation is `utf8mb4_unicode_ci`. Every pool connection runs `SET time_zone = '+00:00'`.
- **Why:** Hostinger shared databases may be MariaDB. The UTC rule came from a real failing test: DB `CURRENT_TIMESTAMP` (local time) vs JS-written UTC made expired pairing codes look valid.

## D-30 · Deployment: archive upload + Hostinger server-side build
- **Decision:** A clean staged archive is uploaded via the Hostinger API's TUS upload URL, then built with `hosting_nodejs_start-build`. The Hostinger CLI (official v9.5.1 Windows build, checksum-verified) is an equal alternative once it's signed in.
- **Why:** The hosted Hostinger MCP can't read local files. A staged archive guarantees secrets and test artefacts are never uploaded.
- **Dependencies (server):** express 5.3.0, mysql2 3.26.6, zod 4.6.7, helmet 9.0.0, express-rate-limit 8.7.6; dev: typescript 6.0.3 (TS 7.0.2 deliberately not adopted on its release day), vitest 5.1.2, supertest 7.3.2. Exact versions are pinned and `npm audit` reports 0 vulnerabilities.

## D-31 · Web previews load from the same-origin authenticated URL (not blob URLs)
- `GET /api/documents/:id/download?inline=1` sends `Content-Security-Policy: frame-ancestors 'self'` (only that response; the global policy stays `'none'`).
- **Why:**
  - Browser E2E showed blob-URL lifetimes breaking under React Router re-renders.
  - Direct URLs also let Chrome's PDF viewer stream with Range requests instead of loading whole files into JS memory.

## D-32 · Server build-time dependencies are regular dependencies
- `typescript`, `@types/node` and `@types/express` are in `dependencies`.
- **Why:** With `NODE_ENV=production` set on Hostinger, `npm install` skips devDependencies, and the server compiles TypeScript during the Hostinger build.

## D-33 · Web stack versions
- vite 8.4.2, react / react-dom 19.3.1, react-router 8.5.4, tailwindcss + @tailwindcss/vite 4.3.5, lucide-react 1.91.0, pdfjs-dist 6.5.438 (lazy-loaded only for PDF uploads), qrcode 1.5.4; dev: @vitejs/plugin-react 6.3.1, typescript 6.0.3, vitest 5.1.2.
- `npm audit`: 0 vulnerabilities.

## D-34 · Native networking for files (FolioSync), `fetch` for JSON
- **Decision:** JSON API calls use RN `fetch`; file bytes (chunk upload, thumbnail upload, download) go through a Kotlin TurboModule using `HttpURLConnection`.
- **Why:** RN `fetch` cannot stream a byte range of a local file without loading it into JS memory as base64; native code reads the exact range and hashes the download while writing it. No new third-party dependency.

## D-35 · Device token in Android Keystore
- **Decision:** the device token is encrypted with an AES-256-GCM key generated inside the Android Keystore (non-exportable) and the ciphertext stored in private SharedPreferences. No library (EncryptedSharedPreferences is deprecated).

## D-36 · QR pairing uses the existing CameraX + OpenCV pipeline
- **Decision:** a `scanMode="qr"` prop on `FolioCameraView` runs OpenCV's `QRCodeDetector` every 200 ms. No ML Kit / Google Play services dependency; works on de-Googled phones.

## D-37 · `qrcode` (JS) + react-native-svg to show pairing QR on the phone
- qrcode 1.5.4 (same version as the web app), rendered as SVG rects. `npm audit` (production deps): 3 moderate advisories, all via react-native-svg → css-select → css-what (selector parsing; the app never parses untrusted CSS). The other 23 are dev-only (jest / eslint toolchain).

## D-38 · Sync runs in the foreground only (v1)
- Triggers: app open/resume, connectivity regained, local change, 60 s interval while active. Background sync (WorkManager) is deferred — see KNOWN_LIMITATIONS H-01.
- Uploads respect a per-device "Upload over mobile data" switch (default on); the network state comes from `ConnectivityManager` (`metered`).

## D-39 · Conflict policy on the phone
- Pending local operations always win over the pull for that document until pushed; the server's If-Match then decides. On 409 the phone adopts the server's state and shows a notice. A remote delete of a document with un-pushed local changes keeps the local copy (unlinked) instead of deleting it.

## D-40 · Self-hosted app updates instead of Play Store / EAS
- **Decision:** the Node server publishes the signed APK at `/api/app/android/latest` + `/apk` (public); the app checks on launch, downloads with SHA-256 verification and opens the system installer (`REQUEST_INSTALL_PACKAGES`, FileProvider). Releases ship inside the deploy archive (`server/releases/android`).
- **Why:** no paid services or store accounts (project rule), works with the existing Hostinger server, and the APK's signature check by Android is the real trust anchor. Expo EAS Update doesn't apply (bare RN with custom native modules), and Play internal testing needs a developer account.
- **Trade-off:** installs are never silent; each needs the user's tap. Server deploys carry the ~60 MB APK.

## D-41 · Server-side retention runs in-process
- `housekeeping.ts` runs 1 min after boot and every 6 h with `unref()` timers instead of Hostinger cron: no shell command format to depend on, and the jobs are idempotent and row-locked, so overlapping runs are safe.

## D-42 · Email + password accounts with admin approval (supersedes "no login", D-19 single workspace)
- **Decision (owner, 2026-12-13):** users register with email + password; an admin approves; each user gets a private workspace shared by all their devices. The first admin is created with the existing setup key. Existing data was discarded ("start fresh").
- **How:** a sign-in is just a new device session (`paired_devices.user_id`), so sync, quotas, revocation and the Android Keystore token storage are unchanged. QR pairing remains as a shortcut that signs the new device in as the code's creator.
- **Passwords:** Node's built-in scrypt (no native dependency). **Resets:** 6-digit code by email via SMTP (`nodemailer` 10.6.6, the only new dependency); without SMTP the admin issues a temporary password.
- **Per-user quota:** admin-set, default 2 GB.

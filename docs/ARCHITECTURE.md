# SHM My Doc Scanner — System Architecture

Status: **v2 draft for review** (2026-12-12). Supersedes the offline-only scope of
`Offline_Document_Scanner_Phase_Wise_Plan.md`. The scanner pipeline from that plan is kept unchanged.
Sync, pairing, a backend and a web app are added on top of it.

---

## 1. What changes from the original plan

| Original plan (v1) | This architecture (v2) | Consequence |
|---|---|---|
| No backend, no cloud, no sync | Node.js/Express + MySQL + private file storage on Hostinger | Android app needs `INTERNET` and `ACCESS_NETWORK_STATE`. The "strip INTERNET in release" rule (TECHNICAL_DECISIONS D-14) is **retired**. |
| Login/accounts excluded | Still no accounts: **device pairing** with revocable device tokens | See §5 and `SECURITY_NOTES.md` |
| Android only | Android app **+ laptop web app** | New `web/` project |
| Core offline | Core **still works offline**. Scanning, PDF creation and local library need no network; sync resumes when online. | Local store + upload queue on the phone |

Unchanged exclusions: OCR or any text extraction, AI, ads, analytics/tracking, payments, user
profiles, email/password login.

---

## 2. System overview

```
┌──────────────────────────┐          HTTPS (REST, JSON + binary)          ┌──────────────────────────────┐
│ Android app (RN 0.89)    │ ───────────────────────────────────────────▶ │ Hostinger Business plan      │
│                          │   Authorization: Bearer <device token>        │                              │
│  Scanner (Phases 2–6)    │                                               │  Node.js app (Express 5, TS) │
│   camera · OpenCV · PDF  │                                               │   /api/*   REST API          │
│  Local library (files +  │                                               │   /*       web app (static)  │
│   SQLite metadata)       │                                               │        │            │        │
│  Sync engine + queue     │                                               │        ▼            ▼        │
│  Token in Android        │                                               │   MySQL 8      STORAGE_DIR    │
│   Keystore               │                                               │   metadata     (outside web  │
└──────────────────────────┘                                               │   + events     root, AES-GCM │
┌──────────────────────────┐          HTTPS, same origin                   │                encrypted)    │
│ Web app (React + Vite)   │ ───────────────────────────────────────────▶ │                              │
│  library · upload ·      │   HttpOnly Secure SameSite=Strict cookie      └──────────────────────────────┘
│  preview · devices       │
│  thumbnails via canvas / │
│  pdf.js (client side)    │
└──────────────────────────┘
```

**Single deployment = single private workspace** (decision: owner + setup key). The server
refuses to create a second workspace.

---

## 3. Repository layout

The existing React Native app stays at the repo root, because moving it would break Gradle/Metro paths and the
verified build. Two independent npm projects sit beside it, plus pure-TS shared contracts:

```
/                         React Native Android app (existing)
  src/                    mobile app source (as today)
  android/
/shared/                  pure TypeScript: API types, zod schemas, constants (no runtime deps besides zod)
/server/                  Node.js + Express + mysql2 backend (own package.json)
  src/  migrations/  scripts/  test/
/web/                     React + Vite + Tailwind web app (own package.json), built into server's static dir
/docs/                    ARCHITECTURE, DESIGN_SPEC, …
```

Metro's `resolver.blockList` excludes `server/` and `web/`. `shared/` is imported by all three
through relative paths and TS path aliases, and has no platform-specific code.

---

## 4. Components

### 4.1 Android app
| Layer | Responsibility |
|---|---|
| Presentation | Bottom navigation (Home · Documents · Settings), scanner flow screens, pairing screens |
| Application | Scan session (existing reducer), **library store**, **sync engine**, pairing flow |
| Imaging (Kotlin) | Existing `FolioImaging`: OpenCV detection, warp, filters (Phase 4) |
| Document (Kotlin) | Existing `FolioPdf`: streaming JPEG→PDF, PdfRenderer preview/thumbnails |
| Platform (Kotlin) | Photo Picker, SAF save, share, **secure token store (Android Keystore AES-GCM)**, **connectivity events** |
| Local data | App-private files: `files/library/<docId>/<versionId>.pdf`, plus a SQLite metadata DB (library + sync queue). The library choice is made in Phase 6 after a compatibility check. |

**Sync engine** (JS, runs while the app is in the foreground or resumes, and on connectivity regain):
1. **Push.** Process the persistent outbox in FIFO order (create, upload chunks, rename, delete). Each op has retry with exponential backoff (2s → 5 min cap, jittered).
2. **Pull.** `GET /api/sync/changes?cursor=` until `hasMore=false`, applied transactionally to local SQLite. Then download the content of documents that are marked "available offline" (default: those created on this device or opened recently).
3. A local document is shown as **Synced only when** the server has returned `committed` for the exact `sha256` held locally.

Background sync while the app is closed (WorkManager) is **not** in v1; see KNOWN_LIMITATIONS.

### 4.2 Web app
- React 19 + TS + Vite + Tailwind CSS 4 + React Router + lucide-react (versions verified in Phase 8).
- Served by the same Express process from `web/dist`, so there is **one origin**: no CORS, and the cookie auth works.
- Upload pipeline in the browser:
  1. **Validate:** check type and size, and compute SHA-256 with WebCrypto, streamed in chunks.
  2. **Thumbnail:** render one on the client (an image goes through `<canvas>`, a PDF page 1 through `pdfjs-dist`).
  3. **Create the document:** `POST /api/documents`.
  4. **Upload:** send the file in resumable chunks.
  5. **Confirm:** the UI shows Synced only once the server reports `committed`.
- Preview: images use `<img>` from an authenticated blob. PDFs use the browser's own PDF viewer through a blob URL (no third-party viewer).
- Pending uploads are kept in **IndexedDB**, so a closed tab or an offline laptop resumes on the next visit.

### 4.3 Backend
| Module | Responsibility |
|---|---|
| `http/` | Express 5 app, helmet, request IDs, JSON body limit 64 KB, error mapper (no stack traces to clients) |
| `auth/` | Bearer/cookie token → SHA-256 → `paired_devices` lookup, revocation check, `last_seen_at` |
| `pairing/` | Bootstrap with setup key, pairing sessions (QR + short code), exchange, rate limits |
| `documents/` | CRUD with optimistic concurrency (`If-Match: <revision>`), tombstones, pagination |
| `uploads/` | Chunked resumable uploads → temp file → verify size + SHA-256 + magic bytes → encrypt → atomic rename → commit in a transaction |
| `storage/` | `STORAGE_DIR` abstraction (local disk now; S3-compatible later without API change), chunked AES-256-GCM |
| `sync/` | Append-only `sync_events` change feed with a monotonic cursor |
| `audit/` | Security events (pairing, revocation, failed auth bursts) |
| `db/` | mysql2 pool, transaction helper, SQL migrations runner (`schema_migrations` table) |

Planned dependencies (versions pinned in Phase 7 after verification): `express`, `mysql2`, `zod`,
`helmet`, `express-rate-limit`, `pino`, plus `vitest` and `supertest` for tests. No ORM: SQL is written by hand
and parameterised.

---

## 5. Pairing (no accounts)

```
FIRST DEVICE (bootstrap, once per deployment)
  device ──POST /api/bootstrap {setupKey, deviceName, platform}──▶ server
          server: constant-time compare with SETUP_KEY_HASH (env), workspace must not exist
          ◀── 201 {deviceToken, workspace}            (setup key now permanently disabled)

ADDING A DEVICE (from any paired device)
  paired ──POST /api/pairing──▶ server  → session {id, secret(128-bit), shortCode(8 chars), expiresAt=+5 min}
  paired shows QR = "shmdoc://pair?u=<serverUrl>&s=<sessionId>&k=<secret>"  and the short code "7KQ4-M2XD"
  new device ──POST /api/pairing/exchange {sessionId+secret | shortCode, deviceName, platform}──▶ server
          server: single-use (row lock + consumed_at), not expired, attempts < 5
          ◀── 201 {deviceToken}     (paired device sees "Phone · Pixel 8 joined", can revoke)
```

- Phone pairs with the laptop by **scanning the QR** that the web app shows. A laptop pairs with the phone by **typing the short code** the phone shows, since laptops can't reliably scan QR codes.
- QR decoding on Android uses the camera from Phase 2. Candidates: OpenCV's built-in `QRCodeDetector`, which needs no extra dependency, or the camera library's code scanner. The choice is made in Phase 10.
- Recovery when every device is lost: run `npm run recovery:pairing-code` over SSH on the server. It prints a one-time code. This is documented in DEPLOYMENT_GUIDE.

---

## 6. Synchronisation model

**Principles.** These follow directly from the brief:
- The server is the source of truth for committed content.
- Clients never mark Synced without server confirmation.
- Nothing is overwritten silently.
- Local files are never deleted because of a failed upload.

| Concern | Mechanism |
|---|---|
| Identity | Client-generated UUIDv7 ids for documents and versions → idempotent creates (retry-safe) |
| Content | Immutable **versions**. A new upload creates a new version; the old version file is kept until it's purged (see "Deletion" below). |
| Integrity | Client sends `sha256` + `size` up front; server recomputes while streaming; mismatch → version `failed`, client re-uploads |
| Resumability | `PUT /api/documents/:id/versions/:vid/content` with `Content-Range`; `HEAD` returns bytes received. Chunk size 4 MB. |
| Change feed | `sync_events` (BIGINT auto-increment cursor). `GET /api/sync/changes?cursor=N` returns events after N + next cursor. |
| Metadata edits | `PATCH` with `If-Match: <revision>` → `409 Conflict` with the current server state if stale |
| Conflict policy | **Keep both**: the client's losing edit becomes "<title> (conflict, <device>, <date>)" as a new document. Nothing is overwritten. |
| Deletion | Soft delete (`deleted_at`), propagated as an event. Clients move the local copy to "Recently deleted" for 30 days. The server purges files after 30 days via a scheduled job. |
| Offline indicator | Connectivity events + last successful sync timestamp per device (`paired_devices.last_sync_at`) |

---

## 7. Storage on Hostinger (to be verified, see DEPLOYMENT_GUIDE §2)

- `STORAGE_DIR` = a directory in the hosting account's home **outside** every `public_html` and outside the app's deploy directory, e.g. `/home/<user>/shm-docscan-storage`. Files are never served statically. Every download goes through `/api/documents/:id/download`, which checks auth.
- Files are encrypted at rest with **AES-256-GCM in 64 KB chunks**, using the key from env `STORAGE_KEY`. This protects against leaked backups and storage dumps. It does **not** protect against someone controlling the running server; see SECURITY_NOTES.
- Workspace quota: env `STORAGE_QUOTA_BYTES`, enforced before an upload is accepted. Usage is shown in both apps.

---

## 8. Main risks

| # | Risk | Mitigation / validation |
|---|---|---|
| R1 | **Hostinger Business limits are unknown**: Node app slots (6 Node sites already exist), disk shared with 19 sites, proxy body-size and request timeouts, process memory | Chunked 4 MB uploads avoid body and timeout limits. Limits are confirmed in hPanel or by a probe deploy (needs your approval) before Phase 11. |
| R2 | Files written by the Node app could be wiped on redeploy if stored in the app dir | `STORAGE_DIR` outside the deploy dir; verified before go-live |
| R3 | Shared hosting = shared machine; host-level access to files | At-rest encryption; documented residual risk (SECURITY_NOTES) |
| R4 | Phone sync only while the app is open | Documented limitation; WorkManager background sync is a candidate follow-up |
| R5 | MySQL on shared hosting is not reachable from the laptop by default | Local MySQL for development; remote access only if needed |
| R6 | Android bundle grows (OpenCV) + new deps | Keep deps minimal; OpenCV slimming in the final phase |
| R7 | The PDF badge in the logo resembles Adobe's mark | Review before any public store listing |

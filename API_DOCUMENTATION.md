# REST API — v1

Base path `/api`. JSON unless noted. Times are ISO-8601 UTC. IDs are UUID strings.

**Authentication**
- **Android:** `Authorization: Bearer <deviceToken>`.
- **Web:** `HttpOnly; Secure; SameSite=Strict` cookie `shm_dt`. Requests that change state must also send `X-SHM-Client: web`, and the server checks `Origin`.

Unauthenticated endpoints: `/api/health`, `/api/auth/*` (except logout), `/api/bootstrap/status`, `/api/pairing/exchange`, `/api/app/android/*`.

**Accounts (from 2026-12-13):** users sign in with email + password. A new registration is `pending` until an administrator approves it. Each approved user owns one private workspace; every sign-in on a phone or browser creates a *device session* in that workspace, so the same login on web and mobile sees the same files. Admins manage accounts but can't open other users' documents.

**Errors** use one shape: `{ "error": { "code": "STRING_CODE", "message": "Human readable", "requestId": "…" } }`.
No stack traces, SQL or file paths ever reach a client.

| HTTP | Codes |
|---|---|
| 400 | `VALIDATION_FAILED` (with `details[]`) |
| 400 | `INVALID_CODE` (password reset) |
| 401 | `UNAUTHENTICATED`, `DEVICE_REVOKED` (signed out), `ACCOUNT_DISABLED` (session of a disabled account), `INVALID_CREDENTIALS` |
| 403 | `FORBIDDEN` (not an admin), `ACCOUNT_PENDING`, `ACCOUNT_REJECTED`, `ACCOUNT_DISABLED` (sign-in) |
| 404 | `NOT_FOUND` (also used for other workspaces' ids, so existence isn't leaked) |
| 409 | `REVISION_CONFLICT` (body contains current `document`), `ALREADY_BOOTSTRAPPED`, `UPLOAD_OFFSET_MISMATCH` |
| 410 | `PAIRING_EXPIRED` |
| 413 | `FILE_TOO_LARGE`, `QUOTA_EXCEEDED` |
| 415 | `UNSUPPORTED_TYPE` |
| 422 | `CHECKSUM_MISMATCH` |
| 429 | `RATE_LIMITED` (`Retry-After` header), `ACCOUNT_LOCKED` (10 wrong passwords → 15 min) |
| 502/503 | `MAIL_FAILED`, `RESET_UNAVAILABLE` (email not configured: ask the admin) |

---

## Health
| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/health` | — | `{status:"ok", db:"ok", storage:"ok", version}`. Exposes no secrets. |

## Accounts
Shapes: `User = {id, email, name, role: "user"|"admin", status: "pending"|"approved"|"rejected"|"disabled"}`; `Workspace = {id, name, storageUsed, storageQuota, documentCount, serverTime}`; `Device = {id, name, platform}`.
Sign-in responses: `201 {deviceToken?, device, user, workspace}`. `deviceToken` is returned **only for `platform:"android"`**; the web gets the HttpOnly cookie instead.
Password rule: 8–128 characters, letters and at least one number. Emails are trimmed and lower-cased.

| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/auth/status` | — | `{hasAdmin, passwordResetByEmail}`. No admin yet → show "Create administrator". `passwordResetByEmail:false` → hide "Forgot password" and say "ask your administrator". |
| `POST /api/auth/setup` | — | `{setupKey, name, email, password, deviceName, platform}` → sign-in response. Creates the first admin (approved) only while no admin exists; else `409 ALREADY_BOOTSTRAPPED`. 5/h per IP. |
| `POST /api/auth/register` | — | `{name, email, password}` → `202 {status:"pending", message}`. Same answer if the email exists (no enumeration). 10/h per IP. |
| `POST /api/auth/login` | — | `{email, password, deviceName, platform}` → sign-in response. Errors: `401 INVALID_CREDENTIALS`, `403 ACCOUNT_PENDING / ACCOUNT_REJECTED / ACCOUNT_DISABLED` (only after a correct password), `429 ACCOUNT_LOCKED`. 20/15 min per IP. |
| `POST /api/auth/logout` | device | Ends this device session (`204`); clears the web cookie. |
| `POST /api/auth/forgot` | — | `{email}` → `202` always (no enumeration). Emails a 6-digit code valid 10 min (max 3/h per account; a new code cancels older ones). `503 RESET_UNAVAILABLE` if email isn't configured. |
| `POST /api/auth/reset` | — | `{email, code, password}` → `200`. 5 wrong codes kill that code. Success signs the account out everywhere. Errors `400 INVALID_CODE`. |
| `GET /api/me` | device | `{user, workspace}`. |
| `POST /api/me/password` | device | `{currentPassword, newPassword}` → `204`; signs out all other devices. |

## Administration (role `admin`)
| Method & path | Purpose |
|---|---|
| `GET /api/admin/users?status=` | `[User & {createdAt, lastLoginAt, decidedAt, storageUsed, storageQuota, activeDevices, documentCount}]`, pending first. |
| `POST /api/admin/users/:id/approve` | Optional `{storageQuota}` (bytes, 50 MB–1 TB; default 2 GB). Creates the user's workspace; emails them if mail is configured. |
| `POST /api/admin/users/:id/reject` | Pending → rejected. |
| `POST /api/admin/users/:id/disable` / `enable` | Disable signs the user out everywhere; enable restores the same workspace and files. Can't disable yourself or the last admin. |
| `PATCH /api/admin/users/:id` | `{storageQuota?, role?}`. `409 LAST_ADMIN` protects the last administrator. |
| `POST /api/admin/users/:id/reset-password` | `{temporaryPassword}` shown once; signs the user out everywhere. Fallback when email isn't available. |
| `DELETE /api/admin/users/:id` | Deletes a pending/rejected request (never an account with a workspace). |

`GET /api/bootstrap/status` → `{bootstrapped}` remains for app versions before accounts; `POST /api/bootstrap` is removed.

## Pairing
| Method & path | Auth | Purpose |
|---|---|---|
| `POST /api/pairing` | device | Creates a session → `201 {sessionId, secret, shortCode, qrPayload, expiresAt}`. At most 3 active sessions per workspace. |
| `GET /api/pairing/:sessionId` | device (creator) | `{status: "pending"|"consumed"|"expired", device?}`. Lets the screen show "Pixel 8 joined". |
| `DELETE /api/pairing/:sessionId` | device | Cancel a session. |
| `POST /api/pairing/exchange` | — | Body `{sessionId, secret}` **or** `{shortCode}`, plus `{deviceName, platform}` → `201 {deviceToken, device, workspace}`. The new device is signed in **as the user who created the code** (a shortcut for adding your own phone without typing the password). Single use. Limits: 5 failed attempts per session, 10 per IP per 15 min. |

## Workspace & devices
| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/workspace` | device | `{id, name, storageUsed, storageQuota, documentCount, serverTime}` |
| `PATCH /api/workspace` | device | `{name}` |
| `GET /api/devices` | device | `[{id, name, platform, lastSeenAt, lastSyncAt, isCurrent, revokedAt}]` |
| `PATCH /api/devices/:id` | device | Rename. |
| `DELETE /api/devices/:id` | device | Revoke (soft). Revoking the current device signs it out. The last active device can't be revoked, to prevent lock-out. |

## Documents
| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/documents?limit=50&cursor=…&kind=pdf|image&sort=updated|title&q=title&favorite=0|1` | device | Keyset-paginated list `{items, nextCursor}`. `q` matches **titles only**; there is no content search, by design. `favorite=1` lists starred documents only. Every document carries `favorite: boolean`. |
| `POST /api/documents` | device | Body `{id, title, kind, version:{id, mimeType, byteSize, sha256, pageCount?}}`. Idempotent on `id`. → `201 {document, version, upload:{chunkSize, maxBytes}}`. Rejected before any bytes are sent when type, size or quota fail. |
| `GET /api/documents/:id` | device | Document + current version + version history. |
| `PATCH /api/documents/:id` | device | Header `If-Match: <revision>`; body `{title}` → `200 {document}` or `409 REVISION_CONFLICT`. |
| `PUT /api/documents/:id/favorite` | device | Body `{favorite: boolean}` → `200 {document}`. Star/unstar. **No `If-Match`**: a star is idempotent and never conflicts with a rename. When the value changes, `revision` is bumped and an `updated` sync event is emitted; setting the same value again changes nothing. `404` for ids outside the caller's workspace. |
| `DELETE /api/documents/:id` | device | `If-Match` required → tombstone. |
| `POST /api/documents/:id/restore` | device | Undo a delete within 30 days. |
| `POST /api/documents/:id/versions` | device | New content for an existing document: `{id, mimeType, byteSize, sha256}` + `If-Match`. |

### Upload (resumable)
The brief's `POST /api/documents/:id/upload` is implemented as resumable chunked PUTs on the version:

| Method & path | Purpose |
|---|---|
| `HEAD /api/documents/:id/versions/:vid/content` | `Upload-Offset: <bytesReceived>` |
| `PUT /api/documents/:id/versions/:vid/content` | Raw body chunk (≤ 4 MB, `application/octet-stream`) with `Content-Range: bytes start-end/total`. `start` must equal the stored offset (`409 UPLOAD_OFFSET_MISMATCH` otherwise). The final chunk triggers verification → `200 {status:"committed", document, version}`. Failed verification → `422`, and the version becomes `failed`. |
| `PUT /api/documents/:id/versions/:vid/thumbnail` | JPEG ≤ 200 KB, ≤ 512 px long edge |

**Server-side verification at commit:**
1. Size equals the declared size.
2. The SHA-256 equals the declared hash.
3. The magic bytes match the MIME type: `%PDF-` for PDF, `FF D8 FF` for JPEG, `89 50 4E 47` for PNG, `RIFF….WEBP` for WebP.
4. For PDFs, the trailer contains `%%EOF`.
5. The file is encrypted and atomically renamed into place before the database commit.

### Download
| Method & path | Purpose |
|---|---|
| `GET /api/documents/:id/download?version=<vid>` | Decrypting stream with `Content-Type`, `Content-Length`, `ETag: "<sha256>"`, `Accept-Ranges: bytes` (Range supported for resumable mobile downloads), and `Content-Disposition: attachment; filename*=UTF-8''…` (`inline` with `?inline=1` for web preview). `Cache-Control: private, no-store`. |
| `GET /api/documents/:id/thumbnail` | JPEG thumbnail or 404 |

## Sync
| Method & path | Purpose |
|---|---|
| `GET /api/sync/changes?cursor=<n>&limit=200` | `{events:[{cursor, type, documentId, revision, at, deviceId}], documents:{<id>: <doc snapshot>}, nextCursor, hasMore}`. Cursor 0 means a full initial sync. Also updates `last_sync_at`. Event types: `created`, `version_committed`, `renamed`, `updated` (metadata such as `favorite`), `deleted`, `restored`, `purged`. Snapshots include `favorite`. |

Polling cadence: on app open/resume, on connectivity regain, after any local change, every 60 s while foregrounded, and through "Pull to refresh" or the "Sync now" button.

## Limits (defaults, env-configurable)
| Limit | Default |
|---|---|
| Max file size | 50 MB, pending verification of Hostinger limits |
| Chunk size | 4 MB |
| JSON body | 64 KB |
| Accepted types | PDF, JPEG, PNG, WebP. HEIC is converted on the client (Android) or rejected with guidance (web). |
| General API rate | 300 requests/min per device |
| Pairing exchange rate | 10 per IP per 15 min |

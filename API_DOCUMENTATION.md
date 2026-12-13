# REST API — v1 (draft for review)

Base path `/api`. JSON unless noted. Times are ISO-8601 UTC. IDs are UUID strings.

**Authentication**
- **Android:** `Authorization: Bearer <deviceToken>`.
- **Web:** `HttpOnly; Secure; SameSite=Strict` cookie `shm_dt`. Requests that change state must also send `X-SHM-Client: web`, and the server checks `Origin`.

Unauthenticated endpoints: `/api/health`, `/api/bootstrap/status`, `/api/bootstrap`, `/api/pairing/exchange`.

**Errors** use one shape: `{ "error": { "code": "STRING_CODE", "message": "Human readable", "requestId": "…" } }`.
No stack traces, SQL or file paths ever reach a client.

| HTTP | Codes |
|---|---|
| 400 | `VALIDATION_FAILED` (with `details[]`) |
| 401 | `UNAUTHENTICATED`, `DEVICE_REVOKED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` (also used for other workspaces' ids, so existence isn't leaked) |
| 409 | `REVISION_CONFLICT` (body contains current `document`), `ALREADY_BOOTSTRAPPED`, `UPLOAD_OFFSET_MISMATCH` |
| 410 | `PAIRING_EXPIRED` |
| 413 | `FILE_TOO_LARGE`, `QUOTA_EXCEEDED` |
| 415 | `UNSUPPORTED_TYPE` |
| 422 | `CHECKSUM_MISMATCH` |
| 429 | `RATE_LIMITED` (`Retry-After` header) |

---

## Health & bootstrap
| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/health` | — | `{status:"ok", db:"ok", storage:"ok", version}`. Exposes no secrets. |
| `GET /api/bootstrap/status` | — | `{bootstrapped: boolean}`. The UI uses it to show either first-run setup or pairing. |
| `POST /api/bootstrap` | — | Body `{setupKey, deviceName, platform}` → `201 {deviceToken, device, workspace}`. Fails with `409 ALREADY_BOOTSTRAPPED` once a workspace exists. Rate-limited to 5 per IP per hour. |

## Pairing
| Method & path | Auth | Purpose |
|---|---|---|
| `POST /api/pairing` | device | Creates a session → `201 {sessionId, secret, shortCode, qrPayload, expiresAt}`. At most 3 active sessions per workspace. |
| `GET /api/pairing/:sessionId` | device (creator) | `{status: "pending"|"consumed"|"expired", device?}`. Lets the screen show "Pixel 8 joined". |
| `DELETE /api/pairing/:sessionId` | device | Cancel a session. |
| `POST /api/pairing/exchange` | — | Body `{sessionId, secret}` **or** `{shortCode}`, plus `{deviceName, platform}` → `201 {deviceToken, device, workspace}`. Single use. Limits: 5 failed attempts per session, 10 per IP per 15 min. |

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
| `GET /api/documents?limit=50&cursor=…&kind=pdf|image&sort=updated|title&q=title` | device | Keyset-paginated list `{items, nextCursor}`. `q` matches **titles only**; there is no content search, by design. |
| `POST /api/documents` | device | Body `{id, title, kind, version:{id, mimeType, byteSize, sha256, pageCount?}}`. Idempotent on `id`. → `201 {document, version, upload:{chunkSize, maxBytes}}`. Rejected before any bytes are sent when type, size or quota fail. |
| `GET /api/documents/:id` | device | Document + current version + version history. |
| `PATCH /api/documents/:id` | device | Header `If-Match: <revision>`; body `{title}` → `200 {document}` or `409 REVISION_CONFLICT`. |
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
| `GET /api/sync/changes?cursor=<n>&limit=200` | `{events:[{cursor, type, documentId, revision, at, deviceId}], documents:{<id>: <doc snapshot>}, nextCursor, hasMore}`. Cursor 0 means a full initial sync. Also updates `last_sync_at`. |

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

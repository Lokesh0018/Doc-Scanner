# Database Schema — MySQL 8 (InnoDB, utf8mb4)

Status: **draft for review**. Phase 7 turns it into versioned migrations in `server/migrations/`.
Document **contents never live in MySQL**. Only metadata does; binaries sit in encrypted files under
`STORAGE_DIR`.

Conventions
- **IDs:** `BINARY(16)` UUIDv7. They're time-ordered, so index locality is good, and clients can generate them, which makes creates idempotent. `sync_events` uses `BIGINT` so it can serve as a monotonic cursor.
- **Timestamps:** `DATETIME(3)` in UTC, with `created_at` and `updated_at` everywhere. `deleted_at` marks a soft delete where a row can be deleted.
- **Optimistic concurrency:** `revision` increments on every metadata change.
- **Secrets:** stored only as SHA-256 hashes. No passwords exist anywhere in the system.

## Entity relationships

```
workspaces 1───* paired_devices
workspaces 1───* pairing_sessions *───1 paired_devices (created_by)
workspaces 1───* documents 1───* document_versions
documents  *───1 document_versions (current_version_id)
workspaces 1───* sync_events        audit_events (security log)
```

## DDL

```sql
CREATE TABLE workspaces (
  id                BINARY(16)   NOT NULL PRIMARY KEY,
  name              VARCHAR(120) NOT NULL DEFAULT 'My Documents',
  storage_quota     BIGINT UNSIGNED NOT NULL,             -- bytes; from STORAGE_QUOTA_BYTES at bootstrap
  storage_used      BIGINT UNSIGNED NOT NULL DEFAULT 0,   -- committed version bytes (plaintext size)
  created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE paired_devices (
  id                BINARY(16)   NOT NULL PRIMARY KEY,
  workspace_id      BINARY(16)   NOT NULL,
  name              VARCHAR(80)  NOT NULL,               -- user-editable label, e.g. "Pixel 8"
  platform          ENUM('android','web') NOT NULL,
  token_hash        BINARY(32)   NOT NULL,               -- SHA-256 of the 256-bit device token
  token_prefix      CHAR(8)      NOT NULL,               -- first chars of token, for support/debug display only
  last_seen_at      DATETIME(3)  NULL,
  last_sync_at      DATETIME(3)  NULL,
  revoked_at        DATETIME(3)  NULL,
  revoked_by        BINARY(16)   NULL,
  created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_device_token (token_hash),
  KEY ix_device_ws (workspace_id, revoked_at),
  CONSTRAINT fk_device_ws FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  CONSTRAINT fk_device_revoker FOREIGN KEY (revoked_by) REFERENCES paired_devices(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE pairing_sessions (
  id                BINARY(16)   NOT NULL PRIMARY KEY,
  workspace_id      BINARY(16)   NOT NULL,
  created_by        BINARY(16)   NULL,                   -- NULL only for server-side recovery codes
  secret_hash       BINARY(32)   NOT NULL,               -- SHA-256 of 128-bit QR secret
  short_code_hash   BINARY(32)   NOT NULL,               -- SHA-256 of normalised 8-char code
  expires_at        DATETIME(3)  NOT NULL,               -- created_at + 5 min
  consumed_at       DATETIME(3)  NULL,                   -- single use
  consumed_device   BINARY(16)   NULL,
  failed_attempts   TINYINT UNSIGNED NOT NULL DEFAULT 0, -- locked at 5
  created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_pair_code (short_code_hash),
  KEY ix_pair_ws_exp (workspace_id, expires_at),
  CONSTRAINT fk_pair_ws FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  CONSTRAINT fk_pair_creator FOREIGN KEY (created_by) REFERENCES paired_devices(id) ON DELETE CASCADE,
  CONSTRAINT fk_pair_consumer FOREIGN KEY (consumed_device) REFERENCES paired_devices(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE documents (
  id                 BINARY(16)   NOT NULL PRIMARY KEY,  -- client-generated UUIDv7 (idempotent create)
  workspace_id       BINARY(16)   NOT NULL,
  title              VARCHAR(160) NOT NULL,
  kind               ENUM('pdf','image') NOT NULL,
  current_version_id BINARY(16)   NULL,                  -- NULL until first version commits
  revision           INT UNSIGNED NOT NULL DEFAULT 1,     -- bumped on every metadata/content change
  origin_device      BINARY(16)   NULL,
  page_count         SMALLINT UNSIGNED NULL,             -- PDFs, as reported by the creating client
  favorite           TINYINT(1)   NOT NULL DEFAULT 0,     -- starred (Favourites); migration 003
  deleted_at         DATETIME(3)  NULL,                  -- tombstone; purge job removes files after 30 days
  deleted_by         BINARY(16)   NULL,
  created_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY ix_doc_list (workspace_id, deleted_at, updated_at, id),     -- library listing / keyset pagination
  KEY ix_doc_title (workspace_id, title),
  KEY ix_doc_favorite (workspace_id, favorite, deleted_at, updated_at), -- Favourites listing
  CONSTRAINT fk_doc_ws FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  CONSTRAINT fk_doc_origin FOREIGN KEY (origin_device) REFERENCES paired_devices(id) ON DELETE SET NULL,
  CONSTRAINT fk_doc_deleter FOREIGN KEY (deleted_by) REFERENCES paired_devices(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE document_versions (
  id                BINARY(16)   NOT NULL PRIMARY KEY,   -- client-generated UUIDv7
  document_id       BINARY(16)   NOT NULL,
  version_no        INT UNSIGNED NOT NULL,
  status            ENUM('uploading','committed','failed','purged') NOT NULL DEFAULT 'uploading',
  mime_type         VARCHAR(64)  NOT NULL,               -- application/pdf, image/jpeg, image/png, image/webp
  byte_size         BIGINT UNSIGNED NOT NULL,            -- declared plaintext size
  sha256            BINARY(32)   NOT NULL,               -- declared; verified on commit
  bytes_received    BIGINT UNSIGNED NOT NULL DEFAULT 0,  -- resumable upload offset
  storage_key       VARCHAR(255) NULL,                   -- relative path under STORAGE_DIR, set on commit
  thumb_storage_key VARCHAR(255) NULL,                   -- client-rendered JPEG thumbnail
  uploaded_by       BINARY(16)   NULL,
  committed_at      DATETIME(3)  NULL,
  created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_ver_no (document_id, version_no),
  KEY ix_ver_status (status, updated_at),              -- cleanup of stale 'uploading' rows
  CONSTRAINT fk_ver_doc FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
  CONSTRAINT fk_ver_uploader FOREIGN KEY (uploaded_by) REFERENCES paired_devices(id) ON DELETE SET NULL
) ENGINE=InnoDB;

ALTER TABLE documents
  ADD CONSTRAINT fk_doc_current FOREIGN KEY (current_version_id)
  REFERENCES document_versions(id) ON DELETE SET NULL;

CREATE TABLE sync_events (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,   -- the sync cursor
  workspace_id  BINARY(16)   NOT NULL,
  document_id   BINARY(16)   NOT NULL,
  type          ENUM('created','version_committed','renamed','deleted','restored','purged','updated') NOT NULL,
  revision      INT UNSIGNED NOT NULL,                  -- document revision after this event
  device_id     BINARY(16)   NULL,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_sync_feed (workspace_id, id),
  CONSTRAINT fk_sync_ws FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  CONSTRAINT fk_sync_doc FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
  CONSTRAINT fk_sync_dev FOREIGN KEY (device_id) REFERENCES paired_devices(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE audit_events (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workspace_id  BINARY(16)   NULL,
  device_id     BINARY(16)   NULL,
  action        VARCHAR(48)  NOT NULL,   -- bootstrap, pair.create, pair.exchange, pair.fail, device.revoke, auth.fail_burst, doc.delete
  ip_hash       BINARY(32)   NULL,       -- HMAC(IP, AUDIT_SALT): correlate abuse without storing raw IPs
  detail        JSON         NULL,       -- never document titles or content
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_audit_ws_time (workspace_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE schema_migrations (
  version     VARCHAR(64) NOT NULL PRIMARY KEY,
  applied_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;
```

## Transactions that must be atomic
| Operation | Statements in one transaction |
|---|---|
| Bootstrap | assert no workspace → insert workspace → insert device → audit |
| Pairing exchange | `SELECT … FOR UPDATE` session → check expiry/consumed/attempts → insert device → set `consumed_at` → audit |
| Commit version | lock document → version `committed` + `storage_key` → `documents.current_version_id`, `revision+1` → `workspaces.storage_used += size` (quota re-checked) → `sync_events` insert |
| Rename / delete / restore | `UPDATE … WHERE id=? AND revision=?` (0 rows → 409) → `sync_events` insert |
| Star / unstar | lock document → if `favorite` differs: set it, `revision+1` → `sync_events` insert (`updated`); otherwise no-op |
| Revoke device | set `revoked_at` → audit (the token is rejected from the next request on) |

## Seed data
- Production: no seed data. The workspace is created by bootstrap.
- Development and tests: `npm run seed:dev` creates a workspace, two devices with printed dev tokens, and sample documents built from **generated** test files (a small PDF and PNGs made by the script), never real documents.

## Retention jobs (implemented: `server/src/housekeeping.ts`, in-process, 1 min after boot then every 6 h)
- Purge documents deleted more than 30 days ago: delete their encrypted files and thumbnails, set versions to `purged`, free their quota, bump the revision and emit a `purged` event. The document row stays as a tombstone so every device learns about it. Restore after 30 days returns `410 GONE`; "Recently deleted" lists only the last 30 days.
- Mark `uploading` versions with no progress for 7 days as `failed` and delete their partial file (quota is charged only at commit).
- Delete pairing sessions that expired more than 1 day ago.
- Covered by two real-database tests (purge + quota + 410 + feed + idempotency; abandoned upload).

## Accounts (migration `002_accounts`, 2026-12-13)
- `users`: `email` (unique, lower-cased), `name`, `password_hash` (`scrypt$N$r$p$salt$hash`), `role` (`user`/`admin`), `status` (`pending` → `approved` / `rejected`; `approved` ↔ `disabled`), `workspace_id` (unique; created on approval), lockout fields (`failed_logins`, `locked_until`), `decided_at/by`, `last_login_at`.
- `workspaces`: no longer a singleton; one per approved user. `storage_quota` is the user's limit (default `DEFAULT_USER_QUOTA_BYTES` = 2 GB).
- `paired_devices.user_id` (NOT NULL, cascade): every sign-in creates a device session for that user in their workspace.
- `password_resets`: SHA-256 of `userId:code`, 10-minute expiry, 5 attempts, newest code only.
- The migration deletes all pre-account workspaces and audit events ("start fresh", owner decision); their encrypted files are removed by the housekeeping orphan sweep.

## Favourites (migration `003_favorites`, 2026-12-14)
- `documents.favorite` (`TINYINT(1)`, default 0) with `ix_doc_favorite (workspace_id, favorite, deleted_at, updated_at)` for the Favourites list.
- `sync_events.type` gains `updated` (appended to the ENUM; existing values keep their order). Emitted only when a star actually changes.

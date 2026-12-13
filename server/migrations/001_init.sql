-- SHM My Doc Scanner — initial schema. Portable to MySQL 8 and MariaDB 10.6+ (see DATABASE_SCHEMA.md).
CREATE TABLE workspaces (
  id                BINARY(16)   NOT NULL PRIMARY KEY,
  singleton         CHAR(1)      NOT NULL DEFAULT 'x',
  name              VARCHAR(120) NOT NULL DEFAULT 'My Documents',
  storage_quota     BIGINT UNSIGNED NOT NULL,
  storage_used      BIGINT UNSIGNED NOT NULL DEFAULT 0,
  created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_single_workspace (singleton)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE paired_devices (
  id                BINARY(16)   NOT NULL PRIMARY KEY,
  workspace_id      BINARY(16)   NOT NULL,
  name              VARCHAR(80)  NOT NULL,
  platform          ENUM('android','web') NOT NULL,
  token_hash        BINARY(32)   NOT NULL,
  token_prefix      CHAR(8)      NOT NULL,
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pairing_sessions (
  id                BINARY(16)   NOT NULL PRIMARY KEY,
  workspace_id      BINARY(16)   NOT NULL,
  created_by        BINARY(16)   NULL,
  secret_hash       BINARY(32)   NOT NULL,
  short_code_hash   BINARY(32)   NOT NULL,
  expires_at        DATETIME(3)  NOT NULL,
  consumed_at       DATETIME(3)  NULL,
  consumed_device   BINARY(16)   NULL,
  failed_attempts   TINYINT UNSIGNED NOT NULL DEFAULT 0,
  created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_pair_code (short_code_hash),
  KEY ix_pair_ws_exp (workspace_id, expires_at),
  CONSTRAINT fk_pair_ws FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  CONSTRAINT fk_pair_creator FOREIGN KEY (created_by) REFERENCES paired_devices(id) ON DELETE CASCADE,
  CONSTRAINT fk_pair_consumer FOREIGN KEY (consumed_device) REFERENCES paired_devices(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE documents (
  id                 BINARY(16)   NOT NULL PRIMARY KEY,
  workspace_id       BINARY(16)   NOT NULL,
  title              VARCHAR(160) NOT NULL,
  kind               ENUM('pdf','image') NOT NULL,
  current_version_id BINARY(16)   NULL,
  revision           INT UNSIGNED NOT NULL DEFAULT 1,
  origin_device      BINARY(16)   NULL,
  page_count         SMALLINT UNSIGNED NULL,
  deleted_at         DATETIME(3)  NULL,
  deleted_by         BINARY(16)   NULL,
  created_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY ix_doc_list (workspace_id, deleted_at, updated_at, id),
  KEY ix_doc_title (workspace_id, title),
  CONSTRAINT fk_doc_ws FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  CONSTRAINT fk_doc_origin FOREIGN KEY (origin_device) REFERENCES paired_devices(id) ON DELETE SET NULL,
  CONSTRAINT fk_doc_deleter FOREIGN KEY (deleted_by) REFERENCES paired_devices(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE document_versions (
  id                BINARY(16)   NOT NULL PRIMARY KEY,
  document_id       BINARY(16)   NOT NULL,
  version_no        INT UNSIGNED NOT NULL,
  status            ENUM('uploading','committed','failed','purged') NOT NULL DEFAULT 'uploading',
  mime_type         VARCHAR(64)  NOT NULL,
  byte_size         BIGINT UNSIGNED NOT NULL,
  sha256            BINARY(32)   NOT NULL,
  bytes_received    BIGINT UNSIGNED NOT NULL DEFAULT 0,
  storage_key       VARCHAR(255) NULL,
  thumb_storage_key VARCHAR(255) NULL,
  uploaded_by       BINARY(16)   NULL,
  committed_at      DATETIME(3)  NULL,
  created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_ver_no (document_id, version_no),
  KEY ix_ver_status (status, updated_at),
  CONSTRAINT fk_ver_doc FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
  CONSTRAINT fk_ver_uploader FOREIGN KEY (uploaded_by) REFERENCES paired_devices(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE documents
  ADD CONSTRAINT fk_doc_current FOREIGN KEY (current_version_id)
  REFERENCES document_versions(id) ON DELETE SET NULL;

CREATE TABLE sync_events (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workspace_id  BINARY(16)   NOT NULL,
  document_id   BINARY(16)   NOT NULL,
  type          ENUM('created','version_committed','renamed','deleted','restored','purged') NOT NULL,
  revision      INT UNSIGNED NOT NULL,
  device_id     BINARY(16)   NULL,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_sync_feed (workspace_id, id),
  CONSTRAINT fk_sync_ws FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  CONSTRAINT fk_sync_doc FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
  CONSTRAINT fk_sync_dev FOREIGN KEY (device_id) REFERENCES paired_devices(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE audit_events (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workspace_id  BINARY(16)   NULL,
  device_id     BINARY(16)   NULL,
  action        VARCHAR(48)  NOT NULL,
  ip_hash       BINARY(32)   NULL,
  detail        TEXT         NULL,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_audit_ws_time (workspace_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

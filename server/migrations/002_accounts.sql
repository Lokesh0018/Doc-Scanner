-- Phase 12: user accounts with admin approval. Each approved user owns one private workspace;
-- every sign-in on a phone or browser is a device (session) in that workspace.
-- "Start fresh" (owner decision, 2026-12-13): pre-account data is removed. Encrypted files of
-- removed workspaces are deleted by the housekeeping orphan sweep.

DELETE FROM audit_events;
DELETE FROM workspaces;

ALTER TABLE workspaces DROP INDEX uq_single_workspace;
ALTER TABLE workspaces DROP COLUMN singleton;

CREATE TABLE users (
  id                  BINARY(16)   NOT NULL PRIMARY KEY,
  email               VARCHAR(254) NOT NULL,
  name                VARCHAR(80)  NOT NULL,
  password_hash       VARCHAR(255) NOT NULL,
  role                ENUM('user','admin') NOT NULL DEFAULT 'user',
  status              ENUM('pending','approved','rejected','disabled') NOT NULL DEFAULT 'pending',
  workspace_id        BINARY(16)   NULL,
  failed_logins       TINYINT UNSIGNED NOT NULL DEFAULT 0,
  locked_until        DATETIME(3)  NULL,
  last_login_at       DATETIME(3)  NULL,
  decided_at          DATETIME(3)  NULL,
  decided_by          BINARY(16)   NULL,
  password_changed_at DATETIME(3)  NULL,
  created_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_user_email (email),
  UNIQUE KEY uq_user_workspace (workspace_id),
  KEY ix_user_status (status, created_at),
  CONSTRAINT fk_user_ws FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE SET NULL,
  CONSTRAINT fk_user_decider FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE paired_devices ADD COLUMN user_id BINARY(16) NOT NULL AFTER workspace_id;
ALTER TABLE paired_devices ADD CONSTRAINT fk_device_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

CREATE TABLE password_resets (
  id          BINARY(16)   NOT NULL PRIMARY KEY,
  user_id     BINARY(16)   NOT NULL,
  code_hash   BINARY(32)   NOT NULL,
  expires_at  DATETIME(3)  NOT NULL,
  attempts    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  consumed_at DATETIME(3)  NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_reset_user (user_id, created_at),
  CONSTRAINT fk_reset_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

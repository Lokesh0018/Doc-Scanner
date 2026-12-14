-- Favourites: a per-document star, synced to every device in the workspace.
-- Toggling a star bumps the document revision and emits an 'updated' sync event.

ALTER TABLE documents ADD COLUMN favorite TINYINT(1) NOT NULL DEFAULT 0 AFTER page_count;
ALTER TABLE documents ADD KEY ix_doc_favorite (workspace_id, favorite, deleted_at, updated_at);

ALTER TABLE sync_events MODIFY COLUMN type ENUM('created','version_committed','renamed','deleted','restored','purged','updated') NOT NULL;

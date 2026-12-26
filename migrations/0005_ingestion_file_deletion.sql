-- Track requested and completed deletion of original uploaded files.
-- Existing manifests remain as tombstones; evidence and revision history are preserved.

ALTER TABLE ingestion_file_manifest ADD COLUMN deletion_status TEXT NOT NULL DEFAULT 'active'
  CHECK (deletion_status IN ('active','pending','deleted'));
ALTER TABLE ingestion_file_manifest ADD COLUMN delete_attempts INTEGER NOT NULL DEFAULT 0
  CHECK (delete_attempts >= 0);
ALTER TABLE ingestion_file_manifest ADD COLUMN delete_available_at TEXT;
ALTER TABLE ingestion_file_manifest ADD COLUMN delete_error_code TEXT;

CREATE INDEX IF NOT EXISTS idx_ingestion_manifest_pending_deletes
  ON ingestion_file_manifest(deletion_status, delete_available_at, deleted_at);

CREATE TABLE IF NOT EXISTS ingestion_file_events (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL REFERENCES ingestion_file_manifest(id),
  job_id TEXT NOT NULL REFERENCES ingestion_jobs(id),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'delete_requested','delete_completed','delete_retry_scheduled'
  )),
  details_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
  created_by TEXT REFERENCES admin_users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_ingestion_file_events_file
  ON ingestion_file_events(file_id, created_at DESC);

CREATE TRIGGER IF NOT EXISTS ingestion_file_events_no_update
BEFORE UPDATE ON ingestion_file_events
BEGIN SELECT RAISE(ABORT, 'ingestion_file_events are immutable'); END;

CREATE TRIGGER IF NOT EXISTS ingestion_file_events_no_delete
BEFORE DELETE ON ingestion_file_events
BEGIN SELECT RAISE(ABORT, 'ingestion_file_events are append-only'); END;

-- Import manifest metadata, idempotency, and auditable job lifecycle.
-- Additive only: migrations 0001 and 0002 are already applied and must not be edited.

ALTER TABLE ingestion_jobs ADD COLUMN idempotency_key TEXT;
ALTER TABLE ingestion_jobs ADD COLUMN request_sha256 TEXT
  CHECK (request_sha256 IS NULL OR (length(request_sha256) = 64 AND request_sha256 NOT GLOB '*[^a-f0-9]*'));
ALTER TABLE ingestion_jobs ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 3
  CHECK (max_attempts BETWEEN 1 AND 10);
ALTER TABLE ingestion_jobs ADD COLUMN available_at TEXT NOT NULL
  DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'));
ALTER TABLE ingestion_jobs ADD COLUMN started_at TEXT;
ALTER TABLE ingestion_jobs ADD COLUMN lease_expires_at TEXT;
ALTER TABLE ingestion_jobs ADD COLUMN last_error_at TEXT;
ALTER TABLE ingestion_jobs ADD COLUMN cancelled_at TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ingestion_jobs_idempotency
  ON ingestion_jobs(person_id, job_type, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_queue
  ON ingestion_jobs(status, available_at, created_at);

CREATE TABLE IF NOT EXISTS ingestion_file_manifest (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  job_id TEXT NOT NULL REFERENCES ingestion_jobs(id),
  source_kind TEXT NOT NULL
    CHECK (source_kind IN ('chat_text','chat_image','audio','questionnaire','other')),
  origin TEXT NOT NULL DEFAULT 'manual_upload'
    CHECK (origin IN ('manual_upload','share_submission','questionnaire','api')),
  original_filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 52428800),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^a-f0-9]*'),
  object_key TEXT NOT NULL UNIQUE,
  upload_status TEXT NOT NULL DEFAULT 'pending_upload'
    CHECK (upload_status IN ('pending_upload','uploaded','failed','deleted')),
  storage_object_id TEXT REFERENCES storage_objects(id),
  created_by TEXT REFERENCES admin_users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  uploaded_at TEXT,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ingestion_manifest_job
  ON ingestion_file_manifest(job_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ingestion_manifest_person
  ON ingestion_file_manifest(person_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ingestion_manifest_person_sha_active
  ON ingestion_file_manifest(person_id, sha256)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS ingestion_job_events (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES ingestion_jobs(id),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'created','upload_started','upload_completed','upload_failed',
    'retry_scheduled','cancelled','processing_started',
    'processing_succeeded','processing_failed','duplicate_detected'
  )),
  details_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
  created_by TEXT REFERENCES admin_users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_ingestion_job_events_job
  ON ingestion_job_events(job_id, created_at DESC);

-- Manifest identity and provenance are immutable. Lifecycle fields may change
-- only through authenticated API operations that append a job event.
CREATE TRIGGER IF NOT EXISTS ingestion_file_manifest_identity_no_update
BEFORE UPDATE OF person_id, job_id, source_kind, origin, original_filename,
  content_type, size_bytes, sha256, object_key, created_by, created_at
ON ingestion_file_manifest
BEGIN SELECT RAISE(ABORT, 'ingestion file manifest identity is immutable'); END;

CREATE TRIGGER IF NOT EXISTS ingestion_file_manifest_no_delete
BEFORE DELETE ON ingestion_file_manifest
BEGIN SELECT RAISE(ABORT, 'ingestion file manifest uses soft deletion'); END;

CREATE TRIGGER IF NOT EXISTS ingestion_job_events_no_update
BEFORE UPDATE ON ingestion_job_events
BEGIN SELECT RAISE(ABORT, 'ingestion_job_events are immutable'); END;

CREATE TRIGGER IF NOT EXISTS ingestion_job_events_no_delete
BEFORE DELETE ON ingestion_job_events
BEGIN SELECT RAISE(ABORT, 'ingestion_job_events are append-only'); END;

CREATE TABLE people (
  id TEXT PRIMARY KEY,
  display_name TEXT,
  notes TEXT,
  created_at TEXT,
  updated_at TEXT,
  archived_at TEXT
);

CREATE TABLE persona_profiles (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  title TEXT,
  current_revision_id TEXT,
  archived_at TEXT
);
CREATE TABLE persona_revisions (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES persona_profiles(id)
);
CREATE TABLE evidence_items (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id)
);
CREATE TABLE evidence_revisions (
  id TEXT PRIMARY KEY,
  evidence_id TEXT NOT NULL REFERENCES evidence_items(id)
);

CREATE TABLE ingestion_jobs (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  job_type TEXT NOT NULL,
  status TEXT NOT NULL,
  cancelled_at TEXT,
  completed_at TEXT,
  started_at TEXT,
  lease_token TEXT,
  lease_expires_at TEXT,
  input_object_ids_json TEXT NOT NULL,
  result_json TEXT,
  attempts INTEGER NOT NULL,
  max_attempts INTEGER NOT NULL,
  error_code TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  available_at TEXT NOT NULL,
  last_error_at TEXT,
  idempotency_key TEXT,
  request_sha256 TEXT,
  updated_at TEXT
);
CREATE TABLE storage_objects (
  id TEXT PRIMARY KEY,
  person_id TEXT REFERENCES people(id),
  object_key TEXT NOT NULL
);
CREATE TABLE ingestion_file_manifest (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  job_id TEXT NOT NULL REFERENCES ingestion_jobs(id),
  storage_object_id TEXT REFERENCES storage_objects(id),
  object_key TEXT,
  deleted_at TEXT,
  deletion_status TEXT
);
CREATE TABLE ingestion_job_events (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES ingestion_jobs(id)
);
CREATE TABLE ingestion_file_events (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL REFERENCES ingestion_file_manifest(id)
);

CREATE TABLE share_links (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  token_hash TEXT NOT NULL,
  permission TEXT NOT NULL,
  expires_at TEXT,
  max_submissions INTEGER,
  created_by TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE TABLE survey_submissions (
  id TEXT PRIMARY KEY,
  share_link_id TEXT NOT NULL REFERENCES share_links(id)
);
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL
);

-- Persona Mirror initial cloud foundation.
-- Apply once to the dedicated development D1 database.
-- Revisions and audit records are append-only; create a new revision to correct data.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  checksum TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner','admin')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  id TEXT PRIMARY KEY,
  admin_user_id TEXT NOT NULL REFERENCES admin_users(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_user ON admin_sessions(admin_user_id);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expiry ON admin_sessions(expires_at);

CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  archived_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_people_updated ON people(updated_at DESC);

CREATE TABLE IF NOT EXISTS persona_profiles (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  title TEXT NOT NULL DEFAULT '默认人格档案',
  current_revision_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  archived_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_persona_profiles_person ON persona_profiles(person_id);

CREATE TABLE IF NOT EXISTS persona_revisions (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES persona_profiles(id),
  revision_number INTEGER NOT NULL CHECK (revision_number > 0),
  change_kind TEXT NOT NULL CHECK (change_kind IN ('initial','regenerate','manual_edit','restore','import')),
  summary TEXT NOT NULL DEFAULT '',
  portrait_style TEXT NOT NULL DEFAULT 'faithful',
  full_prompt TEXT NOT NULL DEFAULT '',
  compact_prompt TEXT NOT NULL DEFAULT '',
  samples_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(samples_json)),
  result_json TEXT NOT NULL CHECK (json_valid(result_json)),
  evidence_manifest_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(evidence_manifest_json)),
  created_by TEXT REFERENCES admin_users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(profile_id, revision_number)
);
CREATE INDEX IF NOT EXISTS idx_persona_revisions_profile ON persona_revisions(profile_id, revision_number DESC);

CREATE TABLE IF NOT EXISTS evidence_items (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  source_type TEXT NOT NULL CHECK (source_type IN ('chat_text','chat_image','audio','questionnaire','manual_note','other')),
  speaker TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL DEFAULT '',
  context_text TEXT NOT NULL DEFAULT '',
  occurred_at TEXT,
  verification_state TEXT NOT NULL DEFAULT 'unreviewed' CHECK (verification_state IN ('unreviewed','verified','corrected','rejected')),
  current_revision_number INTEGER NOT NULL DEFAULT 1,
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_evidence_person ON evidence_items(person_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_evidence_state ON evidence_items(verification_state);

CREATE TABLE IF NOT EXISTS evidence_revisions (
  id TEXT PRIMARY KEY,
  evidence_id TEXT NOT NULL REFERENCES evidence_items(id),
  revision_number INTEGER NOT NULL CHECK (revision_number > 0),
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  change_reason TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES admin_users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(evidence_id, revision_number)
);
CREATE INDEX IF NOT EXISTS idx_evidence_revisions_item ON evidence_revisions(evidence_id, revision_number DESC);

CREATE TABLE IF NOT EXISTS model_catalog (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  context_window INTEGER NOT NULL DEFAULT 0,
  input_cost_per_million REAL,
  output_cost_per_million REAL,
  capabilities_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(capabilities_json)),
  benchmark_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(benchmark_json)),
  last_tested_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(provider, model_key)
);

CREATE TABLE IF NOT EXISTS ai_role_assignments (
  role TEXT PRIMARY KEY,
  strategy TEXT NOT NULL DEFAULT 'automatic' CHECK (strategy IN ('automatic','manual')),
  model_id TEXT REFERENCES model_catalog(id),
  policy TEXT NOT NULL DEFAULT 'balanced' CHECK (policy IN ('quality','balanced','cost')),
  updated_by TEXT REFERENCES admin_users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS storage_objects (
  id TEXT PRIMARY KEY,
  person_id TEXT REFERENCES people(id),
  provider TEXT NOT NULL,
  bucket_name TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL DEFAULT '',
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  sha256 TEXT NOT NULL,
  encryption_mode TEXT NOT NULL DEFAULT 'server',
  created_by TEXT REFERENCES admin_users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_storage_objects_person ON storage_objects(person_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ingestion_jobs (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  job_type TEXT NOT NULL CHECK (job_type IN ('import','ocr','transcribe','analyze','synthesize','review')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','cancelled')),
  input_object_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(input_object_ids_json)),
  result_json TEXT CHECK (result_json IS NULL OR json_valid(result_json)),
  error_code TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES admin_users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_status ON ingestion_jobs(status, created_at);

CREATE TABLE IF NOT EXISTS share_links (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  token_hash TEXT NOT NULL UNIQUE,
  permission TEXT NOT NULL DEFAULT 'survey_and_initial_result'
    CHECK (permission IN ('survey_only','survey_and_initial_result')),
  expires_at TEXT,
  max_submissions INTEGER NOT NULL DEFAULT 1 CHECK (max_submissions > 0),
  created_by TEXT REFERENCES admin_users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS survey_submissions (
  id TEXT PRIMARY KEY,
  share_link_id TEXT NOT NULL REFERENCES share_links(id),
  answers_json TEXT NOT NULL CHECK (json_valid(answers_json)),
  initial_result_json TEXT CHECK (initial_result_json IS NULL OR json_valid(initial_result_json)),
  submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_submissions_share ON survey_submissions(share_link_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES admin_users(id),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_log(target_type, target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);

-- Guard against accidental in-place edits: corrections create a new revision.
CREATE TRIGGER IF NOT EXISTS persona_revisions_no_update
BEFORE UPDATE ON persona_revisions
BEGIN SELECT RAISE(ABORT, 'persona_revisions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS persona_revisions_no_delete
BEFORE DELETE ON persona_revisions
BEGIN SELECT RAISE(ABORT, 'persona_revisions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS evidence_revisions_no_update
BEFORE UPDATE ON evidence_revisions
BEGIN SELECT RAISE(ABORT, 'evidence_revisions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS evidence_revisions_no_delete
BEFORE DELETE ON evidence_revisions
BEGIN SELECT RAISE(ABORT, 'evidence_revisions are immutable'); END;

CREATE TRIGGER IF NOT EXISTS audit_log_no_update
BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

CREATE TRIGGER IF NOT EXISTS audit_log_no_delete
BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

INSERT OR IGNORE INTO schema_migrations(version, description, checksum)
VALUES ('0001', 'Initial cloud foundation with immutable revisions and audit log', 'persona-mirror-0001-2026-12-26');

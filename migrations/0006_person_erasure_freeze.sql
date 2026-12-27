-- Person-level erasure freeze and guarded access to immutable history.
-- Additive only: migrations 0001-0005 are already applied and must not be edited.
-- A pending person remains addressable only so the erasure worker can resume safely.

ALTER TABLE people ADD COLUMN erasure_status TEXT NOT NULL DEFAULT 'active'
  CHECK (erasure_status IN ('active','pending'));
ALTER TABLE people ADD COLUMN erasure_requested_at TEXT;

CREATE INDEX IF NOT EXISTS idx_people_erasure_pending
  ON people(erasure_status, erasure_requested_at, id);

-- Once pending, the person record itself cannot be edited or reactivated.
CREATE TRIGGER IF NOT EXISTS people_erasure_pending_update
BEFORE UPDATE ON people
WHEN OLD.erasure_status = 'pending'
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

-- Freeze all current and reserved person-scoped write paths at the database
-- boundary, so a request already in flight cannot write after the freeze.
CREATE TRIGGER IF NOT EXISTS persona_profiles_erasure_insert
BEFORE INSERT ON persona_profiles
WHEN EXISTS (SELECT 1 FROM people WHERE id = NEW.person_id AND erasure_status = 'pending')
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS persona_profiles_erasure_update
BEFORE UPDATE ON persona_profiles
WHEN EXISTS (SELECT 1 FROM people WHERE id IN (OLD.person_id, NEW.person_id) AND erasure_status = 'pending')
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS persona_revisions_erasure_insert
BEFORE INSERT ON persona_revisions
WHEN EXISTS (
  SELECT 1 FROM persona_profiles pp JOIN people p ON p.id = pp.person_id
  WHERE pp.id = NEW.profile_id AND p.erasure_status = 'pending'
)
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS evidence_items_erasure_insert
BEFORE INSERT ON evidence_items
WHEN EXISTS (SELECT 1 FROM people WHERE id = NEW.person_id AND erasure_status = 'pending')
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS evidence_items_erasure_update
BEFORE UPDATE ON evidence_items
WHEN EXISTS (SELECT 1 FROM people WHERE id IN (OLD.person_id, NEW.person_id) AND erasure_status = 'pending')
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS evidence_revisions_erasure_insert
BEFORE INSERT ON evidence_revisions
WHEN EXISTS (
  SELECT 1 FROM evidence_items e JOIN people p ON p.id = e.person_id
  WHERE e.id = NEW.evidence_id AND p.erasure_status = 'pending'
)
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS ingestion_jobs_erasure_insert
BEFORE INSERT ON ingestion_jobs
WHEN EXISTS (SELECT 1 FROM people WHERE id = NEW.person_id AND erasure_status = 'pending')
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS ingestion_jobs_erasure_update
BEFORE UPDATE ON ingestion_jobs
WHEN EXISTS (SELECT 1 FROM people WHERE id = OLD.person_id AND erasure_status = 'pending')
  AND NOT (
    NEW.status = 'cancelled' AND NEW.cancelled_at IS NOT NULL AND
    NEW.completed_at IS NOT NULL AND NEW.started_at IS NULL AND
    NEW.lease_token IS NULL AND NEW.lease_expires_at IS NULL AND
    NEW.id = OLD.id AND NEW.person_id = OLD.person_id AND
    NEW.job_type = OLD.job_type AND NEW.input_object_ids_json = OLD.input_object_ids_json AND
    NEW.result_json IS OLD.result_json AND NEW.error_code IS OLD.error_code AND
    NEW.attempts = OLD.attempts AND NEW.max_attempts = OLD.max_attempts AND
    NEW.created_by IS OLD.created_by AND NEW.created_at = OLD.created_at AND
    NEW.available_at = OLD.available_at AND NEW.last_error_at IS OLD.last_error_at AND
    NEW.idempotency_key IS OLD.idempotency_key AND
    NEW.request_sha256 IS OLD.request_sha256
  )
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS ingestion_file_manifest_erasure_insert
BEFORE INSERT ON ingestion_file_manifest
WHEN EXISTS (SELECT 1 FROM people WHERE id = NEW.person_id AND erasure_status = 'pending')
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS ingestion_file_manifest_erasure_update
BEFORE UPDATE ON ingestion_file_manifest
WHEN EXISTS (SELECT 1 FROM people WHERE id IN (OLD.person_id, NEW.person_id) AND erasure_status = 'pending')
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS storage_objects_erasure_insert
BEFORE INSERT ON storage_objects
WHEN NEW.person_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM people WHERE id = NEW.person_id AND erasure_status = 'pending')
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS storage_objects_erasure_update
BEFORE UPDATE ON storage_objects
WHEN EXISTS (
  SELECT 1 FROM people
  WHERE id IN (OLD.person_id, NEW.person_id) AND erasure_status = 'pending'
)
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS share_links_erasure_insert
BEFORE INSERT ON share_links
WHEN EXISTS (SELECT 1 FROM people WHERE id = NEW.person_id AND erasure_status = 'pending')
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

-- Revoking an existing link is the only permitted mutation while erasure starts.
CREATE TRIGGER IF NOT EXISTS share_links_erasure_update
BEFORE UPDATE ON share_links
WHEN EXISTS (SELECT 1 FROM people WHERE id = OLD.person_id AND erasure_status = 'pending')
  AND NOT (
    OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND
    NEW.id = OLD.id AND NEW.person_id = OLD.person_id AND
    NEW.token_hash = OLD.token_hash AND NEW.permission = OLD.permission AND
    NEW.expires_at IS OLD.expires_at AND NEW.max_submissions = OLD.max_submissions AND
    NEW.created_by IS OLD.created_by AND NEW.created_at = OLD.created_at
  )
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS survey_submissions_erasure_insert
BEFORE INSERT ON survey_submissions
WHEN EXISTS (
  SELECT 1 FROM share_links sl JOIN people p ON p.id = sl.person_id
  WHERE sl.id = NEW.share_link_id AND p.erasure_status = 'pending'
)
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS ingestion_job_events_erasure_insert
BEFORE INSERT ON ingestion_job_events
WHEN EXISTS (
  SELECT 1 FROM ingestion_jobs j JOIN people p ON p.id = j.person_id
  WHERE j.id = NEW.job_id AND p.erasure_status = 'pending'
)
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS ingestion_file_events_erasure_insert
BEFORE INSERT ON ingestion_file_events
WHEN EXISTS (
  SELECT 1 FROM ingestion_file_manifest f JOIN people p ON p.id = f.person_id
  WHERE f.id = NEW.file_id AND p.erasure_status = 'pending'
)
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

CREATE TRIGGER IF NOT EXISTS audit_log_erasure_insert
BEFORE INSERT ON audit_log
WHEN
  (NEW.target_type = 'person' AND EXISTS (
    SELECT 1 FROM people p WHERE p.id = NEW.target_id AND p.erasure_status = 'pending'
  )) OR
  (NEW.target_type = 'evidence_item' AND EXISTS (
    SELECT 1 FROM evidence_items e JOIN people p ON p.id = e.person_id
    WHERE e.id = NEW.target_id AND p.erasure_status = 'pending'
  )) OR
  (NEW.target_type = 'ingestion_job' AND EXISTS (
    SELECT 1 FROM ingestion_jobs j JOIN people p ON p.id = j.person_id
    WHERE j.id = NEW.target_id AND p.erasure_status = 'pending'
  )) OR
  (NEW.target_type = 'ingestion_file' AND EXISTS (
    SELECT 1 FROM ingestion_file_manifest f JOIN people p ON p.id = f.person_id
    WHERE f.id = NEW.target_id AND p.erasure_status = 'pending'
  )) OR
  (NEW.target_type = 'persona_profile' AND EXISTS (
    SELECT 1 FROM persona_profiles pp JOIN people p ON p.id = pp.person_id
    WHERE pp.id = NEW.target_id AND p.erasure_status = 'pending'
  )) OR
  (NEW.target_type = 'storage_object' AND EXISTS (
    SELECT 1 FROM storage_objects so JOIN people p
      ON p.erasure_status = 'pending'
    WHERE so.id = NEW.target_id AND (
      so.person_id = p.id OR
      substr(so.object_key, 1, length('people/' || p.id || '/')) = 'people/' || p.id || '/'
    )
  ))
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

-- The existing append-only triggers must permit deletion only while a matching
-- person is frozen. Keep updates prohibited, and keep ordinary deletes blocked.
DROP TRIGGER IF EXISTS persona_revisions_no_delete;
CREATE TRIGGER persona_revisions_erasure_delete
BEFORE DELETE ON persona_revisions
WHEN NOT EXISTS (
  SELECT 1 FROM persona_profiles pp JOIN people p ON p.id = pp.person_id
  WHERE pp.id = OLD.profile_id AND p.erasure_status = 'pending'
)
BEGIN SELECT RAISE(ABORT, 'persona revision deletion requires person erasure'); END;

DROP TRIGGER IF EXISTS evidence_revisions_no_delete;
CREATE TRIGGER evidence_revisions_erasure_delete
BEFORE DELETE ON evidence_revisions
WHEN NOT EXISTS (
  SELECT 1 FROM evidence_items e JOIN people p ON p.id = e.person_id
  WHERE e.id = OLD.evidence_id AND p.erasure_status = 'pending'
)
BEGIN SELECT RAISE(ABORT, 'evidence revision deletion requires person erasure'); END;

DROP TRIGGER IF EXISTS ingestion_file_manifest_no_delete;
CREATE TRIGGER ingestion_file_manifest_erasure_delete
BEFORE DELETE ON ingestion_file_manifest
WHEN NOT EXISTS (
  SELECT 1 FROM people p WHERE p.id = OLD.person_id AND p.erasure_status = 'pending'
)
BEGIN SELECT RAISE(ABORT, 'file manifest deletion requires person erasure'); END;

DROP TRIGGER IF EXISTS ingestion_job_events_no_delete;
CREATE TRIGGER ingestion_job_events_erasure_delete
BEFORE DELETE ON ingestion_job_events
WHEN NOT EXISTS (
  SELECT 1 FROM ingestion_jobs j JOIN people p ON p.id = j.person_id
  WHERE j.id = OLD.job_id AND p.erasure_status = 'pending'
)
BEGIN SELECT RAISE(ABORT, 'job event deletion requires person erasure'); END;

DROP TRIGGER IF EXISTS ingestion_file_events_no_delete;
CREATE TRIGGER ingestion_file_events_erasure_delete
BEFORE DELETE ON ingestion_file_events
WHEN NOT EXISTS (
  SELECT 1 FROM ingestion_file_manifest f JOIN people p ON p.id = f.person_id
  WHERE f.id = OLD.file_id AND p.erasure_status = 'pending'
)
BEGIN SELECT RAISE(ABORT, 'file event deletion requires person erasure'); END;

DROP TRIGGER IF EXISTS audit_log_no_delete;
CREATE TRIGGER audit_log_erasure_delete
BEFORE DELETE ON audit_log
WHEN NOT (
  (OLD.target_type = 'person' AND EXISTS (
    SELECT 1 FROM people p WHERE p.id = OLD.target_id AND p.erasure_status = 'pending'
  )) OR
  (OLD.target_type = 'evidence_item' AND EXISTS (
    SELECT 1 FROM evidence_items e JOIN people p ON p.id = e.person_id
    WHERE e.id = OLD.target_id AND p.erasure_status = 'pending'
  )) OR
  (OLD.target_type = 'ingestion_job' AND EXISTS (
    SELECT 1 FROM ingestion_jobs j JOIN people p ON p.id = j.person_id
    WHERE j.id = OLD.target_id AND p.erasure_status = 'pending'
  )) OR
  (OLD.target_type = 'ingestion_file' AND EXISTS (
    SELECT 1 FROM ingestion_file_manifest f JOIN people p ON p.id = f.person_id
    WHERE f.id = OLD.target_id AND p.erasure_status = 'pending'
  )) OR
  (OLD.target_type = 'persona_profile' AND EXISTS (
    SELECT 1 FROM persona_profiles pp JOIN people p ON p.id = pp.person_id
    WHERE pp.id = OLD.target_id AND p.erasure_status = 'pending'
  )) OR
  (OLD.target_type = 'storage_object' AND EXISTS (
    SELECT 1 FROM storage_objects so JOIN people p
      ON p.erasure_status = 'pending'
    WHERE so.id = OLD.target_id AND (
      so.person_id = p.id OR
      substr(so.object_key, 1, length('people/' || p.id || '/')) = 'people/' || p.id || '/'
    )
  ))
)
BEGIN SELECT RAISE(ABORT, 'audit deletion requires person erasure'); END;


-- The people parent row may only be removed after the controlled freeze.
CREATE TRIGGER IF NOT EXISTS people_erasure_delete
BEFORE DELETE ON people
WHEN OLD.erasure_status != 'pending'
BEGIN SELECT RAISE(ABORT, 'person deletion requires person erasure'); END;

-- Only an unlinked global aggregate is retained after person erasure.
-- No individual ID, timestamp, receipt, filename, hash or mapping is stored.
CREATE TABLE IF NOT EXISTS person_erasure_metrics (
  singleton TEXT PRIMARY KEY CHECK (singleton = 'global'),
  completed_count INTEGER NOT NULL DEFAULT 0 CHECK (completed_count >= 0)
);
INSERT OR IGNORE INTO person_erasure_metrics (singleton, completed_count)
VALUES ('global', 0);


-- Uploads already in flight at the moment of freeze must finish (or expire)
-- before object enumeration starts, otherwise a late PUT could recreate an
-- object after the erasure scan has reported an empty prefix.
CREATE TABLE IF NOT EXISTS person_storage_operations (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  operation_type TEXT NOT NULL CHECK (operation_type IN ('upload')),
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_person_storage_operations_person_expiry
  ON person_storage_operations(person_id, expires_at);

CREATE TRIGGER IF NOT EXISTS person_storage_operations_erasure_insert
BEFORE INSERT ON person_storage_operations
WHEN EXISTS (
  SELECT 1 FROM people WHERE id = NEW.person_id AND erasure_status = 'pending'
)
BEGIN SELECT RAISE(ABORT, 'person erasure is pending'); END;

-- Global anonymous failure-attempt counters only. No person-linked dimensions.
CREATE TABLE IF NOT EXISTS person_erasure_diagnostics (
  singleton TEXT PRIMARY KEY CHECK (singleton = 'global'),
  configuration_failures INTEGER NOT NULL DEFAULT 0 CHECK (configuration_failures >= 0 AND typeof(configuration_failures) = 'integer'),
  bucket_topology_blocks INTEGER NOT NULL DEFAULT 0 CHECK (bucket_topology_blocks >= 0 AND typeof(bucket_topology_blocks) = 'integer'),
  inventory_scope_blocks INTEGER NOT NULL DEFAULT 0 CHECK (inventory_scope_blocks >= 0 AND typeof(inventory_scope_blocks) = 'integer'),
  listing_failures INTEGER NOT NULL DEFAULT 0 CHECK (listing_failures >= 0 AND typeof(listing_failures) = 'integer'),
  object_delete_failures INTEGER NOT NULL DEFAULT 0 CHECK (object_delete_failures >= 0 AND typeof(object_delete_failures) = 'integer'),
  database_failures INTEGER NOT NULL DEFAULT 0 CHECK (database_failures >= 0 AND typeof(database_failures) = 'integer'),
  unexpected_failures INTEGER NOT NULL DEFAULT 0 CHECK (unexpected_failures >= 0 AND typeof(unexpected_failures) = 'integer')
);
INSERT OR IGNORE INTO person_erasure_diagnostics (
  singleton, configuration_failures, bucket_topology_blocks,
  inventory_scope_blocks, listing_failures, object_delete_failures,
  database_failures, unexpected_failures
) VALUES ('global', 0, 0, 0, 0, 0, 0, 0);

CREATE TRIGGER IF NOT EXISTS person_erasure_diagnostics_no_delete
BEFORE DELETE ON person_erasure_diagnostics
BEGIN SELECT RAISE(ABORT, 'global erasure diagnostics cannot be deleted'); END;

-- Add explicit lease ownership to import jobs.
-- Migration 0003 is already applied; do not edit it.

ALTER TABLE ingestion_jobs ADD COLUMN lease_token TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ingestion_jobs_lease_token
  ON ingestion_jobs(lease_token)
  WHERE lease_token IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_expired_lease
  ON ingestion_jobs(status, lease_expires_at)
  WHERE status = 'running';

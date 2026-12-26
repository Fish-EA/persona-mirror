-- Cloudflare Access-backed admin identities and per-admin API write limits.
-- Apply only after checking schema_migrations; do not edit after application.

ALTER TABLE admin_users
  ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'cloudflare_access'
  CHECK (auth_provider IN ('cloudflare_access'));

CREATE INDEX IF NOT EXISTS idx_admin_users_active_role
  ON admin_users(is_active, role);

CREATE TABLE IF NOT EXISTS api_rate_limits (
  rate_key TEXT PRIMARY KEY,
  window_started_at TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  updated_at TEXT NOT NULL
);

-- The release process records this migration with the SHA-256 of this file.

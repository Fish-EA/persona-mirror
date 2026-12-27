import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const migrationPath = fileURLToPath(new URL("../migrations/0007_share_link_survey_mode.sql", import.meta.url));
const python = [
  "import sqlite3, sys",
  "db = sqlite3.connect(':memory:')",
  "db.execute('PRAGMA foreign_keys = ON')",
  "db.executescript('CREATE TABLE share_links (id TEXT PRIMARY KEY, person_id TEXT NOT NULL, token_hash TEXT NOT NULL, permission TEXT NOT NULL, expires_at TEXT, max_submissions INTEGER NOT NULL, created_by TEXT, created_at TEXT NOT NULL, revoked_at TEXT);')",
  "db.execute('INSERT INTO share_links (id, person_id, token_hash, permission, max_submissions, created_at) VALUES (?, ?, ?, ?, ?, ?)', ('legacy', 'p1', 'hash', 'survey_only', 1, 't0'))",
  "db.executescript(open(sys.argv[1], encoding='utf-8').read())",
  "assert db.execute('SELECT survey_mode FROM share_links WHERE id = ?', ('legacy',)).fetchone() == ('deep',)",
  "db.execute('INSERT INTO share_links (id, person_id, token_hash, permission, survey_mode, max_submissions, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', ('quick', 'p1', 'h2', 'survey_only', 'quick', 1, 't1'))",
  "db.execute('INSERT INTO share_links (id, person_id, token_hash, permission, survey_mode, max_submissions, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', ('deep', 'p1', 'h3', 'survey_only', 'deep', 1, 't1'))",
  "try:",
  "    db.execute('INSERT INTO share_links (id, person_id, token_hash, permission, survey_mode, max_submissions, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', ('invalid', 'p1', 'h4', 'survey_only', 'tiny', 1, 't1'))",
  "except sqlite3.IntegrityError:",
  "    pass",
  "else:",
  "    raise AssertionError('invalid survey_mode was accepted')",
  "assert db.execute('SELECT id, survey_mode FROM share_links ORDER BY id').fetchall() == [('deep', 'deep'), ('legacy', 'deep'), ('quick', 'quick')]",
  "print('migration 0007 SQLite checks passed')",
].join('\n');

test("migration 0007 binds share links to the original quick/deep modes", (t) => {
  const result = spawnSync("python3", ["-c", python, migrationPath], { encoding: "utf8", timeout: 15000 });
  if (result.error?.code === "ENOENT") { t.skip("python3 is unavailable; CI runner includes Python SQLite"); return; }
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /migration 0007 SQLite checks passed/);
});

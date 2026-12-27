import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const schemaPath = fileURLToPath(
  new URL("./fixtures/person-erasure-schema.sql", import.meta.url),
);
const migrationPath = fileURLToPath(
  new URL("../migrations/0006_person_erasure_freeze.sql", import.meta.url),
);
const python = [
  "import sqlite3, sys",
  "db = sqlite3.connect(':memory:')",
  "db.execute('PRAGMA foreign_keys = ON')",
  "db.executescript(open(sys.argv[1], encoding='utf-8').read())",
  "db.executescript(open(sys.argv[2], encoding='utf-8').read())",
  "def add_person(person_id):",
  "    db.execute('INSERT INTO people (id) VALUES (?)', (person_id,))",
  "def must_abort(sql, params, message):",
  "    try:",
  "        db.execute(sql, params)",
  "    except sqlite3.IntegrityError as error:",
  "        assert message in str(error), (message, str(error))",
  "        return",
  "    raise AssertionError('statement unexpectedly succeeded: ' + sql)",
  "add_person('revision-owner')",
  "db.execute('INSERT INTO evidence_items (id, person_id) VALUES (?, ?)', ('e1', 'revision-owner'))",
  "db.execute('INSERT INTO evidence_revisions (id, evidence_id) VALUES (?, ?)', ('er1', 'e1'))",
  "db.execute('INSERT INTO audit_log (id, target_type, target_id) VALUES (?, ?, ?)', ('a1', 'evidence_item', 'e1'))",
  "must_abort('DELETE FROM evidence_revisions WHERE id = ?', ('er1',), 'evidence revision deletion requires person erasure')",
  "db.execute('UPDATE people SET erasure_status = ?, erasure_requested_at = ? WHERE id = ?', ('pending', 't1', 'revision-owner'))",
  "must_abort('UPDATE people SET display_name = ? WHERE id = ?', ('changed', 'revision-owner'), 'person erasure is pending')",
  "must_abort('INSERT INTO evidence_items (id, person_id) VALUES (?, ?)', ('e2', 'revision-owner'), 'person erasure is pending')",
  "must_abort('INSERT INTO person_storage_operations (id, person_id, operation_type, started_at, expires_at) VALUES (?, ?, ?, ?, ?)', ('op-late', 'revision-owner', 'upload', 't0', 't2'), 'person erasure is pending')",
  "db.execute('DELETE FROM audit_log WHERE id = ?', ('a1',))",
  "db.execute('DELETE FROM evidence_revisions WHERE id = ?', ('er1',))",
  "db.execute('DELETE FROM evidence_items WHERE id = ?', ('e1',))",
  "db.execute('DELETE FROM people WHERE id = ?', ('revision-owner',))",
  "add_person('active-parent')",
  "must_abort('DELETE FROM people WHERE id = ?', ('active-parent',), 'person deletion requires person erasure')",
  "db.execute('UPDATE people SET erasure_status = ? WHERE id = ?', ('pending', 'active-parent'))",
  "db.execute('DELETE FROM people WHERE id = ?', ('active-parent',))",
  "add_person('job-owner')",
  "db.execute('INSERT INTO ingestion_jobs (id, person_id, job_type, status, input_object_ids_json, attempts, max_attempts, created_at, available_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', ('j1', 'job-owner', 'import', 'running', '[]', 1, 3, 't0', 't0'))",
  "db.execute('UPDATE people SET erasure_status = ? WHERE id = ?', ('pending', 'job-owner'))",
  "db.execute('UPDATE ingestion_jobs SET status = ?, cancelled_at = ?, completed_at = ?, started_at = NULL, lease_token = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?', ('cancelled', 't1', 't1', 't1', 'j1'))",
  "must_abort('UPDATE ingestion_jobs SET result_json = ? WHERE id = ?', ('late-result', 'j1'), 'person erasure is pending')",
  "add_person('share-owner')",
  "db.execute('INSERT INTO share_links (id, person_id, token_hash, permission, created_at) VALUES (?, ?, ?, ?, ?)', ('s1', 'share-owner', 'hash', 'submit', 't0'))",
  "db.execute('UPDATE people SET erasure_status = ? WHERE id = ?', ('pending', 'share-owner'))",
  "db.execute('UPDATE share_links SET revoked_at = ? WHERE id = ?', ('t1', 's1'))",
  "must_abort('UPDATE share_links SET permission = ? WHERE id = ?', ('read', 's1'), 'person erasure is pending')",
  "must_abort('INSERT INTO survey_submissions (id, share_link_id) VALUES (?, ?)', ('ss-late', 's1'), 'person erasure is pending')",
  "add_person('upload-owner')",
  "db.execute('INSERT INTO person_storage_operations (id, person_id, operation_type, started_at, expires_at) VALUES (?, ?, ?, ?, ?)', ('op1', 'upload-owner', 'upload', 't0', 't2'))",
  "db.execute('UPDATE people SET erasure_status = ? WHERE id = ?', ('pending', 'upload-owner'))",
  "assert db.execute('SELECT COUNT(*) FROM person_storage_operations WHERE person_id = ? AND expires_at > ?', ('upload-owner', 't1')).fetchone()[0] == 1",
  "db.execute('DELETE FROM person_storage_operations WHERE id = ?', ('op1',))",
  "columns = [row[1] for row in db.execute('PRAGMA table_info(person_erasure_metrics)')]",
  "assert columns == ['singleton', 'completed_count'], columns",
  "assert db.execute('SELECT singleton, completed_count FROM person_erasure_metrics').fetchall() == [('global', 0)]",
  "diagnostic_columns = [row[1] for row in db.execute('PRAGMA table_info(person_erasure_diagnostics)')]",
  "assert diagnostic_columns == ['singleton','configuration_failures','bucket_topology_blocks','inventory_scope_blocks','listing_failures','object_delete_failures','database_failures','unexpected_failures'], diagnostic_columns",
  "assert db.execute('SELECT * FROM person_erasure_diagnostics').fetchall() == [('global',0,0,0,0,0,0,0)]",
  "must_abort('DELETE FROM person_erasure_diagnostics WHERE singleton = ?', ('global',), 'global erasure diagnostics cannot be deleted')",
  "must_abort('INSERT INTO person_erasure_diagnostics (singleton) VALUES (?)', ('person-row',), 'CHECK constraint failed')",
  "assert db.execute('SELECT COUNT(*) FROM person_erasure_diagnostics').fetchone()[0] == 1",
  "print('migration 0006 SQLite checks passed')",
].join("\n");

test("migration 0006 executes in SQLite and enforces freeze / erasure trigger boundaries", (t) => {
  const result = spawnSync("python3", ["-c", python, schemaPath, migrationPath], {
    encoding: "utf8",
    timeout: 15_000,
  });
  if (result.error?.code === "ENOENT") {
    t.skip("python3 is unavailable; CI runner includes Python SQLite");
    return;
  }
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /migration 0006 SQLite checks passed/);
});

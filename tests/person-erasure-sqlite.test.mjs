import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { finalizePersonErasure } from "../src/ingestion/person-erasure.mjs";

const schemaPath = fileURLToPath(new URL("./fixtures/person-erasure-schema.sql", import.meta.url));
const migrationPath = fileURLToPath(new URL("../migrations/0006_person_erasure_freeze.sql", import.meta.url));

const python = [
  "import json, sqlite3, sys",
  "db = sqlite3.connect(':memory:')",
  "db.execute('PRAGMA foreign_keys = ON')",
  "db.executescript(open(sys.argv[1], encoding='utf-8').read())",
  "db.executescript(open(sys.argv[2], encoding='utf-8').read())",
  "add = lambda sql, args=(): db.execute(sql, args)",
  "add('INSERT INTO people (id, display_name) VALUES (?, ?)', ('person-test', '测试人物'))",
  "add('INSERT INTO people (id, display_name) VALUES (?, ?)', ('person-other', '其他人物'))",
  "add('INSERT INTO persona_profiles (id, person_id, title) VALUES (?, ?, ?)', ('profile-1', 'person-test', 'profile'))",
  "add('INSERT INTO persona_profiles (id, person_id, title) VALUES (?, ?, ?)', ('profile-2', 'person-other', 'profile'))",
  "add('INSERT INTO persona_revisions (id, profile_id) VALUES (?, ?)', ('profile-rev-1', 'profile-1'))",
  "add('INSERT INTO persona_revisions (id, profile_id) VALUES (?, ?)', ('profile-rev-2', 'profile-2'))",
  "add('INSERT INTO evidence_items (id, person_id) VALUES (?, ?)', ('evidence-1', 'person-test'))",
  "add('INSERT INTO evidence_items (id, person_id) VALUES (?, ?)', ('evidence-2', 'person-other'))",
  "add('INSERT INTO evidence_revisions (id, evidence_id) VALUES (?, ?)', ('evidence-rev-1', 'evidence-1'))",
  "add('INSERT INTO evidence_revisions (id, evidence_id) VALUES (?, ?)', ('evidence-rev-2', 'evidence-2'))",
  "add('INSERT INTO ingestion_jobs (id, person_id, job_type, status, input_object_ids_json, attempts, max_attempts, created_at, available_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', ('job-1', 'person-test', 'import', 'cancelled', '[]', 1, 3, 't0', 't0'))",
  "add('INSERT INTO ingestion_jobs (id, person_id, job_type, status, input_object_ids_json, attempts, max_attempts, created_at, available_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', ('job-2', 'person-other', 'import', 'queued', '[]', 0, 3, 't0', 't0'))",
  "add('INSERT INTO storage_objects (id, person_id, object_key) VALUES (?, ?, ?)', ('storage-1', 'person-test', 'people/person-test/imports/f1/hash'))",
  "add('INSERT INTO storage_objects (id, person_id, object_key) VALUES (?, ?, ?)', ('storage-2', 'person-other', 'people/person-other/imports/f2/hash'))",
  "add('INSERT INTO ingestion_file_manifest (id, person_id, job_id, storage_object_id, deletion_status) VALUES (?, ?, ?, ?, ?)', ('file-1', 'person-test', 'job-1', 'storage-1', 'active'))",
  "add('INSERT INTO ingestion_file_manifest (id, person_id, job_id, storage_object_id, deletion_status) VALUES (?, ?, ?, ?, ?)', ('file-2', 'person-other', 'job-2', 'storage-2', 'active'))",
  "add('INSERT INTO ingestion_job_events (id, job_id) VALUES (?, ?)', ('job-event-1', 'job-1'))",
  "add('INSERT INTO ingestion_job_events (id, job_id) VALUES (?, ?)', ('job-event-2', 'job-2'))",
  "add('INSERT INTO ingestion_file_events (id, file_id) VALUES (?, ?)', ('file-event-1', 'file-1'))",
  "add('INSERT INTO ingestion_file_events (id, file_id) VALUES (?, ?)', ('file-event-2', 'file-2'))",
  "add('INSERT INTO share_links (id, person_id, token_hash, permission, created_at) VALUES (?, ?, ?, ?, ?)', ('share-1', 'person-test', 'hash-1', 'submit', 't0'))",
  "add('INSERT INTO share_links (id, person_id, token_hash, permission, created_at) VALUES (?, ?, ?, ?, ?)', ('share-2', 'person-other', 'hash-2', 'submit', 't0'))",
  "add('INSERT INTO survey_submissions (id, share_link_id) VALUES (?, ?)', ('submission-1', 'share-1'))",
  "add('INSERT INTO survey_submissions (id, share_link_id) VALUES (?, ?)', ('submission-2', 'share-2'))",
  "for target, identity in [('person','person-test'),('evidence_item','evidence-1'),('ingestion_job','job-1'),('ingestion_file','file-1'),('persona_profile','profile-1'),('storage_object','storage-1')]: add('INSERT INTO audit_log (id, target_type, target_id) VALUES (?, ?, ?)', ('audit-'+target, target, identity))",
  "add('INSERT INTO audit_log (id, target_type, target_id) VALUES (?, ?, ?)', ('audit-other','evidence_item','evidence-2'))",
  "add('INSERT INTO person_storage_operations (id, person_id, operation_type, started_at, expires_at) VALUES (?, ?, ?, ?, ?)', ('upload-op-1','person-test','upload','t0','t1'))",
  "add('UPDATE people SET erasure_status = ?, erasure_requested_at = ?, updated_at = ? WHERE id = ?', ('pending','t2','t2','person-test'))",
  "add('UPDATE ingestion_jobs SET status = ?, cancelled_at = ?, completed_at = ?, updated_at = ?, started_at = NULL, lease_expires_at = NULL, lease_token = NULL WHERE id = ?', ('cancelled','t2','t2','t2','job-1'))",
  "add('UPDATE share_links SET revoked_at = ? WHERE id = ?', ('t2','share-1'))",
  "add('UPDATE person_erasure_diagnostics SET configuration_failures = 2, listing_failures = 3 WHERE singleton = ?', ('global',))",
  "db.commit()",
  "batch = json.load(sys.stdin)",
  "db.execute('BEGIN')",
  "results = []",
  "try:",
  "    for item in batch:",
  "        cursor = db.execute(item['sql'], tuple(item['params']))",
  "        results.append({'changes': max(cursor.rowcount, 0)})",
  "    db.commit()",
  "except Exception:",
  "    db.rollback()",
  "    raise",
  "remaining = {}",
  "checks = {",
  "  'people': ('SELECT COUNT(*) FROM people WHERE id = ?', ('person-test',)),",
  "  'persona_profiles': ('SELECT COUNT(*) FROM persona_profiles WHERE person_id = ?', ('person-test',)),",
  "  'persona_revisions': ('SELECT COUNT(*) FROM persona_revisions WHERE profile_id = ?', ('profile-1',)),",
  "  'evidence_items': ('SELECT COUNT(*) FROM evidence_items WHERE person_id = ?', ('person-test',)),",
  "  'evidence_revisions': ('SELECT COUNT(*) FROM evidence_revisions WHERE evidence_id = ?', ('evidence-1',)),",
  "  'ingestion_jobs': ('SELECT COUNT(*) FROM ingestion_jobs WHERE person_id = ?', ('person-test',)),",
  "  'ingestion_file_manifest': ('SELECT COUNT(*) FROM ingestion_file_manifest WHERE person_id = ?', ('person-test',)),",
  "  'ingestion_job_events': ('SELECT COUNT(*) FROM ingestion_job_events WHERE job_id = ?', ('job-1',)),",
  "  'ingestion_file_events': ('SELECT COUNT(*) FROM ingestion_file_events WHERE file_id = ?', ('file-1',)),",
  "  'storage_objects': ('SELECT COUNT(*) FROM storage_objects WHERE person_id = ?', ('person-test',)),",
  "  'share_links': ('SELECT COUNT(*) FROM share_links WHERE person_id = ?', ('person-test',)),",
  "  'survey_submissions': ('SELECT COUNT(*) FROM survey_submissions WHERE share_link_id = ?', ('share-1',)),",
  "  'person_audit': (\"SELECT COUNT(*) FROM audit_log WHERE target_id IN ('person-test','evidence-1','job-1','file-1','profile-1','storage-1')\", ()),",
  "  'person_storage_operations': ('SELECT COUNT(*) FROM person_storage_operations WHERE person_id = ?', ('person-test',)),",
  "}",
  "for table, (sql, args) in checks.items():",
  "    remaining[table] = db.execute(sql, args).fetchone()[0]",
  "    assert remaining[table] == 0, (table, remaining[table])",
  "assert db.execute('SELECT COUNT(*) FROM people WHERE id = ?', ('person-other',)).fetchone()[0] == 1",
  "assert db.execute('SELECT COUNT(*) FROM evidence_items WHERE person_id = ?', ('person-other',)).fetchone()[0] == 1",
  "assert db.execute('SELECT COUNT(*) FROM persona_profiles WHERE person_id = ?', ('person-other',)).fetchone()[0] == 1",
  "assert db.execute('SELECT COUNT(*) FROM ingestion_jobs WHERE person_id = ?', ('person-other',)).fetchone()[0] == 1",
  "assert db.execute('SELECT COUNT(*) FROM ingestion_file_manifest WHERE person_id = ?', ('person-other',)).fetchone()[0] == 1",
  "assert db.execute('SELECT COUNT(*) FROM storage_objects WHERE person_id = ?', ('person-other',)).fetchone()[0] == 1",
  "assert db.execute('SELECT COUNT(*) FROM share_links WHERE person_id = ?', ('person-other',)).fetchone()[0] == 1",
  "assert db.execute('SELECT COUNT(*) FROM survey_submissions WHERE share_link_id = ?', ('share-2',)).fetchone()[0] == 1",
  "assert db.execute('SELECT COUNT(*) FROM audit_log WHERE id = ?', ('audit-other',)).fetchone()[0] == 1",
  "assert db.execute('SELECT singleton, completed_count FROM person_erasure_metrics').fetchall() == [('global', 1)]",
  "assert [row[1] for row in db.execute('PRAGMA table_info(person_erasure_metrics)')] == ['singleton','completed_count']",
  "assert db.execute('SELECT singleton, configuration_failures, bucket_topology_blocks, inventory_scope_blocks, listing_failures, object_delete_failures, database_failures, unexpected_failures FROM person_erasure_diagnostics').fetchall() == [('global',2,0,0,3,0,0,0)]",
  "print(json.dumps({'results':results,'otherPersonPreserved':True,'globalMetric':1,'remaining':remaining}))",
].join("\n");

test("the actual D1 erasure batch deletes one frozen person's data in SQLite only", async () => {
  let summary = null;
  const DB = {
    prepare(sql) {
      return {
        sql,
        params: [],
        bind(...params) {
          this.params = params;
          return this;
        },
      };
    },
    async batch(statements) {
      const result = spawnSync("python3", ["-c", python, schemaPath, migrationPath], {
        input: JSON.stringify(statements.map(({ sql, params }) => ({ sql, params }))),
        encoding: "utf8",
        timeout: 15_000,
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      summary = JSON.parse(result.stdout);
      return summary.results.map((item) => ({ success: true, meta: { changes: item.changes } }));
    },
  };

  const result = await finalizePersonErasure(DB, "person-test", "2026-12-27T10:00:00.000Z");
  assert.deepEqual(result, { ok: true });
  assert.equal(summary.otherPersonPreserved, true);
  assert.ok(Object.values(summary.remaining).every((count) => count === 0));
  assert.equal(summary.globalMetric, 1);
  assert.equal(summary.results.at(-1).changes, 1);
});

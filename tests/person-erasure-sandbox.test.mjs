import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { processPendingPersonErasure } from "../src/ingestion/person-erasure.mjs";
import { erasePersonStoredObjects } from "../src/storage/object-operations.mjs";

const TARGET_PERSON_ID = "sandbox-target";
const OTHER_PERSON_ID = "sandbox-bystander";
const NOW = "2026-12-27T10:00:00.000Z";
const SCHEMA_PATH = fileURLToPath(new URL("./fixtures/person-erasure-schema.sql", import.meta.url));
const MIGRATION_PATH = fileURLToPath(new URL("../migrations/0006_person_erasure_freeze.sql", import.meta.url));

const PYTHON_BRIDGE = [
  "import json, sqlite3, sys",
  "mode, database_path = sys.argv[1], sys.argv[2]",
  "db = sqlite3.connect(database_path)",
  "db.row_factory = sqlite3.Row",
  "db.execute('PRAGMA foreign_keys = ON')",
  "if mode == 'setup':",
  "    payload = json.load(sys.stdin)",
  "    db.executescript(open(sys.argv[3], encoding='utf-8').read())",
  "    db.executescript(open(sys.argv[4], encoding='utf-8').read())",
  "    def add(sql, params=()):",
  "        db.execute(sql, params)",
  "    target_key = payload['targetObjectKey']",
  "    other_key = 'people/sandbox-bystander/imports/keep.txt'",
  "    add('''INSERT INTO people (id, display_name, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?)''', ('sandbox-target', 'Synthetic target', 'synthetic only', 't0', 't0'))",
  "    add('''INSERT INTO people (id, display_name, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?)''', ('sandbox-bystander', 'Synthetic bystander', 'must remain', 't0', 't0'))",
  "    add('''INSERT INTO persona_profiles (id, person_id, title) VALUES (?, ?, ?)''', ('sandbox-profile-target', 'sandbox-target', 'synthetic profile'))",
  "    add('''INSERT INTO persona_profiles (id, person_id, title) VALUES (?, ?, ?)''', ('sandbox-profile-other', 'sandbox-bystander', 'untouched profile'))",
  "    add('''INSERT INTO persona_revisions (id, profile_id) VALUES (?, ?)''', ('sandbox-profile-revision-target', 'sandbox-profile-target'))",
  "    add('''INSERT INTO persona_revisions (id, profile_id) VALUES (?, ?)''', ('sandbox-profile-revision-other', 'sandbox-profile-other'))",
  "    add('''INSERT INTO evidence_items (id, person_id) VALUES (?, ?)''', ('sandbox-evidence-target', 'sandbox-target'))",
  "    add('''INSERT INTO evidence_items (id, person_id) VALUES (?, ?)''', ('sandbox-evidence-other', 'sandbox-bystander'))",
  "    add('''INSERT INTO evidence_revisions (id, evidence_id) VALUES (?, ?)''', ('sandbox-evidence-revision-target', 'sandbox-evidence-target'))",
  "    add('''INSERT INTO evidence_revisions (id, evidence_id) VALUES (?, ?)''', ('sandbox-evidence-revision-other', 'sandbox-evidence-other'))",
  "    job_sql = '''INSERT INTO ingestion_jobs (id, person_id, job_type, status, input_object_ids_json, attempts, max_attempts, created_at, available_at) VALUES (?, ?, 'import', 'cancelled', '[]', 0, 3, 't0', 't0')'''",
  "    add(job_sql, ('sandbox-job-target', 'sandbox-target'))",
  "    add(job_sql, ('sandbox-job-other', 'sandbox-bystander'))",
  "    add('''INSERT INTO storage_objects (id, person_id, object_key) VALUES (?, ?, ?)''', ('sandbox-storage-target', 'sandbox-target', target_key))",
  "    add('''INSERT INTO storage_objects (id, person_id, object_key) VALUES (?, ?, ?)''', ('sandbox-storage-other', 'sandbox-bystander', other_key))",
  "    add('''INSERT INTO ingestion_file_manifest (id, person_id, job_id, storage_object_id, object_key, deletion_status) VALUES (?, ?, ?, ?, ?, 'active')''', ('sandbox-file-target', 'sandbox-target', 'sandbox-job-target', 'sandbox-storage-target', target_key))",
  "    add('''INSERT INTO ingestion_file_manifest (id, person_id, job_id, storage_object_id, object_key, deletion_status) VALUES (?, ?, ?, ?, ?, 'active')''', ('sandbox-file-other', 'sandbox-bystander', 'sandbox-job-other', 'sandbox-storage-other', other_key))",
  "    add('''INSERT INTO ingestion_job_events (id, job_id) VALUES (?, ?)''', ('sandbox-job-event-target', 'sandbox-job-target'))",
  "    add('''INSERT INTO ingestion_job_events (id, job_id) VALUES (?, ?)''', ('sandbox-job-event-other', 'sandbox-job-other'))",
  "    add('''INSERT INTO ingestion_file_events (id, file_id) VALUES (?, ?)''', ('sandbox-file-event-target', 'sandbox-file-target'))",
  "    add('''INSERT INTO ingestion_file_events (id, file_id) VALUES (?, ?)''', ('sandbox-file-event-other', 'sandbox-file-other'))",
  "    add('''INSERT INTO share_links (id, person_id, token_hash, permission, created_at) VALUES (?, ?, ?, ?, ?)''', ('sandbox-share-target', 'sandbox-target', 'synthetic-hash-target', 'submit', 't0'))",
  "    add('''INSERT INTO share_links (id, person_id, token_hash, permission, created_at) VALUES (?, ?, ?, ?, ?)''', ('sandbox-share-other', 'sandbox-bystander', 'synthetic-hash-other', 'submit', 't0'))",
  "    add('''INSERT INTO survey_submissions (id, share_link_id) VALUES (?, ?)''', ('sandbox-submission-target', 'sandbox-share-target'))",
  "    add('''INSERT INTO survey_submissions (id, share_link_id) VALUES (?, ?)''', ('sandbox-submission-other', 'sandbox-share-other'))",
  "    audit_rows = [('sandbox-audit-person', 'person', 'sandbox-target'), ('sandbox-audit-evidence', 'evidence_item', 'sandbox-evidence-target'), ('sandbox-audit-job', 'ingestion_job', 'sandbox-job-target'), ('sandbox-audit-file', 'ingestion_file', 'sandbox-file-target'), ('sandbox-audit-profile', 'persona_profile', 'sandbox-profile-target'), ('sandbox-audit-storage', 'storage_object', 'sandbox-storage-target'), ('sandbox-audit-other', 'evidence_item', 'sandbox-evidence-other')]",
  "    for audit_id, target_type, target_id in audit_rows:",
  "        add('''INSERT INTO audit_log (id, target_type, target_id) VALUES (?, ?, ?)''', (audit_id, target_type, target_id))",
  "    add('''INSERT INTO person_storage_operations (id, person_id, operation_type, started_at, expires_at) VALUES (?, ?, 'upload', ?, ?)''', ('sandbox-expired-upload', 'sandbox-target', 't0', '2026-12-26T00:00:00.000Z'))",
  "    add('''UPDATE people SET erasure_status = 'pending', erasure_requested_at = ?, updated_at = ? WHERE id = ?''', ('2026-12-27T09:00:00.000Z', '2026-12-27T10:00:00.000Z', 'sandbox-target'))",
  "    db.commit()",
  "    result = {'ready': True}",
  "else:",
  "    payload = json.load(sys.stdin)",
  "    if mode in ('first', 'all', 'run'):",
  "        cursor = db.execute(payload['sql'], tuple(payload.get('params', [])))",
  "        if mode == 'first':",
  "            row = cursor.fetchone()",
  "            result = dict(row) if row is not None else None",
  "        elif mode == 'all':",
  "            result = {'results': [dict(row) for row in cursor.fetchall()]}",
  "        else:",
  "            db.commit()",
  "            result = {'changes': max(cursor.rowcount, 0)}",
  "    elif mode == 'batch':",
  "        results = []",
  "        db.execute('BEGIN IMMEDIATE')",
  "        try:",
  "            for item in payload['statements']:",
  "                cursor = db.execute(item['sql'], tuple(item['params']))",
  "                results.append({'changes': max(cursor.rowcount, 0)})",
  "            db.commit()",
  "        except Exception:",
  "            db.rollback()",
  "            raise",
  "        result = {'results': results}",
  "    else:",
  "        raise ValueError('unsupported local SQLite bridge mode: ' + mode)",
  "print(json.dumps(result))",
].join("\n");

function runPython(mode, databasePath, payload = {}, extraArgs = []) {
  const result = spawnSync("python3", ["-c", PYTHON_BRIDGE, mode, databasePath, ...extraArgs], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error("isolated SQLite bridge failed: " + (result.stderr || result.stdout || "unknown local error"));
  }
  return JSON.parse(result.stdout || "null");
}

function createLocalD1(databasePath) {
  const executed = [];
  const DB = {
    executed,
    prepare(sql) {
      const statement = {
        sql,
        params: [],
        bind(...params) {
          statement.params = params;
          return statement;
        },
        async first() {
          executed.push({ mode: "first", sql, params: statement.params });
          return runPython("first", databasePath, { sql, params: statement.params });
        },
        async all() {
          executed.push({ mode: "all", sql, params: statement.params });
          return runPython("all", databasePath, { sql, params: statement.params });
        },
        async run() {
          executed.push({ mode: "run", sql, params: statement.params });
          const result = runPython("run", databasePath, { sql, params: statement.params });
          return { success: true, meta: { changes: result.changes } };
        },
      };
      return statement;
    },
    async batch(statements) {
      const payload = statements.map((statement) => ({
        sql: statement.sql,
        params: statement.params || [],
      }));
      executed.push(...payload.map((item) => ({ mode: "batch", ...item })));
      const result = runPython("batch", databasePath, { statements: payload });
      return result.results.map((item) => ({ success: true, meta: { changes: item.changes } }));
    },
  };
  return DB;
}

function createSandbox({ targetObjectKey = "people/sandbox-target/imports/synthetic-000.txt" } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "persona-erasure-sandbox-"));
  const databasePath = join(directory, "synthetic-only.sqlite");
  runPython("setup", databasePath, { targetObjectKey }, [SCHEMA_PATH, MIGRATION_PATH]);
  const DB = createLocalD1(databasePath);
  const env = {
    DB,
    STORAGE_PROVIDER: "tigris",
    STORAGE_ENDPOINT: "https://synthetic.invalid",
    STORAGE_BUCKET: "synthetic-bucket",
    STORAGE_REGION: "auto",
    STORAGE_ACCESS_KEY_ID: "synthetic-access-key-not-real",
    STORAGE_SECRET_ACCESS_KEY: "synthetic-secret-key-not-real",
  };
  return {
    DB,
    env,
    databasePath,
    read(sql, params = []) {
      return runPython("all", databasePath, { sql, params }).results;
    },
    dispose() {
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

function createSyntheticTigris({ forked = false, versionCount = 27 } = {}) {
  const liveVersions = [];
  const softDeletedVersions = [];
  for (let index = 0; index < versionCount; index += 1) {
    liveVersions.push({
      key: "people/" + TARGET_PERSON_ID + "/imports/synthetic-" + String(index).padStart(3, "0") + ".txt",
      versionId: "synthetic-version-" + index,
    });
  }
  const calls = [];
  const expectedHost = "synthetic-bucket.synthetic.invalid";
  const prefix = "people/" + TARGET_PERSON_ID + "/";

  function renderVersionList(items, softDeleteView) {
    const entries = items.map((item) => {
      const softTag = softDeleteView ? "<SoftDeleted>true</SoftDeleted>" : "";
      return "<Version><Key>" + encodeURIComponent(item.key) + "</Key><VersionId>" +
        item.versionId + "</VersionId><IsLatest>true</IsLatest>" + softTag + "</Version>";
    }).join("");
    return "<ListVersionsResult><EncodingType>url</EncodingType><IsTruncated>false</IsTruncated>" +
      entries + "</ListVersionsResult>";
  }

  async function fetchImpl(requestUrl, init) {
    const url = new URL(requestUrl);
    const method = String(init?.method || "GET").toUpperCase();
    assert.equal(url.protocol, "https:");
    assert.equal(url.hostname, expectedHost, "all storage traffic must stay on the synthetic.invalid host");
    assert.ok(["HEAD", "GET", "DELETE"].includes(method), "sandbox must never PUT or modify bucket configuration");
    const softDeleteView = init?.headers?.["x-tigris-soft-delete"] === "true";
    calls.push({ method, hostname: url.hostname, pathname: url.pathname, prefix: url.searchParams.get("prefix"), softDeleteView });

    if (method === "HEAD") {
      const headers = forked
        ? { "x-tigris-is-fork-parent": "true" }
        : { "x-tigris-enable-snapshot": "true" };
      return new Response(null, { status: 200, headers });
    }

    if (method === "GET" && url.searchParams.has("versions")) {
      assert.equal(url.searchParams.get("prefix"), prefix, "listing must use the exact synthetic prefix");
      return new Response(renderVersionList(softDeleteView ? softDeletedVersions : liveVersions, softDeleteView), {
        status: 200,
        headers: { "content-type": "application/xml" },
      });
    }

    if (method === "DELETE") {
      assert.ok(url.pathname.startsWith("/" + prefix), "deletes must stay inside the synthetic person's prefix");
      const versionId = url.searchParams.get("versionId");
      assert.ok(versionId, "snapshot deletion must identify one version");
      if (softDeleteView) {
        const index = softDeletedVersions.findIndex((item) => item.versionId === versionId);
        if (index >= 0) softDeletedVersions.splice(index, 1);
        return new Response(null, { status: 204 });
      }
      const index = liveVersions.findIndex((item) => item.versionId === versionId);
      if (index >= 0) {
        const [removed] = liveVersions.splice(index, 1);
        softDeletedVersions.push(removed);
      }
      return new Response(null, { status: 204 });
    }

    throw new Error("unexpected synthetic Tigris request");
  }

  return { fetchImpl, calls, liveVersions, softDeletedVersions, prefix, expectedHost };
}

test("offline person-erasure sandbox removes synthetic versions before finalizing D1 for one person", async (t) => {
  const sandbox = createSandbox();
  t.after(() => sandbox.dispose());
  const storage = createSyntheticTigris();
  const eraseObjects = (args) => erasePersonStoredObjects({ ...args, fetchImpl: storage.fetchImpl });

  const first = await processPendingPersonErasure(sandbox.env, NOW, { eraseObjects });
  assert.deepEqual(first, { processed: true, complete: false, deletedObjects: 25 });
  assert.equal(storage.liveVersions.length, 2);
  assert.equal(storage.softDeletedVersions.length, 25);
  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM people WHERE id = ?", [TARGET_PERSON_ID])[0].n, 1);
  assert.equal(sandbox.read("SELECT completed_count FROM person_erasure_metrics WHERE singleton = 'global'")[0].completed_count, 0);

  const second = await processPendingPersonErasure(sandbox.env, NOW, { eraseObjects });
  assert.deepEqual(second, { processed: true, complete: false, deletedObjects: 25 });
  assert.equal(storage.liveVersions.length, 0);
  assert.equal(storage.softDeletedVersions.length, 4);
  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM people WHERE id = ?", [TARGET_PERSON_ID])[0].n, 1);
  assert.equal(sandbox.read("SELECT completed_count FROM person_erasure_metrics WHERE singleton = 'global'")[0].completed_count, 0);

  const third = await processPendingPersonErasure(sandbox.env, NOW, { eraseObjects });
  assert.deepEqual(third, { processed: true, complete: true, erasedObjectCount: 4 });
  assert.equal(storage.liveVersions.length, 0);
  assert.equal(storage.softDeletedVersions.length, 0);
  assert.equal(storage.calls.filter((call) => call.method === "DELETE").length, 54);
  assert.ok(storage.calls.every((call) => call.hostname === storage.expectedHost));
  assert.ok(storage.calls.filter((call) => call.method !== "HEAD")
    .every((call) => call.prefix === storage.prefix || call.pathname.startsWith("/" + storage.prefix)));

  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM people WHERE id = ?", [TARGET_PERSON_ID])[0].n, 0);
  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM people WHERE id = ?", [OTHER_PERSON_ID])[0].n, 1);
  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM evidence_items WHERE person_id = ?", [TARGET_PERSON_ID])[0].n, 0);
  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM evidence_items WHERE person_id = ?", [OTHER_PERSON_ID])[0].n, 1);
  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM persona_profiles WHERE person_id = ?", [TARGET_PERSON_ID])[0].n, 0);
  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM persona_profiles WHERE person_id = ?", [OTHER_PERSON_ID])[0].n, 1);
  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM storage_objects WHERE person_id = ?", [TARGET_PERSON_ID])[0].n, 0);
  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM storage_objects WHERE person_id = ?", [OTHER_PERSON_ID])[0].n, 1);
  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM share_links WHERE person_id = ?", [TARGET_PERSON_ID])[0].n, 0);
  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM share_links WHERE person_id = ?", [OTHER_PERSON_ID])[0].n, 1);

  assert.deepEqual(sandbox.read("SELECT singleton, completed_count FROM person_erasure_metrics"), [
    { singleton: "global", completed_count: 1 },
  ]);
  assert.deepEqual(sandbox.read("SELECT * FROM person_erasure_diagnostics"), [{
    singleton: "global",
    configuration_failures: 0,
    bucket_topology_blocks: 0,
    inventory_scope_blocks: 0,
    listing_failures: 0,
    object_delete_failures: 0,
    database_failures: 0,
    unexpected_failures: 0,
  }]);
  assert.equal(sandbox.DB.executed.filter((item) => item.sql.startsWith("UPDATE person_erasure_diagnostics")).length, 0);
  assert.ok(sandbox.databasePath.startsWith(tmpdir()));
});

test("offline sandbox fails closed on a forked bucket without deleting or finalizing", async (t) => {
  const sandbox = createSandbox();
  t.after(() => sandbox.dispose());
  const storage = createSyntheticTigris({ forked: true });
  const result = await processPendingPersonErasure(sandbox.env, NOW, {
    eraseObjects: (args) => erasePersonStoredObjects({ ...args, fetchImpl: storage.fetchImpl }),
  });

  assert.deepEqual(result, {
    processed: true,
    complete: false,
    errorCode: "storage_fork_topology_requires_manual_review",
  });
  assert.deepEqual(storage.calls.map((call) => call.method), ["HEAD"]);
  assert.equal(storage.liveVersions.length, 27);
  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM people WHERE id = ?", [TARGET_PERSON_ID])[0].n, 1);
  assert.equal(sandbox.read("SELECT completed_count FROM person_erasure_metrics WHERE singleton = 'global'")[0].completed_count, 0);
  assert.equal(sandbox.read("SELECT bucket_topology_blocks FROM person_erasure_diagnostics WHERE singleton = 'global'")[0].bucket_topology_blocks, 1);
  const increments = sandbox.DB.executed.filter((item) => item.sql.startsWith("UPDATE person_erasure_diagnostics"));
  assert.equal(increments.length, 1);
  assert.deepEqual(increments[0].params, []);
  assert.match(increments[0].sql, /bucket_topology_blocks = bucket_topology_blocks \+ 1 WHERE singleton = 'global'/);
});

test("offline sandbox blocks an out-of-prefix D1 reference before contacting storage", async (t) => {
  const sandbox = createSandbox({ targetObjectKey: "people/not-the-target/legacy.bin" });
  t.after(() => sandbox.dispose());
  const storage = createSyntheticTigris();
  const result = await processPendingPersonErasure(sandbox.env, NOW, {
    eraseObjects: (args) => erasePersonStoredObjects({ ...args, fetchImpl: storage.fetchImpl }),
  });

  assert.deepEqual(result, {
    processed: true,
    complete: false,
    errorCode: "storage_object_key_outside_person_prefix_requires_review",
  });
  assert.equal(storage.calls.length, 0);
  assert.equal(sandbox.read("SELECT COUNT(*) AS n FROM people WHERE id = ?", [TARGET_PERSON_ID])[0].n, 1);
  assert.equal(sandbox.read("SELECT inventory_scope_blocks FROM person_erasure_diagnostics WHERE singleton = 'global'")[0].inventory_scope_blocks, 1);
});

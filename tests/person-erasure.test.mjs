import test from "node:test";
import assert from "node:assert/strict";
import {
  finalizePersonErasure,
  processPendingPersonErasure,
} from "../src/ingestion/person-erasure.mjs";

function makeDb({
  pendingPersonId = "person-test",
  finalDeleteChanges = 1,
  activeOperationCount = 0,
  objectKeys = [],
} = {}) {
  const state = { batches: [], firstCalls: 0 };
  return {
    state,
    prepare(sql) {
      let params = [];
      const statement = {
        sql,
        params,
        bind(...values) {
          params = values;
          statement.params = values;
          return statement;
        },
        async first() {
          state.firstCalls += 1;
          if (sql.includes("SELECT id FROM people WHERE erasure_status = 'pending'")) {
            return pendingPersonId ? { id: pendingPersonId } : null;
          }
          if (sql.includes("SELECT COUNT(*) AS activeCount FROM person_storage_operations")) {
            return { activeCount: activeOperationCount };
          }
          return null;
        },
        async all() {
          if (sql.includes("SELECT object_key AS objectKey FROM storage_objects")) {
            return { results: objectKeys.map((objectKey) => ({ objectKey })) };
          }
          return { results: [] };
        },
      };
      return statement;
    },
    async batch(statements) {
      state.batches.push(statements.map((item) => ({ sql: item.sql, params: item.params })));
      return statements.map((_item, index) => ({
        success: true,
        meta: { changes: index === statements.length - 1 ? finalDeleteChanges : 0 },
      }));
    },
  };
}

test("D1 erasure finalization is a single ordered transaction with person deletion last", async () => {
  const DB = makeDb();
  const result = await finalizePersonErasure(DB, "person-test", "2026-12-27T10:00:00.000Z");
  assert.deepEqual(result, { ok: true });
  assert.equal(DB.state.batches.length, 1);
  const statements = DB.state.batches[0].map((item) => item.sql);
  assert.match(statements[0], /INSERT INTO person_erasure_metrics/);
  assert.match(statements[0], /completed_count = person_erasure_metrics\.completed_count \+ 1/);
  assert.match(statements[1], /DELETE FROM audit_log/);
  assert.ok(statements.indexOf("DELETE FROM share_links WHERE person_id = ?") >
    statements.findIndex((sql) => sql.includes("DELETE FROM survey_submissions")));
  assert.ok(statements.findIndex((sql) => sql.includes("DELETE FROM ingestion_file_events")) <
    statements.findIndex((sql) => sql.includes("DELETE FROM ingestion_file_manifest WHERE")));
  assert.ok(statements.findIndex((sql) => sql.includes("DELETE FROM ingestion_job_events")) <
    statements.findIndex((sql) => sql.includes("DELETE FROM ingestion_jobs WHERE")));
  assert.ok(statements.findIndex((sql) => sql.includes("DELETE FROM evidence_revisions")) <
    statements.findIndex((sql) => sql.includes("DELETE FROM evidence_items WHERE")));
  assert.ok(statements.findIndex((sql) => sql.includes("DELETE FROM persona_revisions")) <
    statements.findIndex((sql) => sql.includes("DELETE FROM persona_profiles WHERE")));
  assert.ok(statements.findIndex((sql) => sql.includes("DELETE FROM ingestion_file_manifest")) <
    statements.findIndex((sql) => sql.includes("DELETE FROM storage_objects")));
  assert.ok(statements.indexOf("DELETE FROM person_storage_operations WHERE person_id = ?") <
    statements.indexOf("DELETE FROM people WHERE id = ? AND erasure_status = 'pending'"));
  assert.equal(statements.at(-1), "DELETE FROM people WHERE id = ? AND erasure_status = 'pending'");
  const allSql = statements.join("\n");
  assert.doesNotMatch(allSql, /DELETE FROM admin_users|DELETE FROM model_catalog|DELETE FROM ai_role_assignments/);
  assert.deepEqual(DB.state.batches[0][0].params, ["person-test"]);
  assert.ok(DB.state.batches[0].every((item) => !item.sql.includes("person-test")));
});

test("D1 erasure finalization refuses to report success when the pending person is absent", async () => {
  const DB = makeDb({ finalDeleteChanges: 0 });
  const result = await finalizePersonErasure(DB, "person-test");
  assert.deepEqual(result, { ok: false, errorCode: "person_erasure_not_pending" });
});

test("pending erasure retries object deletion and does not touch D1 until storage is complete", async () => {
  const DB = makeDb();
  let calls = 0;
  const result = await processPendingPersonErasure({ DB }, "2026-12-27T10:00:00.000Z", {
    eraseObjects: async (args) => {
      calls += 1;
      assert.equal(args.personId, "person-test");
      assert.equal(args.maxDeletes, 25);
      assert.equal(args.now.toISOString(), "2026-12-27T10:00:00.000Z");
      return { ok: true, complete: false, deleted: 25 };
    },
  });
  assert.deepEqual(result, { processed: true, complete: false, deletedObjects: 25 });
  assert.equal(calls, 1);
  assert.equal(DB.state.batches.length, 0);
});

test("pending erasure waits for in-flight upload leases before scanning Tigris", async () => {
  const DB = makeDb({ activeOperationCount: 1 });
  let eraseCalls = 0;
  const result = await processPendingPersonErasure({ DB }, "2026-12-27T10:00:00.000Z", {
    eraseObjects: async () => { eraseCalls += 1; return { ok: true, complete: true }; },
  });
  assert.deepEqual(result, { processed: true, complete: false, waitingForActiveOperations: true });
  assert.equal(eraseCalls, 0);
  assert.equal(DB.state.batches.length, 0);
});

test("pending erasure completes storage first and then finalizes D1 once", async () => {
  const DB = makeDb();
  const result = await processPendingPersonErasure({ DB }, "2026-12-27T10:00:00.000Z", {
    eraseObjects: async () => ({ ok: true, complete: true, deleted: 3 }),
  });
  assert.deepEqual(result, { processed: true, complete: true, erasedObjectCount: 3 });
  assert.equal(DB.state.batches.length, 1);
  assert.equal(DB.state.batches[0].at(-1).sql, "DELETE FROM people WHERE id = ? AND erasure_status = 'pending'");
});

test("erasure refuses to delete D1 metadata when a referenced object key escapes the person prefix", async () => {
  const DB = makeDb({ objectKeys: ["legacy/random-key.bin"] });
  let eraseCalls = 0;
  const result = await processPendingPersonErasure({ DB }, "2026-12-27T10:00:00.000Z", {
    eraseObjects: async () => { eraseCalls += 1; return { ok: true, complete: true }; },
  });
  assert.deepEqual(result, {
    processed: true,
    complete: false,
    errorCode: "storage_object_key_outside_person_prefix_requires_review",
  });
  assert.equal(eraseCalls, 0);
  assert.equal(DB.state.batches.length, 0);
});

test("storage failure keeps the person pending and exposes only a safe error code", async () => {
  const DB = makeDb();
  const result = await processPendingPersonErasure({ DB }, "2026-12-27T10:00:00.000Z", {
    eraseObjects: async () => ({ ok: false, errorCode: "storage_version_delete_failed", errorMessage: "secret path and key" }),
  });
  assert.deepEqual(result, {
    processed: true, complete: false, errorCode: "storage_version_delete_failed",
  });
  assert.equal(DB.state.batches.length, 0);
  assert.doesNotMatch(JSON.stringify(result), /secret path and key/);
});

test("no pending person means no object-store or D1 write work", async () => {
  const DB = makeDb({ pendingPersonId: null });
  let eraseCalls = 0;
  const result = await processPendingPersonErasure({ DB }, "2026-12-27T10:00:00.000Z", {
    eraseObjects: async () => { eraseCalls += 1; return { ok: true, complete: true }; },
  });
  assert.deepEqual(result, { processed: false, complete: false });
  assert.equal(eraseCalls, 0);
  assert.equal(DB.state.batches.length, 0);
});

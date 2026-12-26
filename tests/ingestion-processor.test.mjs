import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  extractImportJob,
  persistImportJobEvidence,
  recordImportProcessingFailure,
  ImportProcessingError,
  MAX_IMPORT_FILE_PROCESS_BYTES,
} from "../src/ingestion/processor.mjs";

const encoder = new TextEncoder();
const storageEnv = {
  STORAGE_PROVIDER: "tigris",
  STORAGE_BUCKET: "persona-mirror-dev",
  STORAGE_ENDPOINT: "https://t3.storage.dev",
  STORAGE_REGION: "auto",
  STORAGE_ACCESS_KEY_ID: "test-access-key",
  STORAGE_SECRET_ACCESS_KEY: "test-secret-key-not-a-real-credential",
};

function fileFor(bytes, overrides = {}) {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return {
    id: "file-test-1", sourceKind: "chat_text", origin: "manual_upload",
    originalFilename: "conversation.txt", contentType: "text/plain",
    sizeBytes: bytes.byteLength, sha256,
    objectKey: "people/person-test/imports/file-test-1/" + sha256,
    ...overrides,
  };
}

function claimedFor(file) {
  return {
    job: { id: "job-test-1", personId: "person-test", attempts: 1, maxAttempts: 3 },
    leaseToken: "8f6b92c1-4944-4270-a2c8-7316b899d44c",
    files: [file],
  };
}

function mockFetch(bytes, headers = {}) {
  return async (url, init) => {
    assert.equal(init.method, "GET");
    assert.match(new URL(url).hostname, /^persona-mirror-dev\.t3\.storage\.dev$/);
    return new Response(bytes, {
      status: 200,
      headers: { "content-length": String(bytes.byteLength), ...headers },
    });
  };
}

test("TXT is downloaded, size and SHA-256 verified, then converted to evidence", async () => {
  const bytes = encoder.encode("我习惯先把问题拆解，再逐项确认。\n\n遇到冲突时，我会先听取不同观点。");
  const extracted = await extractImportJob(storageEnv, claimedFor(fileFor(bytes)), {
    fetchImpl: mockFetch(bytes), now: "2026-12-27T12:00:00.000Z",
  });
  assert.equal(extracted.result.fileCount, 1);
  assert.equal(extracted.result.evidenceCount, 2);
  assert.equal(extracted.evidence[0].personId, "person-test");
  assert.equal(extracted.evidence[0].sourceType, "chat_text");
  assert.match(extracted.evidence[0].excerpt, /拆解/);
  assert.equal(extracted.evidence[0].verificationState, undefined);
  assert.equal(extracted.evidence[0].createdAt, "2026-12-27T12:00:00.000Z");
});

test("identical file retry generates stable evidence and revision IDs", async () => {
  const bytes = encoder.encode("同一份资料在重试时不应重复创建证据。");
  const claimed = claimedFor(fileFor(bytes));
  const first = await extractImportJob(storageEnv, claimed, { fetchImpl: mockFetch(bytes) });
  const second = await extractImportJob(storageEnv, claimed, { fetchImpl: mockFetch(bytes) });
  assert.deepEqual(first.evidence.map((row) => row.id), second.evidence.map((row) => row.id));
  assert.deepEqual(first.evidence.map((row) => row.revisionId), second.evidence.map((row) => row.revisionId));
});

test("SHA mismatch is terminal while temporary object-store errors can retry", async () => {
  const bytes = encoder.encode("完整性校验");
  const wrong = fileFor(bytes, { sha256: "a".repeat(64) });
  await assert.rejects(
    () => extractImportJob(storageEnv, claimedFor(wrong), { fetchImpl: mockFetch(bytes) }),
    (error) => error instanceof ImportProcessingError && error.code === "storage_object_sha256_mismatch" && !error.retryable,
  );
  await assert.rejects(
    () => extractImportJob(storageEnv, claimedFor(fileFor(bytes)), { fetchImpl: async () => { throw new Error("offline"); } }),
    (error) => error instanceof ImportProcessingError && error.code === "storage_download_unavailable" && error.retryable,
  );
});

test("stored content type mismatch is rejected before extraction", async () => {
  const bytes = encoder.encode("content type check");
  const file = fileFor(bytes);
  await assert.rejects(
    () => extractImportJob(storageEnv, claimedFor(file), {
      fetchImpl: mockFetch(bytes, { "content-type": "application/json" }),
    }),
    (error) => error.code === "storage_object_content_type_mismatch",
  );
});

test("unsupported media, invalid UTF-8 and oversized text files fail closed", async () => {
  const invalidBytes = new Uint8Array([0xff, 0xfe, 0xfd]);
  await assert.rejects(
    () => extractImportJob(storageEnv, claimedFor(fileFor(invalidBytes, { sourceKind: "audio", contentType: "audio/wav" })), { fetchImpl: mockFetch(invalidBytes) }),
    (error) => error.code === "source_kind_not_supported_yet",
  );
  await assert.rejects(
    () => extractImportJob(storageEnv, claimedFor(fileFor(invalidBytes)), { fetchImpl: mockFetch(invalidBytes) }),
    (error) => error.code === "text_file_is_not_valid_utf8",
  );
  const tooLarge = fileFor(new Uint8Array(1), { sizeBytes: MAX_IMPORT_FILE_PROCESS_BYTES + 1 });
  await assert.rejects(
    () => extractImportJob(storageEnv, claimedFor(tooLarge), { fetchImpl: async () => { throw new Error("should not download"); } }),
    (error) => error.code === "file_exceeds_text_processor_limit",
  );
});

test("chat export JSON and questionnaire JSON map to the matching evidence type", async () => {
  const chatBytes = encoder.encode(JSON.stringify({ messages: [{ role: "user", content: "我会先整理信息。" }] }));
  const chat = await extractImportJob(storageEnv, claimedFor(fileFor(chatBytes, {
    contentType: "application/json", originalFilename: "chat.json",
  })), { fetchImpl: mockFetch(chatBytes) });
  assert.equal(chat.evidence[0].sourceType, "chat_text");
  assert.equal(chat.evidence[0].speaker, "user");

  const formBytes = encoder.encode(JSON.stringify({ answers: { q1: "倾向于先收集事实" } }));
  const form = await extractImportJob(storageEnv, claimedFor(fileFor(formBytes, {
    id: "file-questionnaire", sourceKind: "questionnaire",
    contentType: "application/json", originalFilename: "answers.json",
  })), { fetchImpl: mockFetch(formBytes) });
  assert.equal(form.evidence[0].sourceType, "questionnaire");
});

test("evidence, initial revisions and job completion are persisted in one D1 batch", async () => {
  const bytes = encoder.encode("保留导入证据原文，并创建初始快照。");
  const file = fileFor(bytes);
  const extracted = await extractImportJob(storageEnv, claimedFor(file), { fetchImpl: mockFetch(bytes) });
  const statements = [];
  const DB = {
    prepare(sql) {
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        async run() { return { meta: { changes: sql.includes("SET status = 'succeeded'") ? 1 : 0 } }; },
        sql,
        get params() { return params; },
      };
    },
    async batch(items) {
      statements.push(...items);
      const results = [];
      for (const statement of items) results.push(await statement.run());
      return results;
    },
  };
  const result = await persistImportJobEvidence(
    DB, claimedFor(file), extracted, "2026-12-27T12:05:00.000Z",
  );
  assert.equal(result.ok, true);
  assert.equal(result.status, "succeeded");
  assert.equal(statements.filter((item) => item.sql.includes("INSERT OR IGNORE INTO evidence_items")).length, extracted.evidence.length);
  assert.equal(statements.filter((item) => item.sql.includes("INSERT OR IGNORE INTO evidence_revisions")).length, extracted.evidence.length);
  assert.ok(statements.at(-3).sql.includes("SET status = 'succeeded'"));
  assert.ok(statements.at(-2).sql.includes("processing_succeeded"));
  assert.ok(statements.at(-1).sql.includes("ingestion.job.succeed"));
});

test("retryable processing failures schedule exponential delay and record the operation", async () => {
  const calls = [];
  const DB = {
    prepare(sql) {
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        async run() {
          calls.push({ sql, params });
          return { meta: { changes: sql.startsWith("UPDATE ingestion_jobs") ? 1 : 0 } };
        },
      };
    },
    async batch(items) {
      const results = [];
      for (const item of items) results.push(await item.run());
      return results;
    },
  };
  const claimed = claimedFor(fileFor(encoder.encode("x")));
  const result = await recordImportProcessingFailure(
    DB, claimed,
    new ImportProcessingError("storage_download_unavailable", { retryable: true }),
    "2026-12-27T12:00:00.000Z",
  );
  assert.equal(result.status, "queued");
  assert.equal(result.errorCode, "storage_download_unavailable");
  assert.equal(result.availableAt, "2026-12-27T12:00:30.000Z");
  assert.ok(calls.some((call) => call.params[2] === "retry_scheduled"));
  assert.ok(calls.some((call) => call.params[1] === "ingestion.job.retry_scheduled"));
});

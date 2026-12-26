import test from "node:test";
import assert from "node:assert/strict";
import {
  computeFileDeleteRetryDelayMs,
  getFileDeleteErrorCode,
  FILE_DELETE_RECOVERY_BATCH_SIZE,
} from "../src/ingestion/deletions.mjs";

test("file deletion retries use capped exponential backoff", () => {
  assert.equal(computeFileDeleteRetryDelayMs(0), 30_000);
  assert.equal(computeFileDeleteRetryDelayMs(1), 30_000);
  assert.equal(computeFileDeleteRetryDelayMs(2), 60_000);
  assert.equal(computeFileDeleteRetryDelayMs(3), 120_000);
  assert.equal(computeFileDeleteRetryDelayMs(8), 30 * 60_000);
  assert.equal(computeFileDeleteRetryDelayMs(100), 30 * 60_000);
});

test("deletion errors are reduced to safe, stable error codes", () => {
  assert.equal(getFileDeleteErrorCode({ ok: true }), null);
  assert.equal(getFileDeleteErrorCode({ ok: false, reason: "storage_not_configured" }), "storage_not_configured");
  assert.equal(getFileDeleteErrorCode({ ok: false, status: 503 }), "storage_delete_temporary_failure");
  assert.equal(getFileDeleteErrorCode({ ok: false, status: 429 }), "storage_delete_temporary_failure");
  assert.equal(getFileDeleteErrorCode({ ok: false, status: 403 }), "storage_delete_rejected");
  assert.equal(getFileDeleteErrorCode({ ok: false }), "storage_delete_unavailable");
});

test("scheduled file deletion recovery is bounded", () => {
  assert.equal(FILE_DELETE_RECOVERY_BATCH_SIZE, 25);
});

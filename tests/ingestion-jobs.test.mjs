import test from "node:test";
import assert from "node:assert/strict";
import {
  IMPORT_LEASE_DURATION_MS,
  IMPORT_RETRY_BASE_DELAY_MS,
  IMPORT_RETRY_MAX_DELAY_MS,
  computeImportRetryDelayMs,
  createImportLeaseExpiry,
  isValidImportLeaseToken,
} from "../src/ingestion/jobs.mjs";

test("import job retry backoff doubles and is capped at thirty minutes", () => {
  assert.equal(computeImportRetryDelayMs(1), 30_000);
  assert.equal(computeImportRetryDelayMs(2), 60_000);
  assert.equal(computeImportRetryDelayMs(3), 120_000);
  assert.equal(computeImportRetryDelayMs(4), 240_000);
  assert.equal(computeImportRetryDelayMs(7), IMPORT_RETRY_MAX_DELAY_MS);
  assert.equal(computeImportRetryDelayMs(30), IMPORT_RETRY_MAX_DELAY_MS);
  assert.throws(() => computeImportRetryDelayMs(0), TypeError);
  assert.throws(() => computeImportRetryDelayMs(1.5), TypeError);
});

test("import lease expiry is ten minutes after the supplied time", () => {
  const now = Date.parse("2026-12-27T12:00:00.000Z");
  assert.equal(
    createImportLeaseExpiry(now),
    new Date(now + IMPORT_LEASE_DURATION_MS).toISOString(),
  );
  assert.equal(
    createImportLeaseExpiry(new Date(now)),
    "2026-12-27T12:10:00.000Z",
  );
  assert.throws(() => createImportLeaseExpiry(Number.NaN), TypeError);
});

test("lease token validation accepts UUIDs but rejects arbitrary strings", () => {
  assert.equal(isValidImportLeaseToken("8f6b92c1-4944-4270-a2c8-7316b899d44c"), true);
  assert.equal(isValidImportLeaseToken("not-a-lease-token"), false);
  assert.equal(isValidImportLeaseToken(""), false);
  assert.equal(isValidImportLeaseToken(null), false);
});

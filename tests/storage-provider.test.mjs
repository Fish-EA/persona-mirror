import test from "node:test";
import assert from "node:assert/strict";
import { getStorageConfiguration, getStorageStatus } from "../src/storage/provider.mjs";

test("storage stays unavailable until provider credentials are configured", () => {
  const result = getStorageConfiguration({});
  assert.equal(result.configured, false);
  assert.equal(result.reason, "storage_provider_not_selected");
});

test("Tigris uses its S3-compatible default endpoint and auto region", () => {
  const result = getStorageConfiguration({
    STORAGE_PROVIDER: "tigris",
    STORAGE_BUCKET: "persona-mirror",
    STORAGE_ACCESS_KEY_ID: "test-access",
    STORAGE_SECRET_ACCESS_KEY: "test-secret",
  });
  assert.equal(result.configured, true);
  assert.equal(result.endpoint, "https://t3.storage.dev");
  assert.equal(result.region, "auto");
});

test("storage status never exposes credentials", () => {
  const status = getStorageStatus({
    STORAGE_PROVIDER: "tigris",
    STORAGE_BUCKET: "persona-mirror",
    STORAGE_ACCESS_KEY_ID: "test-access",
    STORAGE_SECRET_ACCESS_KEY: "test-secret",
  });
  assert.equal(status.configured, true);
  assert.equal("accessKeyId" in status, false);
  assert.equal("secretAccessKey" in status, false);
});

test("unsupported providers fail closed", () => {
  const result = getStorageConfiguration({ STORAGE_PROVIDER: "unknown" });
  assert.equal(result.configured, false);
  assert.equal(result.reason, "unsupported_storage_provider");
});

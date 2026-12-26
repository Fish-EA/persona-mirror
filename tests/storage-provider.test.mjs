import test from "node:test";
import assert from "node:assert/strict";
import { getStorageConfiguration, getStorageStatus } from "../src/storage/provider.mjs";
import { createPresignedObjectUrl } from "../src/storage/s3-presign.mjs";

const env = {
  STORAGE_PROVIDER: "tigris",
  STORAGE_BUCKET: "persona-mirror-dev",
  STORAGE_ACCESS_KEY_ID: "tid_testaccess",
  STORAGE_SECRET_ACCESS_KEY: "tsec_testsecret",
};

test("storage stays unavailable until provider is selected", () => {
  const result = getStorageConfiguration({});
  assert.equal(result.configured, false);
  assert.equal(result.reason, "storage_provider_not_selected");
});

test("Tigris uses its S3-compatible endpoint and auto region", () => {
  const result = getStorageConfiguration(env);
  assert.equal(result.configured, true);
  assert.equal(result.endpoint, "https://t3.storage.dev");
  assert.equal(result.region, "auto");
});

test("storage status never exposes credentials", () => {
  const status = getStorageStatus(env);
  assert.equal(status.configured, true);
  assert.equal("accessKeyId" in status, false);
  assert.equal("secretAccessKey" in status, false);
});

test("rejects non-HTTPS endpoints and invalid bucket names", () => {
  assert.equal(getStorageConfiguration({ ...env, STORAGE_ENDPOINT: "http://localhost:9000" }).configured, false);
  assert.equal(getStorageConfiguration({ ...env, STORAGE_BUCKET: "Bad Bucket" }).configured, false);
});

test("creates short-lived PUT URL without exposing secret material", async () => {
  const result = await createPresignedObjectUrl({
    env,
    method: "PUT",
    objectKey: "people/person-123/uploads/file one.png",
    expiresInSeconds: 300,
    now: new Date("2026-12-26T12:00:00.000Z"),
    contentType: "image/png",
  });
  const url = new URL(result.url);
  assert.equal(result.method, "PUT");
  assert.equal(result.headers["Content-Type"], "image/png");
  assert.equal(url.hostname, "t3.storage.dev");
  assert.match(url.pathname, /file%20one\.png$/);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "host");
  assert.match(url.searchParams.get("X-Amz-Signature"), /^[a-f0-9]{64}$/);
  assert.equal(result.url.includes(env.STORAGE_SECRET_ACCESS_KEY), false);
});

test("creates a read-only GET URL", async () => {
  const result = await createPresignedObjectUrl({
    env, method: "GET", objectKey: "people/person-123/uploads/source.zip",
    now: new Date("2026-12-26T12:00:00.000Z"),
  });
  assert.equal(result.method, "GET");
  assert.deepEqual(result.headers, {});
  assert.match(result.url, /X-Amz-Signature=[a-f0-9]{64}$/);
});

test("rejects invalid keys, methods, and excessive expiry", async () => {
  await assert.rejects(() => createPresignedObjectUrl({ env, method: "DELETE", objectKey: "x" }), /Only GET and PUT/);
  await assert.rejects(() => createPresignedObjectUrl({ env, method: "GET", objectKey: "../secret" }), /normalized/);
  await assert.rejects(() => createPresignedObjectUrl({ env, method: "GET", objectKey: "a//b" }), /normalized/);
  await assert.rejects(() => createPresignedObjectUrl({ env, method: "GET", objectKey: "a", expiresInSeconds: 3600 }), /between 1 and 900/);
});

test("fails closed when storage credentials are missing", async () => {
  await assert.rejects(
    () => createPresignedObjectUrl({ env: { STORAGE_PROVIDER: "tigris", STORAGE_BUCKET: "persona-mirror-dev" }, method: "GET", objectKey: "a" }),
    /not configured/,
  );
});

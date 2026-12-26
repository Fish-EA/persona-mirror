import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { getStorageConfiguration, getStorageStatus } from "../src/storage/provider.mjs";
import { createPresignedObjectUrl } from "../src/storage/s3-presign.mjs";
import { uploadAndVerifyObject } from "../src/storage/object-operations.mjs";

const env = {
  STORAGE_PROVIDER: "tigris",
  STORAGE_BUCKET: "persona-mirror-dev",
  STORAGE_ACCESS_KEY_ID: "tid_testaccess",
  STORAGE_SECRET_ACCESS_KEY: "tsec_testsecret",
};
const NOW = new Date("2026-12-26T12:00:00.000Z");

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

test("Tigris presigns virtual-hosted URLs and signs the SHA-256 checksum", async () => {
  const sha256 = createHash("sha256").update("hello").digest("hex");
  const result = await createPresignedObjectUrl({
    env,
    method: "PUT",
    objectKey: "people/person-123/imports/file one/hello.txt",
    expiresInSeconds: 300,
    now: NOW,
    contentType: "text/plain",
    checksumSha256: sha256,
  });
  const url = new URL(result.url);
  assert.equal(result.method, "PUT");
  assert.equal(url.hostname, "persona-mirror-dev.t3.storage.dev");
  assert.equal(url.pathname, "/people/person-123/imports/file%20one/hello.txt");
  assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
  assert.equal(
    url.searchParams.get("X-Amz-SignedHeaders"),
    "content-type;host;x-amz-checksum-sha256;x-amz-meta-sha256",
  );
  assert.equal(result.headers["Content-Type"], "text/plain");
  assert.equal(result.headers["x-amz-meta-sha256"], sha256);
  assert.equal(result.headers["x-amz-checksum-sha256"], createHash("sha256").update("hello").digest("base64"));
  assert.match(url.searchParams.get("X-Amz-Signature"), /^[a-f0-9]{64}$/);
  assert.equal(result.url.includes(env.STORAGE_SECRET_ACCESS_KEY), false);
});

test("creates signed HEAD and DELETE object URLs for virtual-hosted Tigris", async () => {
  for (const method of ["HEAD", "DELETE"]) {
    const result = await createPresignedObjectUrl({
      env, method, objectKey: "people/person-123/imports/object.bin", now: NOW,
    });
    const url = new URL(result.url);
    assert.equal(result.method, method);
    assert.equal(url.hostname, "persona-mirror-dev.t3.storage.dev");
    assert.equal(url.pathname, "/people/person-123/imports/object.bin");
    assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "host");
    assert.deepEqual(result.headers, {});
  }
});

test("generic S3-compatible provider retains path-style addressing", async () => {
  const result = await createPresignedObjectUrl({
    env: { ...env, STORAGE_PROVIDER: "s3-compatible", STORAGE_ENDPOINT: "https://s3.example.test" },
    method: "GET",
    objectKey: "a/b.txt",
    now: NOW,
  });
  const url = new URL(result.url);
  assert.equal(url.hostname, "s3.example.test");
  assert.equal(url.pathname, "/persona-mirror-dev/a/b.txt");
});

test("rejects invalid keys, methods, expiry and missing PUT checksums", async () => {
  await assert.rejects(() => createPresignedObjectUrl({ env, method: "PATCH", objectKey: "x" }), /Only GET, HEAD, PUT, and DELETE/);
  await assert.rejects(() => createPresignedObjectUrl({ env, method: "GET", objectKey: "../secret" }), /normalized/);
  await assert.rejects(() => createPresignedObjectUrl({ env, method: "GET", objectKey: "a//b" }), /normalized/);
  await assert.rejects(() => createPresignedObjectUrl({ env, method: "GET", objectKey: "a", expiresInSeconds: 3600 }), /between 1 and 900/);
  await assert.rejects(() => createPresignedObjectUrl({ env, method: "PUT", objectKey: "a", contentType: "text/plain" }), /requires a SHA-256 checksum/);
  await assert.rejects(() => createPresignedObjectUrl({
    env, method: "PUT", objectKey: "a", contentType: "text/plain", checksumSha256: "bad",
  }), /lowercase 64-character/);
});

test("fails closed when storage credentials are missing", async () => {
  await assert.rejects(
    () => createPresignedObjectUrl({
      env: { STORAGE_PROVIDER: "tigris", STORAGE_BUCKET: "persona-mirror-dev" },
      method: "GET",
      objectKey: "a",
    }),
    /not configured/,
  );
});

test("streams an object and verifies stored size, MIME type, and signed SHA-256 metadata", async () => {
  const bodyText = "temporary test payload — no personal data";
  const bytes = new TextEncoder().encode(bodyText);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  let stored = null;
  const calls = [];

  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), method: init.method, headers: init.headers || {} });
    if (init.method === "PUT") {
      const uploaded = new Uint8Array(await new Response(init.body).arrayBuffer());
      const actualChecksum = createHash("sha256").update(uploaded).digest("base64");
      if (init.headers["x-amz-checksum-sha256"] !== actualChecksum) {
        return new Response("BadDigest", { status: 400 });
      }
      stored = {
        bytes: uploaded,
        contentType: init.headers["Content-Type"],
        sha256: init.headers["x-amz-meta-sha256"],
        checksum: actualChecksum,
      };
      return new Response(null, { status: 200, headers: { etag: '"test-etag"' } });
    }
    if (init.method === "HEAD") {
      if (!stored) return new Response(null, { status: 404 });
      return new Response(null, {
        status: 200,
        headers: {
          "content-length": String(stored.bytes.byteLength),
          "content-type": stored.contentType,
          "x-amz-meta-sha256": stored.sha256,
          "x-amz-checksum-sha256": stored.checksum,
          etag: '"test-etag"',
        },
      });
    }
    if (init.method === "DELETE") {
      stored = null;
      return new Response(null, { status: 204 });
    }
    throw new Error("unexpected method");
  };

  const result = await uploadAndVerifyObject({
    env,
    objectKey: "people/test-person/imports/test-file/" + sha256,
    body: new Blob([bytes]).stream(),
    sizeBytes: bytes.byteLength,
    contentType: "text/plain",
    sha256,
    fetchImpl,
    now: NOW,
  });
  assert.equal(result.ok, true);
  assert.equal(result.sizeBytes, bytes.byteLength);
  assert.equal(result.sha256, sha256);
  assert.equal(result.etag, '"test-etag"');
  assert.equal(stored.bytes.byteLength, bytes.byteLength);
  assert.equal(calls[0].method, "PUT");
  assert.equal(calls[0].headers["x-amz-checksum-sha256"], createHash("sha256").update(bytes).digest("base64"));
  assert.equal(calls[1].method, "HEAD");
});

test("rejects a mismatched storage checksum and removes any partial object", async () => {
  const calls = [];
  let deleted = false;
  const fetchImpl = async (_url, init) => {
    calls.push(init.method);
    if (init.method === "PUT") return new Response("BadDigest", { status: 400 });
    if (init.method === "DELETE") {
      deleted = true;
      return new Response(null, { status: 204 });
    }
    throw new Error("unexpected method");
  };
  const result = await uploadAndVerifyObject({
    env,
    objectKey: "people/test-person/imports/test-file/" + "a".repeat(64),
    body: new Blob(["wrong bytes"]).stream(),
    sizeBytes: 11,
    contentType: "text/plain",
    sha256: "a".repeat(64),
    fetchImpl,
    now: NOW,
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "storage_checksum_or_request_rejected");
  assert.equal(deleted, true);
  assert.deepEqual(calls, ["PUT", "DELETE"]);
});

test("deletes an uploaded object through a short-lived signed DELETE", async () => {
  let target;
  const result = await uploadAndVerifyObject({
    env,
    objectKey: "people/test-person/imports/test-file/" + "b".repeat(64),
    body: new Blob(["tiny"]).stream(),
    sizeBytes: 4,
    contentType: "text/plain",
    sha256: createHash("sha256").update("tiny").digest("hex"),
    fetchImpl: async (_url, init) => {
      if (init.method === "PUT") return new Response(null, { status: 200 });
      if (init.method === "HEAD") return new Response(null, {
        status: 200,
        headers: {
          "content-length": "4",
          "content-type": "text/plain",
          "x-amz-meta-sha256": createHash("sha256").update("tiny").digest("hex"),
        },
      });
      if (init.method === "DELETE") {
        target = init.method;
        return new Response(null, { status: 204 });
      }
      throw new Error("unexpected method");
    },
    now: NOW,
  });
  assert.equal(result.ok, true);
  assert.equal(target, undefined);
});

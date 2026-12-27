import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { getStorageConfiguration, getStorageStatus } from "../src/storage/provider.mjs";
import { createPresignedObjectUrl } from "../src/storage/s3-presign.mjs";
import {
  deleteStoredObject,
  deleteStoredObjectVersion,
  erasePersonStoredObjects,
  inspectTigrisBucket,
  listStoredObjects,
  listStoredObjectVersions,
  purgeSoftDeletedObjectVersion,
  uploadAndVerifyObject,
} from "../src/storage/object-operations.mjs";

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

test("deletes an object through a short-lived signed DELETE", async () => {
  let targetUrl;
  let targetMethod;
  const result = await deleteStoredObject({
    env,
    objectKey: "people/test-person/imports/test-file/" + "b".repeat(64),
    fetchImpl: async (url, init) => {
      targetUrl = String(url);
      targetMethod = init.method;
      return new Response(null, { status: 204 });
    },
    now: NOW,
  });
  assert.equal(result.ok, true);
  assert.equal(targetMethod, "DELETE");
  assert.equal(new URL(targetUrl).hostname, "persona-mirror-dev.t3.storage.dev");
  assert.equal(new URL(targetUrl).searchParams.get("X-Amz-Expires"), "120");
});


test("presigns bucket listings, version selectors, and the Tigris Soft Delete header", async () => {
  const bucket = await createPresignedObjectUrl({
    env, method: "HEAD", bucketOperation: true, now: NOW,
  });
  const headUrl = new URL(bucket.url);
  assert.equal(headUrl.hostname, "persona-mirror-dev.t3.storage.dev");
  assert.equal(headUrl.pathname, "/");

  const versions = await createPresignedObjectUrl({
    env, method: "GET", bucketOperation: true,
    queryParams: [["versions", ""], ["prefix", "people/p-1/"], ["max-keys", 1000]],
    now: NOW,
  });
  const versionsUrl = new URL(versions.url);
  assert.equal(versionsUrl.searchParams.get("versions"), "");
  assert.equal(versionsUrl.searchParams.get("prefix"), "people/p-1/");
  assert.equal(versionsUrl.searchParams.get("max-keys"), "1000");

  const purge = await createPresignedObjectUrl({
    env, method: "DELETE", objectKey: "people/p-1/object.txt",
    queryParams: [["versionId", "version-1"]],
    additionalHeaders: { "x-tigris-soft-delete": "true" },
    now: NOW,
  });
  assert.equal(new URL(purge.url).searchParams.get("versionId"), "version-1");
  assert.equal(purge.headers["x-tigris-soft-delete"], "true");
  assert.equal(
    new URL(purge.url).searchParams.get("X-Amz-SignedHeaders"),
    "host;x-tigris-soft-delete",
  );
});

test("bucket signing rejects ambiguous operations and unapproved provider headers", async () => {
  await assert.rejects(() => createPresignedObjectUrl({
    env, method: "GET", bucketOperation: true, objectKey: "people/p-1/a", now: NOW,
  }), /must not include an objectKey/);
  await assert.rejects(() => createPresignedObjectUrl({
    env, method: "GET", bucketOperation: true,
    queryParams: [["X-Amz-Signature", "forged"]], now: NOW,
  }), /reserved/);
  await assert.rejects(() => createPresignedObjectUrl({
    env, method: "GET", objectKey: "people/p-1/a",
    additionalHeaders: { "x-tigris-snapshot": "true" }, now: NOW,
  }), /unsupported additional signed header/);
});

test("lists Tigris keys and object versions with safe prefix checks and URL decoding", async () => {
  const xml = '<?xml version="1.0"?><ListBucketResult><EncodingType>url</EncodingType>' +
    '<IsTruncated>false</IsTruncated><Contents><Key>people%2Fp-1%2Fchat%20export.txt</Key></Contents>' +
    '</ListBucketResult>';
  const listed = await listStoredObjects({
    env, prefix: "people/p-1/",
    fetchImpl: async (url, init) => {
      assert.equal(init.method, "GET");
      assert.equal(new URL(url).searchParams.get("list-type"), "2");
      return new Response(xml, { status: 200 });
    },
    now: NOW,
  });
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.keys, ["people/p-1/chat export.txt"]);

  const missingTruncationFlag = await listStoredObjects({
    env, prefix: "people/p-1/",
    fetchImpl: async () => new Response("<ListBucketResult></ListBucketResult>", { status: 200 }),
    now: NOW,
  });
  assert.deepEqual(missingTruncationFlag, {
    ok: false, errorCode: "storage_object_listing_invalid",
  });

  const missingPaginationToken = await listStoredObjects({
    env, prefix: "people/p-1/",
    fetchImpl: async () => new Response(
      "<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>",
      { status: 200 },
    ),
    now: NOW,
  });
  assert.deepEqual(missingPaginationToken, {
    ok: false, errorCode: "storage_object_listing_invalid",
  });

  const versionXml = '<ListVersionsResult><EncodingType>url</EncodingType><IsTruncated>false</IsTruncated>' +
    '<Version><Key>people%2Fp-1%2Fa.txt</Key><VersionId>v1</VersionId><IsLatest>true</IsLatest></Version>' +
    '<DeleteMarker><Key>people%2Fp-1%2Fb.txt</Key><VersionId>d1</VersionId><IsLatest>true</IsLatest></DeleteMarker>' +
    '</ListVersionsResult>';
  const versions = await listStoredObjectVersions({
    env, prefix: "people/p-1/",
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get("versions"), "");
      assert.equal(parsed.searchParams.get("prefix"), "people/p-1/");
      return new Response(versionXml, { status: 200 });
    },
    now: NOW,
  });
  assert.equal(versions.ok, true);
  assert.deepEqual(versions.items.map((item) => [item.kind, item.key, item.versionId]), [
    ["version", "people/p-1/a.txt", "v1"],
    ["delete_marker", "people/p-1/b.txt", "d1"],
  ]);

  const incompleteVersions = await listStoredObjectVersions({
    env, prefix: "people/p-1/",
    fetchImpl: async () => new Response("<ListVersionsResult></ListVersionsResult>", { status: 200 }),
    now: NOW,
  });
  assert.deepEqual(incompleteVersions, {
    ok: false, errorCode: "storage_version_listing_invalid",
  });

  const incompleteVersionPage = await listStoredObjectVersions({
    env, prefix: "people/p-1/",
    fetchImpl: async () => new Response(
      "<ListVersionsResult><IsTruncated>true</IsTruncated></ListVersionsResult>",
      { status: 200 },
    ),
    now: NOW,
  });
  assert.deepEqual(incompleteVersionPage, {
    ok: false, errorCode: "storage_version_listing_invalid",
  });
});

test("Tigris version delete and Soft Delete purge sign versionId and extension header", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: new URL(url), method: init.method, headers: init.headers || {} });
    return new Response(null, { status: 204 });
  };
  const removed = await deleteStoredObjectVersion({
    env, objectKey: "people/p-1/a.txt", versionId: "v1", fetchImpl, now: NOW,
  });
  const purged = await purgeSoftDeletedObjectVersion({
    env, objectKey: "people/p-1/a.txt", versionId: "v2", fetchImpl, now: NOW,
  });
  assert.equal(removed.ok, true);
  assert.equal(purged.ok, true);
  assert.equal(calls[0].url.searchParams.get("versionId"), "v1");
  assert.equal(calls[0].headers["x-tigris-soft-delete"], undefined);
  assert.equal(calls[1].url.searchParams.get("versionId"), "v2");
  assert.equal(calls[1].headers["x-tigris-soft-delete"], "true");
});

test("person object erasure removes snapshot versions, delete markers, then purges Soft Delete versions", async () => {
  const keyA = "people/p-erase/imports/file-a/a.txt";
  const keyB = "people/p-erase/imports/file-b/b.txt";
  const live = [
    { kind: "Version", key: keyA, versionId: "version-a" },
    { kind: "DeleteMarker", key: keyB, versionId: "marker-b" },
  ];
  const recoverable = [];
  const calls = [];
  const xmlTag = (tag, value) => "<" + tag + ">" + value + "</" + tag + ">";
  const liveXml = () => '<ListVersionsResult><IsTruncated>false</IsTruncated>' +
    live.map((item) => "<" + item.kind + ">" + xmlTag("Key", item.key) +
      xmlTag("VersionId", item.versionId) + xmlTag("IsLatest", "true") + "</" + item.kind + ">").join("") +
    "</ListVersionsResult>";
  const deletedXml = () => '<ListVersionsResult><IsTruncated>false</IsTruncated>' +
    recoverable.map((item) => "<Version>" + xmlTag("Key", item.key) +
      xmlTag("VersionId", item.versionId) + xmlTag("SoftDeleted", "true") + "</Version>").join("") +
    "</ListVersionsResult>";

  const fetchImpl = async (url, init) => {
    const parsed = new URL(url);
    const softDelete = init.headers?.["x-tigris-soft-delete"] === "true";
    calls.push({ method: init.method, url: parsed, softDelete });
    if (init.method === "HEAD") {
      return new Response(null, { status: 200, headers: { "x-tigris-enable-snapshot": "true" } });
    }
    if (init.method === "GET" && parsed.searchParams.has("versions")) {
      return new Response(softDelete ? deletedXml() : liveXml(), { status: 200 });
    }
    if (init.method === "DELETE") {
      const versionId = parsed.searchParams.get("versionId");
      if (softDelete) {
        const index = recoverable.findIndex((item) => item.versionId === versionId);
        if (index >= 0) recoverable.splice(index, 1);
      } else {
        const index = live.findIndex((item) => item.versionId === versionId);
        if (index >= 0) recoverable.push(live.splice(index, 1)[0]);
      }
      return new Response(null, { status: 204 });
    }
    throw new Error("unexpected Tigris request");
  };

  const result = await erasePersonStoredObjects({
    env, personId: "p-erase", maxDeletes: 25, fetchImpl, now: NOW,
  });
  assert.equal(result.ok, true);
  assert.equal(result.complete, true);
  assert.equal(result.deleted, 4);
  assert.equal(live.length, 0);
  assert.equal(recoverable.length, 0);
  assert.ok(calls.filter((call) => call.method === "DELETE" && !call.softDelete)
    .every((call) => !!call.url.searchParams.get("versionId")));
  assert.equal(calls.filter((call) => call.method === "DELETE" && call.softDelete).length, 2);
});

test("person object erasure handles a non-snapshot bucket and explicitly disabled Soft Delete", async () => {
  const keys = ["people/p-plain/a.txt", "people/p-plain/b.txt"];
  const deleted = [];
  const fetchImpl = async (url, init) => {
    const parsed = new URL(url);
    if (init.method === "HEAD") return new Response(null, { status: 200 });
    if (init.method === "GET" && parsed.searchParams.get("list-type") === "2") {
      const contents = keys.map((key) => "<Contents><Key>" + key + "</Key></Contents>").join("");
      return new Response("<ListBucketResult><IsTruncated>false</IsTruncated>" + contents + "</ListBucketResult>", { status: 200 });
    }
    if (init.method === "DELETE" && !init.headers?.["x-tigris-soft-delete"]) {
      const key = decodeURIComponent(parsed.pathname.slice(1));
      deleted.push(key);
      keys.splice(keys.indexOf(key), 1);
      return new Response(null, { status: 204 });
    }
    if (init.method === "GET" && parsed.searchParams.has("versions")) {
      return new Response("<Error><Code>SoftDeleteNotEnabled</Code><Message>Soft Delete is not enabled on this bucket</Message></Error>", { status: 400 });
    }
    throw new Error("unexpected Tigris request");
  };
  const result = await erasePersonStoredObjects({
    env, personId: "p-plain", maxDeletes: 25, fetchImpl, now: NOW,
  });
  assert.equal(result.ok, true);
  assert.equal(result.complete, true);
  assert.equal(result.softDeleteEnabled, false);
  assert.equal(deleted.length, 2);
});

test("person object erasure fails closed on HTTP 200 responses with incomplete listings", async () => {
  let deleteCalls = 0;
  const result = await erasePersonStoredObjects({
    env, personId: "p-incomplete-list",
    fetchImpl: async (url, init) => {
      const parsed = new URL(url);
      if (init.method === "HEAD") return new Response(null, { status: 200 });
      if (init.method === "GET" && parsed.searchParams.get("list-type") === "2") {
        return new Response("<ListBucketResult></ListBucketResult>", { status: 200 });
      }
      if (init.method === "DELETE") deleteCalls += 1;
      return new Response(null, { status: 403 });
    },
    now: NOW,
  });
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "storage_object_listing_failed");
  assert.equal(deleteCalls, 0);
});

test("person object erasure fails closed for forked buckets and ambiguous Soft Delete errors", async () => {
  const forked = await erasePersonStoredObjects({
    env, personId: "p-fork",
    fetchImpl: async (_url, init) => init.method === "HEAD"
      ? new Response(null, { status: 200, headers: { "x-tigris-is-fork-parent": "true" } })
      : new Response(null, { status: 500 }),
    now: NOW,
  });
  assert.equal(forked.ok, false);
  assert.equal(forked.errorCode, "storage_fork_topology_requires_manual_review");

  let deleteCalls = 0;
  const ambiguous = await erasePersonStoredObjects({
    env, personId: "p-ambiguous",
    fetchImpl: async (url, init) => {
      const parsed = new URL(url);
      if (init.method === "HEAD") return new Response(null, { status: 200 });
      if (init.method === "GET" && parsed.searchParams.get("list-type") === "2") {
        return new Response("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>", { status: 200 });
      }
      if (init.method === "GET" && parsed.searchParams.has("versions")) {
        return new Response("<Error><Code>AccessDenied</Code><Message>not permitted</Message></Error>", { status: 403 });
      }
      if (init.method === "DELETE") deleteCalls += 1;
      return new Response(null, { status: 403 });
    },
    now: NOW,
  });
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.errorCode, "storage_soft_delete_listing_failed");
  assert.equal(deleteCalls, 0);
});


test("person object erasure preserves a live version prefix mismatch", async () => {
  let deleteCalls = 0;
  const result = await erasePersonStoredObjects({
    env, personId: "p-version-prefix",
    fetchImpl: async (url, init) => {
      const parsed = new URL(url);
      if (init.method === "HEAD") {
        return new Response(null, { status: 200, headers: { "x-tigris-enable-snapshot": "true" } });
      }
      if (init.method === "GET" && parsed.searchParams.has("versions")) {
        return new Response(
          "<ListVersionsResult><IsTruncated>false</IsTruncated>" +
          "<Version><Key>people/another-person/file.txt</Key><VersionId>v1</VersionId></Version>" +
          "</ListVersionsResult>",
          { status: 200 },
        );
      }
      if (init.method === "DELETE") deleteCalls += 1;
      throw new Error("unexpected Tigris request");
    },
    now: NOW,
  });
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "storage_listing_prefix_mismatch");
  assert.equal(deleteCalls, 0);
});

test("person object erasure preserves a non-snapshot object prefix mismatch", async () => {
  let deleteCalls = 0;
  const result = await erasePersonStoredObjects({
    env, personId: "p-object-prefix",
    fetchImpl: async (url, init) => {
      const parsed = new URL(url);
      if (init.method === "HEAD") return new Response(null, { status: 200 });
      if (init.method === "GET" && parsed.searchParams.get("list-type") === "2") {
        return new Response(
          "<ListBucketResult><IsTruncated>false</IsTruncated>" +
          "<Contents><Key>people/another-person/file.txt</Key></Contents>" +
          "</ListBucketResult>",
          { status: 200 },
        );
      }
      if (init.method === "DELETE") deleteCalls += 1;
      throw new Error("unexpected Tigris request");
    },
    now: NOW,
  });
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "storage_listing_prefix_mismatch");
  assert.equal(deleteCalls, 0);
});

test("person object erasure preserves a Soft Delete view prefix mismatch", async () => {
  let deleteCalls = 0;
  const result = await erasePersonStoredObjects({
    env, personId: "p-soft-prefix",
    fetchImpl: async (_url, init) => {
      if (init.method === "HEAD") {
        return new Response(null, { status: 200, headers: { "x-tigris-enable-snapshot": "true" } });
      }
      if (init.method === "GET" && init.headers?.["x-tigris-soft-delete"] !== "true") {
        return new Response(
          "<ListVersionsResult><IsTruncated>false</IsTruncated></ListVersionsResult>",
          { status: 200 },
        );
      }
      if (init.method === "GET" && init.headers?.["x-tigris-soft-delete"] === "true") {
        return new Response(
          "<ListVersionsResult><IsTruncated>false</IsTruncated>" +
          "<Version><Key>people/another-person/recovery.txt</Key><VersionId>v2</VersionId><SoftDeleted>true</SoftDeleted></Version>" +
          "</ListVersionsResult>",
          { status: 200 },
        );
      }
      if (init.method === "DELETE") deleteCalls += 1;
      throw new Error("unexpected Tigris request");
    },
    now: NOW,
  });
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "storage_listing_prefix_mismatch");
  assert.equal(deleteCalls, 0);
});

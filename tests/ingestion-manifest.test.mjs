import test from "node:test";
import assert from "node:assert/strict";
import {
  createImportObjectKey,
  validateImportManifestRequest,
} from "../src/ingestion/manifest.mjs";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

function validRequest(overrides = {}) {
  return {
    idempotencyKey: "request-0001",
    files: [{
      sourceKind: "chat_text",
      originalFilename: "conversation.txt",
      contentType: "text/plain; charset=utf-8",
      sizeBytes: 1024,
      sha256: HASH_A,
    }],
    ...overrides,
  };
}

test("validates and normalizes a text import manifest", () => {
  const result = validateImportManifestRequest(validRequest());
  assert.equal(result.ok, true);
  assert.equal(result.value.idempotencyKey, "request-0001");
  assert.deepEqual(result.value.files[0], {
    sourceKind: "chat_text",
    originalFilename: "conversation.txt",
    contentType: "text/plain",
    sizeBytes: 1024,
    sha256: HASH_A,
  });
});

test("allows only MIME types compatible with the declared source kind", () => {
  assert.equal(validateImportManifestRequest(validRequest({
    files: [{ sourceKind: "chat_image", originalFilename: "a.txt", contentType: "text/plain", sizeBytes: 1, sha256: HASH_A }],
  })).error, "import_content_type_not_allowed_for_source_kind");
});

test("rejects unsupported fields and invalid idempotency keys", () => {
  assert.equal(validateImportManifestRequest({ ...validRequest(), unexpected: true }).error, "unsupported_import_manifest_field");
  assert.equal(validateImportManifestRequest(validRequest({ idempotencyKey: "short" })).error, "invalid_import_idempotency_key");
  assert.equal(validateImportManifestRequest(validRequest({
    files: [{ ...validRequest().files[0], path: "ignored" }],
  })).error, "unsupported_import_file_field");
});

test("rejects paths, control characters, invalid sizes, and malformed hashes", () => {
  for (const originalFilename of ["../secret.txt", "C:\\secret.txt", "bad/name.txt", "bad\\name.txt", "bad\nname.txt"]) {
    const result = validateImportManifestRequest(validRequest({
      files: [{ ...validRequest().files[0], originalFilename }],
    }));
    assert.equal(result.error, "invalid_import_filename", JSON.stringify(originalFilename));
  }

  for (const sizeBytes of [0, -1, 50 * 1024 * 1024 + 1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(validateImportManifestRequest(validRequest({
      files: [{ ...validRequest().files[0], sizeBytes }],
    })).error, "import_file_size_must_be_1_to_50_mib");
  }

  assert.equal(validateImportManifestRequest(validRequest({
    files: [{ ...validRequest().files[0], sha256: "A".repeat(64) }],
  })).error, "invalid_import_sha256");
});

test("caps a manifest at ten files and 100 MiB total", () => {
  const tenFiles = Array.from({ length: 10 }, (_, i) => ({
    sourceKind: "chat_text",
    originalFilename: "file-" + i + ".txt",
    contentType: "text/plain",
    sizeBytes: 10 * 1024 * 1024,
    sha256: i.toString(16).padStart(64, "0"),
  }));
  assert.equal(validateImportManifestRequest(validRequest({ files: tenFiles })).ok, true);
  assert.equal(validateImportManifestRequest(validRequest({
    files: [...tenFiles, { ...tenFiles[0], sha256: "f".repeat(64) }],
  })).error, "import_manifest_requires_1_to_10_files");
});

test("rejects duplicate content hashes within one request", () => {
  const files = [
    validRequest().files[0],
    { ...validRequest().files[0], originalFilename: "copy.txt" },
  ];
  assert.equal(validateImportManifestRequest(validRequest({ files })).error, "duplicate_hash_in_manifest");
});

test("creates an opaque per-person object key and rejects path injection", () => {
  assert.equal(
    createImportObjectKey("person_123", "file-456", HASH_A),
    "people/person_123/imports/file-456/" + HASH_A,
  );
  assert.throws(() => createImportObjectKey("../other", "file-456", HASH_A), /Invalid import object key parts/);
  assert.throws(() => createImportObjectKey("person_123", "../file", HASH_A), /Invalid import object key parts/);
  assert.throws(() => createImportObjectKey("person_123", "file-456", "bad"), /Invalid import object key parts/);
});

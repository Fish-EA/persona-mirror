const MIME_TYPES_BY_SOURCE = Object.freeze({
  chat_text: new Set(["text/plain", "text/markdown", "application/json"]),
  chat_image: new Set(["image/jpeg", "image/png", "image/webp"]),
  audio: new Set(["audio/wav", "audio/x-wav", "audio/mpeg", "audio/ogg"]),
  questionnaire: new Set(["application/json"]),
  other: new Set(["application/pdf", "application/zip", "application/octet-stream"]),
});

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const MAX_FILES_PER_JOB = 10;

function invalid(error) {
  return { ok: false, error };
}

function cleanFilename(value) {
  if (typeof value !== "string") return null;
  const filename = value.trim();
  if (
    !filename ||
    filename.length > 255 ||
    filename === "." ||
    filename === ".." ||
    filename.includes("/") ||
    filename.includes("\\") ||
    [...filename].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  ) return null;
  return filename;
}

/**
 * Validate metadata before it becomes an import manifest.
 * File bytes are deliberately not accepted here; the upload handshake is a
 * later step and must verify the actual object before marking it uploaded.
 */
export function validateImportManifestRequest(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid("invalid_import_manifest");
  }
  const allowedKeys = new Set(["idempotencyKey", "files"]);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) {
    return invalid("unsupported_import_manifest_field");
  }

  const idempotencyKey = value.idempotencyKey;
  if (
    typeof idempotencyKey !== "string" ||
    idempotencyKey.length < 8 ||
    idempotencyKey.length > 128 ||
    !/^[A-Za-z0-9._:-]+$/.test(idempotencyKey)
  ) return invalid("invalid_import_idempotency_key");

  if (!Array.isArray(value.files) || value.files.length < 1 || value.files.length > MAX_FILES_PER_JOB) {
    return invalid("import_manifest_requires_1_to_10_files");
  }

  const files = [];
  const seenHashes = new Set();
  let totalBytes = 0;

  for (const item of value.files) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return invalid("invalid_import_file_manifest");
    }
    const allowedFileKeys = new Set([
      "sourceKind", "originalFilename", "contentType", "sizeBytes", "sha256",
    ]);
    if (Object.keys(item).some((key) => !allowedFileKeys.has(key))) {
      return invalid("unsupported_import_file_field");
    }

    const sourceKind = item.sourceKind;
    if (!Object.hasOwn(MIME_TYPES_BY_SOURCE, sourceKind)) {
      return invalid("unsupported_import_source_kind");
    }

    const originalFilename = cleanFilename(item.originalFilename);
    if (!originalFilename) return invalid("invalid_import_filename");

    if (typeof item.contentType !== "string" || item.contentType.length > 200) {
      return invalid("invalid_import_content_type");
    }
    const contentType = item.contentType.trim().toLowerCase().split(";")[0].trim();
    if (!MIME_TYPES_BY_SOURCE[sourceKind].has(contentType)) {
      return invalid("import_content_type_not_allowed_for_source_kind");
    }

    const sizeBytes = item.sizeBytes;
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_FILE_BYTES) {
      return invalid("import_file_size_must_be_1_to_50_mib");
    }
    totalBytes += sizeBytes;
    if (totalBytes > MAX_TOTAL_BYTES) return invalid("import_total_size_exceeds_100_mib");

    if (typeof item.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(item.sha256)) {
      return invalid("invalid_import_sha256");
    }
    if (seenHashes.has(item.sha256)) return invalid("duplicate_hash_in_manifest");
    seenHashes.add(item.sha256);

    files.push({
      sourceKind,
      originalFilename,
      contentType,
      sizeBytes,
      sha256: item.sha256,
    });
  }

  return { ok: true, value: { idempotencyKey, files } };
}

export function createImportObjectKey(personId, fileId, sha256) {
  if (
    typeof personId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(personId) ||
    typeof fileId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(fileId) ||
    typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)
  ) throw new TypeError("Invalid import object key parts");
  return "people/" + personId + "/imports/" + fileId + "/" + sha256;
}

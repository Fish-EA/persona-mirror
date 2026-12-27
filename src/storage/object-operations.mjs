import { createPresignedObjectUrl, hexToBase64 } from "./s3-presign.mjs";
import { getStorageConfiguration } from "./provider.mjs";

const MAX_OBJECT_BYTES = 50 * 1024 * 1024;
const LIST_PAGE_SIZE = 1000;
export const PERSON_OBJECT_ERASURE_BATCH_SIZE = 25;
const PERSON_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function normalizedContentType(value) {
  return String(value || "").trim().toLowerCase().split(";")[0].trim();
}

function timeoutSignal(timeoutMs) {
  return typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(timeoutMs)
    : undefined;
}

function decodeXmlEntities(value) {
  return String(value || "").replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity) => {
    const normalized = entity.toLowerCase();
    if (normalized === "amp") return "&";
    if (normalized === "lt") return "<";
    if (normalized === "gt") return ">";
    if (normalized === "quot") return '"';
    if (normalized === "apos") return "'";
    if (normalized.startsWith("#x")) {
      const number = Number.parseInt(normalized.slice(2), 16);
      return Number.isFinite(number) ? String.fromCodePoint(number) : match;
    }
    if (normalized.startsWith("#")) {
      const number = Number.parseInt(normalized.slice(1), 10);
      return Number.isFinite(number) ? String.fromCodePoint(number) : match;
    }
    return match;
  });
}

function xmlTag(xml, name) {
  const match = String(xml || "").match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">"));
  return match ? decodeXmlEntities(match[1].trim()) : null;
}

function parseListingTruncation(xml, expectedRoot, paginationMarker) {
  const source = String(xml || "");
  const rootOpen = new RegExp("<" + expectedRoot + "(?:\\s[^>]*)?>");
  const rootClose = new RegExp("</" + expectedRoot + "\\s*>");
  if (!rootOpen.test(source) || !rootClose.test(source)) {
    throw new Error("storage_listing_document_invalid");
  }
  const value = xmlTag(source, "IsTruncated");
  if (value !== "true" && value !== "false") {
    throw new Error("storage_listing_truncation_flag_missing");
  }
  const isTruncated = value === "true";
  const nextMarker = xmlTag(source, paginationMarker);
  if (isTruncated && !nextMarker) {
    throw new Error("storage_listing_pagination_marker_missing");
  }
  return { isTruncated, nextMarker };
}

function decodeListedKey(value, encodingType) {
  const decoded = decodeXmlEntities(value);
  if (encodingType !== "url") return decoded;
  try {
    return decodeURIComponent(decoded);
  } catch {
    throw new Error("storage_listing_key_encoding_invalid");
  }
}

function parseObjectVersionListing(xml) {
  const { isTruncated, nextMarker: nextKeyMarker } =
    parseListingTruncation(xml, "ListVersionsResult", "NextKeyMarker");
  const encodingType = xmlTag(xml, "EncodingType");
  const items = [];
  for (const [tag, kind] of [["Version", "version"], ["DeleteMarker", "delete_marker"]]) {
    const pattern = new RegExp("<" + tag + ">([\\s\\S]*?)</" + tag + ">", "g");
    for (const match of String(xml || "").matchAll(pattern)) {
      const keyValue = xmlTag(match[1], "Key");
      const versionId = xmlTag(match[1], "VersionId");
      if (!keyValue || !versionId) throw new Error("storage_version_listing_incomplete");
      items.push({
        kind,
        key: decodeListedKey(keyValue, encodingType),
        versionId,
        softDeleted: xmlTag(match[1], "SoftDeleted") === "true",
        isLatest: xmlTag(match[1], "IsLatest") === "true",
      });
    }
  }
  return {
    items,
    isTruncated,
    nextKeyMarker,
    nextVersionIdMarker: xmlTag(xml, "NextVersionIdMarker"),
  };
}

function parseObjectKeyListing(xml) {
  const { isTruncated, nextMarker: nextContinuationToken } =
    parseListingTruncation(xml, "ListBucketResult", "NextContinuationToken");
  const encodingType = xmlTag(xml, "EncodingType");
  const keys = [];
  for (const match of String(xml || "").matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const keyValue = xmlTag(match[1], "Key");
    if (!keyValue) throw new Error("storage_object_listing_incomplete");
    keys.push(decodeListedKey(keyValue, encodingType));
  }
  return {
    keys,
    isTruncated,
    nextContinuationToken,
  };
}

function parseStorageError(xml) {
  return {
    code: xmlTag(xml, "Code") || "storage_request_rejected",
    message: xmlTag(xml, "Message") || "",
  };
}

function isSoftDeleteUnavailable(error) {
  const value = (
    String(error?.errorCode || error?.code || "") + " " +
    String(error?.errorMessage || error?.message || "")
  ).toLowerCase();
  const compact = value.replace(/[^a-z]/g, "");
  return compact.includes("softdelete") &&
    (compact.includes("notenabled") || compact.includes("disabled") || compact.includes("notsupported"));
}

async function signedBucketRequest({
  env, method = "GET", queryParams = [], additionalHeaders = {},
  fetchImpl = fetch, now = new Date(), timeoutMs = 30_000,
}) {
  const signed = await createPresignedObjectUrl({
    env,
    method,
    bucketOperation: true,
    queryParams,
    additionalHeaders,
    expiresInSeconds: 120,
    now,
  });
  return fetchImpl(signed.url, {
    method, headers: signed.headers, redirect: "manual",
    signal: timeoutSignal(timeoutMs),
  });
}

async function signedObjectRequest({
  env, method = "DELETE", objectKey, queryParams = [], additionalHeaders = {},
  fetchImpl = fetch, now = new Date(), timeoutMs = 30_000,
}) {
  const signed = await createPresignedObjectUrl({
    env,
    method,
    objectKey,
    queryParams,
    additionalHeaders,
    expiresInSeconds: 120,
    now,
  });
  return fetchImpl(signed.url, {
    method, headers: signed.headers, redirect: "manual",
    signal: timeoutSignal(timeoutMs),
  });
}

async function bestEffortDelete({ env, objectKey, fetchImpl, now }) {
  try {
    await deleteStoredObject({ env, objectKey, fetchImpl, now });
  } catch {
    // Cleanup is best effort. The caller receives the original upload failure.
  }
}

export async function deleteStoredObject({
  env, objectKey, fetchImpl = fetch, now = new Date(),
} = {}) {
  const response = await signedObjectRequest({ env, method: "DELETE", objectKey, fetchImpl, now });
  if (!response.ok && response.status !== 404) return { ok: false, status: response.status };
  return { ok: true, status: response.status };
}

/** A version-specific DELETE permanently removes that version from Tigris snapshots. */
export async function deleteStoredObjectVersion({
  env, objectKey, versionId, fetchImpl = fetch, now = new Date(),
} = {}) {
  if (typeof versionId !== "string" || !versionId || versionId.length > 256) {
    throw new TypeError("versionId is required");
  }
  const response = await signedObjectRequest({
    env, method: "DELETE", objectKey,
    queryParams: [["versionId", versionId]],
    fetchImpl, now,
  });
  if (!response.ok && response.status !== 404) {
    const error = parseStorageError(await response.text());
    return { ok: false, status: response.status, errorCode: error.code };
  }
  return { ok: true, status: response.status };
}

/** Permanently purges one version from Tigris' Soft Delete recovery view. */
export async function purgeSoftDeletedObjectVersion({
  env, objectKey, versionId, fetchImpl = fetch, now = new Date(),
} = {}) {
  const config = getStorageConfiguration(env);
  if (!config.configured || config.provider !== "tigris") {
    return { ok: false, errorCode: "tigris_soft_delete_requires_tigris" };
  }
  if (typeof versionId !== "string" || !versionId || versionId.length > 256) {
    throw new TypeError("versionId is required");
  }
  const response = await signedObjectRequest({
    env, method: "DELETE", objectKey,
    queryParams: [["versionId", versionId]],
    additionalHeaders: { "x-tigris-soft-delete": "true" },
    fetchImpl, now,
  });
  if (!response.ok && response.status !== 404) {
    const error = parseStorageError(await response.text());
    return { ok: false, status: response.status, errorCode: error.code };
  }
  return { ok: true, status: response.status };
}

export async function inspectTigrisBucket({
  env, fetchImpl = fetch, now = new Date(),
} = {}) {
  const config = getStorageConfiguration(env);
  if (!config.configured || config.provider !== "tigris") {
    return { ok: false, errorCode: "tigris_storage_required" };
  }
  let response;
  try {
    response = await signedBucketRequest({ env, method: "HEAD", fetchImpl, now });
  } catch {
    return { ok: false, errorCode: "storage_bucket_inspection_unavailable" };
  }
  if (!response.ok) {
    return { ok: false, status: response.status, errorCode: "storage_bucket_inspection_rejected" };
  }
  const forkSourceBucket = response.headers.get("x-tigris-fork-source-bucket");
  const isForkParent = response.headers.get("x-tigris-is-fork-parent") === "true";
  return {
    ok: true,
    bucket: config.bucket,
    snapshotEnabled: response.headers.get("x-tigris-enable-snapshot") === "true",
    forkSourceBucket: forkSourceBucket || null,
    isForkParent,
    forkTopologyDetected: !!forkSourceBucket || isForkParent,
  };
}

export async function listStoredObjectVersions({
  env, prefix, keyMarker, versionIdMarker, maxKeys = LIST_PAGE_SIZE,
  softDeleted = false, fetchImpl = fetch, now = new Date(),
} = {}) {
  if (typeof prefix !== "string" || !prefix || prefix.startsWith("/") ||
      prefix.includes("\\") || prefix.split("/").includes("..")) {
    throw new TypeError("a normalized object prefix is required");
  }
  if (!Number.isInteger(maxKeys) || maxKeys < 1 || maxKeys > LIST_PAGE_SIZE) {
    throw new RangeError("maxKeys must be between 1 and 1000");
  }
  const queryParams = [
    ["versions", ""], ["prefix", prefix], ["max-keys", maxKeys], ["encoding-type", "url"],
  ];
  if (keyMarker) queryParams.push(["key-marker", keyMarker]);
  if (versionIdMarker) queryParams.push(["version-id-marker", versionIdMarker]);
  const response = await signedBucketRequest({
    env, method: "GET", queryParams,
    additionalHeaders: softDeleted ? { "x-tigris-soft-delete": "true" } : {},
    fetchImpl, now,
  });
  if (!response.ok) {
    const error = parseStorageError(await response.text());
    return { ok: false, status: response.status, errorCode: error.code, errorMessage: error.message };
  }
  try {
    const listing = parseObjectVersionListing(await response.text());
    if (listing.items.some((item) => !item.key.startsWith(prefix))) {
      return { ok: false, errorCode: "storage_listing_prefix_mismatch" };
    }
    return { ok: true, ...listing };
  } catch (error) {
    return {
      ok: false,
      errorCode: error?.message === "storage_listing_key_encoding_invalid"
        ? error.message : "storage_version_listing_invalid",
    };
  }
}

export async function listStoredObjects({
  env, prefix, continuationToken, maxKeys = LIST_PAGE_SIZE,
  fetchImpl = fetch, now = new Date(),
} = {}) {
  if (typeof prefix !== "string" || !prefix || prefix.startsWith("/") ||
      prefix.includes("\\") || prefix.split("/").includes("..")) {
    throw new TypeError("a normalized object prefix is required");
  }
  if (!Number.isInteger(maxKeys) || maxKeys < 1 || maxKeys > LIST_PAGE_SIZE) {
    throw new RangeError("maxKeys must be between 1 and 1000");
  }
  const queryParams = [
    ["list-type", "2"], ["prefix", prefix], ["max-keys", maxKeys], ["encoding-type", "url"],
  ];
  if (continuationToken) queryParams.push(["continuation-token", continuationToken]);
  const response = await signedBucketRequest({ env, method: "GET", queryParams, fetchImpl, now });
  if (!response.ok) {
    const error = parseStorageError(await response.text());
    return { ok: false, status: response.status, errorCode: error.code };
  }
  try {
    const listing = parseObjectKeyListing(await response.text());
    if (listing.keys.some((key) => !key.startsWith(prefix))) {
      return { ok: false, errorCode: "storage_listing_prefix_mismatch" };
    }
    return { ok: true, ...listing };
  } catch {
    return { ok: false, errorCode: "storage_object_listing_invalid" };
  }
}

/**
 * Removes a bounded batch from one person's prefix. Each scheduled pass starts
 * at the first page again; deleted keys/versions disappear from the live view,
 * so no persistent cursor (and no per-person progress receipt) is needed.
 */
export async function erasePersonStoredObjects({
  env, personId, fetchImpl = fetch, now = new Date(),
  maxDeletes = PERSON_OBJECT_ERASURE_BATCH_SIZE,
} = {}) {
  if (typeof personId !== "string" || !PERSON_ID_PATTERN.test(personId)) {
    throw new TypeError("personId is invalid");
  }
  if (!Number.isInteger(maxDeletes) || maxDeletes < 1 || maxDeletes > 100) {
    throw new RangeError("maxDeletes must be between 1 and 100");
  }
  const config = getStorageConfiguration(env);
  if (!config.configured) return { ok: false, errorCode: "storage_not_configured" };
  if (config.provider !== "tigris") return { ok: false, errorCode: "tigris_storage_required" };

  const prefix = "people/" + personId + "/";
  const bucket = await inspectTigrisBucket({ env, fetchImpl, now });
  if (!bucket.ok) return bucket;
  if (bucket.forkTopologyDetected) {
    return { ok: false, errorCode: "storage_fork_topology_requires_manual_review" };
  }

  let deleted = 0;
  const batchLimit = maxDeletes;
  if (bucket.snapshotEnabled) {
    const listing = await listStoredObjectVersions({ env, prefix, maxKeys: LIST_PAGE_SIZE, fetchImpl, now });
    if (!listing.ok) return { ok: false, errorCode: listing.errorCode === "storage_listing_prefix_mismatch" ? listing.errorCode : "storage_version_listing_failed", status: listing.status };
    for (const version of listing.items) {
      const result = await deleteStoredObjectVersion({
        env, objectKey: version.key, versionId: version.versionId, fetchImpl, now,
      });
      if (!result.ok) {
        return { ok: false, errorCode: "storage_version_delete_failed", status: result.status };
      }
      deleted += 1;
      if (deleted >= batchLimit) {
        return { ok: true, complete: false, deleted, prefix, snapshotEnabled: true };
      }
    }
    if (listing.isTruncated) {
      return { ok: true, complete: false, deleted, prefix, snapshotEnabled: true };
    }
  } else {
    const listing = await listStoredObjects({ env, prefix, maxKeys: LIST_PAGE_SIZE, fetchImpl, now });
    if (!listing.ok) return { ok: false, errorCode: listing.errorCode === "storage_listing_prefix_mismatch" ? listing.errorCode : "storage_object_listing_failed", status: listing.status };
    for (const objectKey of listing.keys) {
      const result = await deleteStoredObject({ env, objectKey, fetchImpl, now });
      if (!result.ok) {
        return { ok: false, errorCode: "storage_object_delete_failed", status: result.status };
      }
      deleted += 1;
      if (deleted >= batchLimit) {
        return { ok: true, complete: false, deleted, prefix, snapshotEnabled: false };
      }
    }
    if (listing.isTruncated) {
      return { ok: true, complete: false, deleted, prefix, snapshotEnabled: false };
    }
  }

  const softDeleted = await listStoredObjectVersions({
    env, prefix, softDeleted: true, maxKeys: LIST_PAGE_SIZE, fetchImpl, now,
  });
  if (!softDeleted.ok) {
    if (isSoftDeleteUnavailable(softDeleted)) {
      return {
        ok: true, complete: true, deleted, prefix,
        snapshotEnabled: bucket.snapshotEnabled, softDeleteEnabled: false,
      };
    }
    return { ok: false, errorCode: softDeleted.errorCode === "storage_listing_prefix_mismatch" ? softDeleted.errorCode : "storage_soft_delete_listing_failed", status: softDeleted.status };
  }
  for (const version of softDeleted.items) {
    if (!version.softDeleted) {
      return { ok: false, errorCode: "storage_soft_delete_listing_unverified" };
    }
    const result = await purgeSoftDeletedObjectVersion({
      env, objectKey: version.key, versionId: version.versionId, fetchImpl, now,
    });
    if (!result.ok) {
      return { ok: false, errorCode: "storage_soft_delete_purge_failed", status: result.status };
    }
    deleted += 1;
    if (deleted >= batchLimit) {
      return {
        ok: true, complete: false, deleted, prefix,
        snapshotEnabled: bucket.snapshotEnabled, softDeleteEnabled: true,
      };
    }
  }
  if (softDeleted.isTruncated) {
    return {
      ok: true, complete: false, deleted, prefix,
      snapshotEnabled: bucket.snapshotEnabled, softDeleteEnabled: true,
    };
  }
  return {
    ok: true, complete: true, deleted, prefix,
    snapshotEnabled: bucket.snapshotEnabled, softDeleteEnabled: true,
  };
}

/**
 * Stream a bounded body into S3-compatible storage. The checksum header is
 * signed and validated by Tigris before accepting the object; a follow-up HEAD
 * independently confirms the stored size, MIME type, and SHA-256 metadata.
 */
export async function uploadAndVerifyObject({
  env, objectKey, body, sizeBytes, contentType, sha256,
  fetchImpl = fetch, now = new Date(),
} = {}) {
  if (!body || typeof body.pipeTo !== "function") {
    throw new TypeError("body must be a readable stream");
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_OBJECT_BYTES) {
    throw new RangeError("sizeBytes must be between 1 byte and 50 MiB");
  }
  if (normalizedContentType(contentType) === "") {
    throw new TypeError("contentType is required");
  }
  if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new TypeError("sha256 must be a lowercase SHA-256 hex digest");
  }

  const checksum = hexToBase64(sha256);
  const put = await createPresignedObjectUrl({
    env, method: "PUT", objectKey, expiresInSeconds: 300, now,
    contentType: normalizedContentType(contentType), checksumSha256: sha256,
  });

  let putResponse;
  try {
    putResponse = await fetchImpl(put.url, {
      method: "PUT", headers: put.headers, body, redirect: "manual",
      signal: timeoutSignal(15 * 60 * 1000),
    });
  } catch {
    await bestEffortDelete({ env, objectKey, fetchImpl, now });
    return { ok: false, stage: "put", error: "storage_unreachable" };
  }

  if (!putResponse.ok) {
    await bestEffortDelete({ env, objectKey, fetchImpl, now });
    return {
      ok: false, stage: "put",
      error: putResponse.status === 400 ? "storage_checksum_or_request_rejected" : "storage_put_failed",
      status: putResponse.status,
    };
  }

  const head = await createPresignedObjectUrl({
    env, method: "HEAD", objectKey, expiresInSeconds: 120, now,
  });
  let headResponse;
  try {
    headResponse = await fetchImpl(head.url, {
      method: "HEAD", redirect: "manual", signal: timeoutSignal(30_000),
    });
  } catch {
    await bestEffortDelete({ env, objectKey, fetchImpl, now });
    return { ok: false, stage: "head", error: "storage_verification_unavailable" };
  }

  if (!headResponse.ok) {
    await bestEffortDelete({ env, objectKey, fetchImpl, now });
    return {
      ok: false, stage: "head", error: "uploaded_object_not_readable",
      status: headResponse.status,
    };
  }

  const storedSize = Number(headResponse.headers.get("content-length"));
  const storedContentType = normalizedContentType(headResponse.headers.get("content-type"));
  const storedSha256 = headResponse.headers.get("x-amz-meta-sha256");
  const storedChecksum = headResponse.headers.get("x-amz-checksum-sha256");
  const integrityOk =
    Number.isSafeInteger(storedSize) &&
    storedSize === sizeBytes &&
    storedContentType === normalizedContentType(contentType) &&
    storedSha256 === sha256 &&
    (!storedChecksum || storedChecksum === checksum);
  if (!integrityOk) {
    await bestEffortDelete({ env, objectKey, fetchImpl, now });
    return { ok: false, stage: "head", error: "uploaded_object_integrity_check_failed" };
  }

  return {
    ok: true, objectKey, sizeBytes: storedSize, contentType: storedContentType,
    sha256, etag: headResponse.headers.get("etag"), verifiedAt: now.toISOString(),
  };
}

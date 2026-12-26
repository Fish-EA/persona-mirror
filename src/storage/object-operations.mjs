import { createPresignedObjectUrl, hexToBase64 } from "./s3-presign.mjs";

const MAX_OBJECT_BYTES = 50 * 1024 * 1024;

function normalizedContentType(value) {
  return String(value || "").trim().toLowerCase().split(";")[0].trim();
}

async function bestEffortDelete({ env, objectKey, fetchImpl, now }) {
  try {
    await deleteStoredObject({ env, objectKey, fetchImpl, now });
  } catch {
    // Cleanup is best effort. The caller receives the original upload failure.
  }
}

export async function deleteStoredObject({
  env,
  objectKey,
  fetchImpl = fetch,
  now = new Date(),
} = {}) {
  const signed = await createPresignedObjectUrl({
    env, method: "DELETE", objectKey, expiresInSeconds: 120, now,
  });
  const response = await fetchImpl(signed.url, {
    method: "DELETE",
    redirect: "manual",
  });
  if (!response.ok && response.status !== 404) {
    return { ok: false, status: response.status };
  }
  return { ok: true, status: response.status };
}

/**
 * Stream a bounded body into S3-compatible storage. The checksum header is
 * signed and validated by Tigris against the uploaded bytes; a follow-up HEAD
 * independently confirms the stored size, MIME type, and signed metadata.
 */
export async function uploadAndVerifyObject({
  env,
  objectKey,
  body,
  sizeBytes,
  contentType,
  sha256,
  fetchImpl = fetch,
  now = new Date(),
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
    env,
    method: "PUT",
    objectKey,
    expiresInSeconds: 300,
    now,
    contentType: normalizedContentType(contentType),
    checksumSha256: sha256,
  });

  let putResponse;
  try {
    putResponse = await fetchImpl(put.url, {
      method: "PUT",
      headers: put.headers,
      body,
      redirect: "manual",
    });
  } catch {
    await bestEffortDelete({ env, objectKey, fetchImpl, now });
    return { ok: false, stage: "put", error: "storage_unreachable" };
  }

  if (!putResponse.ok) {
    await bestEffortDelete({ env, objectKey, fetchImpl, now });
    return {
      ok: false,
      stage: "put",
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
      method: "HEAD",
      redirect: "manual",
    });
  } catch {
    await bestEffortDelete({ env, objectKey, fetchImpl, now });
    return { ok: false, stage: "head", error: "storage_verification_unavailable" };
  }

  if (!headResponse.ok) {
    await bestEffortDelete({ env, objectKey, fetchImpl, now });
    return {
      ok: false,
      stage: "head",
      error: "uploaded_object_not_readable",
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
    ok: true,
    objectKey,
    sizeBytes: storedSize,
    contentType: storedContentType,
    sha256,
    etag: headResponse.headers.get("etag"),
    verifiedAt: now.toISOString(),
  };
}

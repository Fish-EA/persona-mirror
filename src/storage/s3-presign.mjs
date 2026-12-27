/**
 * Minimal AWS Signature V4 signing for private S3-compatible object storage.
 *
 * Supports object requests plus signed bucket-level ListObjects/Versions and
 * HEAD requests. Only explicitly allowed provider extension headers may be
 * added to the signature.
 */
import { getStorageConfiguration } from "./provider.mjs";

const encoder = new TextEncoder();
const toHex = (bytes) => Array.from(new Uint8Array(bytes), (byte) =>
  byte.toString(16).padStart(2, "0")).join("");

function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    "%" + char.charCodeAt(0).toString(16).toUpperCase());
}

function encodeObjectKey(key) {
  if (typeof key !== "string" || !key || key.startsWith("/") || key.includes("\\") ||
      key.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new TypeError("objectKey must be a normalized, relative object key");
  }
  return key.split("/").map(encodeRfc3986).join("/");
}

function canonicalQuery(entries) {
  return entries
    .map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(String(value))])
    .sort(([aKey, aValue], [bKey, bValue]) =>
      (aKey < bKey ? -1 : aKey > bKey ? 1 : 0) ||
      (aValue < bValue ? -1 : aValue > bValue ? 1 : 0))
    .map(([key, value]) => key + "=" + value)
    .join("&");
}

function normalizeQueryParams(queryParams) {
  if (!Array.isArray(queryParams)) {
    throw new TypeError("queryParams must be an array of [name, value] pairs");
  }
  const seen = new Set();
  return queryParams.map((entry) => {
    if (!Array.isArray(entry) || entry.length !== 2) {
      throw new TypeError("queryParams entries must be [name, value] pairs");
    }
    const [name, value] = entry;
    if (typeof name !== "string" || !/^[A-Za-z0-9-]{1,80}$/.test(name) ||
        /^x-amz-/i.test(name) || /^x-tigris-/i.test(name)) {
      throw new TypeError("query parameter name is invalid or reserved");
    }
    if (!(typeof value === "string" || typeof value === "number") ||
        String(value).length > 2048) {
      throw new TypeError("query parameter value must be a bounded string or number");
    }
    const normalizedName = name.toLowerCase();
    if (seen.has(normalizedName)) throw new TypeError("duplicate query parameter");
    seen.add(normalizedName);
    return [name, String(value)];
  });
}

function normalizeAdditionalHeaders(additionalHeaders) {
  if (!additionalHeaders || typeof additionalHeaders !== "object" || Array.isArray(additionalHeaders)) {
    throw new TypeError("additionalHeaders must be an object");
  }
  const result = {};
  for (const [rawName, rawValue] of Object.entries(additionalHeaders)) {
    const name = rawName.toLowerCase();
    if (name !== "x-tigris-soft-delete") {
      throw new TypeError("unsupported additional signed header");
    }
    if (typeof rawValue !== "string" || rawValue.trim().toLowerCase() !== "true") {
      throw new TypeError("x-tigris-soft-delete must be true");
    }
    result[name] = "true";
  }
  return result;
}

function hexToBase64(hex) {
  if (typeof hex !== "string" || !/^[a-f0-9]{64}$/.test(hex)) {
    throw new TypeError("sha256 must be a lowercase 64-character SHA-256 hex digest");
  }
  const bytes = hex.match(/.{2}/g).map((byte) => Number.parseInt(byte, 16));
  return btoa(String.fromCharCode(...bytes));
}

async function hmac(key, message) {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    typeof key === "string" ? encoder.encode(key) : key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message)));
}

async function signingKey(secret, date, region) {
  const dateKey = await hmac("AWS4" + secret, date);
  const regionKey = await hmac(dateKey, region);
  const serviceKey = await hmac(regionKey, "s3");
  return hmac(serviceKey, "aws4_request");
}

function formatAmzDate(date) {
  return date.toISOString().replace(/[:-]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export async function createPresignedObjectUrl({
  env,
  method,
  objectKey,
  bucketOperation = false,
  queryParams = [],
  additionalHeaders = {},
  expiresInSeconds = 300,
  now = new Date(),
  contentType = "application/octet-stream",
  checksumSha256,
} = {}) {
  const config = getStorageConfiguration(env);
  if (!config.configured) {
    throw new Error("Object storage is not configured: " + config.reason);
  }

  const verb = String(method || "").toUpperCase();
  if (!["GET", "HEAD", "PUT", "DELETE"].includes(verb)) {
    throw new TypeError("Only GET, HEAD, PUT, and DELETE presigned URLs are supported");
  }
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > 900) {
    throw new RangeError("expiresInSeconds must be between 1 and 900");
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError("now must be a valid Date");
  }
  if (bucketOperation && objectKey !== undefined && objectKey !== null) {
    throw new TypeError("bucket operations must not include an objectKey");
  }
  if (!bucketOperation && (typeof objectKey !== "string" || !objectKey)) {
    throw new TypeError("objectKey is required for object operations");
  }
  if (verb === "PUT" && (typeof contentType !== "string" || !contentType.trim() || contentType.length > 200)) {
    throw new TypeError("contentType must be a non-empty string of at most 200 characters");
  }
  const queryEntries = normalizeQueryParams(queryParams);
  const extraHeaders = normalizeAdditionalHeaders(additionalHeaders);

  const endpoint = new URL(config.endpoint);
  if (config.provider === "tigris") {
    // Tigris requires virtual-hosted S3 addressing: bucket.t3.storage.dev/key.
    endpoint.hostname = config.bucket + "." + endpoint.hostname;
    endpoint.pathname = endpoint.pathname.replace(/\/+$/, "");
  }
  const headers = { host: endpoint.host, ...extraHeaders };
  if (verb === "PUT") {
    if (typeof checksumSha256 !== "string") {
      throw new TypeError("PUT presigning requires a SHA-256 checksum");
    }
    headers["content-type"] = contentType.trim();
    headers["x-amz-checksum-sha256"] = hexToBase64(checksumSha256);
    headers["x-amz-meta-sha256"] = checksumSha256;
  }

  const amzDate = formatAmzDate(now);
  const shortDate = amzDate.slice(0, 8);
  const scope = shortDate + "/" + config.region + "/s3/aws4_request";
  const basePath = endpoint.pathname.replace(/\/+$/, "");
  let canonicalUri;
  if (config.provider === "tigris") {
    canonicalUri = bucketOperation ? basePath + "/" : basePath + "/" + encodeObjectKey(objectKey);
  } else {
    canonicalUri = bucketOperation
      ? basePath + "/" + encodeRfc3986(config.bucket)
      : basePath + "/" + encodeRfc3986(config.bucket) + "/" + encodeObjectKey(objectKey);
  }

  const signedHeaders = Object.keys(headers).sort().join(";");
  const canonicalHeaderString = Object.keys(headers).sort()
    .map((name) => name + ":" + headers[name].trim() + "\n")
    .join("");
  const params = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", config.accessKeyId + "/" + scope],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expiresInSeconds)],
    ["X-Amz-SignedHeaders", signedHeaders],
    ...queryEntries,
  ];
  const query = canonicalQuery(params);
  const canonicalRequest = [
    verb,
    canonicalUri,
    query,
    canonicalHeaderString,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    toHex(await crypto.subtle.digest("SHA-256", encoder.encode(canonicalRequest))),
  ].join("\n");
  const key = await signingKey(config.secretAccessKey, shortDate, config.region);
  const signature = toHex(await hmac(key, stringToSign));

  const requestHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (name === "host") continue;
    requestHeaders[name === "content-type" ? "Content-Type" : name] = value;
  }

  return {
    url: endpoint.origin + canonicalUri + "?" + query + "&X-Amz-Signature=" + signature,
    method: verb,
    headers: requestHeaders,
    objectKey: bucketOperation ? null : objectKey,
    expiresAt: new Date(now.getTime() + expiresInSeconds * 1000).toISOString(),
  };
}

export { hexToBase64, encodeRfc3986 };

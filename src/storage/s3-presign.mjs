/**
 * Minimal AWS Signature V4 presigning for private S3-compatible object storage.
 *
 * Tigris requires virtual-hosted S3 addressing. PUT requests bind the declared
 * SHA-256 checksum and content type into the signature; Tigris validates the
 * checksum against the received bytes before accepting the object.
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
  if (verb === "PUT" && (typeof contentType !== "string" || !contentType.trim() || contentType.length > 200)) {
    throw new TypeError("contentType must be a non-empty string of at most 200 characters");
  }

  const headers = { host: "" };
  if (verb === "PUT") {
    if (typeof checksumSha256 !== "string") {
      throw new TypeError("PUT presigning requires a SHA-256 checksum");
    }
    headers["content-type"] = contentType.trim();
    headers["x-amz-checksum-sha256"] = hexToBase64(checksumSha256);
    headers["x-amz-meta-sha256"] = checksumSha256;
  }

  const endpoint = new URL(config.endpoint);
  if (config.provider === "tigris") {
    // Tigris requires virtual-hosted addressing: bucket.t3.storage.dev/key.
    endpoint.hostname = config.bucket + "." + endpoint.hostname;
    endpoint.pathname = endpoint.pathname.replace(/\/+$/, "");
  }
  headers.host = endpoint.host;

  const amzDate = formatAmzDate(now);
  const shortDate = amzDate.slice(0, 8);
  const scope = shortDate + "/" + config.region + "/s3/aws4_request";
  const encodedKey = encodeObjectKey(objectKey);
  const basePath = endpoint.pathname.replace(/\/+$/, "");
  const canonicalUri = config.provider === "tigris"
    ? basePath + "/" + encodedKey
    : basePath + "/" + encodeRfc3986(config.bucket) + "/" + encodedKey;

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
  if (verb === "PUT") {
    requestHeaders["Content-Type"] = headers["content-type"];
    requestHeaders["x-amz-checksum-sha256"] = headers["x-amz-checksum-sha256"];
    requestHeaders["x-amz-meta-sha256"] = headers["x-amz-meta-sha256"];
  }

  return {
    url: endpoint.origin + canonicalUri + "?" + query + "&X-Amz-Signature=" + signature,
    method: verb,
    headers: requestHeaders,
    objectKey,
    expiresAt: new Date(now.getTime() + expiresInSeconds * 1000).toISOString(),
  };
}

export { hexToBase64 };

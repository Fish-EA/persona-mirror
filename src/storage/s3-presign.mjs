/**
 * Minimal AWS Signature V4 presigning for private S3-compatible object storage.
 *
 * The Worker keeps long-lived credentials. The browser receives only a short-lived
 * URL for one exact object and one HTTP method. Do not expose this module through
 * a public endpoint before admin/share-link authorization has been implemented.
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
      aKey.localeCompare(bKey) || aValue.localeCompare(bValue))
    .map(([key, value]) => key + "=" + value)
    .join("&");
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
} = {}) {
  const config = getStorageConfiguration(env);
  if (!config.configured) {
    throw new Error("Object storage is not configured: " + config.reason);
  }

  const verb = String(method || "").toUpperCase();
  if (verb !== "GET" && verb !== "PUT") {
    throw new TypeError("Only GET and PUT presigned URLs are supported");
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

  const endpoint = new URL(config.endpoint);
  const amzDate = formatAmzDate(now);
  const shortDate = amzDate.slice(0, 8);
  const scope = shortDate + "/" + config.region + "/s3/aws4_request";
  const encodedKey = encodeObjectKey(objectKey);
  const basePath = endpoint.pathname.replace(/\/+$/, "");
  const canonicalUri = basePath + "/" + encodeRfc3986(config.bucket) + "/" + encodedKey;

  const params = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", config.accessKeyId + "/" + scope],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expiresInSeconds)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  const query = canonicalQuery(params);
  const canonicalRequest = [
    verb,
    canonicalUri,
    query,
    "host:" + endpoint.host + "\n",
    "host",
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

  return {
    url: endpoint.origin + canonicalUri + "?" + query + "&X-Amz-Signature=" + signature,
    method: verb,
    headers: verb === "PUT" ? { "Content-Type": contentType.trim() } : {},
    objectKey,
    expiresAt: new Date(now.getTime() + expiresInSeconds * 1000).toISOString(),
  };
}

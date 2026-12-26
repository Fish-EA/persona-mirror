/**
 * Provider-neutral S3-compatible storage settings.
 * Credentials are configured as Worker secrets and must never be stored in D1.
 */
export function getStorageConfiguration(env = {}) {
  const provider = String(env.STORAGE_PROVIDER || "").trim().toLowerCase();
  if (!provider) return { configured: false, provider: null, reason: "storage_provider_not_selected" };

  if (provider !== "tigris" && provider !== "s3-compatible") {
    return { configured: false, provider, reason: "unsupported_storage_provider" };
  }

  const endpointValue = String(
    env.STORAGE_ENDPOINT || (provider === "tigris" ? "https://t3.storage.dev" : ""),
  ).trim();
  const bucket = String(env.STORAGE_BUCKET || "").trim();
  const accessKeyId = String(env.STORAGE_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = String(env.STORAGE_SECRET_ACCESS_KEY || "").trim();

  let endpoint;
  try {
    endpoint = new URL(endpointValue);
  } catch {
    return { configured: false, provider, reason: "invalid_storage_endpoint" };
  }

  if (
    endpoint.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  ) {
    return { configured: false, provider, reason: "storage_endpoint_must_be_clean_https_url" };
  }

  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
    return { configured: false, provider, reason: "invalid_storage_bucket_name" };
  }

  if (!accessKeyId || !secretAccessKey) {
    return { configured: false, provider, reason: "storage_credentials_missing" };
  }

  return {
    configured: true,
    provider,
    endpoint: endpoint.toString().replace(/\/$/, ""),
    bucket,
    region: String(env.STORAGE_REGION || (provider === "tigris" ? "auto" : "us-east-1")),
    accessKeyId,
    secretAccessKey,
  };
}

export function getStorageStatus(env = {}) {
  const config = getStorageConfiguration(env);
  return {
    configured: config.configured,
    provider: config.provider,
    reason: config.reason || null,
  };
}
